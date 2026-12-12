// Cars built the way a modeller would block them out, from a few curves per model:
//   - the body is lofted. Each station along the car is a rounded section (boxy-round, narrowing toward the top,
//     tucked under at the sill) sized by the model's top, bottom and plan curves, with the wheel arches carved
//     out of it.
//   - the glasshouse is a second loft sitting on the beltline: raked windscreen, roof with a crown, rear screen,
//     and A, B and C pillars.
//   - then bumpers, grille, lamps, number plates, mirrors, door handles, skirts and exhaust, and wheels with a
//     rounded tyre, five spokes and a brake disc.
// Every part carries a part id. One material per paint colour shades them all, so a parked car is one draw. The
// paint and glass reflect the sky gradient, and the shader draws door shut-lines. The player's cars also get
// see-through glass and an interior (dash, seats, steering wheel), so the in-car view works. Two LODs: the near
// one is about 12k triangles, the far one about 1.5k.
import * as THREE from 'three/webgpu';
import {
  attribute, vec3, vec2, float, mix, step, smoothstep, abs, max, pow, dot, normalize, reflect, fract, time,
  positionGeometry, normalGeometry, positionWorld, normalWorld, cameraPosition, uniform,
} from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { CAR_SPECS } from './vehiclePhysics.js';
import { CAR_COLORS, POLICE_COLOR } from '../world/gen.js';
import { lin } from '../lib/core.js';
import { glbCarReady, createGlbCarVisual } from './glbCars.js';

export const PART = { PAINT: 0, GLASS: 1, TRIM: 2, CHROME: 3, HEAD: 4, TAIL: 5, SIGN: 6, PLATE: 7, RUBBER: 8, INTERIOR: 9, AMBER: 10, GAUGE: 11, SIREN: 12 };

// ------------------------------------------------------------------------------------------------ curves

/** A smooth function y(z) through [z, y] points (cubic Hermite, Catmull-Rom tangents). */
function curve(pts) {
  const p = [...pts].sort((a, b) => a[0] - b[0]);
  const n = p.length;
  const m = p.map((_, i) => {
    if (i === 0) return (p[1][1] - p[0][1]) / (p[1][0] - p[0][0]);
    if (i === n - 1) return (p[n - 1][1] - p[n - 2][1]) / (p[n - 1][0] - p[n - 2][0]);
    return (p[i + 1][1] - p[i - 1][1]) / (p[i + 1][0] - p[i - 1][0]);
  });
  return (z) => {
    if (z <= p[0][0]) return p[0][1];
    if (z >= p[n - 1][0]) return p[n - 1][1];
    let i = 0;
    while (z > p[i + 1][0]) i++;
    const h = p[i + 1][0] - p[i][0], t = (z - p[i][0]) / h, t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * p[i][1] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * p[i + 1][1] + (t3 - t2) * h * m[i + 1];
  };
}

// The models. z runs forward (+z is the nose), y up from the ground, all in metres. `top` is the body's upper line
// (bonnet, scuttle, deck, boot lid), `bot` its underside, `half` its half-width in plan. `cab` is the glasshouse:
// windscreen base zA, roof from zRF to zRR, rear screen base zC, roof height and half-width, B pillar.
// `doors` are the shut-lines and `eye` is the driver's head.
const MODELS = [
  { // sedan
    zF: 2.33, zR: -2.33,
    top: [[2.33, 0.64], [2.15, 0.74], [1.6, 0.83], [1.05, 0.9], [-1.45, 0.97], [-1.75, 1.0], [-2.15, 0.98], [-2.33, 0.88]],
    bot: [[2.33, 0.36], [2.05, 0.27], [-2.0, 0.28], [-2.33, 0.4]],
    half: [[2.33, 0.78], [2.15, 0.86], [1.75, 0.89], [-1.9, 0.89], [-2.2, 0.86], [-2.33, 0.8]],
    cab: { zA: 1.05, zRF: 0.12, zRR: -0.85, zC: -1.5, roof: 1.43, roofW: 0.64, crown: 0.025, zB: -0.32 },
    doors: [1.0, -0.32, -1.42], belt: 0.93, eye: { x: 0.36, y: 1.26, z: -0.25 }, tailBar: true,
  },
  { // coupe
    zF: 2.2, zR: -2.2,
    top: [[2.2, 0.56], [2.0, 0.66], [1.3, 0.75], [0.75, 0.8], [-1.6, 0.86], [-2.05, 0.84], [-2.2, 0.74]],
    bot: [[2.2, 0.3], [1.92, 0.22], [-1.92, 0.23], [-2.2, 0.34]],
    half: [[2.2, 0.8], [2.0, 0.9], [1.6, 0.92], [-1.6, 0.92], [-2.05, 0.88], [-2.2, 0.82]],
    cab: { zA: 0.75, zRF: -0.18, zRR: -0.98, zC: -1.82, roof: 1.18, roofW: 0.6, crown: 0.02, zB: null },
    doors: [0.7, -0.78], belt: 0.82, eye: { x: 0.37, y: 1.07, z: -0.55 }, tailBar: false,
  },
  { // suv
    zF: 2.35, zR: -2.35,
    top: [[2.35, 0.9], [2.2, 1.02], [1.75, 1.1], [1.25, 1.14], [-2.15, 1.19], [-2.35, 1.12]],
    bot: [[2.35, 0.5], [2.05, 0.42], [-2.05, 0.43], [-2.35, 0.52]],
    half: [[2.35, 0.84], [2.15, 0.94], [1.85, 0.96], [-2.1, 0.96], [-2.35, 0.89]],
    cab: { zA: 1.25, zRF: 0.55, zRR: -2.0, zC: -2.27, roof: 1.8, roofW: 0.76, crown: 0.02, zB: 0.0 },
    doors: [1.2, 0.0, -1.22], belt: 1.17, eye: { x: 0.38, y: 1.56, z: 0.08 }, tailBar: false, rails: true,
  },
];
MODELS[3] = { ...MODELS[0], sign: true };   // the cab is a sedan with a roof sign
MODELS[4] = { // hatchback: short, tall, a near-vertical tailgate
  zF: 1.95, zR: -1.95,
  top: [[1.95, 0.66], [1.8, 0.76], [1.35, 0.86], [0.85, 0.92], [-1.5, 0.98], [-1.8, 0.98], [-1.95, 0.9]],
  bot: [[1.95, 0.36], [1.7, 0.27], [-1.7, 0.28], [-1.95, 0.38]],
  half: [[1.95, 0.74], [1.8, 0.82], [1.45, 0.85], [-1.6, 0.85], [-1.85, 0.82], [-1.95, 0.76]],
  cab: { zA: 0.85, zRF: 0.0, zRR: -1.42, zC: -1.84, roof: 1.5, roofW: 0.62, crown: 0.02, zB: -0.34 },
  doors: [0.8, -0.34, -1.3], belt: 0.95, eye: { x: 0.35, y: 1.3, z: -0.42 }, spoiler: true,
  wheel: { spokes: 7, w: 0.215 },
};
MODELS[5] = { // pickup: crew cab, open bed, big grille
  zF: 2.65, zR: -2.65,
  top: [[2.65, 1.0], [2.5, 1.12], [2.1, 1.2], [1.3, 1.25], [0.9, 1.27], [-2.55, 1.31], [-2.65, 1.29]],
  bot: [[2.65, 0.55], [2.35, 0.48], [-2.4, 0.5], [-2.65, 0.6]],
  half: [[2.65, 0.9], [2.45, 0.98], [2.1, 1.0], [-2.5, 1.0], [-2.65, 0.97]],
  cab: { zA: 1.3, zRF: 0.62, zRR: -0.6, zC: -0.72, roof: 1.95, roofW: 0.8, crown: 0.015, zB: -0.14 },
  doors: [1.25, -0.14, -0.66], belt: 1.27, eye: { x: 0.4, y: 1.72, z: -0.06 },
  bed: { z0: -2.6, z1: -0.82, depth: 0.5 }, bigGrille: true, steps: true,
  wheel: { spokes: 6, w: 0.27 },
};
MODELS[6] = { // supercar: mid-engined, low and wide, a wing on the tail
  zF: 2.25, zR: -2.25,
  top: [[2.25, 0.52], [2.08, 0.64], [1.7, 0.8], [1.2, 0.86], [0.65, 0.87], [-1.3, 0.95], [-2.05, 0.95], [-2.25, 0.86]],
  bot: [[2.25, 0.28], [2.0, 0.2], [-1.9, 0.21], [-2.25, 0.3]],
  half: [[2.25, 0.82], [2.05, 0.94], [1.4, 0.98], [0.3, 0.95], [-1.4, 1.0], [-2.05, 0.96], [-2.25, 0.88]],
  cab: { zA: 0.65, zRF: -0.25, zRR: -0.85, zC: -1.75, roof: 1.2, roofW: 0.56, crown: 0.015, zB: null },
  doors: [0.6, -0.85], belt: 0.88, eye: { x: 0.38, y: 1.05, z: -0.62 }, wing: true, intakes: true, slimLamps: true,
  wheel: { spokes: 10, w: 0.27 },
};
MODELS[7] = { // van: one tall box, panel sides, a sliding door
  zF: 2.5, zR: -2.5,
  top: [[2.5, 0.95], [2.35, 1.08], [2.0, 1.15], [1.6, 1.18], [-2.4, 1.2], [-2.5, 1.15]],
  bot: [[2.5, 0.5], [2.25, 0.42], [-2.3, 0.44], [-2.5, 0.52]],
  half: [[2.5, 0.86], [2.3, 0.96], [2.0, 0.99], [-2.4, 0.99], [-2.5, 0.95]],
  cab: { zA: 1.6, zRF: 0.95, zRR: -2.3, zC: -2.44, roof: 2.25, roofW: 0.9, crown: 0.02, zB: 0.3 },
  doors: [1.58, 0.3, -0.55], belt: 1.18, eye: { x: 0.42, y: 1.8, z: 0.5 }, panel: true, bigGrille: true,
  wheel: { spokes: 6, w: 0.25 },
};
MODELS[8] = { ...MODELS[0], police: true, pushBar: true };   // police cruiser: the sedan with a light bar
MODELS[9] = { ...MODELS[1] };   // muscle car: only drawn from its glb; the coupe shape stands in if that fails to load
for (const M of MODELS) {
  if (M.f) continue;
  M.f = { top: curve(M.top), bot: curve(M.bot), half: curve(M.half) };
}

