// A real neighbourhood from OpenStreetMap, built with the game's own renderer, light, people and cars: 동탄 북광장
// (Dongtan's north plaza, Hwaseong). tools/maps/osm_to_game.py turns the map extract into public/maps/dongtan.json:
// footprints with heights or floor counts, roads with their class and lanes, and ground areas.
//
//   buildings  every footprint wall becomes one instance of the city's facade shader (windows fitted to the wall,
//              rooms behind them at night), styled from the map's building type and height; a flat roof on top
//   roads      ribbons by class and width, lane lines, the yellow centre line on two-way roads, kerbed pavements
//   ground     parks, apartment-estate grounds, car parks, pitches, water and the plaza's paving
//
// It is a test of how far real data goes: the city's streets, traffic and people still come from the generator in
// the main game, so here you walk and drive alone.
import * as THREE from 'three/webgpu';
import { attribute, vec2, vec3, float, uniform, texture, positionWorld, mix, uv, floor, fract, hash, step, smoothstep, cameraPosition, distance, abs } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createRenderer, createPost, fitToWindow } from '../lib/renderer.js';
import { createNoiseTextures } from '../lib/noise-textures.js';
import { createAtmosphere } from '../lib/atmosphere.js';
import { createLighting } from '../lib/lighting.js';
import { LAYER } from '../lib/globals.js';
import { Rng } from '../lib/core.js';
import { createDayCycle, createWeather } from '../world/daycycle.js';
import { STYLE, TINTS, SIGN_H, SIGN_V, pickCar, signalState, segBits } from '../world/gen.js';
import { createBuildingMaterial } from '../render/buildings.js';
import { createPropKit, signals } from '../render/props.js';
import { createWind } from '../lib/shading.js';
import { g as G } from '../lib/globals.js';
import { loadHeroModel } from '../characters/human.js';
import { loadSportsCar } from '../vehicles/sportsCar.js';
import { loadGlbCars } from '../vehicles/glbCars.js';
import { createPhysics } from '../physics/physics.js';
import { createPlayer } from '../game/player.js';
import { createCameraRig } from '../game/camera.js';
import { createVehicleSystem } from '../game/vehicles.js';
import { createInput } from '../core/input.js';
import { Interactions } from '../core/interactions.js';
import { createAudio } from '../audio/audio.js';
import { glassInside } from '../vehicles/carModel.js';

const params = new URLSearchParams(location.search);
const MAP = params.get('map') || 'dongtan';
const REACH = 1150;                 // build what lies within this many metres of the plaza
const $ = (id) => document.getElementById(id);
const hex3 = (h) => [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255];
const lin = (h) => new THREE.Color(h);       // three's colour management already takes hex as sRGB

// ------------------------------------------------------------------------------------------------ geometry helpers
const pairs = (flat) => { const o = []; for (let i = 0; i + 1 < flat.length; i += 2) o.push([flat[i], flat[i + 1]]); return o; };
const area2 = (pts) => { let a = 0; for (let i = 0; i < pts.length; i++) { const [x0, z0] = pts[i], [x1, z1] = pts[(i + 1) % pts.length]; a += x0 * z1 - x1 * z0; } return a / 2; };
const near = (pts) => pts.some(([x, z]) => Math.abs(x) < REACH && Math.abs(z) < REACH);

/** Drop points that barely turn the outline, so a wall is one straight run and its windows fit it. */
function simplify(pts) {
  let out = pts.slice();
  for (let pass = 0; pass < 3; pass++) {
    const keep = [];
    for (let i = 0; i < out.length; i++) {
      const a = out[(i - 1 + out.length) % out.length], b = out[i], c = out[(i + 1) % out.length];
      const ux = b[0] - a[0], uz = b[1] - a[1], vx = c[0] - b[0], vz = c[1] - b[1];
      const lu = Math.hypot(ux, uz), lv = Math.hypot(vx, vz);
      if (lu < 0.25) continue;
      const turn = Math.abs(Math.asin(Math.max(-1, Math.min(1, (ux * vz - uz * vx) / (lu * lv + 1e-9)))));
      if (turn < 0.09 && (ux * vx + uz * vz) > 0) continue;
      keep.push(b);
    }
    if (keep.length < 3) break;
    out = keep;
  }
  return out;
}

