// Chunk worker: builds terrain grids and everything that stands on a chunk, off the main thread.
// Messages: init {seed} · terrain {key, cx, cz, lod} · content {key, cx, cz} · map {} · horizon {} · skyline {}
// Results go back as typed arrays (transferred, not copied).
import {
  createWorldGen, CHUNK, BLOCK, LOD_SEGMENTS, ROAD, WALK, LAMP_OFF, LAMP_S, PARK_LANE, MAP, CAR_COLORS,
} from './gen.js';
import { Rng, hash32, lin, smoothstep, clamp } from '../lib/core.js';

let gen = null;

// Ground albedo (sRGB hex → linear). Sampled from SoCal references: gold dry grass, olive chaparral, irrigated lawns.
const PAL = Object.fromEntries(Object.entries({
  grass: 0x6f7d44, grassDry: 0x8f8a56, grassLush: 0x4f6a30, lawn: 0x4f7330, soil: 0x6e5a44, rock: 0x9a968e,
  sand: 0xcdbf9e, sandWet: 0x8a7f68, paved: 0x9a958b, seabed: 0x5f5a48, forest: 0x2e4628,
}).map(([k, v]) => [k, lin(v)]));

const SPECIES = { pine: 0, spruce: 1, oak: 2, birch: 3 };

function vertexData(x, z, h, slope, out) {
  const s = gen.surface(x, z, h, slope);
  const n = gen.noise;
  const broad = n.fbm(x / 180, z / 180, 3), fine = n.fbm(x / 23, z / 23, 2);
  const dry = clamp(smoothstep(-0.25, 0.3, broad) + smoothstep(20, 120, h) * 0.4, 0, 1);
  const lush = smoothstep(-0.1, -0.4, broad) * 0.6;
  const c = [0, 0, 0];
  for (let k = 0; k < 3; k++) {
    let g = PAL.grass[k] + (PAL.grassDry[k] - PAL.grass[k]) * dry;
    g += (PAL.grassLush[k] - g) * lush;
    let v = g * s.grass + PAL.soil[k] * s.soil + PAL.rock[k] * s.rock;
    v += ((s.wet > 0.5 ? PAL.sandWet[k] : PAL.sand[k]) - v) * s.sand;
    if (h < 0) v += (PAL.seabed[k] - v) * smoothstep(0, -2, h);
    v += (PAL.lawn[k] * (0.9 + fine * 0.2) - v) * s.lawn;
    v += (PAL.paved[k] - v) * s.paved;
    c[k] = v * (1 + fine * 0.2);
  }
  // chaparral on the far hills: dark olive clumps
  const tree = gen.treeAt(x, z, h, slope);
  const scrub = tree * smoothstep(-0.1, 0.4, n.fbm(x / 47, z / 47, 3)) * (1 - s.lawn) * (1 - s.paved);
  for (let k = 0; k < 3; k++) c[k] += (PAL.forest[k] - c[k]) * scrub * 0.75;
  out.color = c;
  const natural = 1 - s.paved;
  out.weights = [Math.max(s.grass * (1 - scrub) * (1 - s.sand), s.lawn) * natural, s.soil * natural, s.rock, s.wet];
  out.urban = [s.paved, s.sand, s.lawn, scrub];
}