// ------------------------------------------------------------------------------------------------ mesh helpers

class Builder {
  constructor() { this.p = []; this.part = []; this.idx = []; }
  v(x, y, z, part) { this.p.push(x, y, z); this.part.push(part); return this.p.length / 3 - 1; }
  quad(a, b, c, d) { this.idx.push(a, b, c, a, c, d); }
  tri(a, b, c) { this.idx.push(a, b, c); }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('aPart', new THREE.Float32BufferAttribute(this.part, 1));
    g.setIndex(this.idx);
    g.computeVertexNormals();
    return g;
  }
}

/** Flip a closed-ish shape's winding if most faces point at `center` instead of away from it. */
function orient(g, center) {
  const p = g.attributes.position, idx = g.index.array;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3(), m = new THREE.Vector3();
  let score = 0;
  for (let i = 0; i < idx.length; i += 3) {
    a.fromBufferAttribute(p, idx[i]); b.fromBufferAttribute(p, idx[i + 1]); c.fromBufferAttribute(p, idx[i + 2]);
    n.subVectors(c, b).cross(m.subVectors(a, b));
    m.copy(a).add(b).add(c).divideScalar(3).sub(center);
    score += Math.sign(n.dot(m));
  }
  if (score > 0) {
    for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; }
    g.index.needsUpdate = true;
    g.computeVertexNormals();
  }
  return g;
}