/** A flat polygon at height y as triangles (x east, z south). */
function capGeometry(pts, y) {
  const shape = pts.map(([x, z]) => new THREE.Vector2(x, z));
  const tris = THREE.ShapeUtils.triangulateShape(shape, []);
  const pos = new Float32Array(tris.length * 9);
  tris.forEach(([a, b, c], k) => {
    // wound so the face looks up
    const P = [shape[a], shape[c], shape[b]];
    const ab = (P[1].x - P[0].x) * (P[2].y - P[0].y) - (P[1].y - P[0].y) * (P[2].x - P[0].x);
    const Q = ab < 0 ? P : [P[0], P[2], P[1]];
    Q.forEach((p, i) => pos.set([p.x, y, p.y], k * 9 + i * 3));
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

/**
 * A ribbon along a polyline, `w` wide, mitred at the joints, lifted to y: triangles into `out`, and when `uvs` is
 * given, each vertex's metres along the line and across it (for paving laid along the street).
 */
function ribbon(pts, w, y, out, from = -w / 2, to = w / 2, uvs = null) {
  if (pts.length < 2) return;
  const n = pts.length, L = [], R = [], S = [0];
  for (let i = 1; i < n; i++) S.push(S[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  for (let i = 0; i < n; i++) {
    const p = pts[i], a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
    let dx = b[0] - a[0], dz = b[1] - a[1];
    const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
    let nx = -dz, nz = dx, scale = 1;
    if (i > 0 && i < n - 1) {        // mitre: the joint's normal is the mean of the two segments', lengthened (capped)
      const ux = p[0] - pts[i - 1][0], uz = p[1] - pts[i - 1][1], lu = Math.hypot(ux, uz) || 1;
      const cosHalf = Math.abs((-uz / lu) * nx + (ux / lu) * nz);
      scale = Math.min(2.5, 1 / Math.max(cosHalf, 0.4));
    }
    L.push([p[0] + nx * from * scale, p[1] + nz * from * scale]);
    R.push([p[0] + nx * to * scale, p[1] + nz * to * scale]);
  }
  for (let i = 0; i < n - 1; i++) {
    const a = L[i], b = R[i], c = R[i + 1], d = L[i + 1];
    out.push(a[0], y, a[1], b[0], y, b[1], c[0], y, c[1], a[0], y, a[1], c[0], y, c[1], d[0], y, d[1]);   // facing up
    if (uvs) uvs.push(S[i], from, S[i], to, S[i + 1], to, S[i], from, S[i + 1], to, S[i + 1], from);
  }
}

/** Dashes along a polyline at a sideways offset: `on` metres painted, `off` metres gap. */
function dashes(pts, offset, width, on, off, y, out) {
  let carry = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const [x0, z0] = pts[i], [x1, z1] = pts[i + 1];
    const len = Math.hypot(x1 - x0, z1 - z0);
    if (len < 0.01) continue;
    const dx = (x1 - x0) / len, dz = (z1 - z0) / len, nx = -dz, nz = dx;
    let s = carry;
    for (; s < len; s += on + off) {
      const e = Math.min(len, s + on);
      const a = [x0 + dx * s + nx * offset, z0 + dz * s + nz * offset], b = [x0 + dx * e + nx * offset, z0 + dz * e + nz * offset];
      ribbon([a, b], width, y, out);
    }
    carry = s - len;
  }
}

// what a ground surface is made of, for the ground shader
const SURF = { PLAIN: 0, PAVERS: 1, TILES: 2, TARMAC: 3, AERIAL: 4 };
const tagged = (pos, hex, surf = SURF.PLAIN, uvs = null) => {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  const n = pos.length / 3, c = lin(hex), col = new Float32Array(pos.length);
  for (let i = 0; i < col.length; i += 3) col.set([c.r, c.g, c.b], i);
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('aSurf', new THREE.BufferAttribute(new Float32Array(n).fill(surf), 1));
  g.setAttribute('uv', new THREE.BufferAttribute(uvs ? new Float32Array(uvs) : new Float32Array(n * 2), 2));
  return g;
};

/**
 * The ground: vertex colours, and by surface 보도블럭 pavers laid along the street (20 × 10 cm, stretcher bond, the
 * odd red block), big square plaza tiles, or tarmac with darker patches. The joints fade out with distance so
 * they never shimmer.
 */
function groundMaterial(textures, aerial) {
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.92, metalness: 0 });
  const base = attribute('color', 'vec3');
  const surf = attribute('aSurf', 'float');
  const n1 = texture(textures.noise, positionWorld.xz.mul(0.013)).r;
  const n2 = texture(textures.noise, positionWorld.xz.mul(0.11)).g;
  const near = float(1).sub(smoothstep(8, 26, distance(cameraPosition, positionWorld)));
  // pavers, in street metres
  const st = uv();
  const bv = st.y.div(0.1), row = floor(bv);
  const bu = st.x.div(0.2).add(row.mod(2).mul(0.5));
  const brick = hash(floor(bu).mul(17.13).add(row.mul(91.7)));
  const fu = fract(bu), fv = fract(bv);
  const inside = step(0.05, fu).mul(step(fu, 0.95)).mul(step(0.1, fv)).mul(step(fv, 0.9));
  const red = step(0.88, brick);
  const paver = mix(vec3(0.62), mix(vec3(0.86).add(brick.mul(0.24)), vec3(1.15, 0.72, 0.62), red), inside);
  // plaza tiles, in world metres
  const tu = positionWorld.x.div(0.6), tv = positionWorld.z.div(0.6);
  const tile = hash(floor(tu).mul(37.7).add(floor(tv).mul(11.3)));
  const tIn = step(0.02, fract(tu)).mul(step(fract(tu), 0.98)).mul(step(0.02, fract(tv))).mul(step(fract(tv), 0.98));
  const tiles = mix(vec3(0.7), vec3(0.9).add(tile.mul(0.18)), tIn);
  // tarmac: patched and worn
  const tar = vec3(1).mul(mix(float(0.8), float(1.15), n2)).mul(mix(float(1), float(0.82), step(0.72, n1)));
  const isS = (k) => step(k - 0.5, surf).mul(step(surf, k + 0.5));
  const pattern = vec3(1).mul(isS(SURF.PLAIN).add(isS(SURF.AERIAL)))
    .add(mix(vec3(0.95), paver, near).mul(isS(SURF.PAVERS)))
    .add(mix(vec3(0.88), tiles, near).mul(isS(SURF.TILES)))
    .add(tar.mul(isS(SURF.TARMAC)));
  const plain = base.mul(pattern).mul(mix(float(0.86), float(1.1), n1));
  // the open ground (and the parks, lots and squares drawn on it) shows the aerial photo once it has come in
  const a = aerial.box;
  const photo = texture(aerial.tex, vec2(positionWorld.x.sub(a[0]).div(a[2] - a[0]), float(1).sub(positionWorld.z.sub(a[1]).div(a[3] - a[1])))).rgb;
  // the photo's baked shadows (towers, trees at 1 m a pixel) would turn the ground nearly black under our own
  // lighting, which casts its own shadows: where the photo is dark, lift it and lean on the plain colour instead
  const lum = photo.r.mul(0.3).add(photo.g.mul(0.59)).add(photo.b.mul(0.11));
  const shade = smoothstep(0.32, 0.08, lum);
  const lifted = mix(photo.mul(1.08), mix(vec3(0.5, 0.48, 0.45), photo.mul(2.4), 0.4), shade);
  m.colorNode = mix(plain, lifted, isS(SURF.AERIAL).mul(aerial.on));
  return m;
}

/**
 * The aerial photo under the map: V-World's satellite tiles at zoom 17 (about 1 m a pixel) over the built area,
 * drawn into one canvas as they arrive. Needs VITE_VWORLD_KEY; without it the ground keeps its colours.
 * Returns { tex, box: [x0, z0, x1, z1] in map metres, on: 0..1 uniform }.
 */
function aerialGround(origin, half) {
  const key = import.meta.env.VITE_VWORLD_KEY;
  const [lat0, lon0] = origin, kx = 111320 * Math.cos(lat0 * Math.PI / 180);
  const Z = 17, n = 2 ** Z;
  const tx = (lon) => ((lon + 180) / 360) * n;
  const ty = (lat) => ((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2) * n;
  const lonOf = (x) => (x / n) * 360 - 180;
  const latOf = (y) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI;
  const dlat = half / 110574, dlon = half / kx;
  const x0 = Math.floor(tx(lon0 - dlon)), x1 = Math.floor(tx(lon0 + dlon)), y0 = Math.floor(ty(lat0 + dlat)), y1 = Math.floor(ty(lat0 - dlat));
  const canvas = document.createElement('canvas');
  canvas.width = (x1 - x0 + 1) * 256; canvas.height = (y1 - y0 + 1) * 256;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#8f8b80'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  // the canvas's corners in map metres (Mercator rows are near enough linear over a few kilometres)
  const box = [(lonOf(x0) - lon0) * kx, -(latOf(y0) - lat0) * 110574, (lonOf(x1 + 1) - lon0) * kx, -(latOf(y1 + 1) - lat0) * 110574];
  const on = uniform(0);
  if (key) {
    let left = (x1 - x0 + 1) * (y1 - y0 + 1), got = 0;
    const done = () => { if (--left === 0) { tex.needsUpdate = true; on.value = got ? 1 : 0; } };
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      fetch(`https://api.vworld.kr/req/wmts/1.0.0/${key}/Satellite/${Z}/${y}/${x}.jpeg`)
        .then((r) => (r.ok ? r.blob() : Promise.reject(r.status)))
        .then((b) => createImageBitmap(b))
        .then((img) => { ctx.drawImage(img, (x - x0) * 256, (y - y0) * 256); got++; })
        .catch(() => {})
        .finally(done);
    }
  }
  return { tex, box, on };
}

// ------------------------------------------------------------------------------------------------ the map
function styleOf(b, rng) {
  const k = b.kind, h = b.h;
  if (k === 'apartments') return h > 110 ? STYLE.GLASS : h > 16 ? STYLE.APT : STYLE.VILLA;   // the plaza's towers are curtain wall
  if (k === 'residential' || k === 'house' || k === 'detached') return h > 24 ? STYLE.APT : h > 13 ? STYLE.SHOP : rng.chance(0.6) ? STYLE.VILLA : STYLE.HOUSE;
  if (k === 'hotel') return STYLE.HOTEL;
  if (k === 'industrial' || k === 'warehouse') return STYLE.WAREHOUSE;
  if (k === 'school' || k === 'civic' || k === 'public' || k === 'hospital' || k === 'church') return STYLE.STUCCO;
  if (k === 'yes' && h < 9) return rng.chance(0.6) ? STYLE.VILLA : STYLE.HOUSE;   // unrecorded low buildings
  if (h > 70) return STYLE.GLASS;
  if (h > 48) return rng.chance(0.5) ? STYLE.GLASS : STYLE.OFFICE;
  return STYLE.SHOP;                         // 상가: the plaza's shop blocks, signs on every floor (학원, 병원, 식당)
}
const FLOOR = { [STYLE.APT]: 2.8, [STYLE.GLASS]: 3.9, [STYLE.HOUSE]: 3.1, [STYLE.HOTEL]: 3.1, [STYLE.VILLA]: 3.0 };

function buildMap(map, { scene, physics, atmosphere, textures, propKit }) {
  const aerial = aerialGround(map.origin, REACH + 150);
  const { RAPIER, world } = physics;
  const rng = new Rng(7);
  const statics = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  world.createCollider(RAPIER.ColliderDesc.cuboid(3000, 1, 3000).setTranslation(0, -0.9, 0).setFriction(0.9), statics);   // top at the tarmac, 0.1
  // every other static collider (30,000 walls, trunks and posts) lives in 100 m cells and is only in the world near
  // the player: Rapier pays for each collider in the world on every step, about 3.5 ms for all of them
  const colliders = staticCells(world, statics);
  const fixed = (desc, x, z) => colliders.add(desc, x, z);

  // ---- buildings: one facade strip per wall
  const strips = [], roofs = [], walls = [];   // walls: each facade's line, for the signs
  const titled = [];                          // commercial buildings with a registered name: it goes up on the roofline
  const BASE = -1.2;                         // facades start under the pavement, as the city's do (the shop band is measured from there)
  for (const b of map.buildings) {
    let pts = pairs(b.p);
    if (pts.length < 3 || !near(pts)) continue;
    pts = simplify(pts);
    if (pts.length < 3) continue;
    if (area2(pts) < 0) pts.reverse();       // counter-clockwise in (x, z): the left of each wall is inside
    const style = styleOf(b, rng);
    const top = b.h;
    // 동탄's 상가 and offices: silver or pale stone panels round blue-green reflective glass ribbons (as in road view)
    const newTown = style === STYLE.SHOP || style === STYLE.OFFICE;
    const tint = hex3(newTown ? rng.pick([0xc4c8cc, 0xb9bec4, 0xd2d0c8, 0xd9d4c8, 0xa9b0b8, 0xe0dfda]) : rng.pick(TINTS[style]));
    const flags = newTown && rng.chance(0.85) ? 4 : 0;
    const seed = rng.next(), lit = 0.25 + rng.next() * 0.45;
    const floor = FLOOR[style] ?? (b.lv ? Math.max(2.8, Math.min(4.2, (b.h - 1.2) / b.lv)) : 3.6);
    roofs.push({ pts, y: top, style, kind: b.kind, low: top < 22 });
    if (b.kind === 'roof' || b.kind === 'carport') continue;      // a canopy: roof only
    const y0 = (b.y0 ?? 0) + BASE, h = top - y0;
    // a block's number (101동) goes on its end walls in the facade's big digits; a complex's name across its top
    const dongNo = style === STYLE.APT ? +((b.dong || b.name || '').match(/(\d{3,4})\s*동/)?.[1] ?? 0) : 0;
    const label = dongNo >= 100 && dongNo <= 999 ? segBits(dongNo) : 0;
    const wallsBefore = walls.length;
    const title = b.name && ([STYLE.SHOP, STYLE.OFFICE, STYLE.GLASS, STYLE.HOTEL, STYLE.STUCCO].includes(style) && top > 9 ? signName(b.name)
      : style === STYLE.APT && top > 30 ? complexName(b.name) : null);
    if (title) titled.push({ name: title, top, from: walls.length, to: 0, cat: style === STYLE.STUCCO ? '공공' : style === STYLE.APT ? '단지' : '건물' });
    for (let i = 0; i < pts.length; i++) {
      const [x0, z0] = pts[i], [x1, z1] = pts[(i + 1) % pts.length];
      const L = Math.hypot(x1 - x0, z1 - z0);
      if (L < 0.2) continue;
      const dx = (x1 - x0) / L, dz = (z1 - z0) / L;
      // local x along the wall, local z = (-dz, dx): inward for a counter-clockwise outline; the facade is the -z face
      strips.push({ x: (x0 + x1) / 2 - dz * 0.5, z: (z0 + z1) / 2 + dx * 0.5, yaw: Math.atan2(-dz, dx), L, h, y0, style, seed: seed + i * 0.013, floor, lit, tint, label, flags });
      walls.push({ x0, z0, dx, dz, L, h: top, style, floor, poly: pts, taken: [] });
    }
    if (title) titled[titled.length - 1].to = walls.length;
    if (label) {
      // the number goes on the block's end walls only: the two longest walls that are still end-wall wide
      const mine = strips.slice(strips.length - (walls.length - wallsBefore)).filter((w) => w.L >= 11 && w.L <= 18).sort((p, q) => q.L - p.L);
      for (const w of strips.slice(strips.length - (walls.length - wallsBefore))) if (!mine.slice(0, 2).includes(w)) w.label = 0;
    }
  }
  const material = createBuildingMaterial({ atmosphere, textures, strips: true });
  const unit = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  unit.deleteAttribute('uv');
  const mesh = new THREE.InstancedMesh(unit, material, strips.length);
  const infoA = new Float32Array(strips.length * 4), boxA = new Float32Array(strips.length * 4), tintA = new Float32Array(strips.length * 3);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  strips.forEach((s, i) => {
    q.setFromAxisAngle(up, s.yaw);
    m4.compose(new THREE.Vector3(s.x, s.y0, s.z), q, new THREE.Vector3(s.L, s.h, 1));
    mesh.setMatrixAt(i, m4);
    infoA.set([s.style, s.seed, s.floor, s.lit], i * 4);
    boxA.set([s.L, s.h, 1, s.flags], i * 4);
    tintA.set(s.tint, i * 3);
    fixed(RAPIER.ColliderDesc.cuboid(s.L / 2, s.h / 2, 0.5).setTranslation(s.x, s.y0 + s.h / 2, s.z).setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }), s.x, s.z);
  });
  unit.setAttribute('aInfo', new THREE.InstancedBufferAttribute(infoA, 4));
  unit.setAttribute('aBox', new THREE.InstancedBufferAttribute(boxA, 4));
  unit.setAttribute('aTint', new THREE.InstancedBufferAttribute(tintA, 3));
  unit.setAttribute('aLabel', new THREE.InstancedBufferAttribute(new Float32Array(strips.map((s) => s.label)), 1));
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.computeBoundingSphere();
  mesh.name = 'map-buildings';
  scene.add(mesh);

  // roofs: concrete, the green waterproofing paint of low blocks, or a tower's dark plant deck
  const roofGeos = roofs.map((r) => {
    const g = capGeometry(r.pts, r.y + 0.02);
    const hex = r.style === STYLE.VILLA || r.style === STYLE.HOUSE ? 0x5f8a6a : r.style === STYLE.GLASS ? 0x4a4d50 : r.style === STYLE.APT ? 0x9a9c98 : 0x8c8a84;
    return tagged(g.attributes.position.array, hex, r.low ? SURF.AERIAL : SURF.PLAIN);
  });
  const noise = texture(textures.noise, positionWorld.xz.mul(0.013));
  const grain = mix(float(0.82), float(1.12), noise.r);
  const vcol = (rough) => { const m = new THREE.MeshStandardNodeMaterial({ roughness: rough, metalness: 0 }); m.colorNode = attribute('color', 'vec3').mul(grain); return m; };
  // low roofs take the aerial photo once it is in (a tall one's roof is drawn off to one side in it, so not theirs)
  const roofMat = vcol(0.9);
  {
    const a = aerial.box, surf = attribute('aSurf', 'float');
    const photo = texture(aerial.tex, vec2(positionWorld.x.sub(a[0]).div(a[2] - a[0]), float(1).sub(positionWorld.z.sub(a[1]).div(a[3] - a[1])))).rgb;
    roofMat.colorNode = mix(roofMat.colorNode, photo.mul(1.05), step(SURF.AERIAL - 0.5, surf).mul(aerial.on));
  }
  const roofMesh = new THREE.Mesh(mergeGeometries(roofGeos), roofMat);
  roofMesh.castShadow = roofMesh.receiveShadow = true;
  roofMesh.name = 'map-roofs';
  scene.add(roofMesh);

  // ---- ground: pale paving everywhere, then areas, pavements, roads and their paint, each a little higher
  const ground = [];
  const AREA_HEX = { estate: 0x9aa08c, park: 0x5f7f3e, wood: 0x4a6332, water: 0x3d6a7a, parking: 0x4a4b4d, pitch: 0x4f8a45, play: 0xb0634a, square: 0xc9c1b2, plaza: 0xbdb6a8, dirt: 0x8a7354 };
  const AREA_Y = { estate: 0.015, plaza: 0.02, park: 0.03, wood: 0.035, dirt: 0.03, parking: 0.045, square: 0.05, pitch: 0.055, play: 0.055, water: 0.04 };
  const base = []; ribbon([[-REACH - 200, 0], [REACH + 200, 0]], (REACH + 200) * 2, 0, base);
  ground.push(tagged(base, 0xaaa59a, SURF.AERIAL));
  for (const a of map.areas) {
    const pts = pairs(a.p);
    if (pts.length < 3 || !near(pts) || !AREA_HEX[a.kind]) continue;
    const paved = a.kind === 'square' || a.kind === 'plaza';
    ground.push(tagged(capGeometry(pts, AREA_Y[a.kind] ?? 0.02).attributes.position.array, AREA_HEX[a.kind], paved ? SURF.TILES : a.kind === 'parking' ? SURF.TARMAC : a.kind === 'water' ? SURF.PLAIN : SURF.AERIAL));
  }
  const CAR = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street', 'service', 'busway', 'primary_link', 'secondary_link', 'tertiary_link', 'motorway_link', 'trunk_link']);
  const walk = [], walkUV = [], cycle = [], tar = [], kerb = [], white = [], yellow = [], water = [];
  const drivable = [];
  for (const r of map.roads) {
    const pts = pairs(r.pts);
    if (pts.length < 2 || !near(pts) || r.tunnel) continue;
    if (r.kind === 'water') { ribbon(pts, r.w, 0.04, water); continue; }
    if (r.kind === 'cycleway') { ribbon(pts, r.w, 0.085, cycle); continue; }
    if (!CAR.has(r.kind)) { ribbon(pts, r.w, 0.08, walk, -r.w / 2, r.w / 2, walkUV); continue; }
    const major = r.lanes >= 4 || r.kind === 'primary' || r.kind === 'secondary';
    if (r.kind !== 'service') {
      const pw = major ? 3.5 : 2;                                  // the pavements either side, and their granite kerbs
      ribbon(pts, 0, 0.075, walk, -r.w / 2 - pw, r.w / 2 + pw, walkUV);
      for (const s of [1, -1]) ribbon(pts, 0, 0.09, kerb, s > 0 ? r.w / 2 - 0.02 : -r.w / 2 - 0.22, s > 0 ? r.w / 2 + 0.22 : -r.w / 2 + 0.02);
    }
    ribbon(pts, r.w, 0.1, tar);
    drivable.push({ pts, w: r.w, lanes: r.lanes, oneway: !!r.oneway, kind: r.kind, name: r.name });
  }
  // ---- junctions: where three or more road arms meet at a shared OSM node. Each arm gets a zebra crossing just
  // outside the junction and a stop line before it on the inbound half; the big ones get a signal per approach
  const nodes = new Map();
  const nk = (p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`;
  for (const d of drivable) {
    if (d.kind === 'service') continue;
    d.pts.forEach((p, i) => {
      const k = nk(p);
      if (!nodes.has(k)) nodes.set(k, { p, arms: [] });
      const arm = (dir) => nodes.get(k).arms.push({ d, i, dir });
      if (i > 0) arm(-1);
      if (i < d.pts.length - 1) arm(1);
    });
  }
  // a point `dist` along the road from vertex i, walking in `dir`: position and the unit direction there
  const walkFrom = (pts, i, dir, dist) => {
    let j = i;
    while (j + dir >= 0 && j + dir < pts.length) {
      const a = pts[j], b = pts[j + dir], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (L > 1e-3 && dist <= L) { const tx = (b[0] - a[0]) / L, tz = (b[1] - a[1]) / L; return [a[0] + tx * dist, a[1] + tz * dist, tx, tz]; }
      dist -= L; j += dir;
    }
    return null;
  };
  const sigs = [], bollards = [], hedges = [];
  let crossings = 0;
  for (const node of nodes.values()) {
    const { p, arms } = node;
    if (arms.length < 3 || Math.abs(p[0]) > REACH || Math.abs(p[1]) > REACH) continue;
    const box = Math.max(...arms.map((a) => a.d.w)) / 2;                 // the junction's size: the widest crossing road
    node.box = box;
    const big = arms.filter((a) => a.d.w >= 9).length >= 3;
    let ref = null;
    for (const a of arms) {
      const { d } = a;
      if (d.w < 6) continue;
      const set = box + 1.5;                                              // the crossing's near edge
      const mid = walkFrom(d.pts, a.i, a.dir, set + 2), stop = walkFrom(d.pts, a.i, a.dir, set + 5.2);
      if (!mid || !stop) continue;
      const [cx, cz, tx, tz] = mid;                                       // t points away from the junction
      const half = d.w / 2;
      for (let o = -half + 0.7; o <= half - 0.7; o += 1.0) {              // bars along the road, 0.5 m wide, 4 m long
        ribbon([[cx - tx * 2, cz - tz * 2], [cx + tx * 2, cz + tz * 2]], 0, 0.125, white, o - 0.25, o + 0.25);
      }
      crossings++;
      // three bollards on the kerb at each end of the crossing, so cars keep off the ramp
      if (d.w >= 9) for (const side of [1, -1]) for (let b = -1; b <= 1; b++) {
        const o = side * (half + 0.45);
        bollards.push(cx + tz * o + tx * b * 1.4, cz - tx * o + tz * b * 1.4);
      }
      // the 상가 alleys: a row of bollards along both kerbs past the crossing, round the corner (as in road view)
      if (d.w < 12 && box < 6 && !/primary|secondary|trunk|link/.test(d.kind)) for (const side of [1, -1]) for (let b = 0; b < 6; b++) {
        const o = side * (half + 0.35), along = 2.6 + b * 1.5;
        bollards.push(cx + tz * o + tx * along, cz - tx * o + tz * along);
      }
      // traffic coming in travels -t; its right is (tz, -tx). A one-way road leading out has no stop line
      const outbound = d.oneway && a.dir === 1, inbound = d.oneway && a.dir === -1;
      if (outbound) continue;
      const [sx, sz] = stop, rx = tz, rz = -tx;
      const from = inbound ? -half + 0.3 : 0.25, to = half - 0.3;
      ribbon([[sx + rx * from, sz + rz * from], [sx + rx * to, sz + rz * to]], 0.45, 0.125, white);
      if (!big) continue;
      // the signal on the near right corner, its arm reaching over the lanes; approaches roughly parallel to the
      // first share its phase
      if (!ref) ref = [tx, tz];
      const axis = Math.abs(tx * ref[0] + tz * ref[1]) > 0.7 ? 0 : 1;
      const px = sx + rx * (half + 0.9) - tx * 0.5, pz = sz + rz * (half + 0.9) - tz * 0.5;
      sigs.push(px, 0.1, pz, Math.atan2(-tx, -tz), axis);
    }
  }

  // ---- hedges in the planting strip along the main roads, broken at the junctions (as on 동탄's boulevards)
  const junctionPts = [...nodes.values()].filter((n) => n.box);
  const nearJunction = (x, z) => junctionPts.some((n) => Math.abs(n.p[0] - x) < n.box + 12 && Math.abs(n.p[1] - z) < n.box + 12);
  // the nearest point on any road (at least minW wide): the road, the point, the direction there, how far
  const nearestRoad = (x, z, minW = 0) => {
    let best = null;
    for (const d of drivable) {
      if (d.w < minW) continue;
      for (let i = 0; i < d.pts.length - 1; i++) {
        const [ax, az] = d.pts[i], [bx, bz] = d.pts[i + 1], dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2)), px = ax + dx * t, pz = az + dz * t;
        const dist = Math.hypot(x - px, z - pz);
        if (!best || dist < best.dist) { const L = Math.sqrt(l2); best = { d, dist, px, pz, tx: dx / L, tz: dz / L }; }
      }
    }
    return best;
  };
  // ---- the crossings mapped between junctions (OSM highway=crossing): a zebra where each really is
  const furniture = (map.furniture ?? []).filter((f) => Math.abs(f.x) < REACH && Math.abs(f.z) < REACH);
  let midCrossings = 0;
  for (const f of furniture) {
    if (f.k !== 'crossing' || nearJunction(f.x, f.z)) continue;
    const r = nearestRoad(f.x, f.z, 6);
    if (!r || r.dist > r.d.w / 2 + 3) continue;
    const half = r.d.w / 2, { px, pz, tx, tz } = r;
    for (let o = -half + 0.7; o <= half - 0.7; o += 1.0) ribbon([[px - tx * 2, pz - tz * 2], [px + tx * 2, pz + tz * 2]], 0, 0.125, white, o - 0.25, o + 0.25);
    if (r.d.w >= 9) for (const side of [1, -1]) for (const b of [-1.4, 0, 1.4]) bollards.push(px + tz * side * (half + 0.45) + tx * b, pz - tx * side * (half + 0.45) + tz * b);
    midCrossings++;
  }
  for (const d of drivable) {
    if (d.w < 12 || d.kind === 'service') continue;
    for (let i = 0; i < d.pts.length - 1; i++) {
      const [x0, z0] = d.pts[i], [x1, z1] = d.pts[i + 1], L = Math.hypot(x1 - x0, z1 - z0);
      if (L < 8) continue;
      const tx = (x1 - x0) / L, tz = (z1 - z0) / L;
      for (let t = 4; t < L - 4; t += 7.5) {
        const mx = x0 + tx * t, mz = z0 + tz * t;
        if (Math.abs(mx) > REACH || Math.abs(mz) > REACH || nearJunction(mx, mz)) continue;
        for (const side of [1, -1]) {
          const o = side * (d.w / 2 + 1.05);
          hedges.push(mx - tz * o, mz + tx * o, Math.atan2(tx, tz));
        }
      }
    }
  }

  // paint after all the tarmac, so a side road's surface never covers a main road's lines
  // the lines stop at the stop lines: each road is cut where it passes a junction
  const lengths = (pts) => { const S = [0]; for (let i = 1; i < pts.length; i++) S.push(S[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])); return S; };
  const piece = (pts, S, s0, s1) => {
    const at = (sv) => { let i = 1; while (i < S.length - 1 && S[i] < sv) i++; const t = (sv - S[i - 1]) / Math.max(1e-6, S[i] - S[i - 1]); return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t]; };
    const out = [at(s0)];
    for (let i = 0; i < pts.length; i++) if (S[i] > s0 && S[i] < s1) out.push(pts[i]);
    out.push(at(s1));
    return out;
  };
  const painted = [];
  for (const d of drivable) {
    if (d.kind === 'service' || d.w < 6) continue;
    const S = lengths(d.pts), cuts = [];
    d.pts.forEach((pt, i) => { const n = nodes.get(nk(pt)); if (n?.box) cuts.push([S[i] - n.box - 6.9, S[i] + n.box + 6.9]); });
    let s0 = 0;
    for (const [a, b] of cuts.sort((u, v) => u[0] - v[0])) { if (a - s0 > 2) painted.push({ d, pts: piece(d.pts, S, s0, a) }); s0 = Math.max(s0, b); }
    if (S[S.length - 1] - s0 > 2) painted.push({ d, pts: piece(d.pts, S, s0, S[S.length - 1]) });
  }
  for (const { d, pts } of painted) {
    const half = d.w / 2;
    // edge lines: solid yellow (no stopping) along the kerbs of the narrow town streets, white on the boulevards
    const edge = d.w < 12 ? yellow : white;
    ribbon(pts, 0.15, 0.12, edge, half - 0.55, half - 0.4);
    ribbon(pts, 0.15, 0.12, edge, -half + 0.4, -half + 0.55);
    const lanes = Math.max(2, d.lanes || 2), lw = (d.w - 1.0) / lanes;
    if (!d.oneway) {
      ribbon(pts, 0.12, 0.12, yellow, -0.2, -0.08);           // the double yellow centre line
      ribbon(pts, 0.12, 0.12, yellow, 0.08, 0.2);
      for (let k = 1; k < lanes / 2; k++) for (const s of [1, -1]) dashes(pts, s * k * lw, 0.14, 3, 5, 0.12, white);
    } else for (let k = 1; k < lanes; k++) dashes(pts, -half + 0.5 + k * lw, 0.14, 3, 5, 0.12, white);
  }
  ground.push(tagged(walk, 0xb3aea4, SURF.PAVERS, walkUV), tagged(cycle, 0x9a4f42), tagged(kerb, 0xc9c8c2), tagged(tar, 0x4c4e51, SURF.TARMAC),
    tagged(white, 0xe6e6e2), tagged(yellow, 0xe0b02a), tagged(water, 0x3d6a7a));
  const groundMesh = new THREE.Mesh(mergeGeometries(ground.filter((g) => g.attributes.position.count)), groundMaterial(textures, aerial));
  groundMesh.receiveShadow = true;
  groundMesh.name = 'map-ground';
  scene.add(groundMesh);

  // ---- street trees, lamps and the parks' trees, from the city's own prop kit
  const CELL = 40, grid = new Map();
  const cellKey = (x, z) => `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;
  const index = (item, x0, z0, x1, z1) => {
    for (let cx = Math.floor(x0 / CELL); cx <= Math.floor(x1 / CELL); cx++) for (let cz = Math.floor(z0 / CELL); cz <= Math.floor(z1 / CELL); cz++) {
      const k = `${cx},${cz}`; if (!grid.has(k)) grid.set(k, []); grid.get(k).push(item);
    }
  };
  for (const r of roofs) {
    const xs = r.pts.map((p) => p[0]), zs = r.pts.map((p) => p[1]);
    index({ poly: r.pts }, Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs));
  }
  for (const d of drivable) for (let i = 0; i < d.pts.length - 1; i++) {
    const [a, b] = [d.pts[i], d.pts[i + 1]], m = d.w / 2 + 4;
    index({ seg: [a, b], half: d.w / 2 }, Math.min(a[0], b[0]) - m, Math.min(a[1], b[1]) - m, Math.max(a[0], b[0]) + m, Math.max(a[1], b[1]) + m);
  }
  const inPoly = (x, z, pts) => { let c = false; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const [xi, zi] = pts[i], [xj, zj] = pts[j]; if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c; } return c; };
  const segDist = (x, z, [a, b]) => { const dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz || 1; const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / l2)); return Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t); };
  /** free for a tree or a lamp: not in a building, and clear of every road's tarmac by `gap` */
  const free = (x, z, gap = 0.8) => {
    for (const it of grid.get(cellKey(x, z)) ?? []) {
      if (it.poly && inPoly(x, z, it.poly)) return false;
      if (it.seg && segDist(x, z, it.seg) < it.half + gap) return false;
    }
    return true;
  };
  const trees = [], woods = [], lamps = [];   // street trees drawn in detail, park trees as solid low-poly crowns
  for (const d of drivable) {
    if (d.kind === 'service' || d.w < 6.5) continue;
    const big = d.w >= 12, narrow = d.w < 9;      // narrow: the 상가 alleys, lined with slim ginkgos
    for (const side of [1, -1]) {
      let next = 4, nextLamp = 12;
      for (let i = 0, s0 = 0; i < d.pts.length - 1; i++) {
        const [x0, z0] = d.pts[i], [x1, z1] = d.pts[i + 1], len = Math.hypot(x1 - x0, z1 - z0);
        if (len < 0.01) continue;
        const dx = (x1 - x0) / len, dz = (z1 - z0) / len, nx = -dz * side, nz = dx * side;
        for (; next < s0 + len; next += big ? 8 : narrow ? 9 : 10) {
          const t = next - s0, off = d.w / 2 + (big ? 2.2 : narrow ? 1.1 : 1.6);
          const x = x0 + dx * t + nx * off, z = z0 + dz * t + nz * off;
          if (Math.abs(x) < REACH && Math.abs(z) < REACH && free(x, z, narrow ? 0.9 : 1.2)) trees.push(x, 0.1, z, narrow || rng.chance(0.75) ? 2 : 3, (big ? 0.72 : narrow ? 0.52 : 0.6) * (0.85 + rng.next() * 0.3), rng.int(0, 2));
        }
        for (; nextLamp < s0 + len; nextLamp += 32) {
          const t = nextLamp - s0, off = d.w / 2 + 0.7;
          const x = x0 + dx * t + nx * off, z = z0 + dz * t + nz * off;
          if (Math.abs(x) < REACH && Math.abs(z) < REACH && free(x, z, 0.3)) lamps.push(x, 0.1, z, Math.atan2(nz, -nx));   // arm (local +x) out over the road
        }
        s0 += len;
      }
    }
  }
  for (const a of map.areas) {
    if (a.kind !== 'park' && a.kind !== 'wood' && a.kind !== 'estate') continue;
    const pts = pairs(a.p);
    if (pts.length < 3 || !near(pts)) continue;
    const xs = pts.map((p) => p[0]), zs = pts.map((p) => p[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs);
    const per = a.kind === 'wood' ? 110 : a.kind === 'park' ? 260 : 700;      // m² per tree
    const n = Math.min(1500, Math.round(Math.abs(area2(pts)) / per));
    for (let k = 0, tries = 0; k < n && tries < n * 4; tries++) {
      const x = x0 + rng.next() * (x1 - x0), z = z0 + rng.next() * (z1 - z0);
      if (Math.abs(x) > REACH || Math.abs(z) > REACH || !inPoly(x, z, pts) || !free(x, z, 1.5)) continue;
      woods.push(x, 0.05, z, a.kind === 'wood' ? rng.pick([0, 2, 2, 3]) : rng.pick([2, 2, 3]), 0.6 + rng.next() * 0.5, rng.int(0, 2));
      k++;
    }
  }
  // ---- signs. The map's named places get their own sign on the wall nearest them (at their floor when the map
  // gives one); then, like the city's 상가, shop blocks fill up with generic ones: a band over the shopfronts, a
  // sign per upper floor (academies, clinics, PC rooms) and vertical panels up the corner
  const roadNear = (x, z, r) => (grid.get(cellKey(x, z)) ?? []).some((it) => it.seg && segDist(x, z, it.seg) < it.half + r);
  const sideOf = (w) => ({ nx: w.dz, nz: -w.dx });              // outward: right of a counter-clockwise wall
  const at = (w, s, out = 0.1) => { const { nx, nz } = sideOf(w); return [w.x0 + w.dx * s + nx * out, w.z0 + w.dz * s + nz * out]; };
  const yawOf = (w) => { const { nx, nz } = sideOf(w); return Math.atan2(nx, nz); };
  const named = [], kiosks = [], shopList = [];
  for (const poi of map.pois ?? []) {
    if (Math.abs(poi.x) > REACH || Math.abs(poi.z) > REACH) continue;
    let best = null;
    for (const w of walls) {
      if (w.L < 3) continue;
      const t = Math.max(1, Math.min(w.L - 1, (poi.x - w.x0) * w.dx + (poi.z - w.z0) * w.dz));
      const d = Math.hypot(w.x0 + w.dx * t - poi.x, w.z0 + w.dz * t - poi.z);
      const [fx, fz] = at(w, t, 6);
      const score = d + (roadNear(fx, fz, 20) ? 0 : 12) + (inPoly(poi.x, poi.z, w.poly) ? 0 : 6);
      if (d < 40 && (!best || score < best.score)) best = { w, t, score };
    }
    if (!best) continue;
    const { w } = best;
    const width = Math.min(w.L - 0.6, Math.max(2.6, [...poi.label].length * 0.62 + 1.2));
    const t = Math.max(width / 2 + 0.3, Math.min(w.L - width / 2 - 0.3, best.t));
    const lv = poi.level >= 2 ? Math.min(poi.level, Math.floor((w.h - 4.6) / w.floor) + 1) : 1;
    const y = lv >= 2 ? 4.6 + (lv - 2) * w.floor + w.floor * 0.5 : 3.95;
    const [x, z] = at(w, t, 0.14);
    shopList.push({ x, y, z, w: Math.max(width, 3.6), h: 1.0, yaw: yawOf(w), real: poi.label, cat: poi.cat, tier: lv >= 2 ? 'upper' : 'ground', floor: lv });
    if (lv < 2) w.taken.push([t - width / 2 - 0.5, t + width / 2 + 0.5]);
  }
  // the building's own name across the top of its main street front, as every 상가 has
  for (const t of titled) {
    let best = null;
    for (let i = t.from; i < t.to && i < walls.length; i++) {
      const w = walls[i];
      if (w.L < 6) continue;
      const [fx, fz] = at(w, w.L / 2, 7);
      const score = w.L + (roadNear(fx, fz, 25) ? 100 : 0);
      if (!best || score > best.score) best = { w, score };
    }
    if (!best) continue;
    const { w } = best;
    const apt = t.cat === '단지';
    const sh = apt ? Math.min(3.6, Math.max(2.2, t.top * 0.03)) : Math.min(3.2, Math.max(1.6, t.top * 0.05));
    const width = Math.min(w.L - (apt ? 4 : 1.5), [...t.name].length * sh * (apt ? 0.85 : 0.95) + sh);
    if (width < sh * 2) continue;
    const [x, z] = at(w, w.L / 2, 0.16);
    named.push({ x, y: t.top - sh / 2 - (apt ? 3.6 : 0.5), z, w: width, h: sh, yaw: yawOf(w), label: t.name, cat: t.cat });
  }

  const signs = [];
  for (const w of walls) {
    const shop = w.style === STYLE.SHOP, office = w.style === STYLE.OFFICE || w.style === STYLE.GLASS || w.style === STYLE.HOTEL;
    const lowHouse = w.style === STYLE.VILLA || w.style === STYLE.HOUSE;
    if (!(shop || office || lowHouse) || w.L < 5) continue;
    const [fx, fz] = at(w, w.L / 2, 7);
    if (!roadNear(fx, fz, 22)) continue;                       // only walls that face a street
    const density = shop ? 1 : office ? 0.4 : 0.55;
    const yaw = yawOf(w);
    // claw machines and drink vending machines lined up outside the shops (road view: nearly every 상가 corner)
    if (shop && w.L > 6 && rng.chance(0.35)) {
      const n = rng.int(2, 5), s0 = 1 + rng.next() * Math.max(0, w.L - n * 0.95 - 2);
      const kind = rng.chance(0.6) ? 0 : 1;
      for (let k = 0; k < n; k++) { const [x, z] = at(w, s0 + (k + 0.5) * 0.95, 0.55); kiosks.push(x, z, yaw, kind, rng.int(0, 3)); }
    }
    const slots = Math.floor(w.L / 6);
    for (let k = 0; k < slots; k++) {
      const s0 = (k + 0.5) * (w.L / slots);
      if (!rng.chance(0.75 * density) || w.taken.some(([a, b]) => s0 > a - 2 && s0 < b + 2)) continue;
      const [x, z] = at(w, s0);
      shopList.push({ x, y: 3.95, z, w: Math.min(rng.pick([3.6, 4.2, 5]), w.L / slots - 0.4), h: 0.95, yaw, tier: 'ground', wall: w });
      // an X-banner stand out on the pavement for some of them (as road view shows by most shop doors)
      if (shop && rng.chance(0.3)) { const [bx, bz] = at(w, s0 + (rng.chance(0.5) ? 1 : -1) * 1.2, 1.4); shopList.push({ x: bx, y: 1.2, z: bz, w: 0.6, h: 1.8, yaw: yaw + (rng.next() - 0.5) * 0.5, vertical: true, floor: 0 }); }
    }
    if (shop && w.L > 7) {
      const floors = Math.min(10, Math.floor((w.h - 4.6 - 1.6) / w.floor));
      // every floor's spandrel carries a row of long signs side by side, one per tenant, as on the real blocks
      for (let f = 0; f < floors; f++) {
        if (!rng.chance(0.9)) continue;
        const n = Math.max(1, Math.round(w.L / (6 + rng.next() * 4)));
        for (let k = 0; k < n; k++) {
          if (n > 1 && !rng.chance(0.85)) continue;
          const sw = w.L / n - 0.35 - rng.next() * 0.6;
          const [x, z] = at(w, (k + 0.5) * (w.L / n));
          shopList.push({ x, y: 4.6 + f * w.floor + w.floor * 0.17, z, w: sw, h: Math.min(1.05, w.floor * 0.3), yaw, tier: 'upper', floor: f + 2, wall: w });
        }
      }
    }
    if ((shop || office) && w.h > 13 && w.L > 6 && rng.chance(0.55 * density)) {
      const count = rng.int(1, 3), side = rng.chance(0.5) ? 1 : -1;
      for (let k = 0; k < count; k++) {
        const L = Math.min(w.h - 8, 3.5 + rng.next() * 4.5);
        const [x, z] = at(w, w.L / 2 + side * (w.L / 2 - 1.1 - k * 1.45));
        shopList.push({ x, y: 5.6 + L / 2 + rng.next() * 2, z, w: 1.2, h: L, yaw, vertical: true, floor: rng.int(2, 6), wall: w });
      }
    }
  }
  // ---- bus shelters where OSM has the stops: at the kerb of the nearest road, the stop's name on the roof
  const shelters = [];
  for (const f of furniture) {
    if (f.k !== 'bus' || shelters.some((s) => Math.hypot(s.sx - f.x, s.sz - f.z) < 18)) continue;
    const r = nearestRoad(f.x, f.z, 6);
    if (!r || r.dist > r.d.w / 2 + 12) continue;
    // the stop's side of the road (a stop mapped on the centre line goes on the right of the road's direction)
    const cross = (f.x - r.px) * -r.tz + (f.z - r.pz) * r.tx;
    const side = Math.abs(cross) > 0.5 ? Math.sign(cross) : 1;
    const nx = -r.tz * side, nz = r.tx * side, off = r.d.w / 2 + (r.d.w >= 12 ? 2.6 : 1.7);
    const x = r.px + nx * off, z = r.pz + nz * off;
    shelters.push({ sx: f.x, sz: f.z, x, z, yaw: Math.atan2(-nx, -nz), name: f.name });
    if (f.name) {
      const label = f.name.replace(/\(.*?\)/g, '').trim();
      named.push({ x: x - nx * 1.08, y: 2.78, z: z - nz * 1.08, w: Math.min(5.6, Math.max(2.4, [...label].length * 0.34 + 1)), h: 0.42, yaw: Math.atan2(-nx, -nz), label, cat: '정류장' });
    }
  }
  if (named.length) scene.add(namedSigns(named, atmosphere));
  // ---- the real shops (상가정보), each onto a sign of the building it is in, on its own floor; nearest the plaza first
  let realShops = 0;
  if (map.shops?.length) {
    const byPoly = new Map();
    for (const e of shopList) if (e.wall && !e.real) { if (!byPoly.has(e.wall.poly)) byPoly.set(e.wall.poly, []); byPoly.get(e.wall.poly).push(e); }
    const boxes = [...byPoly.keys()].map((poly) => { const xs = poly.map((p) => p[0]), zs = poly.map((p) => p[1]); return { poly, x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) }; });
    const list = map.shops.filter((sh) => sh.floor >= 0 && Math.abs(sh.x) < REACH && Math.abs(sh.z) < REACH).sort((a, b) => Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z));
    for (const sh of list) {
      const b = boxes.find((q) => sh.x > q.x0 - 2 && sh.x < q.x1 + 2 && sh.z > q.z0 - 2 && sh.z < q.z1 + 2 && inPoly(sh.x, sh.z, q.poly));
      if (!b) continue;
      const slots = byPoly.get(b.poly).filter((e) => !e.real);
      // a shop whose floor the register leaves out takes the street front if free, else any floor's sign
      const e = sh.floor === 0 ? slots.find((q) => q.tier === 'ground') ?? slots.find((q) => !q.vertical)
        : sh.floor === 1 ? slots.find((q) => q.tier === 'ground')
        : slots.find((q) => !q.vertical && q.tier === 'upper' && q.floor === sh.floor) ?? slots.find((q) => q.vertical && q.floor === sh.floor) ?? slots.find((q) => q.vertical);
      if (!e) continue;
      e.real = sh.name; e.cat = sh.cat;
      if (e.vertical) e.floor = sh.floor;
      realShops++;
    }
  }
  const shopMesh = shopList.length ? shopSigns(shopList, atmosphere) : null;
  if (shopMesh) scene.add(shopMesh);
  if (shelters.length) {
    const part = (w, h, d, x, y, z, hex) => tagged(new THREE.BoxGeometry(w, h, d).translate(x, y + h / 2, z).toNonIndexed().attributes.position.array, hex);
    // local +z faces the road: a glass back wall, two glass ends, posts, a roof with its name fascia, a bench and
    // the arrival screen (BIS) hung under the roof
    const geo = mergeGeometries([
      part(5.6, 0.12, 1.9, 0, 0, 0, 0x8d8a84),                   // pad
      part(0.1, 2.5, 0.1, -2.7, 0, -0.75, 0x3a3e44), part(0.1, 2.5, 0.1, 2.7, 0, -0.75, 0x3a3e44),
      part(0.1, 2.5, 0.1, -2.7, 0, 0.6, 0x3a3e44), part(0.1, 2.5, 0.1, 2.7, 0, 0.6, 0x3a3e44),
      part(5.3, 2.05, 0.04, 0, 0.3, -0.78, 0xb9d3dc),            // back glass
      part(0.04, 2.05, 1.1, -2.7, 0.3, -0.2, 0xb9d3dc), part(0.04, 2.05, 1.1, 2.7, 0.3, -0.2, 0xb9d3dc),
      part(5.9, 0.16, 2.1, 0, 2.5, -0.05, 0x2f3338),             // roof
      part(5.9, 0.46, 0.06, 0, 2.55, 1.03, 0x14325c),            // fascia (the name goes on it)
      part(3.2, 0.08, 0.45, 0, 0.45, -0.5, 0x9c7650), part(0.08, 0.45, 0.4, -1.5, 0, -0.5, 0x3a3e44), part(0.08, 0.45, 0.4, 1.5, 0, -0.5, 0x3a3e44),
      part(1.1, 0.34, 0.12, 1.6, 2.05, 0.2, 0x111316), part(0.95, 0.24, 0.02, 1.6, 2.1, 0.27, 0xe8a31f),   // BIS screen
      part(0.12, 3.1, 0.12, -3.3, 0, 0.9, 0x5c6168), part(0.7, 0.7, 0.04, -3.3, 2.5, 0.9, 0x1f5fb0),       // stop flag
    ]);
    const mat = vcol(0.35);
    const col = attribute('color', 'vec3');
    mat.emissiveNode = col.mul(step(0.5, col.r).mul(step(col.b, 0.3))).mul(atmosphere.uniforms.lamps.mul(2.5).add(0.25));   // the BIS screen
    const im = new THREE.InstancedMesh(geo, mat, shelters.length);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), one = new THREE.Vector3(1, 1, 1);
    shelters.forEach((s, i) => { q.setFromAxisAngle(up, s.yaw); m.compose(new THREE.Vector3(s.x, 0.1, s.z), q, one); im.setMatrixAt(i, m); });
    im.castShadow = im.receiveShadow = true; im.name = 'map-bus-shelters';
    scene.add(im);
    for (const s of shelters) fixed(RAPIER.ColliderDesc.cuboid(2.8, 1.3, 0.1).setTranslation(s.x + Math.sin(s.yaw) * -0.78, 1.4, s.z + Math.cos(s.yaw) * -0.78).setRotation({ x: 0, y: Math.sin(s.yaw / 2), z: 0, w: Math.cos(s.yaw / 2) }), s.x, s.z);
  }

  // bollards (dark steel, a reflective band) and box hedges, instanced
  {
    const bolGeo = mergeGeometries([
      tagged(new THREE.CylinderGeometry(0.09, 0.1, 0.62, 7).translate(0, 0.31, 0).toNonIndexed().attributes.position.array, 0x2c2e30),
      tagged(new THREE.CylinderGeometry(0.103, 0.103, 0.09, 7, 1, true).translate(0, 0.5, 0).toNonIndexed().attributes.position.array, 0xd9d6c8),
      tagged(new THREE.SphereGeometry(0.09, 7, 2, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, 0.62, 0).toNonIndexed().attributes.position.array, 0x2c2e30),
    ]);
    // none on a carriageway: where another road crosses close by, the kerb line runs out into it
    const kept = [];
    for (let i = 0; i < bollards.length; i += 2) if (!roadNear(bollards[i], bollards[i + 1], 0.1)) kept.push(bollards[i], bollards[i + 1]);
    bollards.length = 0; bollards.push(...kept);
    const bol = new THREE.InstancedMesh(bolGeo, vcol(0.5), bollards.length / 2);
    const m = new THREE.Matrix4();
    for (let i = 0; i < bollards.length; i += 2) { m.makeTranslation(bollards[i], 0.08, bollards[i + 1]); bol.setMatrixAt(i / 2, m); }
    bol.castShadow = false; bol.name = 'map-bollards';
    const hedgeMat = new THREE.MeshStandardNodeMaterial({ roughness: 0.95 });
    const leaf = texture(textures.noise, positionWorld.xz.mul(0.9).add(positionWorld.y.mul(0.7)));
    hedgeMat.colorNode = mix(vec3(0.07, 0.15, 0.05), vec3(0.16, 0.27, 0.09), leaf.r).mul(mix(float(0.7), float(1.1), leaf.g));
    const hedge = new THREE.InstancedMesh(new THREE.BoxGeometry(0.75, 0.75, 6, 1, 1, 6).translate(0, 0.45, 0), hedgeMat, hedges.length / 3);
    const q2 = new THREE.Quaternion(), up2 = new THREE.Vector3(0, 1, 0);
    for (let i = 0; i < hedges.length; i += 3) {
      q2.setFromAxisAngle(up2, hedges[i + 2]);
      m.compose(new THREE.Vector3(hedges[i], 0, hedges[i + 1]), q2, new THREE.Vector3(1, 0.9 + ((i * 7) % 5) * 0.06, 1));
      hedge.setMatrixAt(i / 3, m);
    }
    hedge.castShadow = hedge.receiveShadow = true; hedge.name = 'map-hedges';
    scene.add(bol, hedge);
  }
  // the kiosks: a claw machine (a coloured cabinet, a lit glass box of prizes, a header) or a drink machine
  {
    const box = (w, h, d, y, hex) => tagged(new THREE.BoxGeometry(w, h, d).translate(0, y + h / 2, 0).toNonIndexed().attributes.position.array, hex);
    const CAB = [0xd2366a, 0x2f6fd0, 0xe0a11a, 0x7a3fc4];
    const geos = [];
    for (const c of CAB) geos.push(mergeGeometries([box(0.88, 0.78, 0.82, 0, c), box(0.84, 0.86, 0.78, 0.78, 0xd8eef6), box(0.8, 0.12, 0.7, 0.95, 0xf3a6c4), box(0.88, 0.24, 0.82, 1.64, c)]));
    for (const c of [0xe9ecef, 0x1d58a8, 0xc8202b, 0xe9ecef]) geos.push(mergeGeometries([box(0.9, 1.82, 0.72, 0, c), box(0.76, 0.9, 0.02, 0.62, 0xd8eef6).translate(0, 0, 0.36), box(0.6, 0.22, 0.02, 0.2, 0x202326).translate(0, 0, 0.36)]));
    const mat = vcol(0.45);
    const glow = attribute('color', 'vec3');
    mat.emissiveNode = glow.mul(step(0.8, glow.b).mul(step(0.75, glow.g))).mul(atmosphere.uniforms.lamps.mul(1.6));
    const groups = new Map();
    for (let i = 0; i < kiosks.length; i += 5) { const g = kiosks[i + 3] * 4 + kiosks[i + 4]; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(i); }
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), one = new THREE.Vector3(1, 1, 1);
    for (const [g, list] of groups) {
      const im = new THREE.InstancedMesh(geos[g], mat, list.length);
      list.forEach((i, k) => { q.setFromAxisAngle(up, kiosks[i + 2]); m.compose(new THREE.Vector3(kiosks[i], 0.1, kiosks[i + 1]), q, one); im.setMatrixAt(k, m); });
      im.castShadow = true; im.name = 'map-kiosks';
      scene.add(im);
    }
  }

  const E = new Float32Array(0);
  const kit = (t, l, tier, sg = [], sig = [], pl = []) => propKit.build({ palms: E, trees: new Float32Array(t), rocks: E, roofs: E, pools: E, props: new Float32Array(pl), lamps: new Float32Array(l), signals: new Float32Array(sig), poles: E, wires: null, screens: E, signs: new Float32Array(sg), clutter: E }, tier);
  // ---- rooftop plant: AC condensers and water tanks on the flat roofs, lift motor rooms on the apartment towers
  const plant = [];
  for (const r of roofs) {
    if (r.kind === 'roof' || r.kind === 'carport' || r.style === STYLE.HOUSE) continue;
    const pts = r.pts;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const [x, z] of pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
    if (Math.abs(x0 + x1) / 2 > REACH || Math.abs(z0 + z1) / 2 > REACH) continue;
    const fits = (x, z, hw, hd) => [[-1, -1], [1, -1], [1, 1], [-1, 1], [0, 0]].every(([a, b]) => inPoly(x + a * (hw + 0.6), z + b * (hd + 0.6), pts));
    const drop = (kind, sx, sy, sz, tries = 12) => {
      for (let t = 0; t < tries; t++) {
        const x = x0 + rng.next() * (x1 - x0), z = z0 + rng.next() * (z1 - z0);
        if (fits(x, z, sx / 2, sz / 2)) { plant.push(kind, x, r.y, z, sx, sy, sz); return true; }
      }
      return false;
    };
    const area = Math.abs(area2(pts)) / 2;
    if (r.style === STYLE.APT && r.y > 25) {                  // a lift motor room or two, and the water tank
      const n = area > 500 ? 2 : 1;
      for (let k = 0; k < n; k++) drop(0, 4, 3, 5, 20);
      if (rng.chance(0.5)) drop(1, 2.4, 3.2, 2.4);
      continue;
    }
    const units = Math.min(14, Math.floor(area / 60));
    for (let k = 0; k < units; k++) drop(0, 0.9 + rng.next() * 0.5, 0.75 + rng.next() * 0.4, 0.5 + rng.next() * 0.3, 6);
    if (area > 300 && rng.chance(0.6)) drop(5, 3 + rng.next() * 3, 2.6, 2.5 + rng.next() * 2);   // a stair head
    if (area > 150 && rng.chance(0.35)) drop(1, 1.8, 2.2, 1.8);
  }

  // in 250 m tiles, so what is off screen is culled and what is far draws light: near tiles get the detailed
  // trees, lamps and signs, far ones solid trees only
  const TILE = 250, tiles = new Map();
  const bucket = (arr, stride, field) => {
    for (let i = 0; i < arr.length; i += stride) {
      const k = `${Math.floor(arr[i] / TILE)},${Math.floor(arr[i + 2] / TILE)}`;
      if (!tiles.has(k)) tiles.set(k, { cx: (Math.floor(arr[i] / TILE) + 0.5) * TILE, cz: (Math.floor(arr[i + 2] / TILE) + 0.5) * TILE, trees: [], woods: [], lamps: [], signs: [], sigs: [], plant: [] });
      const t = tiles.get(k)[field];
      for (let j = 0; j < stride; j++) t.push(arr[i + j]);
    }
  };
  bucket(trees, 6, 'trees'); bucket(woods, 6, 'woods'); bucket(lamps, 4, 'lamps'); bucket(signs, 8, 'signs'); bucket(sigs, 5, 'sigs');
  // plant records start with their kind: bucket them by x and z at offsets 1 and 3
  for (let i = 0; i < plant.length; i += 7) {
    const k = `${Math.floor(plant[i + 1] / TILE)},${Math.floor(plant[i + 3] / TILE)}`;
    if (!tiles.has(k)) tiles.set(k, { cx: (Math.floor(plant[i + 1] / TILE) + 0.5) * TILE, cz: (Math.floor(plant[i + 3] / TILE) + 0.5) * TILE, trees: [], woods: [], lamps: [], signs: [], sigs: [], plant: [] });
    tiles.get(k).plant.push(...plant.slice(i, i + 7));
  }
  for (const t of tiles.values()) {
    t.near = kit(t.trees, t.lamps, 1, t.signs, t.sigs, t.plant);
    // far trees are small on screen: one variant per species, so a tile draws a third as many meshes
    const one = (arr) => arr.map((v, i) => (i % 6 === 5 ? 0 : v));
    t.near.add(kit(one(t.woods), [], 2));
    t.far = kit(one([...t.trees, ...t.woods]), [], 2);
    t.near.name = t.far.name = 'map-tile';
    scene.add(t.near, t.far);
  }
  for (const t of [trees, woods]) for (let i = 0; i < t.length; i += 6) fixed(RAPIER.ColliderDesc.cylinder(2.5, 0.3).setTranslation(t[i], 2.5, t[i + 2]), t[i], t[i + 2]);
  for (let i = 0; i < sigs.length; i += 5) fixed(RAPIER.ColliderDesc.cylinder(3, 0.15).setTranslation(sigs[i], 3, sigs[i + 2]), sigs[i], sigs[i + 2]);
  for (let i = 0; i < lamps.length; i += 4) fixed(RAPIER.ColliderDesc.cylinder(2, 0.14).setTranslation(lamps[i], 2, lamps[i + 2]), lamps[i], lamps[i + 2]);

  // ---- parked cars: along the kerb of the side streets, and in rows in the car parks
  const parked = [];
  for (const d of drivable) {
    if (!['residential', 'unclassified', 'living_street', 'tertiary'].includes(d.kind) || d.w > 15) continue;
    let total = 0;
    const len = d.pts.slice(1).reduce((a, p, i) => a + Math.hypot(p[0] - d.pts[i][0], p[1] - d.pts[i][1]), 0);
    for (let i = 0; i < d.pts.length - 1; i++) {
      const [x0, z0] = d.pts[i], [x1, z1] = d.pts[i + 1], L = Math.hypot(x1 - x0, z1 - z0);
      if (L < 0.01) continue;
      const dx = (x1 - x0) / L, dz = (z1 - z0) / L;
      for (let t = 3; t < L - 3; t += 6.2) {
        const s0 = total + t;
        const busy = /상가/.test(d.name || '');                               // the shop streets are parked solid
        if (s0 < 14 || s0 > len - 14 || !rng.chance(busy ? 0.8 : 0.3)) continue;   // clear of the junctions at the ends
        const side = busy ? (Math.floor(t / 6.2) % 2 ? 1 : -1) * (rng.chance(0.85) ? 1 : -1) : rng.chance(0.5) ? 1 : -1, off = d.w / 2 - 1.15;
        const x = x0 + dx * t - dz * off * side, z = z0 + dz * t + dx * off * side;
        if (Math.abs(x) > REACH || Math.abs(z) > REACH) continue;
        const { model, color } = pickCar(rng, 'parked');
        parked.push(x, 0.1, z, Math.atan2(dx, dz) + (side > 0 ? 0 : Math.PI), model, color);
      }
      total += L;
    }
  }
  for (const a of map.areas) {
    if (a.kind !== 'parking') continue;
    const pts = pairs(a.p);
    if (pts.length < 3 || !near(pts)) continue;
    // rows along the lot's longest side: stalls 2.5 m wide, 5 m deep, back to back across 6 m aisles
    let ex = 1, ez = 0, best = 0;
    for (let i = 0; i < pts.length; i++) { const [x0, z0] = pts[i], [x1, z1] = pts[(i + 1) % pts.length], L = Math.hypot(x1 - x0, z1 - z0); if (L > best) { best = L; ex = (x1 - x0) / L; ez = (z1 - z0) / L; } }
    const us = pts.map(([x, z]) => x * ex + z * ez), vs = pts.map(([x, z]) => -x * ez + z * ex);
    let n = 0;
    for (let v = Math.min(...vs) + 2.8; v < Math.max(...vs) - 2.5 && n < 50; v += 16.4) {       // back-to-back rows, then a 6 m aisle
      for (const [rv, face] of [[v, 1], [v + 5.2, -1]]) {
        for (let u = Math.min(...us) + 1.6; u < Math.max(...us) - 1.6; u += 2.5) {
          const x = u * ex - rv * ez, z = u * ez + rv * ex;
          if (!inPoly(x, z, pts) || !inPoly(x + face * ez * 2.6, z - face * ex * 2.6, pts) || !free(x, z, 0.5) || !rng.chance(0.5) || n >= 50) continue;
          const { model, color } = pickCar(rng, 'parked');
          parked.push(x, 0.1, z, Math.atan2(face * -ez, face * ex), model, color);   // nose into the stall
          n++;
        }
      }
    }
  }

  /** Swap each tile's detail by its distance from the player. */
  const update = (focus) => {
    for (const t of tiles.values()) {
      const near = Math.hypot(t.cx - focus.x, t.cz - focus.z) < 340;
      t.near.visible = near; t.far.visible = !near;
    }
  };
  return { aerial, update, colliders, tiles: tiles.size, parked, drivable, strips: strips.length, roofs: roofs.length, signs: signs.length / 8, named: named.length, shopSigns: shopList.length, realShops, signDesigns: shopMesh?.userData, bollards: bollards.length / 2, hedges: hedges.length / 3, kiosks: kiosks.length / 5, shelters: shelters.length, midCrossings, nearestRoad, crossings, signals: sigs.length / 5, plant: plant.length / 7, trees: trees.length / 6, woods: woods.length / 6, lamps: lamps.length / 4 };
}