/** A grid of (S+1)² vertices over size×size metres from (x0, z0), optionally with skirts. */
function buildGrid(x0, z0, size, S, skirts) {
  const step = size / S;
  const N = S + 1, M = S + 3;
  const hb = new Float32Array(M * M);
  for (let j = 0; j < M; j++) for (let i = 0; i < M; i++) hb[j * M + i] = gen.heightAt(x0 + (i - 1) * step, z0 + (j - 1) * step);
  const border = skirts ? 4 * S : 0;
  const count = N * N + border;
  const pos = new Float32Array(count * 3), nor = new Float32Array(count * 3), col = new Float32Array(count * 3);
  const wts = new Float32Array(count * 4), urb = new Float32Array(count * 4);
  const d = {};
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const v = j * N + i;
    const x = x0 + i * step, z = z0 + j * step;
    const h = hb[(j + 1) * M + i + 1];
    let nx = hb[(j + 1) * M + i] - hb[(j + 1) * M + i + 2], ny = 2 * step, nz = hb[j * M + i + 1] - hb[(j + 2) * M + i + 1];
    const len = Math.hypot(nx, ny, nz); nx /= len; ny /= len; nz /= len;
    pos[v * 3] = x - x0 - size / 2; pos[v * 3 + 1] = h; pos[v * 3 + 2] = z - z0 - size / 2;
    nor[v * 3] = nx; nor[v * 3 + 1] = ny; nor[v * 3 + 2] = nz;
    vertexData(x, z, h, 1 - ny, d);
    col.set(d.color, v * 3); wts.set(d.weights, v * 4); urb.set(d.urban, v * 4);
  }
  const quads = S * S * 6 + border * 12;
  const idx = N * N + border > 65535 ? new Uint32Array(quads) : new Uint16Array(quads);
  let k = 0;
  for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
    const a = j * N + i, b = a + 1, c = a + N, e = c + 1;
    idx[k++] = a; idx[k++] = c; idx[k++] = b;
    idx[k++] = b; idx[k++] = c; idx[k++] = e;
  }
  if (skirts) {
    // perimeter in order, each vertex copied 8 m down; both windings so it hides cracks from any side
    const ring = [];
    for (let i = 0; i < S; i++) ring.push(i);
    for (let j = 0; j < S; j++) ring.push(j * N + S);
    for (let i = S; i > 0; i--) ring.push(S * N + i);
    for (let j = S; j > 0; j--) ring.push(j * N);
    ring.forEach((src, r) => {
      const v = N * N + r;
      pos[v * 3] = pos[src * 3]; pos[v * 3 + 1] = pos[src * 3 + 1] - 8; pos[v * 3 + 2] = pos[src * 3 + 2];
      for (let c = 0; c < 3; c++) { nor[v * 3 + c] = nor[src * 3 + c]; col[v * 3 + c] = col[src * 3 + c]; }
      for (let c = 0; c < 4; c++) { wts[v * 4 + c] = wts[src * 4 + c]; urb[v * 4 + c] = urb[src * 4 + c]; }
    });
    for (let r = 0; r < ring.length; r++) {
      const a = ring[r], b = ring[(r + 1) % ring.length], a2 = N * N + r, b2 = N * N + (r + 1) % ring.length;
      idx[k++] = a; idx[k++] = a2; idx[k++] = b; idx[k++] = b; idx[k++] = a2; idx[k++] = b2;
      idx[k++] = a; idx[k++] = b; idx[k++] = a2; idx[k++] = b; idx[k++] = b2; idx[k++] = a2;
    }
  }
  // heights in Rapier's layout: column-major, x major (index = ix * N + iz)
  let heights = null;
  if (!skirts || S === LOD_SEGMENTS[0]) {
    heights = new Float32Array(N * N);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) heights[i * N + j] = hb[(j + 1) * M + i + 1];
  }
  let minY = Infinity, maxY = -Infinity;
  for (let v = 0; v < N * N; v++) { minY = Math.min(minY, pos[v * 3 + 1]); maxY = Math.max(maxY, pos[v * 3 + 1]); }
  return { pos, nor, col, wts, urb, idx, heights, minY, maxY, segments: S };
}

function terrain({ cx, cz, lod }) {
  const S = LOD_SEGMENTS[lod];
  return buildGrid(cx * CHUNK, cz * CHUNK, CHUNK, S, true);
}