/** Any three.js geometry → non-indexed, position/normal/aPart only. */
export function tag(geometry, part) {
  for (const k of Object.keys(geometry.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'aPart') geometry.deleteAttribute(k);
  if (!geometry.attributes.aPart) geometry.setAttribute('aPart', new THREE.Float32BufferAttribute(new Float32Array(geometry.attributes.position.count).fill(part), 1));
  return geometry.index ? geometry.toNonIndexed() : geometry;
}

export const rbox = (w, h, d, r, part, lod, x = 0, y = 0, z = 0) => {
  const g = lod ? new THREE.BoxGeometry(w, h, d) : new RoundedBoxGeometry(w, h, d, 1, Math.min(r, w / 2, h / 2, d / 2) * 0.999);
  g.translate(x, y, z);
  return tag(g, part);
};

/** Keep the triangles whose three vertices all satisfy `keep(part)`. */
function filterTriangles(g, keep) {
  const src = g.index ? g.toNonIndexed() : g;
  const P = src.attributes.position.array, N = src.attributes.normal.array, A = src.attributes.aPart.array;
  const p = [], n = [], a = [];
  for (let t = 0; t < A.length; t += 3) {
    if (!(keep(A[t]) && keep(A[t + 1]) && keep(A[t + 2]))) continue;
    for (let k = t; k < t + 3; k++) { p.push(P[k * 3], P[k * 3 + 1], P[k * 3 + 2]); n.push(N[k * 3], N[k * 3 + 1], N[k * 3 + 2]); a.push(A[k]); }
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
  out.setAttribute('aPart', new THREE.Float32BufferAttribute(a, 1));
  return out;
}

const spow = (v, e) => Math.sign(v) * Math.abs(v) ** e;

// ------------------------------------------------------------------------------------------------ body

function bodyLoft(M, spec, lod) {
  const S = lod ? 22 : 76, R = lod ? 4 : 12;   // stations, segments per half ring
  const B = new Builder();
  const { top, bot, half } = M.f;
  const ar = spec.radius + 0.075, acy = spec.radius + 0.03;
  const rings = [], zs = [], sns = [];
  const E = 0.42;                                       // section exponent: < 0.5 is boxy with round corners
  for (let s = 0; s <= S; s++) {
    // stations bunch up toward the ends so the noses round off cleanly
    const u = s / S, uu = 0.5 - 0.5 * Math.cos(u * Math.PI);
    const z = M.zR + (M.zF - M.zR) * (0.35 * u + 0.65 * uu);
    const d = Math.min(z - M.zR, M.zF - z), Rr = 0.12;
    const round = d < Rr ? 1 - 0.13 * (1 - Math.sqrt(Math.max(0, 1 - (1 - d / Rr) ** 2))) : 1;
    const y0 = bot(z), y1 = top(z), w = half(z) * round;
    const ym = (y0 + y1) / 2, hh = ((y1 - y0) / 2) * (0.92 + 0.08 * round);
    const ring = [];
    zs.push(z);
    for (let k = 0; k < 2 * R; k++) {
      const phi = -Math.PI / 2 + (k * Math.PI) / R;
      const sn = Math.sin(phi), cs = Math.cos(phi);
      if (s === 0) sns.push(sn);
      let x = w * spow(cs, E), y = ym + hh * spow(sn, E);
      x *= 1 - 0.075 * Math.max(0, sn) ** 2;           // tumblehome: the shoulder leans in
      x *= 1 - 0.07 * Math.max(0, -sn) ** 3;           // and the sill tucks under
      if (Math.abs(x) > 0.42) for (const wz of [spec.wheelZ, -spec.wheelZ]) {
        const dz = z - wz;
        if (Math.abs(dz) < ar) { const ay = acy + Math.sqrt(ar * ar - dz * dz); if (y < ay) y = ay; }
      }
      ring.push(B.v(x, y, z, PART.PAINT));   // one part per loft: a blended part id would pass through every other part's colour
    }
    rings.push(ring);
  }
  const RN = 2 * R;
  // the hull is open on top under the glasshouse, so the cabin is a real space you can see into and sit in
  const C = M.cab;
  const bed = M.bed;
  const open = (s, k) => sns[k] > 0.72 && ((zs[s] > C.zC + 0.04 && zs[s] < C.zA - 0.04) || (bed && zs[s] > bed.z0 && zs[s] < bed.z1));
  for (let s = 0; s < S; s++) for (let k = 0; k < RN; k++) {
    const k2 = (k + 1) % RN;
    if (open(s, k) && open(s, k2) && open(s + 1, k) && open(s + 1, k2)) continue;
    B.quad(rings[s][k], rings[s][k2], rings[s + 1][k2], rings[s + 1][k]);
  }
  const g = orient(B.geometry(), new THREE.Vector3(0, (top(0) + bot(0)) / 2, 0));
  // flat end caps with their own vertices, so the nose and tail have a crisp edge
  const caps = [];
  for (const [ri, sign] of [[S, 1], [0, -1]]) {
    const C = new Builder();
    const ids = rings[ri].map((id) => C.v(g.attributes.position.getX(id), g.attributes.position.getY(id), g.attributes.position.getZ(id), PART.PAINT));
    let cx = 0, cy = 0, cz = 0;
    for (const id of rings[ri]) { cx += g.attributes.position.getX(id); cy += g.attributes.position.getY(id); cz += g.attributes.position.getZ(id); }
    const c = C.v(cx / RN, cy / RN, cz / RN, PART.PAINT);
    for (let k = 0; k < RN; k++) C.tri(c, ids[k], ids[(k + 1) % RN]);
    const cap = orient(C.geometry(), new THREE.Vector3(0, cy / RN, cz / RN - sign));
    caps.push(tag(cap, PART.PAINT));
  }
  return [tag(g, PART.PAINT), ...caps];
}

function cabinLoft(M, lod) {
  const C = M.cab, { top, half } = M.f;
  const S = lod ? 12 : 56;
  const baseA = top(C.zA), baseC = top(C.zC);
  const roofAt = (z) => {
    if (z >= C.zRF) { const t = (C.zA - z) / (C.zA - C.zRF); return baseA + (C.roof - baseA) * (t * (1.18 - 0.18 * t)); }
    if (z <= C.zRR) { const t = (z - C.zC) / (C.zRR - C.zC); return baseC + (C.roof - baseC) * Math.pow(t, 0.75); }
    const t = (z - C.zRR) / (C.zRF - C.zRR);
    return C.roof + C.crown * Math.sin(t * Math.PI);
  };
  const B = new Builder();
  const rows = [];
  const rr = 0.07;
  for (let s = 0; s <= S; s++) {
    const z = C.zC + ((C.zA - C.zC) * s) / S;
    const base = top(z) - 0.012, roof = Math.max(base + 0.002, roofAt(z));
    const h = roof - base;
    const w0 = half(z) * 0.93 - 0.05, w1 = Math.min(w0, C.roofW);
    const r = Math.min(rr, h * 0.5);
    // half profile from the beltline up to the roof's centre
    const prof = [
      [w0, base], [w0 + (w1 - w0) * 0.45, base + (h - r) * 0.45], [w1, roof - r],
      [w1 - r * (1 - Math.cos(Math.PI / 6)), roof - r * (1 - Math.sin(Math.PI / 6))],
      [w1 - r * (1 - Math.cos(Math.PI / 3)), roof - r * (1 - Math.sin(Math.PI / 3))],
      [w1 - r, roof], [(w1 - r) * 0.5, roof + 0.012], [0, roof + 0.016],
    ];
    const roofZone = z <= C.zRF + 0.01 && z >= C.zRR - 0.01;
    const partOf = (i) => {
      if (i === 0) return PART.TRIM;                                       // window seal
      if (i <= 2) {                                                        // side glass, broken by pillars
        if (C.zB !== null && Math.abs(z - C.zB) < 0.07) return PART.TRIM;  // B pillar
        if (M.panel && z < C.zB && z > C.zRR - 0.01) return PART.PAINT;    // a van's blind panel sides
        if (z > C.zRF) return i === 2 ? PART.PAINT : PART.GLASS;          // A pillar along the screen's edge
        if (z < C.zRR) return i === 2 || z < C.zRR - 0.28 ? PART.PAINT : PART.GLASS;   // C pillar
        return PART.GLASS;
      }
      if (roofZone) return PART.PAINT;                                     // roof
      return i <= 3 ? PART.PAINT : PART.GLASS;                             // screens, framed by the pillars
    };
    const row = [];
    for (let i = 0; i < prof.length; i++) row.push(B.v(prof[i][0], prof[i][1], z, partOf(i)));
    for (let i = prof.length - 2; i >= 0; i--) row.push(B.v(-prof[i][0], prof[i][1], z, partOf(i)));
    rows.push(row);
  }
  for (let s = 0; s < S; s++) for (let k = 0; k < rows[s].length - 1; k++) B.quad(rows[s][k], rows[s][k + 1], rows[s + 1][k + 1], rows[s + 1][k]);
  const g = orient(B.geometry(), new THREE.Vector3(0, top(0) + 0.1, (C.zA + C.zC) / 2));
  return { geometry: g, roofAt };
}

function details(M, spec, lod, roofAt) {
  const { top, bot, half } = M.f;
  const parts = [];
  const W = half(0);
  const add = (g) => parts.push(g);
  // bumpers: dark lower valance, a body-colour face above it
  for (const [z, s] of [[M.zF, 1], [M.zR, -1]]) {
    const y0 = bot(z);
    add(rbox(half(z - s * 0.08) * 2 - 0.08, 0.17, 0.22, 0.06, PART.TRIM, lod, 0, y0 + 0.07, z - s * 0.06));
    add(rbox(half(z - s * 0.1) * 2 - 0.1, 0.12, 0.2, 0.05, PART.PAINT, lod, 0, y0 + 0.2, z - s * 0.065));
  }
  // grille with a chrome surround
  const gy = (top(M.zF) + bot(M.zF)) / 2 + (M.bigGrille ? 0.06 : 0.04);
  const gw = M.bigGrille ? 1.2 : M.slimLamps ? 0.6 : 0.86, gh = M.bigGrille ? 0.3 : M.slimLamps ? 0.08 : 0.15;
  add(rbox(gw, gh, 0.05, 0.02, M.slimLamps ? PART.TRIM : PART.CHROME, lod, 0, gy, M.zF + 0.006));
  add(rbox(gw - 0.06, gh - 0.04, 0.05, 0.015, PART.TRIM, lod, 0, gy, M.zF + 0.016));
  const bars = M.bigGrille ? 5 : M.slimLamps ? 0 : 3;
  if (!lod) for (let k = 0; k < bars; k++) add(rbox(gw - 0.08, 0.012, 0.03, 0.005, PART.CHROME, lod, 0, gy - (gh - 0.06) / 2 + (k * (gh - 0.06)) / Math.max(1, bars - 1), M.zF + 0.035));
  if (M.bigGrille && !lod) for (const sx of [-1, 0, 1]) add(rbox(0.025, gh - 0.05, 0.03, 0.008, PART.CHROME, lod, sx * gw * 0.3, gy, M.zF + 0.036));
  // lamps: headlamps with amber corners, tail lamps (a light bar across the sedan's boot)
  const hy = top(M.zF) - 0.075, ty = top(M.zR) - 0.1;
  for (const sx of [-1, 1]) {
    const hw = half(M.zF);
    if (M.slimLamps) add(rbox(0.4, 0.045, 0.06, 0.02, PART.HEAD, lod, sx * (hw - 0.3), hy + 0.01, M.zF + 0.005));
    else add(rbox(M.bigGrille ? 0.26 : 0.32, M.bigGrille ? 0.16 : 0.095, 0.06, 0.03, PART.HEAD, lod, sx * (hw - (M.bigGrille ? 0.17 : 0.27)), hy - (M.bigGrille ? 0.04 : 0), M.zF + 0.005));
    add(rbox(0.09, 0.07, 0.05, 0.02, PART.AMBER, lod, sx * (hw - 0.07), hy - 0.005, M.zF - 0.01));
    const tw = half(M.zR);
    add(rbox(0.38, 0.12, 0.05, 0.03, PART.TAIL, lod, sx * (tw - 0.26), ty, M.zR - 0.005));
    if (!lod) add(rbox(0.12, 0.05, 0.04, 0.015, PART.HEAD, lod, sx * (tw - 0.52), ty - 0.04, M.zR - 0.008));   // reversing light
  }
  if (M.tailBar && !lod) add(rbox(half(M.zR) * 2 - 0.9, 0.035, 0.03, 0.012, PART.TAIL, lod, 0, ty + 0.02, M.zR - 0.006));
  // number plates
  add(rbox(0.52, 0.12, 0.02, 0.008, PART.PLATE, lod, 0, bot(M.zF) + 0.2, M.zF + 0.04));
  add(rbox(0.52, 0.12, 0.02, 0.008, PART.PLATE, lod, 0, ty - 0.2, M.zR - 0.01));
  if (M.police) {   // light bar: a dark base, red on the left, blue on the right (lit by the shader)
    const lz = (M.cab.zRF + M.cab.zRR) / 2 + 0.1, ly = M.cab.roof + 0.04;
    add(rbox(1.1, 0.05, 0.3, 0.02, PART.TRIM, lod, 0, ly, lz));
    for (const sx of [-1, 1]) add(rbox(0.5, 0.08, 0.24, 0.03, PART.SIREN, lod, sx * 0.27, ly + 0.06, lz));
  }
  if (M.wing) {     // rear wing on two stalks
    const wz = M.zR + 0.28, wy = top(wz) + 0.26;
    for (const sx of [-1, 1]) add(rbox(0.04, 0.26, 0.12, 0.015, PART.TRIM, lod, sx * 0.45, wy - 0.13, wz));
    const wing = rbox(half(wz) * 2 - 0.12, 0.035, 0.3, 0.015, PART.TRIM, lod, 0, 0, 0);
    wing.rotateX(-0.12); wing.translate(0, wy, wz - 0.02);
    add(wing);
  }
  if (lod) return parts;
  // mirrors on stalks
  const C = M.cab;
  for (const sx of [-1, 1]) {
    const mz = C.zA - 0.18, mx = half(mz) * 0.93 + 0.07;
    add(rbox(0.1, 0.035, 0.05, 0.012, PART.TRIM, lod, sx * (mx - 0.06), top(mz) + 0.02, mz));
    add(rbox(0.13, 0.11, 0.16, 0.045, PART.PAINT, lod, sx * (mx + 0.04), top(mz) + 0.065, mz - 0.03));
    add(rbox(0.02, 0.085, 0.12, 0.02, PART.GLASS, lod, sx * (mx + 0.005), top(mz) + 0.065, mz - 0.05));
  }
  // door handles, just under the shoulder line, near the rear edge of each door
  const handleZ = M.doors.length === 3 ? [M.doors[1] + 0.14, M.doors[2] + 0.14] : [M.doors[1] + 0.16];
  for (const z of handleZ) for (const sx of [-1, 1]) add(rbox(0.15, 0.032, 0.03, 0.012, PART.CHROME, lod, sx * (half(z) * 0.975 + 0.008), M.belt - 0.085, z));
  // side skirts between the arches
  const ar = spec.radius + 0.075;
  const len = 2 * spec.wheelZ - 2 * ar - 0.08;
  for (const sx of [-1, 1]) add(rbox(0.05, 0.07, len, 0.02, PART.TRIM, lod, sx * (half(0) * 0.93), bot(0) + 0.05, 0));
  // exhaust
  const ex = new THREE.CylinderGeometry(0.038, 0.038, 0.16, 12, 1);
  ex.rotateX(Math.PI / 2); ex.translate(-W * 0.5, bot(M.zR) + 0.07, M.zR - 0.02);
  add(tag(ex, PART.CHROME));
  // roof rails, roof sign, aerial
  const roofY = C.roof;
  if (M.rails) for (const sx of [-1, 1]) {
    add(rbox(0.05, 0.05, (C.zRF - C.zRR) * 0.95, 0.02, PART.TRIM, lod, sx * (C.roofW - 0.1), roofY + 0.05, (C.zRF + C.zRR) / 2));
  }
  if (M.sign) add(rbox(0.72, 0.19, 0.25, 0.06, PART.SIGN, lod, 0, roofY + 0.11, (C.zRF + C.zRR) / 2));
  parts.push(...extras(M, spec, roofAt));
  const ae = new THREE.CylinderGeometry(0.006, 0.01, 0.32, 5, 1);
  ae.rotateX(-0.45); ae.translate(0, roofAt(C.zRR + 0.1) + 0.14, C.zRR + 0.05);
  add(tag(ae, PART.TRIM));
  return parts;
}

/** The near-LOD trim that makes each model read as itself: wipers, fog lamps, repeaters, beds, wings, bars. */
function extras(M, spec, roofAt) {
  const { top, bot, half } = M.f;
  const C = M.cab;
  const parts = [];
  const add = (g) => parts.push(g);
  // windscreen wipers, parked at the base of the screen
  for (const sx of [-1, 1]) {
    const w = rbox(0.5, 0.018, 0.025, 0.008, PART.TRIM, 0, 0, 0, 0);
    w.rotateZ(sx * 0.08); w.translate(sx * 0.27 - 0.05, top(C.zA) + 0.025, C.zA - 0.05);
    add(w);
  }
  // fog lamps low in the bumper, side repeaters on the front wings
  for (const sx of [-1, 1]) {
    if (!M.slimLamps) add(rbox(0.12, 0.06, 0.04, 0.02, PART.HEAD, 0, sx * (half(M.zF) - 0.28), bot(M.zF) + 0.15, M.zF + 0.012));
    const rz = (C.zA + spec.wheelZ) / 2;
    add(rbox(0.02, 0.025, 0.07, 0.01, PART.AMBER, 0, sx * (half(rz) * 0.955 + 0.01), M.belt - 0.03, rz));
  }
  // lower intake in the front bumper
  add(rbox(half(M.zF) * 1.1, 0.07, 0.04, 0.02, PART.TRIM, 0, 0, bot(M.zF) + 0.06, M.zF + 0.02));
  // third brake light at the top of the rear screen
  if (!M.wing && !M.bed) add(rbox(0.32, 0.03, 0.03, 0.01, PART.TAIL, 0, 0, roofAt(C.zRR - 0.03) - 0.035, C.zRR - 0.05));
  if (M.spoiler) {
    const sp = rbox(C.roofW * 2 - 0.08, 0.03, 0.2, 0.012, PART.PAINT, 0, 0, 0, 0);
    sp.rotateX(0.15); sp.translate(0, roofAt(C.zRR) + 0.02, C.zRR - 0.06);
    add(sp);
  }
  if (M.intakes) for (const sx of [-1, 1]) {   // side intakes ahead of the rear wheels, a diffuser under the tail
    const z = -spec.wheelZ + 0.7;
    add(rbox(0.06, 0.2, 0.5, 0.03, PART.TRIM, 0, sx * (half(z) * 0.96), M.belt - 0.22, z));
  }
  if (M.intakes) for (let k = -2; k <= 2; k++) add(rbox(0.02, 0.1, 0.3, 0.008, PART.TRIM, 0, k * 0.2, bot(M.zR) + 0.04, M.zR + 0.12));
  if (M.bed) {   // the bed: liner floor, inner walls, bulkhead and tailgate, wheel-well humps
    const b = M.bed, zm = (b.z0 + b.z1) / 2, L = b.z1 - b.z0;
    const w = half(zm) * 0.705 - 0.02, yTop = top(zm), yF = yTop - b.depth;
    const yEdge = (top(zm) + bot(zm)) / 2 + ((top(zm) - bot(zm)) / 2) * 0.94;
    add(rbox(w * 2 + 0.04, 0.04, L, 0.01, PART.TRIM, 0, 0, yF, zm));
    for (const sx of [-1, 1]) add(rbox(0.04, yEdge - yF + 0.02, L, 0.01, PART.TRIM, 0, sx * w, (yEdge + yF) / 2, zm));
    for (const z of [b.z1 - 0.03, b.z0 + 0.03]) add(rbox(w * 2 + 0.04, yTop - yF + 0.04, 0.04, 0.01, PART.TRIM, 0, 0, (yTop + yF) / 2, z));
    for (const sx of [-1, 1]) add(rbox(0.28, 0.24, 1.0, 0.06, PART.TRIM, 0, sx * (w - 0.14), yF + 0.12, -spec.wheelZ));
    for (let k = 1; k < 6; k++) add(rbox(0.04, 0.015, L - 0.1, 0.005, PART.TRIM, 0, -w + (k * w * 2) / 6, yF + 0.025, zm));   // floor ribs
    add(rbox(0.12, 0.08, 0.12, 0.02, PART.CHROME, 0, 0, bot(M.zR) + 0.0, M.zR - 0.06));   // tow hitch
    add(rbox(0.5, 0.03, 0.03, 0.01, PART.CHROME, 0, 0, yTop - 0.12, M.zR - 0.015));       // tailgate handle
  }
  if (M.steps) for (const sx of [-1, 1]) {
    const len = 2 * spec.wheelZ - 2 * (spec.radius + 0.12);
    add(rbox(0.16, 0.04, len, 0.015, PART.TRIM, 0, sx * (half(0) + 0.02), bot(0) - 0.03, 0));
  }
  if (M.pushBar) {
    const z = M.zF + 0.16, y0 = bot(M.zF) + 0.12;
    for (const sx of [-1, 1]) add(rbox(0.05, 0.5, 0.05, 0.015, PART.TRIM, 0, sx * 0.32, y0 + 0.25, z));
    for (const y of [y0 + 0.12, y0 + 0.42]) add(rbox(0.8, 0.045, 0.05, 0.015, PART.TRIM, 0, 0, y, z + 0.01));
    for (const sx of [-1, 1]) add(rbox(0.04, 0.03, 0.025, 0.01, PART.SIREN, 0, sx * 0.25, y0 + 0.42, z + 0.04));
  }
  return parts;
}

function interiorParts(M, spec) {
  const { top, half } = M.f;
  const C = M.cab, e = M.eye;
  const parts = [];
  const add = (g) => parts.push(g);
  const seatY = e.y - 0.74;                       // cushion top, from where the driver's eyes are
  const floor = Math.min(M.f.bot(0) + 0.1, seatY - 0.2);
  const inner = half(e.z) * 0.9 - 0.06;
  // floor, so the road never shows through the car
  add(rbox(inner * 2, 0.04, C.zA - C.zC + 0.4, 0.01, PART.INTERIOR, false, 0, floor, (C.zA + C.zC) / 2));
  // dashboard under the screen, with an instrument binnacle in front of the driver
  // the dash runs from the foot of the screen back to just ahead of the wheel, however far that is
  const dFront = C.zA - 0.045, dBack = e.z + 0.705, dz = dBack + 0.275, dy = Math.min(top(C.zA) - 0.13, e.y - 0.33);
  add(rbox(inner * 2, 0.2, dFront - dBack, 0.06, PART.INTERIOR, false, 0, dy, (dFront + dBack) / 2));
  add(rbox(0.3, 0.07, 0.13, 0.03, PART.INTERIOR, false, e.x, dy + 0.11, dz - 0.2));    // binnacle hood
  add(rbox(0.22, 0.05, 0.012, 0.008, PART.GAUGE, false, e.x, dy + 0.085, dz - 0.262)); // dials
  add(rbox(0.16, 0.06, 0.012, 0.006, PART.GAUGE, false, 0, dy + 0.02, dz - 0.282));    // centre screen
  // centre console and door cards
  add(rbox(0.22, 0.2, 0.9, 0.05, PART.INTERIOR, false, 0, floor + 0.12, dz - 0.75));
  for (const sx of [-1, 1]) add(rbox(0.05, 0.3, C.zA - C.zC, 0.02, PART.INTERIOR, false, sx * (inner + 0.01), M.belt - 0.12, (C.zA + C.zC) / 2));
  // seats: cushions and reclined backs with headrests
  for (const sx of [-1, 1]) {
    const x = sx * e.x;
    add(rbox(0.5, 0.13, 0.52, 0.05, PART.INTERIOR, false, x, seatY - 0.065, e.z + 0.1));
    const back = rbox(0.5, 0.62, 0.13, 0.05, PART.INTERIOR, false, 0, 0.31, 0);
    back.rotateX(-0.22); back.translate(x, seatY - 0.02, e.z - 0.2);
    add(back);
    add(rbox(0.26, 0.18, 0.1, 0.04, PART.INTERIOR, false, x, seatY + 0.66, e.z - 0.36));
  }
  if (C.zC < e.z - 0.9) {
    const rz = Math.max(C.zC + 0.45, e.z - 1.0);
    add(rbox(inner * 2 - 0.1, 0.13, 0.48, 0.05, PART.INTERIOR, false, 0, seatY - 0.04, rz));
    const rb = rbox(inner * 2 - 0.1, 0.55, 0.12, 0.05, PART.INTERIOR, false, 0, 0.28, 0);
    rb.rotateX(-0.25); rb.translate(0, seatY, rz - 0.3);
    add(rb);
  }
  return parts;
}

function steeringGeometry() {
  const rim = new THREE.TorusGeometry(0.185, 0.022, 8, 28);
  const hub = new RoundedBoxGeometry(0.12, 0.1, 0.06, 1, 0.025);
  const s1 = new THREE.BoxGeometry(0.33, 0.035, 0.025);
  const s2 = new THREE.BoxGeometry(0.035, 0.17, 0.025); s2.translate(0, -0.09, 0);
  const column = new THREE.CylinderGeometry(0.03, 0.035, 0.3, 8); column.rotateX(Math.PI / 2); column.translate(0, 0, 0.16);
  return mergeGeometries([tag(rim, PART.INTERIOR), tag(hub, PART.INTERIOR), tag(s1, PART.INTERIOR), tag(s2, PART.INTERIOR), tag(column, PART.INTERIOR)]);
}

export function wheelGeometry(r, lod, style = {}) {
  const seg = lod ? 10 : 26, w = style.w ?? 0.235, ri = r * 0.68, N = style.spokes ?? 5;
  // tyre: a rounded section spun around the axle
  const prof = lod
    ? [[ri, -w / 2], [r, -w / 2], [r, w / 2], [ri, w / 2]]
    : [[ri, -w / 2], [r - 0.035, -w / 2], [r - 0.01, -w / 2 + 0.018], [r, -w / 2 + 0.05], [r, w / 2 - 0.05], [r - 0.01, w / 2 - 0.018], [r - 0.035, w / 2], [ri, w / 2]];
  const tyre = new THREE.LatheGeometry(prof.map(([a, b]) => new THREE.Vector2(a, b)), seg);
  tyre.rotateZ(-Math.PI / 2);   // lathe axis y → x
  const parts = [tag(tyre, PART.RUBBER)];
  const disc = (radius, depth, x, part, s = seg) => {
    const c = new THREE.CylinderGeometry(radius, radius, depth, s, 1);
    c.rotateZ(Math.PI / 2); c.translate(x, 0, 0);
    return tag(c, part);
  };
  if (lod) {
    parts.push(disc(ri, w - 0.04, 0, PART.CHROME));
    return mergeGeometries(parts);
  }
  // rim barrel, dark well behind the spokes, brake disc, five spokes, centre cap
  const barrel = new THREE.CylinderGeometry(ri, ri, w - 0.03, seg, 1, true);
  barrel.rotateZ(Math.PI / 2);
  parts.push(tag(barrel, PART.CHROME));
  parts.push(disc(ri * 0.98, 0.01, -0.02, PART.RUBBER));
  parts.push(disc(ri * 0.78, 0.022, 0.03, PART.TRIM, 20));
  parts.push(disc(ri, 0.018, w / 2 - 0.022, PART.CHROME));   // rim lip
  parts.push(disc(ri * 0.94, 0.02, w / 2 - 0.02, PART.RUBBER));
  const sw = N >= 10 ? 0.032 : N >= 7 ? 0.05 : N === 6 ? 0.085 : 0.075;
  for (let k = 0; k < N; k++) {
    const sp = new THREE.BoxGeometry(0.035, ri * 0.92, sw);
    sp.translate(w / 2 - 0.045, ri * 0.46, 0);
    if (N >= 10) sp.rotateY(k % 2 ? 0.08 : -0.08);   // twin spokes
    sp.rotateX((k * Math.PI * 2) / N);
    parts.push(tag(sp, PART.CHROME));
  }
  parts.push(disc(r * 0.17, 0.05, w / 2 - 0.035, PART.CHROME, 12));
  // the lathe and caps are built for a wheel on the +x side; a -x wheel is turned around by its holder
  return mergeGeometries(parts);
}

// ------------------------------------------------------------------------------------------------ geometry

const geometryCache = new Map();
/**
 * Geometries for a model. body: everything (for parked cars and traffic). shell + glass + interior + steering:
 * the player's car, with see-through glass. wheel: one wheel for the +x side.
 */
export function carGeometry(model, { withWheels = false, lod = 0 } = {}) {
  const key = `${model}:${withWheels}:${lod}`;
  if (geometryCache.has(key)) return geometryCache.get(key);
  const spec = CAR_SPECS[model];
  const M = MODELS[model];
  const cab = cabinLoft(M, lod);
  const outer = [...bodyLoft(M, spec, lod), tag(cab.geometry, PART.PAINT), ...details(M, spec, lod, cab.roofAt)];
  const wheel = wheelGeometry(spec.radius, lod, M.wheel);
  const wheels = [];
  if (withWheels) {
    for (const [wx, wz] of [[spec.track, spec.wheelZ], [-spec.track, spec.wheelZ], [spec.track, -spec.wheelZ], [-spec.track, -spec.wheelZ]]) {
      const w = wheel.clone();
      if (wx < 0) w.rotateY(Math.PI);
      w.translate(wx, spec.radius, wz);
      wheels.push(w);
    }
  }
  const body = withSeams(mergeGeometries([...outer, ...wheels]), M);
  body.computeBoundingSphere();
  const out = { body, wheel, eye: M.eye, model: M };
  if (!lod && !withWheels) {
    const all = withSeams(mergeGeometries(outer), M);
    out.shell = filterTriangles(all, (p) => p !== PART.GLASS);
    withSeams(out.shell, M);
    out.glass = filterTriangles(all, (p) => p === PART.GLASS);
    out.interior = withSeams(mergeGeometries(interiorParts(M, spec)), M);
    out.steering = withSeams(steeringGeometry(), M);
    out.steeringAt = { x: M.eye.x, y: M.eye.y - 0.45, z: M.eye.z + 0.56, tilt: 0.42 };
  }
  geometryCache.set(key, out);
  return out;
}

/** Every vertex learns the model's door shut-lines (z) and beltline, for the paint shader. */
function withSeams(g, M) {
  const n = g.attributes.position.count;
  const a = new Float32Array(n * 4);
  const d = [...M.doors, -99, -99].slice(0, 3);
  for (let i = 0; i < n; i++) a.set([d[0], d[1], d[2], M.belt], i * 4);
  g.setAttribute('aSeam', new THREE.BufferAttribute(a, 4));
  return g;
}

// ------------------------------------------------------------------------------------------------ material

/** Fake environment reflection: the sky gradient (blue overhead, warm toward the sun), dark below the horizon. */
export function skyReflection(u) {
  const toEye = normalize(positionWorld.sub(cameraPosition));
  const r = reflect(toEye, normalWorld);
  const sunSide = max(dot(normalize(r.xz.add(vec2(1e-5, 0))), u.sunFlat), 0).pow(3);
  const horizon = mix(u.horizonAway, u.horizonSun, sunSide);
  const sky = mix(mix(horizon, u.mid, smoothstep(0.02, 0.3, r.y)), u.zenith, smoothstep(0.3, 0.85, r.y));
  // the street: dark asphalt with a bright horizon line where the reflection crosses it
  const ground = vec3(0.025, 0.024, 0.023).add(horizon.mul(0.35).mul(smoothstep(-0.2, 0, r.y)));
  const refl = mix(ground, sky, smoothstep(-0.03, 0.03, r.y));
  const fres = pow(float(1).sub(max(dot(toEye.negate(), normalWorld), 0)), 4);
  return { refl, fres };
}

/** Police lights: red on the car's left, blue on its right, flashing in turn. */
function sirenGlow(mask) {
  const right = step(0, positionGeometry.x);
  const col = mix(vec3(1, 0.04, 0.03), vec3(0.08, 0.25, 1), right);
  const phase = fract(time.mul(2.2).add(right.mul(0.5)));
  const on = step(phase, 0.42);
  return col.mul(mask).mul(on.mul(6).add(0.25));
}

const materialCache = new Map();
/** One material per paint colour. `brake` (a uniform node) brightens the tail lamps; `lamps` lights them at night. */
export function carMaterial(colorIndex, atmosphere, brake = null, { side = THREE.FrontSide } = {}) {
  const key = brake || side !== THREE.FrontSide ? null : colorIndex;
  if (key !== null && materialCache.has(key)) return materialCache.get(key);
  const u = atmosphere.uniforms;
  const part = attribute('aPart', 'float');
  const seam = attribute('aSeam', 'vec4');
  const is = (k) => step(k - 0.5, part).mul(step(part, k + 0.5));
  const police = colorIndex === POLICE_COLOR;
  const m = new THREE.MeshStandardNodeMaterial({ side });

  // shut-lines: thin dark grooves on the flanks at each door edge, from the sill up to the shoulder
  const pz = positionGeometry.z, py = positionGeometry.y;
  const flank = smoothstep(0.55, 0.8, abs(normalGeometry.x));
  const line = (z) => float(1).sub(smoothstep(0.004, 0.011, abs(pz.sub(z))));
  const cut = max(max(line(seam.x), line(seam.y)), line(seam.z)).mul(flank).mul(step(0.3, py)).mul(step(py, seam.w));
  // police livery: black and white, white doors and roof
  const paint = police
    ? mix(vec3(...lin(0x101114)), vec3(...lin(0xeeeeec)), max(
      step(pz, seam.x).mul(step(seam.z, pz)).mul(step(py, seam.w)).mul(smoothstep(0.3, 0.5, abs(normalGeometry.x))),
      step(seam.w.add(0.3), py).mul(step(0.75, normalGeometry.y))))
    : vec3(...lin(CAR_COLORS[colorIndex % CAR_COLORS.length]));
  const paintCol = paint.mul(float(1).sub(cut.mul(0.75)));

  const color = paintCol.mul(is(PART.PAINT))
    .add(vec3(0.015, 0.018, 0.022).mul(is(PART.GLASS)))
    .add(vec3(0.028).mul(is(PART.TRIM)))
    .add(vec3(0.62).mul(is(PART.CHROME)))
    .add(vec3(0.85, 0.86, 0.88).mul(is(PART.HEAD)))
    .add(vec3(0.42, 0.02, 0.02).mul(is(PART.TAIL)))
    .add(vec3(0.95, 0.75, 0.1).mul(is(PART.SIGN)))
    .add(vec3(0.82, 0.8, 0.72).mul(is(PART.PLATE)))
    .add(vec3(0.012).mul(is(PART.RUBBER)))
    .add(vec3(0.045, 0.04, 0.036).mul(is(PART.INTERIOR)))
    .add(vec3(0.8, 0.38, 0.04).mul(is(PART.AMBER)))
    .add(vec3(0.02).mul(is(PART.GAUGE)))
    .add(vec3(0.3, 0.3, 0.32).mul(is(PART.SIREN)));
  m.colorNode = color;
  m.roughnessNode = float(0.22).mul(is(PART.PAINT)).add(float(0.04).mul(is(PART.GLASS))).add(float(0.7).mul(is(PART.TRIM)))
    .add(float(0.18).mul(is(PART.CHROME))).add(float(0.15).mul(is(PART.HEAD).add(is(PART.TAIL)).add(is(PART.SIGN)).add(is(PART.AMBER))))
    .add(float(0.5).mul(is(PART.PLATE))).add(float(0.9).mul(is(PART.RUBBER))).add(float(0.85).mul(is(PART.INTERIOR))).add(float(0.3).mul(is(PART.GAUGE)));
  m.metalnessNode = float(0.35).mul(is(PART.PAINT)).add(float(0.5).mul(is(PART.GLASS))).add(float(1).mul(is(PART.CHROME)));

  // clear-coat look: paint, glass and chrome mirror the sky, strongest at grazing angles
  const { refl, fres } = skyReflection(u);
  const gloss = is(PART.PAINT).mul(fres.mul(0.7).add(0.06)).mul(float(1).sub(cut))
    .add(is(PART.GLASS).mul(fres.mul(0.8).add(0.16)))
    .add(is(PART.CHROME).mul(0.5))
    .add(is(PART.HEAD).add(is(PART.TAIL)).mul(fres.mul(0.4).add(0.08)));
  const night = float(1).sub(u.lamps.mul(0.75));

  const tail = brake ? u.lamps.mul(1.1).add(brake.mul(1.6)).add(0.18) : u.lamps.mul(1.1).add(0.18);
  m.emissiveNode = vec3(1, 0.95, 0.85).mul(is(PART.HEAD)).mul(u.lamps.mul(8).add(0.15))
    .add(vec3(1, 0.015, 0.01).mul(is(PART.TAIL)).mul(tail))
    .add(vec3(1, 0.8, 0.2).mul(is(PART.SIGN)).mul(u.lamps.mul(2).add(0.4)))
    .add(vec3(1, 0.45, 0.05).mul(is(PART.AMBER)).mul(u.lamps.mul(0.6).add(0.08)))
    .add(vec3(0.55, 0.85, 1.0).mul(is(PART.GAUGE)).mul(u.lamps.mul(0.35).add(0.06)))
    .add(sirenGlow(is(PART.SIREN)))
    .add(refl.mul(gloss).mul(night).mul(0.8));
  if (key !== null) materialCache.set(key, m);
  return m;
}

/** 1 while the camera sits inside the car: the glass clears so the road ahead reads. */
export const glassInside = uniform(0);

/** See-through glass for the player's car: tinted, with the same sky reflection, brighter at grazing angles. */
export function glassMaterial(atmosphere) {
  const u = atmosphere.uniforms;
  const m = new THREE.MeshStandardNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
  const { refl, fres } = skyReflection(u);
  m.colorNode = vec3(0.02, 0.025, 0.03);
  m.roughnessNode = float(0.03);
  m.metalnessNode = float(0.2);
  m.opacityNode = mix(fres.mul(0.4).add(0.58), fres.mul(0.55).add(0.18), glassInside);
  m.emissiveNode = refl.mul(fres.mul(0.9).add(0.12)).mul(float(1).sub(u.lamps.mul(0.75)));
  return m;
}

// ------------------------------------------------------------------------------------------------ visual

/**
 * A visual car: { group, wheels[], setLod(l) } with the body and four wheels (wheel i matches the physics wheel i).
 * `interior: true` (the player's cars) gives see-through glass, a cockpit and a steering wheel that turns.
 */
export function createCarVisual(model, colorIndex, atmosphere, { brake = null, interior = false, siren } = {}) {
  // the Blender-modelled car, when its glb is loaded (src/vehicles/glbCars.js)
  if (glbCarReady(model)) return createGlbCarVisual(model, colorIndex, atmosphere, { brake, interior, siren });
  const spec = CAR_SPECS[model];
  const near = carGeometry(model), far = carGeometry(model, { lod: 1 });
  const material = carMaterial(colorIndex, atmosphere, brake, interior ? { side: THREE.DoubleSide } : undefined);
  const group = new THREE.Group();
  const bodyMesh = new THREE.Mesh(interior ? near.shell : near.body, material);
  bodyMesh.castShadow = true;
  bodyMesh.receiveShadow = true;
  bodyMesh.name = 'car-body';
  group.add(bodyMesh);
  let steering = null;
  if (interior) {
    const glass = new THREE.Mesh(near.glass, glassMaterial(atmosphere));
    glass.name = 'car-glass';
    glass.renderOrder = 2;
    group.add(glass);
    const cabin = new THREE.Mesh(near.interior, material);
    cabin.name = 'car-interior';
    cabin.receiveShadow = true;
    group.add(cabin);
    const at = near.steeringAt;
    const holder = new THREE.Group();
    holder.position.set(at.x, at.y, at.z);
    holder.rotation.x = at.tilt;
    steering = new THREE.Mesh(near.steering, material);
    steering.name = 'car-steering';
    holder.add(steering);
    group.add(holder);
  }
  const wheels = [[spec.track, spec.wheelZ], [-spec.track, spec.wheelZ], [spec.track, -spec.wheelZ], [-spec.track, -spec.wheelZ]].map(([wx, wz]) => {
    const pivot = new THREE.Group();
    pivot.position.set(wx, spec.radius, wz);
    const mesh = new THREE.Mesh(near.wheel, material);
    mesh.castShadow = true;
    mesh.name = 'car-wheel';
    if (wx < 0) mesh.rotation.y = Math.PI;
    const spin = new THREE.Group();
    spin.add(mesh);
    pivot.add(spin);
    group.add(pivot);
    return { pivot, spin, mesh, x: wx, z: wz };
  });
  let lod = 0;
  return {
    group, wheels, body: bodyMesh, material, spec, steering, eye: near.eye,
    /** 0 near, 1 far (interior cars stay near). */
    setLod(l) {
      if (interior || l === lod) return;
      lod = l;
      const g = l ? far : near;
      bodyMesh.geometry = g.body;
      bodyMesh.castShadow = l === 0;
      for (const w of wheels) { w.mesh.geometry = g.wheel; w.mesh.castShadow = l === 0; }
    },
  };
}