// the named places' signs: their own names (or what a chain is), coloured by trade, drawn into one atlas
const TRADE = {
  음식점: ['#c62828', '#ffffff'], 패스트푸드: ['#e65100', '#ffffff'], 카페: ['#4e342e', '#fff3e0'], 베이커리: ['#fff3c4', '#5d4037'],
  편의점: ['#1565c0', '#ffffff'], 마트: ['#2e7d32', '#ffffff'], 은행: ['#0d47a1', '#ffffff'], 치과: ['#ffffff', '#00897b'],
  의원: ['#ffffff', '#2e7d32'], 병원: ['#ffffff', '#2e7d32'], 동물병원: ['#ffffff', '#6a1b9a'], 학교: ['#ffffff', '#1a237e'],
  건물: ['#f4f4f0', '#16306b'], 정류장: ['#14325c', '#ffffff'], 공공: ['#1f5f3a', '#ffffff'], 단지: [null, '#24427a'],
  유치원: ['#ffd54f', '#4e342e'], 학원: ['#1a237e', '#ffeb3b'], 영화관: ['#b71c1c', '#ffffff'], 사우나: ['#00838f', '#ffffff'],
};
/** A registered building name as its rooftop sign shows it, or null for names that are only labels ('A동', '(주)…'). */
function signName(n) {
  n = n.replace(/\(.*?\)/g, '').replace(/^주식회사\s*/, '').trim();
  if (!n || /^[A-Za-z0-9가-힣]{0,2}동$/.test(n) || /^제?\d+/.test(n) || /(창고|주택|아파트|부속|관리동|경비실|기계실)$/.test(n)) return null;
  return [...n].length > 11 ? null : n;
}
/** An apartment complex's name as it is lettered on its towers ('동탄 센트럴 포레스트'), or null. */
function complexName(n) {
  n = n.replace(/\(.*?\)/g, '').replace(/\s*제?\d+\s*동$/, '').replace(/아파트$/, '').trim();
  if (!n || /^[A-Za-z0-9가-힣]{0,2}동$/.test(n)) return null;
  return [...n].length > 14 ? null : n;
}
const FONT = "'Apple SD Gothic Neo', 'Noto Sans KR', 'Malgun Gothic', 'Nanum Gothic', sans-serif";
function namedSigns(list, atmosphere) {
  // one atlas cell per distinct sign (an apartment complex's name repeats on every tower), 512 × 128 each, laid out
  // roughly square: a GPU texture side stops at 8192, so 16 × 64 cells at most
  const cellOf = new Map(), cells = [];
  for (const s of list) {
    const k = `${s.label}|${s.cat}|${Math.round((s.w / s.h) * 4)}`;
    if (!cellOf.has(k) && cells.length < 1024) { cellOf.set(k, cells.length); cells.push(s); }
    s.cell = cellOf.get(k);
  }
  const shown = list.filter((s) => s.cell !== undefined);
  const CW = 512, CH = 128, cols = Math.min(16, Math.max(4, Math.ceil(Math.sqrt(cells.length / 4)))), rows = Math.ceil(cells.length / cols);
  const c = document.createElement('canvas');
  c.width = cols * CW; c.height = rows * CH;
  const x = c.getContext('2d');
  cells.forEach((s, i) => {
    const ox = (i % cols) * CW, oy = Math.floor(i / cols) * CH;
    const [bg, fg] = TRADE[s.cat] ?? (/의원|한의원|치과|병원|센터/.test(s.label) ? ['#ffffff', '#2e7d32'] : ['#263238', '#ffffff']);
    if (bg) {                                  // a panel; an apartment's name is bare letters on the wall
      x.fillStyle = bg; x.fillRect(ox, oy, CW, CH);
      x.strokeStyle = 'rgba(0,0,0,0.3)'; x.lineWidth = 6; x.strokeRect(ox + 3, oy + 3, CW - 6, CH - 6);
    }
    x.fillStyle = fg; x.textAlign = 'center'; x.textBaseline = 'middle';
    // the cell is stretched onto the panel: squeeze the letters by the inverse so they keep their proportions
    const sx = (CW / CH) / (s.w / s.h);
    let size = bg ? 84 : 100;
    x.font = `800 ${size}px ${FONT}`;
    const m = x.measureText(s.label).width;
    if (m * sx > CW * 0.9) { size *= (CW * 0.9) / (m * sx); x.font = `800 ${size}px ${FONT}`; }
    x.save(); x.translate(ox + CW / 2, oy + CH / 2 + 4); x.scale(sx, 1);
    x.fillText(s.label, 0, 0); x.restore();
  });
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  const geos = shown.map((s) => {
    const g = new THREE.PlaneGeometry(s.w, s.h), i = s.cell;
    const u0 = (i % cols) / cols, v1 = 1 - Math.floor(i / cols) / rows, du = 1 / cols, dv = 1 / rows;
    const uvA = g.attributes.uv;
    for (let k = 0; k < uvA.count; k++) uvA.setXY(k, u0 + uvA.getX(k) * du, v1 - dv + uvA.getY(k) * dv);
    g.rotateY(s.yaw).translate(s.x, s.y, s.z);
    return g;
  });
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.45, metalness: 0 });
  const t = texture(tex, uv()), col = t.rgb;
  m.colorNode = col;
  m.opacityNode = t.a;
  m.alphaTest = 0.5;
  m.emissiveNode = col.mul(atmosphere.uniforms.lamps.mul(2.0).add(0.08));
  const mesh = new THREE.Mesh(mergeGeometries(geos), m);
  mesh.name = 'map-named-signs';
  mesh.userData.release = () => { c.width = c.height = 1; };      // the page's copy, once it is on the GPU
  return mesh;
}