// ------------------------------------------------------------------ content
function content({ cx, cz }) {
  const x0 = cx * CHUNK, z0 = cz * CHUNK;
  const inChunk = (x, z) => x >= x0 && x < x0 + CHUNK && z >= z0 && z < z0 + CHUNK;
  const rng = new Rng(hash32(cx, cz, gen.seed * 31 + 9));
  const B = [], R = [], P = [], PALM = [], T = [], ROCK = [], L = [], SIG = [], CAR = [], POOL = [], CLUT = [], SIGN = [], POLE = [], WIRE = [], SCR = [];

  for (let bi = cx * 2; bi < cx * 2 + 2; bi++) for (let bj = cz * 2; bj < cz * 2 + 2; bj++) {
    const b = gen.block(bi, bj);
    if (!b.type) continue;
    for (const o of b.buildings) {
      B.push(o.x, o.y0, o.z, o.w, o.h, o.d, o.style, o.seed, o.floor, o.lit, o.tint[0], o.tint[1], o.tint[2], (o.podium ? 1 : 0) + (o.crown ? 2 : 0), o.label || 0, 0);
    }
    for (const o of b.roofs) R.push(o.x, o.y0 + o.h, o.z, o.w, o.d, o.roof.h, ...lin(o.roof.color));
    for (const o of b.props) P.push(o.kind, o.x, o.y, o.z, o.sx, o.sy, o.sz);
    for (const o of b.palms) PALM.push(o.x, gen.heightAt(o.x, o.z), o.z, o.s, rng.next() * 6.28);
    for (const o of b.trees) T.push(o.x, gen.heightAt(o.x, o.z), o.z, SPECIES[o.species], o.scale, rng.int(0, 2));
    for (const o of b.parked) CAR.push(o.x, gen.heightAt(o.x, o.z), o.z, o.yaw, o.model, o.color);
    for (const o of b.signs) SIGN.push(o.x, o.y, o.z, o.w, o.h, o.yaw, o.label, o.vertical);
    for (const o of b.screens) SCR.push(o.x, o.y, o.z, o.w, o.h, o.yaw, o.clip);
    for (const o of b.pools) POOL.push(o.x, gen.heightAt(o.x, o.z), o.z, o.w, o.d);
  }

  // Overhead lines, the look of every Seoul street outside the new towers: concrete poles on one curb, three
  // power lines on the top crossarm, two lower ones, a sagging bundle of telecom cables, and service drops from
  // each pole into the buildings on both sides. Downtown, parks and the shore have theirs buried.
  const WIRED = new Set(['midtown', 'oldtown', 'residential', 'industrial']);
  const wired = (alongX, i, j) => {
    if (!(alongX ? gen.edgeX(i, j) : gen.edgeZ(i, j))) return false;
    const a = alongX ? gen.blockType(i, j - 1) : gen.blockType(i - 1, j), b = gen.blockType(i, j);
    return WIRED.has(a) || WIRED.has(b);
  };
  const POLE_S = [16, 48, 80], POLE_OFF = -(ROAD + 0.45), POLE_H = 10.5;
  const LINES = [[10.15, -0.75], [10.15, 0], [10.15, 0.75], [8.45, -0.45], [8.45, 0.45], [6.25, 0.22], [6.05, 0.3], [5.9, 0.18]];
  const catenary = (a, b, sagK) => {
    const len = Math.hypot(b[0] - a[0], b[2] - a[2]);
    const n = len > 14 ? 8 : 5, sag = len * sagK;
    let px = a[0], py = a[1], pz = a[2];
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      const x = a[0] + (b[0] - a[0]) * t, z = a[2] + (b[2] - a[2]) * t, y = a[1] + (b[1] - a[1]) * t - sag * 4 * t * (1 - t);
      WIRE.push(px, py, pz, x, y, z);
      px = x; py = y; pz = z;
    }
  };
  const lines = (alongX, i, j, r) => {
    const ox = i * BLOCK, oz = j * BLOCK;
    const at = (s, off) => (alongX ? [ox + s, oz + off] : [ox + off, oz + s]);
    const across = alongX ? [0, 1] : [1, 0];     // toward side +1
    const poles = POLE_S.map((s) => { const [x, z] = at(s, POLE_OFF); return [x, gen.heightAt(x, z), z]; });
    for (const [x, y, z] of poles) POLE.push(x, y, z, alongX ? -Math.PI / 2 : 0, r.next());   // local +x (crossarm, cans) toward side +1
    const next = wired(alongX, alongX ? i + 1 : i, alongX ? j : j + 1)
      ? (() => { const [x, z] = at(BLOCK + POLE_S[0], POLE_OFF); return [x, gen.heightAt(x, z), z]; })() : null;
    const spans = [[poles[0], poles[1]], [poles[1], poles[2]]];
    if (next) spans.push([poles[2], next]);
    for (const [a, b] of spans) for (const [h, o] of LINES) {
      const sag = h > 9 ? 0.018 : h > 7 ? 0.025 : 0.04 + r.next() * 0.02;
      catenary([a[0] + across[0] * o, a[1] + h, a[2] + across[1] * o], [b[0] + across[0] * o, b[1] + h, b[2] + across[1] * o], sag);
    }
    // service drops: from the pole's telecom bundle into nearby walls on either side of the street
    for (const [px, py, pz] of poles) {
      const drops = r.int(2, 5);
      for (let k = 0; k < drops; k++) {
        const side = r.chance(0.55) ? -1 : 1;
        const blk = alongX ? gen.block(i, side < 0 ? j - 1 : j) : gen.block(side < 0 ? i - 1 : i, j);
        const along = alongX ? px : pz, want = along + (r.next() - 0.5) * 14;
        let best = null, bd = 9;
        for (const o of blk.buildings) {
          const c0 = alongX ? o.x : o.z, half = (alongX ? o.w : o.d) / 2;
          const dist = Math.max(0, Math.abs(want - c0) - half);
          if (dist < bd) { bd = dist; best = o; }
        }
        if (!best) continue;
        const c0 = alongX ? best.x : best.z, half = (alongX ? best.w : best.d) / 2 - 0.4;
        const u = Math.max(c0 - half, Math.min(c0 + half, want));
        const face = alongX ? best.z - side * best.d / 2 : best.x - side * best.w / 2;
        const top = best.y0 + best.h;
        const y = Math.min(top - 0.6, best.y0 + 1.2 + 3 + r.next() * 4);
        if (y < py + 3) continue;
        const end = alongX ? [u, y, face] : [face, y, u];
        if (Math.hypot(end[0] - px, end[2] - pz) > 26) continue;
        catenary([px + across[0] * 0.25, py + 5.9 + r.next() * 0.4, pz + across[1] * 0.25], end, 0.05 + r.next() * 0.03);
      }
    }
  };

  // streets whose midpoint lies in this chunk: lamps, palms, curbside cars, sidewalk clutter
  const i0 = Math.floor(x0 / BLOCK) - 1, i1 = Math.ceil((x0 + CHUNK) / BLOCK) + 1;
  const j0 = Math.floor(z0 / BLOCK) - 1, j1 = Math.ceil((z0 + CHUNK) / BLOCK) + 1;
  const street = (alongX, i, j) => {
    const r = new Rng(hash32(i * 2 + (alongX ? 1 : 0), j, gen.seed * 5 + 77));
    const ox = i * BLOCK, oz = j * BLOCK;
    const at = (s, off) => (alongX ? [ox + s, oz + off] : [ox + off, oz + s]);
    const boulevard = (alongX ? j : i) % 3 === 0 || r.chance(0.3);
    if (wired(alongX, i, j)) lines(alongX, i, j, new Rng(hash32(i * 2 + (alongX ? 1 : 0), j, gen.seed * 3 + 501)));
    for (const side of [1, -1]) {
      for (const s of LAMP_S[side]) {
        const [x, z] = at(s, side * LAMP_OFF);
        const yaw = alongX ? side * Math.PI / 2 : (side > 0 ? Math.PI : 0);
        L.push(x, gen.heightAt(x, z), z, yaw);
      }
      if (boulevard) for (const s of [24, 40, 56, 72]) {
        const [x, z] = at(s + (r.next() - 0.5) * 1.5, side * (ROAD + WALK * 0.64));
        T.push(x, gen.heightAt(x, z), z, SPECIES.oak, 0.45 + r.next() * 0.15, r.int(0, 2));   // street ginkgos
      }
      if (r.chance(0.32)) {
        const count = r.int(1, 3);
        for (let c = 0; c < count; c++) {
          const s = 22 + r.next() * 52;
          const [x, z] = at(s, side * PARK_LANE);
          const yaw = alongX ? (side > 0 ? Math.PI / 2 : -Math.PI / 2) : (side > 0 ? Math.PI : 0);
          const { model, color } = gen.pickCar(r, 'parked');
          CAR.push(x, gen.heightAt(x, z), z, yaw, model, color);
        }
      }
      const clutter = r.int(0, 2);
      for (let c = 0; c < clutter; c++) {
        const s = 12 + r.next() * 72;
        const [x, z] = at(s, side * (ROAD + 0.55));
        CLUT.push(r.int(0, 2), x, gen.heightAt(x, z), z, alongX ? (side > 0 ? 0 : Math.PI) : (side > 0 ? -Math.PI / 2 : Math.PI / 2));
      }
    }
  };
  for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
    if (gen.edgeX(i, j) && inChunk((i + 0.5) * BLOCK, j * BLOCK)) street(true, i, j);
    if (gen.edgeZ(i, j) && inChunk(i * BLOCK, (j + 0.5) * BLOCK)) street(false, i, j);
    // signals at busy intersections: one pole per approach, on the near right corner
    const cxn = i * BLOCK, czn = j * BLOCK;
    if (gen.node(i, j) && inChunk(cxn, czn) && gen.arms(i, j) >= 3 && gen.dtDist(cxn, czn) < 560) {
      const o = ROAD + 0.9;
      const approaches = [
        [gen.edgeZ(i, j - 1), -o, -o, 0, 0],             // heading +z
        [gen.edgeZ(i, j), o, o, Math.PI, 0],             // heading -z
        [gen.edgeX(i - 1, j), -o, o, Math.PI / 2, 1],    // heading +x
        [gen.edgeX(i, j), o, -o, -Math.PI / 2, 1],       // heading -x
      ];
      for (const [on, dx, dz, yaw, axis] of approaches) if (on) SIG.push(cxn + dx, gen.heightAt(cxn + dx, czn + dz), czn + dz, yaw, axis);
    }
  }

  // wild trees and rocks
  const spacing = 10;
  for (let z = z0; z < z0 + CHUNK; z += spacing) for (let x = x0; x < x0 + CHUNK; x += spacing) {
    const px = x + (rng.next() - 0.5) * spacing * 1.5, pz = z + (rng.next() - 0.5) * spacing * 1.5;
    if (!inChunk(px, pz)) continue;
    const h = gen.heightAt(px, pz);
    const e = 2;
    const slope = 1 - 2 * e / Math.hypot(gen.heightAt(px - e, pz) - gen.heightAt(px + e, pz), 2 * e, gen.heightAt(px, pz - e) - gen.heightAt(px, pz + e));
    const clump = gen.noise.fbm(px / 140, pz / 140, 3) * 0.9 + 0.5;
    const p = gen.treeAt(px, pz, h, slope) * (0.4 + clump * 1.2);
    if (rng.next() < p) {
      const sp = gen.treeSpecies(px, pz, h, rng);
      if (sp === 'palm') PALM.push(px, h, pz, 0.8 + rng.next() * 0.4, rng.next() * 6.28);
      else T.push(px, h, pz, SPECIES[sp], 0.7 + rng.next() * 0.55, rng.int(0, 2));
    } else if (gen.cityMask(px, pz) < 0.2 && h > -3 && rng.next() < smoothstep(0.1, 0.32, slope) * 0.22 + (h < 3 && h > -1 ? 0.03 : 0)) {
      ROCK.push(px, h, pz, 0.6 + rng.next() ** 2 * 3.2, rng.next() * 6.28);
    }
  }
  const f = (a) => new Float32Array(a);
  return {
    buildings: f(B), roofs: f(R), props: f(P), palms: f(PALM), trees: f(T), rocks: f(ROCK), lamps: f(L), signals: f(SIG),
    parked: f(CAR), pools: f(POOL), clutter: f(CLUT), signs: f(SIGN), poles: f(POLE), wires: f(WIRE), screens: f(SCR),
  };
}