// ------------------------------------------------------------------------------------------------ shop signs
// Korean 상가 signs, as road view shows them: a full shop name (not just "꽃집"), a sub-line, the floor on the upper
// storeys, in a few real constructions: a flat colour panel, a white panel with a logo mark, an LED panel on black,
// a gradient panel and channel letters straight on the wall. The names are made up (no real chains); the map's real
// shops keep their own names and get the same treatment.
const SHOPS = {
  // category: [colours (panel, ink), name parts, sub-lines]; {p} is a prefix from PRE
  ground: [
    ['갈비', ['#7f1d1d', '#fff3d6'], ['{p}갈비', '{p}숯불갈비', '{p}왕갈비'], ['국내산 돼지갈비 · 단체석 완비', '점심특선 갈비탕']],
    ['고기', ['#9a1b1b', '#ffffff'], ['{p}삼겹살', '{p}화로구이', '{p}정육식당'], ['숙성 한돈 전문', '포장 환영']],
    ['국밥', ['#f1e4c3', '#5a2d0c'], ['{p}순대국', '{p}돼지국밥', '{p}해장국'], ['24시간 영업', '가마솥 사골육수']],
    ['면', ['#fff8e7', '#b4441a'], ['{p}칼국수', '{p}손칼국수', '{p}냉면'], ['직접 뽑는 생면', '바지락칼국수 · 만두']],
    ['족발', ['#2b1a12', '#ffd27a'], ['{p}족발보쌈', '{p}왕족발'], ['배달 · 포장 전문', '마늘족발 · 냉채족발']],
    ['치킨', ['#f2a516', '#3b1d00'], ['{p}치킨', '{p}옛날통닭', '{p}치킨&호프'], ['배달 가능', '생맥주 · 치킨']],
    ['호프', ['#14213d', '#fca311'], ['{p}호프', '{p}생맥주', '{p}포차'], ['안주 전문 · 생맥주', '늦게까지 영업']],
    ['분식', ['#e94e77', '#ffffff'], ['{p}분식', '{p}김밥', '{p}떡볶이'], ['김밥 · 라면 · 떡볶이', '포장 환영']],
    ['일식', ['#f7f3ea', '#1b3a5c'], ['{p}초밥', '{p}스시', '{p}돈까스'], ['런치 세트', '숙성 연어 · 모듬초밥']],
    ['중식', ['#b71c1c', '#ffe082'], ['{p}반점', '{p}짬뽕', '{p}마라탕'], ['짜장 · 짬뽕 · 탕수육', '배달 가능']],
    ['카페', ['#3e2723', '#f5e6c8'], ['CAFE {e}', '{e} COFFEE', '카페 {k}'], ['SPECIALTY COFFEE', 'DESSERT & COFFEE']],
    ['베이커리', ['#fff6e0', '#6d3b12'], ['{k} 베이커리', '{e} BAKERY', '{p}빵집'], ['매일 아침 굽는 빵', '케이크 주문 제작']],
    ['약국', ['#ffffff', '#1b7a3c'], ['{p}약국', '{p}온약국'], ['처방전 조제 · 건강기능식품', '휴일지킴이 약국']],
    ['안경', ['#0d3b66', '#ffffff'], ['{p}안경', '{p}안경원'], ['누진다초점 · 콘택트렌즈', '시력검사 무료']],
    ['부동산', ['#ffffff', '#123c69'], ['{p}공인중개사사무소', '{p}부동산'], ['아파트 · 상가 · 오피스텔', '매매 · 전세 · 월세']],
    ['꽃집', ['#fdf0f5', '#b0306a'], ['{k} 플라워', '{p}꽃집', 'FLOWER {e}'], ['꽃다발 · 화분 · 개업화환', '당일 배송']],
    ['휴대폰', ['#1e40af', '#ffffff'], ['{p}모바일', '{p}폰플러스'], ['최신폰 · 번호이동', '요금제 상담']],
    ['세탁', ['#e0f2fe', '#075985'], ['{p}세탁소', '{k} 크리닝'], ['수선 · 드라이 · 운동화', '당일 세탁']],
    ['반찬', ['#f0fdf4', '#166534'], ['{p}반찬가게', '{p}손맛반찬'], ['매일 만드는 반찬', '국 · 찌개 · 김치']],
    ['정육', ['#7f1d1d', '#ffffff'], ['{p}정육점', '{p}한우마을'], ['1등급 한우 · 한돈', '도매가 직판']],
    ['마트', ['#065f46', '#fef08a'], ['{p}마트', '{p}할인마트'], ['신선 야채 · 과일', '배달 서비스']],
    ['미용', ['#111827', '#f9fafb'], ['HAIR {e}', '{k} 헤어', '{p}미용실'], ['커트 · 펌 · 염색', '예약 우선']],
  ],
  upper: [
    ['학원', ['#1a237e', '#ffeb3b'], ['{p}수학학원', '생각하는{s}수학', '{p}영어학원', '{p}국어논술'], ['초 · 중 · 고 내신 전문', '1:1 맞춤 관리']],
    ['예체능', ['#ffffff', '#c2185b'], ['{p}피아노', '{p}미술학원', '{p}태권도', '{p}발레'], ['유아 · 초등부 모집', '차량 운행']],
    ['내과', ['#ffffff', '#1565c0'], ['{p}내과의원', '{p}가정의학과'], ['내과 · 건강검진 · 내시경', '진료 09:00 ~ 18:30']],
    ['소아과', ['#fff8e1', '#ef6c00'], ['{p}소아청소년과', '아이{k}소아과'], ['영유아 검진 · 예방접종', '토요일 진료']],
    ['치과', ['#ffffff', '#00897b'], ['{p}치과', '{p}치과의원', '{p}바른치과'], ['임플란트 · 교정 · 충치', '야간 진료']],
    ['한의원', ['#3e2723', '#ffe0b2'], ['{p}한의원'], ['추나 · 침 · 다이어트', '교통사고 치료']],
    ['정형외과', ['#ffffff', '#283593'], ['{p}정형외과', '{p}마취통증의학과'], ['척추 · 관절 · 도수치료', '물리치료']],
    ['피부과', ['#fce4ec', '#880e4f'], ['{p}피부과', '{k} 피부과의원'], ['레이저 · 여드름 · 리프팅', '피부 클리닉']],
    ['이비인후과', ['#ffffff', '#00695c'], ['{p}이비인후과'], ['비염 · 축농증 · 알레르기', '소아 이비인후과']],
    ['안과', ['#e3f2fd', '#0d47a1'], ['{p}안과', '{k} 안과의원'], ['백내장 · 시력교정', '드림렌즈']],
    ['PC방', ['#0b0b0f', '#00e5ff'], ['{e} PC CAFE', '{k} PC방', '{e} PC존'], ['최신 사양 · 24시', '프리미엄 게이밍']],
    ['노래방', ['#1a0033', '#ff4ecd'], ['{k} 코인노래방', '{k} 노래연습장', '{e} 노래방'], ['단체룸 완비', '신곡 업데이트']],
    ['당구', ['#004d40', '#ffffff'], ['{p}당구클럽', '{k} 당구장'], ['국제식 대대 · 중대', '단체 환영']],
    ['골프', ['#1b5e20', '#ffffff'], ['{k} 스크린골프', '{e} GOLF'], ['GDR · 레슨', '최신 시스템']],
    ['헬스', ['#111111', '#ff3d00'], ['{e} FITNESS', '{k} 피트니스', '{e} GYM'], ['PT · 필라테스 · GX', '24시간 운영']],
    ['필라테스', ['#fff3e0', '#6d4c41'], ['{k} 필라테스', '{e} PILATES'], ['1:1 · 그룹 레슨', '체형 교정']],
    ['스터디', ['#263238', '#ffffff'], ['{k} 스터디카페', '{p}독서실'], ['24시 · 1인석 · 스터디룸', '프리미엄 좌석']],
    ['사무소', ['#ffffff', '#37474f'], ['{p}세무회계', '{p}법무사사무소', '{p}행정사'], ['세무 · 기장 · 신고 대행', '상담 환영']],
    ['교회', ['#ffffff', '#4a148c'], ['{p}교회', '동탄{k}교회'], ['주일 예배 11:00', '수요 · 금요 예배']],
    ['네일', ['#fce4ec', '#ad1457'], ['{e} NAIL', '{k} 네일'], ['젤 · 아트 · 속눈썹', '예약제']],
    ['모텔', ['#311b92', '#ffd54f'], ['{e} HOTEL', '호텔 {k}'], ['대실 · 숙박', '주차 가능']],
  ],
};
const PRE = ['원조', '할매', '명가', '본가', '진', '참', '옛날', '동탄', '반송', '솔빛', '황금', '대박', '엄마손', '시골', '고향', '새벽',
  '연세', '서울', '하나', '바른', '튼튼', '미소', '새봄', '365', '밝은', '행복한', '우리', '참좋은', '나비', '푸른', '센트럴', '중앙'];
const KO = ['다온', '하늘', '봄날', '온새미로', '마루', '가온', '별빛', '라온', '솔', '이음', '한빛', '새길', '모아', '해솔', '누리', '드림', '숲', '단비'];
const EN = ['MOON', 'BLOOM', 'NOVA', 'ONE', 'DAY', 'MINT', 'LUNA', 'TODAY', 'URBAN', 'PRIME', 'STAR', 'HUE', 'ODD', 'LUCKY', 'GREEN', 'BLUE'];
// how often each construction shows up in 동탄's 상가 (road view): mostly lit colour plates, channel letters rarer
// a trade as the shop register names it (상권업종 소분류) → the sign colours of the nearest kind above
const TRADE_KEYS = [[/치과/, '치과'], [/한의/, '한의원'], [/소아/, '소아과'], [/이비인후/, '이비인후과'], [/안과/, '안과'], [/피부/, '피부과'],
  [/정형|마취|재활|신경/, '정형외과'], [/의원|병원|내과|외과|산부인과|비뇨/, '내과'], [/입시|교과|외국어|학원|교습|보습/, '학원'],
  [/예술|음악|미술|태권|무용|체육|운동/, '예체능'], [/카페|커피|다방/, '카페'], [/치킨/, '치킨'], [/주점|호프|맥주|요리주점/, '호프'],
  [/분식|김밥|떡볶이/, '분식'], [/일식|초밥|돈가스|회/, '일식'], [/중식|중국/, '중식'], [/고기|갈비|삼겹|구이/, '고기'],
  [/국밥|해장|순대|국\/|탕/, '국밥'], [/국수|면|냉면/, '면'], [/족발|보쌈/, '족발'], [/빵|제과|베이커리|떡/, '베이커리'], [/약국/, '약국'],
  [/안경/, '안경'], [/부동산|중개/, '부동산'], [/꽃/, '꽃집'], [/휴대폰|통신/, '휴대폰'], [/세탁/, '세탁'], [/반찬/, '반찬'],
  [/정육|축산/, '정육'], [/슈퍼|마트|식료품|편의점/, '마트'], [/네일|피부 관리|눈썹/, '네일'], [/미용|이용|헤어/, '미용'],
  [/노래/, '노래방'], [/PC|컴퓨터 게임|게임/, 'PC방'], [/당구/, '당구'], [/골프/, '골프'], [/헬스|체력|피트니스/, '헬스'],
  [/필라테스|요가/, '필라테스'], [/독서실|스터디/, '스터디'], [/세무|회계|법무|변호|행정사|노무/, '사무소'], [/교회|종교/, '교회'],
  [/숙박|모텔|여관|호텔/, '모텔'], [/한식|백반|음식/, '갈비']];