function skyline() {
  const B = [];
  for (let bi = -32; bi < 32; bi++) for (let bj = -32; bj < 32; bj++) {
    const b = gen.block(bi, bj);
    if (!b.type) continue;
    for (const o of b.buildings) {
      if (o.y0 + o.h - gen.heightAt(o.x, o.z) < 22) continue;
      B.push(o.x, o.y0, o.z, o.w, o.h, o.d, o.style, o.seed, o.floor, o.lit, o.tint[0], o.tint[1], o.tint[2], (o.podium ? 1 : 0) + (o.crown ? 2 : 0), o.label || 0, 0);
    }
  }
  for (const o of gen.farBank()) B.push(o.x, o.y0, o.z, o.w, o.h, o.d, o.style, o.seed, o.floor, o.lit, o.tint[0], o.tint[1], o.tint[2], 0, o.label || 0, 0);
  return { buildings: new Float32Array(B) };
}

function map() {
  const { size, extent } = MAP;
  const heights = new Float32Array(size * size);
  const step = (extent * 2) / size;
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) heights[j * size + i] = gen.heightAt(-extent + (i + 0.5) * step, -extent + (j + 0.5) * step);
  return { heights };
}

onmessage = (e) => {
  const m = e.data;
  if (m.type === 'init') { gen = createWorldGen(m.seed); postMessage({ type: 'ready' }); return; }
  let result;
  if (m.type === 'terrain') result = terrain(m);
  else if (m.type === 'content') result = content(m);
  else if (m.type === 'horizon') result = buildGrid(-m.size / 2 + m.cx, -m.size / 2 + m.cz, m.size, m.segments, false);
  else if (m.type === 'skyline') result = skyline();
  else if (m.type === 'map') result = map();
  const transfer = [];
  for (const v of Object.values(result)) if (ArrayBuffer.isView(v)) transfer.push(v.buffer);
  postMessage({ id: m.id, type: m.type, key: m.key, lod: m.lod, result }, transfer);
};