const SIGN_TYPES = ['panel', 'panel', 'panel', 'panel', 'gradient', 'gradient', 'led', 'led', 'white', 'white', 'channel'];

/** A made-up shop of a tier ('ground' or 'upper'): name, category, sub-line, colours and sign construction. */
function makeShop(rng, tier, real = null, realCat = null) {
  const pool = SHOPS[tier === 'ground' ? 'ground' : 'upper'];
  let entry = pool[Math.floor(rng.next() * pool.length)];
  if (realCat) {
    const key = TRADE_KEYS.find(([re]) => re.test(realCat))?.[1];
    entry = SHOPS.ground.concat(SHOPS.upper).find((e) => e[0] === key || realCat.includes(e[0])) ?? entry;
  }
  const [cat, [bg, ink], names, subs] = entry;
  const name = real ?? rng.pick(names).replace('{p}', rng.pick(PRE)).replace('{k}', rng.pick(KO)).replace('{e}', rng.pick(EN)).replace('{s}', '');
  // a hotel or a building's own name goes up in channel letters more often than a shop's
  const type = /HOTEL|호텔|교회/.test(name) && rng.chance(0.6) ? 'channel' : rng.pick(SIGN_TYPES);
  return { name, cat, sub: rng.pick(subs), bg, ink, type, seed: rng.next() };
}

const shade = (hex, k) => { const n = parseInt(hex.slice(1), 16), f = (v) => Math.max(0, Math.min(255, Math.round(v * k))); return `rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`; };
const isLight = (hex) => { const n = parseInt(hex.slice(1), 16); return ((n >> 16) * 0.3 + ((n >> 8) & 255) * 0.59 + (n & 255) * 0.11) > 150; };

/** Fit a line of text into a box: the font shrinks until it fits. */
function fitText(x, text, cx, cy, maxW, size, weight = 800, stroke = null, family = FONT) {
  x.font = `${weight} ${size}px ${family}`;
  const m = x.measureText(text).width;
  if (m > maxW) { size *= maxW / m; x.font = `${weight} ${size}px ${family}`; }
  if (stroke) { x.lineJoin = 'round'; x.lineWidth = stroke[1]; x.strokeStyle = stroke[0]; x.strokeText(text, cx, cy); }
  x.fillText(text, cx, cy);
  return size;
}

/** One horizontal sign into the atlas at (ox, oy), W × H px. */
function drawShopSign(x, s, ox, oy, W, H) {
  x.save(); x.translate(ox, oy);
  x.textAlign = 'center'; x.textBaseline = 'middle';
  const serif = /한의원|한정식|갈비|국밥/.test(s.cat) && s.seed > 0.5 ? "'AppleMyungjo', 'Nanum Myeongjo', serif" : FONT;
  const floorTag = s.floor >= 2 ? `${s.floor}F` : null;
  let left = 0;
  const body = (ink, bgFill) => {
    // the floor on its own block at the left, the name big, the sub-line small under it when there is room
    if (floorTag) {
      x.fillStyle = bgFill ? shade(s.bg, 0.72) : s.ink; x.fillRect(0, 0, H * 0.9, H);
      x.fillStyle = bgFill ? '#ffffff' : (isLight(s.ink) ? '#111' : '#fff');
      fitText(x, floorTag, H * 0.45, H / 2 + 2, H * 0.75, H * 0.46, 900);
      left = H * 0.9;
    }
    const cx = left + (W - left) / 2, room = W - left - H * 0.35;
    const subOn = W / H > 4.2;
    x.fillStyle = ink;
    fitText(x, s.name, cx, subOn ? H * 0.42 : H / 2 + 3, room, H * (subOn ? 0.5 : 0.62), 800, null, serif);
    if (subOn) { x.globalAlpha = 0.85; fitText(x, s.sub, cx, H * 0.8, room * 0.9, H * 0.19, 600); x.globalAlpha = 1; }
  };
  if (s.type === 'panel') {
    x.fillStyle = s.bg; x.fillRect(0, 0, W, H);
    x.fillStyle = 'rgba(255,255,255,0.12)'; x.fillRect(0, 0, W, H * 0.08);        // the light box's top edge
    body(s.ink, true);
  } else if (s.type === 'white') {
    x.fillStyle = '#fbfaf7'; x.fillRect(0, 0, W, H);
    x.fillStyle = s.bg === '#ffffff' || isLight(s.bg) ? s.ink : s.bg;
    x.fillRect(0, H * 0.86, W, H * 0.14);                                          // brand stripe along the foot
    if (!s.floor || s.floor < 2) {                                                  // a round logo mark with the initial
      const c = x.fillStyle; x.beginPath(); x.arc(H * 0.55, H * 0.43, H * 0.3, 0, Math.PI * 2); x.fill();
      x.fillStyle = '#fff'; fitText(x, [...s.name][0], H * 0.55, H * 0.45, H * 0.4, H * 0.34, 900);
      x.fillStyle = c; left = H * 1.05;
    }
    const ink = isLight(s.bg) ? s.ink : s.bg;
    const l0 = left; left = 0;
    if (floorTag) body(ink, false); else { left = l0; const cx = left + (W - left) / 2; x.fillStyle = ink; fitText(x, s.name, cx, H * 0.38, W - left - H * 0.3, H * 0.48, 800, null, serif); x.fillStyle = '#555'; fitText(x, s.sub, cx, H * 0.7, (W - left) * 0.85, H * 0.16, 600); }
  } else if (s.type === 'led') {
    x.fillStyle = '#0d0f14'; x.fillRect(0, 0, W, H);
    x.strokeStyle = '#a7adb5'; x.lineWidth = H * 0.06; x.strokeRect(H * 0.03, H * 0.03, W - H * 0.06, H * 0.94);   // aluminium frame
    const glow = isLight(s.ink) ? s.bg : s.ink;
    const led = isLight(glow) ? glow : ['#ffe14d', '#5ef0ff', '#ff5ad1', '#ffffff'][Math.floor(s.seed * 4)];
    x.shadowColor = led; x.shadowBlur = H * 0.12;
    body(led, true);
    x.shadowBlur = 0;
  } else if (s.type === 'gradient') {
    const g = x.createLinearGradient(0, 0, W, H); g.addColorStop(0, shade(s.bg === '#ffffff' ? s.ink : s.bg, 1.15)); g.addColorStop(1, shade(s.bg === '#ffffff' ? s.ink : s.bg, 0.6));
    x.fillStyle = g; x.fillRect(0, 0, W, H);
    body('#ffffff', true);
  } else {                                                                          // channel letters: no panel
    const ink = isLight(s.bg) ? s.ink : s.bg;
    x.shadowColor = 'rgba(0,0,0,0.55)'; x.shadowOffsetY = H * 0.04; x.shadowBlur = H * 0.03;
    x.fillStyle = ink;
    if (floorTag) { fitText(x, floorTag, H * 0.5, H / 2, H * 0.8, H * 0.5, 900, ['#ffffff', H * 0.08]); left = H; }
    fitText(x, s.name, left + (W - left) / 2, H / 2 + 2, W - left - H * 0.2, H * 0.78, 900, ['#ffffff', H * 0.1], serif);
  }
  x.restore();
}

/** A vertical corner sign (돌출 간판), W × H px: the name stacked top to bottom, the floor at the foot. */
function drawVerticalSign(x, s, ox, oy, W, H) {
  x.save(); x.translate(ox, oy);
  const dark = s.type === 'led';
  x.fillStyle = dark ? '#0d0f14' : s.type === 'white' ? '#fbfaf7' : s.bg === '#ffffff' ? s.ink : s.bg;
  x.fillRect(0, 0, W, H);
  x.strokeStyle = '#a7adb5'; x.lineWidth = W * 0.06; x.strokeRect(W * 0.03, W * 0.03, W * 0.94, H - W * 0.06);
  const ink = dark ? (isLight(s.ink) ? s.ink : '#ffe14d') : s.type === 'white' ? (isLight(s.bg) ? s.ink : s.bg) : isLight(x.fillStyle) ? '#111' : '#ffffff';
  const chars = [...s.name.replace(/\s+/g, '')].slice(0, 7);
  const foot = s.floor >= 2 ? W * 0.9 : 0;
  const size = Math.min(W * 0.74, (H - foot - W * 0.3) / chars.length);
  x.fillStyle = ink; x.textAlign = 'center'; x.textBaseline = 'middle';
  if (dark) { x.shadowColor = ink; x.shadowBlur = W * 0.12; }
  x.font = `900 ${size}px ${FONT}`;
  chars.forEach((ch, i) => x.fillText(ch, W / 2, W * 0.15 + size * (i + 0.5)));
  x.shadowBlur = 0;
  if (foot) { x.fillStyle = shade(x.fillStyle === '#111' ? '#888888' : '#000000', 1); x.globalAlpha = 0.3; x.fillRect(0, H - foot, W, foot); x.globalAlpha = 1; x.fillStyle = ink; fitText(x, `${s.floor}F`, W / 2, H - foot / 2, W * 0.8, W * 0.45, 900); }
  x.restore();
}

/**
 * All the shop signs as two meshes (horizontal and vertical) over their own atlases. A sign takes a design of its
 * tier and shape from a pool (the generic ones) or its own (the map's real shops); one block's signs differ.
 */
function shopSigns(list, atmosphere, seed = 77) {
  const rng = new Rng(seed);
  const H = 64, ASPECTS = [3.5, 5, 7, 10], PER = 36;   // 64 px rows: the atlas is the page's biggest memory cost
  const designs = [], pools = new Map();
  const addDesign = (shop, aspect, vertical) => { designs.push({ ...shop, aspect, vertical }); return designs.length - 1; };
  for (const tier of ['ground', 'upper']) for (const a of ASPECTS) {
    if (tier === 'ground' && a > 7) continue;
    pools.set(`${tier}|${a}`, Array.from({ length: PER }, () => addDesign(makeShop(rng, tier), a, false)));
  }
  pools.set('vert', Array.from({ length: 64 }, () => addDesign(makeShop(rng, 'upper'), 5, true)));
  const floorVariants = new Map();
  // the horizontal atlas has room for about 95 rows of 80 px: real shops beyond that budget fall back to the pool
  let usedW = designs.reduce((a, d) => a + (d.vertical ? 0 : H * d.aspect + 2), 0), vReal = 0;
  for (const s of [...list].sort((a, b) => (b.real ? 1 : 0) - (a.real ? 1 : 0))) {           // real shops first
    if (s.vertical) {
      s.design = s.real && vReal++ < 300 ? addDesign({ ...makeShop(rng, 'upper', s.real, s.cat), floor: s.floor }, 5, true) : rng.pick(pools.get('vert'));
      continue;
    }
    const a = ASPECTS.reduce((b, v) => (Math.abs(Math.log(v / (s.w / s.h))) < Math.abs(Math.log(b / (s.w / s.h))) ? v : b));
    const tier = s.tier === 'ground' ? 'ground' : 'upper', aa = tier === 'ground' ? Math.min(a, 7) : a;
    if (s.real && usedW < 8192 * 76) { usedW += H * aa + 2; s.design = addDesign({ ...makeShop(rng, tier, s.real, s.cat), floor: s.floor }, aa, false); continue; }
    // the generic designs come without a floor; an upper one gets its floor as a variant, made once
    const base = rng.pick(pools.get(`${tier}|${aa}`));
    const k = `${base}|${s.floor}`;
    if (tier === 'upper' && s.floor >= 2 && (floorVariants.has(k) || usedW < 8192 * 34)) {
      if (!floorVariants.has(k)) { usedW += H * aa + 2; floorVariants.set(k, addDesign({ ...designs[base], floor: Math.min(s.floor, 12) }, aa, false)); }
      s.design = floorVariants.get(k);
    } else s.design = base;
  }
  // pack: horizontal designs in rows 96 px high into an 8192-wide atlas; vertical ones side by side in their own
  const ATW = 8192, place = [];
  let cx = 0, cy = 0;
  designs.forEach((d, i) => {
    if (d.vertical) return;
    const w = Math.round(H * d.aspect);
    if (cx + w > ATW) { cx = 0; cy += H; }
    place[i] = [cx, cy, w, H]; cx += w + 2;
  });
  const hc = document.createElement('canvas'); hc.width = ATW; hc.height = cy + H;
  const hx = hc.getContext('2d');
  const VW = 64, VH = 320, vlist = designs.map((d, i) => (d.vertical ? i : -1)).filter((i) => i >= 0);
  const perRow = Math.floor(ATW / (VW + 2)), vRows = Math.ceil(vlist.length / perRow);
  const vc = document.createElement('canvas'); vc.width = Math.min(vlist.length, perRow) * (VW + 2); vc.height = vRows * (VH + 2);
  const vx = vc.getContext('2d');
  vlist.forEach((i, k) => { place[i] = [(k % perRow) * (VW + 2), Math.floor(k / perRow) * (VH + 2), VW, VH]; });
  designs.forEach((d, i) => { const [ox, oy, w, h] = place[i]; if (d.vertical) drawVerticalSign(vx, d, ox, oy, w, h); else drawShopSign(hx, d, ox, oy, w, h); });

  const meshFor = (canvas, items, name) => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
    const geos = items.map((s) => {
      const g = new THREE.PlaneGeometry(s.w, s.h), [ox, oy, w, h] = place[s.design];
      const u0 = ox / canvas.width, du = w / canvas.width, v1 = 1 - oy / canvas.height, dv = h / canvas.height;
      const uvA = g.attributes.uv;
      for (let k = 0; k < uvA.count; k++) uvA.setXY(k, u0 + uvA.getX(k) * du, v1 - dv + uvA.getY(k) * dv);
      g.rotateY(s.yaw).translate(s.x, s.y, s.z);
      return g;
    });
    const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.4, metalness: 0 });
    const t = texture(tex, uv()), col = t.rgb;
    m.colorNode = col; m.opacityNode = t.a; m.alphaTest = 0.5;
    // light boxes, lit from inside at night: dark plates and coloured letters glow hard, white plates only softly,
    // so their lettering still reads instead of blooming into a white bar
    const lum = col.r.mul(0.3).add(col.g.mul(0.59)).add(col.b.mul(0.11));
    m.emissiveNode = col.mul(atmosphere.uniforms.lamps.mul(mix(float(2.2), float(0.45), smoothstep(0.45, 0.85, lum))).add(0.06));
    const mesh = new THREE.Mesh(mergeGeometries(geos), m);
    mesh.name = name; mesh.receiveShadow = true;
    return mesh;
  };
  const group = new THREE.Group();
  const hs = list.filter((s) => !s.vertical), vs = list.filter((s) => s.vertical);
  if (hs.length) group.add(meshFor(hc, hs, 'map-shop-signs'));
  if (vs.length) group.add(meshFor(vc, vs, 'map-shop-signs-vertical'));
  // once the atlases are on the GPU the page's own copies (hundreds of MB) can go: release() after the first frame
  group.userData = { designs: designs.length, atlas: [hc.width, hc.height], release: () => { for (const c of [hc, vc]) c.width = c.height = 1; } };
  return group;
}

/**
 * The map: a small north-up corner map with the player's arrow, and a large one (click the small map or press M)
 * where a click sets the destination and a right-click clears it. Both draw the current route.
 */
function minimap(map, drivable, onPick) {
  const B = 1100, scale = B / (REACH * 2);
  const bg = document.createElement('canvas'); bg.width = bg.height = B;
  const b = bg.getContext('2d');
  b.fillStyle = '#2b2d2f'; b.fillRect(0, 0, B, B);
  const P = ([x, z]) => [(x + REACH) * scale, (z + REACH) * scale];
  const poly = (pts) => { b.beginPath(); pts.forEach((p, i) => b[i ? 'lineTo' : 'moveTo'](...P(p))); b.closePath(); };
  b.fillStyle = '#3f5a34';
  for (const a of map.areas) if (a.kind === 'park' || a.kind === 'wood' || a.kind === 'pitch') { poly(pairs(a.p)); b.fill(); }
  b.fillStyle = '#2f5d73';
  for (const a of map.areas) if (a.kind === 'water') { poly(pairs(a.p)); b.fill(); }
  b.strokeStyle = '#8c8f93'; b.lineCap = b.lineJoin = 'round';
  for (const d of drivable) { b.lineWidth = Math.max(1.2, d.w * scale); b.beginPath(); d.pts.forEach((p, i) => b[i ? 'lineTo' : 'moveTo'](...P(p))); b.stroke(); }
  b.fillStyle = '#c9c4b8';
  for (const bd of map.buildings) { poly(pairs(bd.p)); b.fill(); }
  // street names along the bigger roads, once each, for the large map
  const labels = new Map();
  for (const d of drivable) if (d.name && d.w >= 9) { const L = d.pts.length; if (!labels.has(d.name) || labels.get(d.name).L < L) labels.set(d.name, { L, p: d.pts[Math.floor(L / 2)] }); }

  const small = $('map'), sctx = small.getContext('2d');
  const big = $('bigcv'), bctx = big.getContext('2d'), wrap = $('bigmap');
  const draw = (ctx, S, x, z, yaw, route, dest, names) => {
    const k = S / B;
    ctx.drawImage(bg, 0, 0, S, S);
    if (names) {
      ctx.font = '700 17px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(20,20,22,0.85)'; ctx.fillStyle = '#ffffff';
      for (const [n, { p }] of labels) { const [lx, lz] = P(p); ctx.strokeText(n, lx * k, lz * k - 4); ctx.fillText(n, lx * k, lz * k - 4); }
    }
    if (route?.length > 1) {
      ctx.strokeStyle = '#3d9bff'; ctx.lineWidth = Math.max(3, S / 160); ctx.lineCap = ctx.lineJoin = 'round';
      ctx.beginPath(); route.forEach((p, i) => { const [a, c] = P(p); ctx[i ? 'lineTo' : 'moveTo'](a * k, c * k); }); ctx.stroke();
    }
    if (dest) {
      const [a, c] = P(dest);
      const u = S / 200;
      ctx.fillStyle = '#ff4d5e'; ctx.beginPath(); ctx.arc(a * k, c * k - 9 * u, 6 * u, 0, Math.PI * 2); ctx.lineTo(a * k, c * k); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(a * k, c * k - 9 * u, 2.4 * u, 0, Math.PI * 2); ctx.fill();
    }
    const [px, pz] = P([x, z]);
    ctx.save(); ctx.translate(px * k, pz * k); ctx.rotate(-yaw + Math.PI); ctx.scale(S / 200, S / 200);
    ctx.fillStyle = '#ffd34a'; ctx.strokeStyle = '#1a1a1a'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(0, -7); ctx.lineTo(5, 6); ctx.lineTo(-5, 6); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.restore();
  };
  const toMap = (e) => { const r = big.getBoundingClientRect(); return [((e.clientX - r.left) / r.width) * B / scale - REACH, ((e.clientY - r.top) / r.height) * B / scale - REACH]; };
  const ui = {
    open: false,
    show(v) { ui.open = v; wrap.style.display = v ? 'grid' : 'none'; if (v) document.exitPointerLock?.(); },
  };
  small.addEventListener('click', () => ui.show(true));
  big.addEventListener('click', (e) => { onPick(toMap(e)); ui.show(false); });
  big.addEventListener('contextmenu', (e) => { e.preventDefault(); onPick(null); });
  wrap.addEventListener('click', (e) => { if (e.target === wrap) ui.show(false); });
  addEventListener('keydown', (e) => { if (e.code === 'Escape' && ui.open) ui.show(false); });
  ui.draw = (x, z, yaw, route, dest) => {
    draw(sctx, small.width, x, z, yaw, route, dest, false);
    if (ui.open) draw(bctx, big.width, x, z, yaw, route, dest, true);
  };
  return ui;
}

/**
 * Static colliders kept in 100 m cells and put into the physics world only while a cell is within `radius` of the
 * player (update each frame; a cell coming in adds its few hundred colliders in well under a millisecond).
 */
function staticCells(world, body, CELL = 100) {
  const cells = new Map();
  let live = 0;
  return {
    add(desc, x, z) {
      const k = `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;
      if (!cells.has(k)) cells.set(k, { cx: (Math.floor(x / CELL) + 0.5) * CELL, cz: (Math.floor(z / CELL) + 0.5) * CELL, descs: [], made: null });
      cells.get(k).descs.push(desc);
    },
    update(x, z, radius = 170) {
      for (const c of cells.values()) {
        const near = Math.hypot(c.cx - x, c.cz - z) < radius;
        if (near && !c.made) { c.made = c.descs.map((d) => world.createCollider(d, body)); live += c.made.length; }
        else if (!near && c.made) { for (const h of c.made) world.removeCollider(h, false); live -= c.made.length; c.made = null; }
      }
    },
    get live() { return live; },
    get total() { let n = 0; for (const c of cells.values()) n += c.descs.length; return n; },
  };
}

/** How far a point is from a route polyline, in metres. */
function offRoute(path, x, z) {
  let best = Infinity;
  for (let i = 1; i < path.length; i++) {
    const [ax, az] = path[i - 1], [bx, bz] = path[i], dx = bx - ax, dz = bz - az, L = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L));
    best = Math.min(best, Math.hypot(ax + dx * t - x, az + dz * t - z));
  }
  return best;
}

/**
 * Shortest routes over the road network: Dijkstra over the polylines' corner points (roads meet where they share
 * one). In a car the one-way streets are only driven their way; on foot, or if that finds nothing, either way.
 */
function createRouter(drivable) {
  const key = ([x, z]) => `${x.toFixed(1)},${z.toFixed(1)}`;
  const nodes = new Map(), segs = [];
  const node = (p) => { const k = key(p); let n = nodes.get(k); if (!n) nodes.set(k, (n = { p, out: [], id: nodes.size })); return n; };
  for (const d of drivable) {
    for (let i = 0; i < d.pts.length - 1; i++) {
      const a = node(d.pts[i]), b = node(d.pts[i + 1]), L = Math.hypot(b.p[0] - a.p[0], b.p[1] - a.p[1]);
      if (L < 0.01) continue;
      a.out.push({ to: b, L, legal: true }); b.out.push({ to: a, L, legal: !d.oneway });
      segs.push({ a, b, oneway: d.oneway });
    }
  }
  const snap = (x, z) => {
    let best = null;
    for (const s of segs) {
      const [ax, az] = s.a.p, [bx, bz] = s.b.p, dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2)), px = ax + dx * t, pz = az + dz * t;
      const dist = Math.hypot(x - px, z - pz);
      if (!best || dist < best.dist) best = { s, t, p: [px, pz], dist, len: Math.sqrt(l2) };
    }
    return best;
  };
  const search = (from, to, obey) => {
    const cost = new Float64Array(nodes.size).fill(Infinity), prev = new Array(nodes.size), heap = [];
    const push = (n, c) => { heap.push([c, n]); let i = heap.length - 1; while (i > 0) { const j = (i - 1) >> 1; if (heap[j][0] <= heap[i][0]) break; [heap[i], heap[j]] = [heap[j], heap[i]]; i = j; } };
    const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[i], heap[m]] = [heap[m], heap[i]]; i = m; } } return top; };
    const start = (n, c) => { if (c < cost[n.id]) { cost[n.id] = c; prev[n.id] = null; push(n, c); } };
    start(from.s.b, (1 - from.t) * from.len);
    if (!(obey && from.s.oneway)) start(from.s.a, from.t * from.len);
    const goal = new Map([[to.s.a.id, to.t * to.len]]);
    if (!(obey && to.s.oneway)) goal.set(to.s.b.id, (1 - to.t) * to.len);
    let best = Infinity, end = null;
    while (heap.length) {
      const [c, n] = pop();
      if (c > cost[n.id] || c >= best) continue;
      if (goal.has(n.id) && c + goal.get(n.id) < best) { best = c + goal.get(n.id); end = n; }
      for (const e of n.out) {
        if (obey && !e.legal) continue;
        const c2 = c + e.L;
        if (c2 < cost[e.to.id]) { cost[e.to.id] = c2; prev[e.to.id] = n; push(e.to, c2); }
      }
    }
    if (!end) return null;
    const path = [to.p];
    for (let n = end; n; n = prev[n.id]) path.push(n.p);
    path.push(from.p);
    return { path: path.reverse(), length: best };
  };
  return {
    route(fx, fz, tx, tz, obey) {
      const from = snap(fx, fz), to = snap(tx, tz);
      if (!from || !to) return null;
      if (from.s === to.s && (!obey || !from.s.oneway || to.t >= from.t)) return { path: [from.p, to.p], length: Math.hypot(to.p[0] - from.p[0], to.p[1] - from.p[1]), end: to.p };
      const r = search(from, to, obey) ?? (obey ? search(from, to, false) : null);
      return r && { ...r, end: to.p };
    },
  };
}

/** The route on the ground: a blue band with chevrons running toward the goal, and a beacon over the destination. */
function routeOverlay(scene) {
  const time = uniform(0);
  const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  const ruv = attribute('uv', 'vec2');
  const chev = fract(ruv.x.add(abs(ruv.y).mul(0.9)).div(3).sub(time.mul(0.6)));
  const arrow = step(0.62, chev).mul(step(chev, 0.86));
  mat.colorNode = mix(vec3(0.16, 0.5, 1.0), vec3(0.85, 0.95, 1.0), arrow);
  mat.opacityNode = float(0.42).add(arrow.mul(0.45)).mul(smoothstep(0.85, 0.6, abs(ruv.y)));
  const mesh = new THREE.Mesh(new THREE.BufferGeometry(), mat);
  mesh.renderOrder = 5; mesh.frustumCulled = false; mesh.visible = false;
  const beaconMat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
  beaconMat.colorNode = vec3(1.0, 0.35, 0.42);
  beaconMat.opacityNode = float(1).sub(uv().y).mul(0.55);
  const beacon = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.4, 70, 24, 1, true).translate(0, 35, 0), beaconMat);
  beacon.visible = false;
  scene.add(mesh, beacon);
  return {
    time,
    set(route) {
      mesh.visible = beacon.visible = !!route;
      if (!route) return;
      const pos = [], uvs = [];
      ribbon(route.path, 1.6, 0.21, pos, -0.8, 0.8, uvs);
      mesh.geometry.dispose();
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      mesh.geometry = g;
      beacon.position.set(route.end[0], 0, route.end[1]);
    },
  };
}

// ------------------------------------------------------------------------------------------------ boot
async function boot() {
  const mapReq = fetch(`./maps/${MAP}.json`).then((r) => r.json());
  const glbCars = loadGlbCars();
  const renderer = await createRenderer();
  const canvas = renderer.domElement;
  document.body.prepend(canvas);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 1, 0.15, 9000);
  camera.layers.enable(LAYER.NO_REFLECT);
  const textures = createNoiseTextures();
  const day = createDayCycle({ hour: params.has('time') ? Number(params.get('time')) : 15.5, minutesPerDay: Number(params.get('daylength') || 24) });
  const weather = createWeather({ start: params.get('weather') || 'clear', auto: false });
  const atmosphere = createAtmosphere({ renderer, scene, textures, sunAzimuth: -1.2, haze: 60 });
  // three cascades, not the game's four: every cascade draws all the shadow casters again, and this map has
  // 16,000 walls and 5,000 trees
  const lighting = createLighting({ scene, camera, renderer, atmosphere, splits: [22, 85, 300], mapSize: 2048, margin: 700 });
  const post = createPost({ renderer, scene, camera, grade: { saturation: 1.05, contrast: 1.06, lift: [0.004, 0.006, 0.014], gain: [1.03, 1.0, 0.96] }, bloom: { strength: 0.22, threshold: 1.2 } });
  // the facade shader is heavy per pixel: about 2.4 MP here unless ?hd=1 (a retina laptop renders near 1.4×)
  fitToWindow(renderer, camera, () => lighting.cameraChanged(), params.get('hd') === '1' ? undefined : 2.4e6);
  let p = weather.apply(day.update(0));
  atmosphere.apply(p);
  lighting.apply(p);

  const physics = await createPhysics();
  const map = await mapReq;
  const wind = createWind({ g: G, textures });
  const propKit = createPropKit({ atmosphere, wind, textures });
  const built = buildMap(map, { scene, physics, atmosphere, textures, propKit });
  $('place').innerHTML = `${map.place}<small>REAL MAP TEST · ${built.strips} walls</small>`;

  // spawn in the middle of the 북광장 상가 (동탄중심상가2길, the street of the road-view survey), your car at its
  // kerb; a map without that street starts by the nearest big road to the plaza
  const spawn = { x: 0, y: 0.2, z: 0, yaw: 0 };
  let best = null;
  const startStreet = params.get('street') || '동탄중심상가2길';
  const hasStreet = built.drivable.some((d) => d.name === startStreet);
  for (const d of built.drivable) {
    if (hasStreet ? d.name !== startStreet : d.w < 9) continue;
    for (let i = 0; i < d.pts.length - 1; i++) {
      const [x0, z0] = d.pts[i], [x1, z1] = d.pts[i + 1];
      const len = Math.hypot(x1 - x0, z1 - z0);
      if (len < (hasStreet ? 10 : 20)) continue;
      const mx = (x0 + x1) / 2, mz = (z0 + z1) / 2, dist = Math.hypot(mx, mz);
      if (!best || dist < best.dist) best = { dist, mx, mz, dx: (x1 - x0) / len, dz: (z1 - z0) / len, w: d.w };
    }
  }
  const interactions = new Interactions();
  await glbCars;
  await loadHeroModel('./models/hero.glb');
  const vehicles = createVehicleSystem({ scene, physics, atmosphere, interactions });
  const sportsOk = await loadSportsCar('./models/sportscar.glb');
  // right-hand traffic: the kerb lane is on the right of the direction of travel, which is (−dz, dx)
  const lane = best ? best.w / 2 - (best.w < 12 ? 1.6 : 2.2) : 0;
  const car = best && vehicles.spawnDynamic({ model: sportsOk ? 'sports' : 1, color: 2, x: best.mx - best.dz * lane, y: 0.7, z: best.mz + best.dx * lane, yaw: Math.atan2(best.dx, best.dz) });
  const kerbOff = best ? best.w / 2 + (best.w < 12 ? 1.9 : 2.5) : 0;
  if (best) { spawn.x = best.mx - best.dz * kerbOff + best.dx * 4; spawn.z = best.mz + best.dx * kerbOff + best.dz * 4; spawn.yaw = Math.atan2(best.dx, best.dz); }
  // the parked cars, one streaming "chunk" per 100 m lot: a lot farther than LOT_DRAW is hidden (ring 3), since
  // every parked car is its own mesh and a thousand of them far off cost more than all the buildings
  const lots = new Map(), LOT = 100, LOT_DRAW = 220;
  const P = built.parked;
  for (let i = 0; i < P.length; i += 6) {
    if (best && Math.hypot(P[i] - (best.mx - best.dz * lane), P[i + 2] - (best.mz + best.dx * lane)) < 9) continue;   // room for your car
    const k = `${Math.floor(P[i] / LOT)},${Math.floor(P[i + 2] / LOT)}`;
    if (!lots.has(k)) lots.set(k, { key: `map:${k}`, cx: (Math.floor(P[i] / LOT) + 0.5) * LOT, cz: (Math.floor(P[i + 2] / LOT) + 0.5) * LOT, list: [] });
    lots.get(k).list.push(...P.slice(i, i + 6));
  }
  const lotChunks = [...lots.values()].map((l) => ({ key: l.key, cx: l.cx, cz: l.cz, ring: 0, physics: false, content: { parked: new Float32Array(l.list) } }));
  for (const c of lotChunks) vehicles.onContent(c);
  const player = createPlayer({ physics, scene, spawn });
  const rig = createCameraRig({ camera, physics });
  rig.state.yaw = spawn.yaw + Math.PI;
  const input = createInput(canvas);
  const audio = createAudio();
  const router = createRouter(built.drivable);
  const routeFx = routeOverlay(scene);
  const nav = { dest: null, route: null, next: 0, arrived: 0 };
  const reroute = () => {
    if (!nav.dest) { nav.route = null; routeFx.set(null); return; }
    nav.route = router.route(focus.x, focus.z, nav.dest[0], nav.dest[1], game.mode === 'car');
    routeFx.set(nav.route);
  };
  const mapUi = minimap(map, built.drivable, (pt) => { nav.dest = pt; nav.next = 0; reroute(); });
  const focus = new THREE.Vector3(spawn.x, 0, spawn.z);
  const game = { mode: 'foot', vehicle: null, scripted: null, time: 0 };
  const groundAt = () => 0.1;

  function enterVehicle(v) {
    game.mode = 'car'; game.vehicle = v;
    player.setActive(false);
    vehicles.enter(v);
    rig.state.yaw = v.yaw + Math.PI; rig.state.pitch = -0.16;
  }
  function exitVehicle() {
    const v = game.vehicle;
    const left = new THREE.Vector3(Math.cos(v.yaw), 0, -Math.sin(v.yaw));
    let at = null;
    for (const side of [1, -1]) {
      const p0 = v.position.clone().add(new THREE.Vector3(0, 1, 0));
      if (!physics.castRay(p0, { x: left.x * side, y: 0, z: left.z * side }, 2.6, [v.phys.body.handle])) { at = v.position.clone().addScaledVector(left, side * 2.1); break; }
    }
    if (!at) at = v.position.clone().add(new THREE.Vector3(0, 2.2, 0));
    at.y = Math.max(at.y, 0) + 0.1;
    vehicles.exit(v);
    game.mode = 'foot'; game.vehicle = null;
    player.setActive(true, at);
    player.state.yaw = v.yaw;
  }
  physics.onBeforeStep((dt) => { player.step(dt); vehicles.step(dt); });

  let envDirty = true, frameNo = 0;
  function step(dt) {
    game.time += dt;
    for (const [axis, u] of [[0, signals.ns], [1, signals.ew]]) {
      const st = signalState(game.time, axis);
      u.value.set(st === 'red' ? 1 : 0, st === 'yellow' ? 1 : 0, st === 'green' ? 1 : 0);
    }
    wind.uniforms.time.value = game.time;
    p = weather.apply(day.update(dt));
    atmosphere.apply(p);
    lighting.apply(p);
    renderer.toneMappingExposure = p.exposure;
    rig.input(input, dt);
    if (game.mode === 'foot') {
      player.input(input, rig.moveYaw);
      const nearBy = interactions.update(player.position);
      $('prompt').style.display = nearBy ? 'block' : 'none';
      if (nearBy) $('prompt').innerHTML = `<kbd>E</kbd>${nearBy.label}`;
      if (nearBy && (input.pressed('KeyE') || input.pressed('KeyF'))) { const t = nearBy.action(); if (t?.phys) { $('prompt').style.display = 'none'; enterVehicle(t); } }
    } else {
      const v = game.vehicle;
      Object.assign(v.phys.input, game.scripted ?? {
        throttle: input.held('KeyW') || input.held('ArrowUp') ? 1 : 0,
        brake: input.held('KeyS') || input.held('ArrowDown') ? 1 : 0,
        steer: input.axis('KeyD', 'KeyA') || input.axis('ArrowRight', 'ArrowLeft'),
        handbrake: input.held('Space') ? 1 : 0,
      });
      v.brake.value = v.phys.input.brake && v.speed > 0.5 ? 1 : 0;
      if (input.pressed('KeyR')) v.phys.reset();
      if (input.pressed('KeyH')) audio.horn();
      if (input.pressed('KeyE') || input.pressed('KeyF')) exitVehicle();
    }
    if (input.pressed('KeyT')) { day.hour = day.hour + 1; envDirty = true; }
    // colliders only near you: the map's static ones by cell, the parked cars' bodies by lot
    built.colliders.update(focus.x, focus.z);
    for (const c of lotChunks) {
      const d = Math.hypot(c.cx - focus.x, c.cz - focus.z), phys = d < 170;
      c.ring = d < LOT_DRAW ? 0 : 3;
      if (phys !== c.physics) { c.physics = phys; vehicles.onPhysics(c, phys); }
    }
    physics.step(dt);
    vehicles.update(focus);
    player.update(dt);
    const target = game.mode === 'car'
      ? { position: game.vehicle.position, quaternion: game.vehicle.quaternion, yaw: game.vehicle.yaw, inCar: true, speed: game.vehicle.speed, ignore: [game.vehicle.phys.body.handle], groundAt,
          eye: game.vehicle.visual.eye, steer: game.vehicle.phys.steer, vel: game.vehicle.phys.body.linvel() }
      : { position: player.position, yaw: player.state.yaw, inCar: false, speed: player.state.speed, ignore: [player.body.handle], groundAt };
    focus.copy(target.position);
    if (!game.freeCam) rig.update(dt, target);
    const h = player.human;
    h.mesh.visible = rig.state.mode !== 'first';
    glassInside.value = game.mode === 'car' && rig.state.mode === 'first' ? 1 : 0;
    if (game.mode === 'car') {
      const v = game.vehicle, e = v.visual.eye;
      h.mesh.position.set(e.x, e.y - 1.28, e.z - 0.08).applyQuaternion(v.quaternion).add(v.position);
      h.mesh.position.y += 0.08;
      h.mesh.quaternion.copy(v.quaternion);
      h.animate(dt, { sit: 1 });
    } else h.mesh.quaternion.identity().setFromAxisAngle(THREE.Object3D.DEFAULT_UP, player.state.yaw);
    built.update(focus);
    // navigation: re-plan once a second from where you are; arriving clears it
    routeFx.time.value = game.time;
    if (input.pressed('KeyM')) mapUi.show(!mapUi.open);
    // re-plan only when you leave the route (or every few seconds, for a one-way turn found on the way): a search
    // and a new route ribbon each second showed as a hitch
    if (nav.dest && game.time > nav.next) {
      nav.next = game.time + 0.5;
      const off = nav.route ? offRoute(nav.route.path, focus.x, focus.z) : Infinity;
      if (off > 14 || game.time > (nav.planned ?? 0) + 6) { nav.planned = game.time; reroute(); }
    }
    if (nav.dest && nav.route && Math.hypot(focus.x - nav.route.end[0], focus.z - nav.route.end[1]) < 12) { nav.dest = null; reroute(); nav.arrived = game.time + 3; }
    const rt = $('route');
    if (nav.route) { const L = nav.route.length; rt.style.display = 'block'; rt.textContent = `목적지까지 ${L >= 1000 ? (L / 1000).toFixed(1) + ' km' : Math.max(10, Math.round(L / 10) * 10) + ' m'}`; }
    else if (game.time < nav.arrived) { rt.style.display = 'block'; rt.textContent = '목적지에 도착했습니다'; }
    else rt.style.display = 'none';
    if (mapUi.open || (frameNo = (frameNo + 1) % 3) === 0) mapUi.draw(focus.x, focus.z, target.yaw, nav.route?.path, nav.route?.end);
    $('speed').textContent = target.inCar ? `${Math.round(Math.abs(target.speed) * 3.6)} km/h` : '';
    audio.update(dt, { speed: target.speed, inCar: target.inCar, throttle: game.vehicle?.phys.input.throttle ?? 0, rain: 0, windy: 0.2, inCity: 1, nearSea: 0, slip: 0,
      grounded: player.state.grounded, walkSpeed: player.state.speed });
    atmosphere.update(dt, p, envDirty);
    envDirty = false;
    input.endFrame();
  }

  step(0);
  await renderer.compileAsync(scene, camera);
  atmosphere.refreshEnvironment();
  // warm-up, behind the loading screen: draw one frame with every object shown and none culled, so the GPU sets
  // up each mesh's buffers and pipelines now and not the first time you walk up to it (that showed as a hitch of
  // up to half a second); then everything goes back as it was
  if (params.get('warm') !== '0') {
    const saved = [];
    scene.traverse((o) => {
      if (o.isMesh && !o.geometry?.attributes?.position) return;
      saved.push([o, o.visible, o.frustumCulled]);
      o.visible = true; o.frustumCulled = false;
    });
    lighting.beforeRender();
    post.render();
    await new Promise((r) => requestAnimationFrame(r));
    for (const [o, v, f] of saved) { o.visible = v; o.frustumCulled = f; }
  }
  if (params.get('warm') === '0') { lighting.beforeRender(); post.render(); await new Promise((r) => requestAnimationFrame(r)); }
  built.signDesigns?.release?.();
  scene.getObjectByName('map-named-signs')?.userData.release?.();
  let last = performance.now();
  const fps = { frames: 0, t: last, value: 0 };
  function loop() {
    const now = performance.now();
    step(Math.min((now - last) / 1000, 1 / 20));
    last = now;
    lighting.beforeRender();
    post.render();
    fps.frames++;
    if (now - fps.t > 1000) { fps.value = (fps.frames * 1000) / (now - fps.t); fps.frames = 0; fps.t = now; }
  }
  renderer.setAnimationLoop(loop);
  $('loading').remove();

  window.__real = {
    map, built, scene, camera, renderer, physics, player, vehicles, rig, game, day, car,
    setHour: (hr) => { day.hour = hr; envDirty = true; },
    enterCar: () => car && enterVehicle(car),
    exitCar: () => game.vehicle && exitVehicle(),
    view: (mode) => { rig.state.mode = mode; },
    teleport: (x, z) => (game.vehicle ? game.vehicle.phys.body.setTranslation({ x, y: 1, z }, true) : player.teleport(x, 1, z)),
    drive: (inp) => { game.scripted = inp ? { throttle: 0, brake: 0, steer: 0, handbrake: 0, ...inp } : null; },
    step: (n = 1, dt = 1 / 60) => { for (let k = 0; k < n; k++) step(dt); },
    /** a fixed camera for looking around (null: back to the rig) */
    look: (pos, at, fov = 55) => {
      game.freeCam = pos ? { pos, at } : null;
      if (!pos) return;
      camera.position.set(...pos); camera.lookAt(...at); camera.fov = fov; camera.updateProjectionMatrix(); lighting.cameraChanged();
    },
    stats: () => ({ fps: +fps.value.toFixed(1), drawCalls: renderer.info.render.drawCalls, triangles: renderer.info.render.triangles, pos: focus.toArray().map((v) => +v.toFixed(1)) }),
  };
}

boot().catch((e) => { console.error(e); $('loading').textContent = `불러오지 못했습니다: ${e.message ?? e}`; });
