// Seoul's landmarks, each built once from primitives and drawn as one mesh:
//   - Gwanghwamun and Geunjeongjeon (Gyeongbokgung), and Sungnyemun: granite platforms with arched gateways,
//     red posts, painted brackets, and two-tier hipped tile roofs whose eaves sweep up at the corners
//   - N Seoul Tower on Namsan: base, tapering shaft, observation pod lit at night, red-and-white mast
//   - Lotte World Tower across the river: a 480 m taper of silver glass with a split crown
//   - the 63 Building on Yeouido: gold glass narrowing as it rises
//   - the DDP: a long silver blob of aluminium panels with LED dots at night
//   - bridges over the Han on paired piers, one with rainbow lights down its side (Banpo)
// Vertex attributes carry colour, roughness/metalness, a night glow and a surface pattern (glass floors,
// roof-tile ribs, aluminium panels), so one material shades them all.
import * as THREE from 'three/webgpu';
import {
  attribute, vec2, vec3, float, mix, step, smoothstep, abs, max, pow, dot, normalize, reflect, fract, floor, hash,
  positionWorld, normalWorld, cameraPosition,
} from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const PAT = { PLAIN: 0, GLASS: 1, TILE: 2, PANEL: 3, STONE: 4 };
const C = {
  granite: 0xc9c7c0, graniteDark: 0x9a978f, plaster: 0xe8e4da, post: 0x8e2b1f, green: 0x2e6b58, blue: 0x2f4f7a,
  tile: 0x45494d, ridge: 0x2f3236, wood: 0x6b3a22, lattice: 0xc9b48c, arch: 0x1d1a17,
  white: 0xeeeeea, concrete: 0xc9c7c1, red: 0xc0362c, pod: 0x2a3138, lotte: 0x9fb2c2, gold: 0xc9a24a, alu: 0xb4b9be,
  deck: 0x8d9094, pier: 0xa9a7a0, rail: 0x5f6f80, lamp: 0xfff2d0,
};

/** Tag a geometry: colour, roughness, metalness, night glow, pattern and roof-rib coordinate. Non-indexed out. */
export function mk(g, hex, { rough = 0.8, metal = 0, glow = 0, pat = PAT.PLAIN, rib = null } = {}) {
  g = g.index ? g.toNonIndexed() : g;
  for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'aRib') g.deleteAttribute(k);
  if (!g.attributes.normal) g.computeVertexNormals();
  const n = g.attributes.position.count, c = new THREE.Color(hex);
  const col = new Float32Array(n * 3), surf = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) { col.set([c.r, c.g, c.b], i * 3); surf.set([rough, metal, glow, pat], i * 4); }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('aSurf', new THREE.BufferAttribute(surf, 4));
  if (!g.attributes.aRib) g.setAttribute('aRib', new THREE.BufferAttribute(rib ?? new Float32Array(n), 1));
  return g;
}
export const box = (w, h, d, x, y, z, hex, o) => mk(new THREE.BoxGeometry(w, h, d).translate(x, y + h / 2, z), hex, o);
export const cyl = (r0, r1, h, x, y, z, hex, o, seg = 24) => mk(new THREE.CylinderGeometry(r1, r0, h, seg, 1).translate(x, y + h / 2, z), hex, o);

/**
 * A hipped tile roof over a W×D footprint (eaves included), rising H to a ridge; the eaves sweep up toward the
 * corners by `lift`. The underside is painted (dancheong green) and a dark ridge cap runs along the top.
 */
function hipRoof(W, D, H, lift, y0, { x = 0, z = 0, NU = 36, NV = 22 } = {}) {
  const E = Math.min(W, D) / 2;
  const at = (u, v) => {   // u, v in [-1, 1]
    const px = u * W / 2, pz = v * D / 2;
    const e = Math.min(W / 2 - Math.abs(px), D / 2 - Math.abs(pz));
    const t = Math.max(0, Math.min(1, e / E));
    const cx = Math.abs(u), cz = Math.abs(v);
    let y = H * Math.pow(t, 1.45);
    y += lift * Math.pow(cx * cz, 3) * (1 - t) * 2.2;       // corners sweep up
    y -= 0.12 * H * (1 - t) * (1 - Math.max(cx, cz) ** 6);  // the eave line sags a little between them
    const rib = W / 2 - Math.abs(px) < D / 2 - Math.abs(pz) ? pz : px;
    return [px + x, y0 + y, pz + z, rib];
  };
  const surface = (offset, flip) => {
    const pos = [], ribs = [];
    for (let i = 0; i < NU; i++) for (let j = 0; j < NV; j++) {
      const u0 = -1 + (2 * i) / NU, u1 = -1 + (2 * (i + 1)) / NU, v0 = -1 + (2 * j) / NV, v1 = -1 + (2 * (j + 1)) / NV;
      const a = at(u0, v0), b = at(u1, v0), c = at(u1, v1), d = at(u0, v1);
      const quad = flip ? [a, b, c, a, c, d] : [a, c, b, a, d, c];
      for (const p of quad) { pos.push(p[0], p[1] + offset, p[2]); ribs.push(p[3]); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('aRib', new THREE.Float32BufferAttribute(ribs, 1));
    g.computeVertexNormals();
    return g;
  };
  const top = mk(surface(0, false), C.tile, { rough: 0.7, pat: PAT.TILE });
  const under = mk(surface(-0.32, true), C.green, { rough: 0.85 });
  // fascia: a band round the eave edge joining the two
  const pos = [];
  const edge = [];
  for (let i = 0; i <= NU; i++) edge.push([-1 + (2 * i) / NU, -1]);
  for (let j = 1; j <= NV; j++) edge.push([1, -1 + (2 * j) / NV]);
  for (let i = NU - 1; i >= 0; i--) edge.push([-1 + (2 * i) / NU, 1]);
  for (let j = NV - 1; j >= 0; j--) edge.push([-1, -1 + (2 * j) / NV]);
  for (let k = 0; k < edge.length - 1; k++) {
    const a = at(...edge[k]), b = at(...edge[k + 1]);
    pos.push(a[0], a[1], a[2], b[0], b[1] - 0.32, b[2], b[0], b[1], b[2], a[0], a[1], a[2], a[0], a[1] - 0.32, a[2], b[0], b[1] - 0.32, b[2]);
  }
  const fg = new THREE.BufferGeometry();
  fg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  fg.computeVertexNormals();
  const fascia = mk(fg, C.ridge, { rough: 0.7 });
  const parts = [top, under, fascia];
  // the ridge cap and its raised ends
  const rl = Math.max(0.6, Math.abs(W - D));
  const along = W >= D;
  parts.push(box(along ? rl + 0.4 : 0.7, 0.55, along ? 0.7 : rl + 0.4, x, y0 + H - 0.05, z, C.ridge, { rough: 0.7 }));
  for (const s of [-1, 1]) parts.push(box(0.8, 1.0, 0.8, x + (along ? s * rl / 2 : 0), y0 + H - 0.05, z + (along ? 0 : s * rl / 2), C.ridge, { rough: 0.7 }));
  return parts;
}

/** Posts on a rectangle with a painted bracket band on top: a hall's or gate pavilion's frame. */
function frame(W, D, h, y0, { x = 0, z = 0, spacing = 3.6, walls = false } = {}) {
  const parts = [];
  const nx = Math.max(1, Math.round(W / spacing)), nz = Math.max(1, Math.round(D / spacing));
  for (let i = 0; i <= nx; i++) for (let j = 0; j <= nz; j++) {
    if (i !== 0 && i !== nx && j !== 0 && j !== nz) continue;
    parts.push(cyl(0.26, 0.24, h, x - W / 2 + (i * W) / nx, y0, z - D / 2 + (j * D) / nz, C.post, { rough: 0.6 }, 10));
  }
  if (walls) {   // lattice doors between the posts
    for (const s of [-1, 1]) {
      parts.push(box(W - 0.2, h * 0.72, 0.12, x, y0 + 0.4, z + s * (D / 2 - 0.05), C.lattice, { rough: 0.8, glow: 0.35 }));
      parts.push(box(0.12, h * 0.72, D - 0.2, x + s * (W / 2 - 0.05), y0 + 0.4, z, C.lattice, { rough: 0.8, glow: 0.35 }));
    }
  }
  // lintel, painted brackets (green with blue and red bands)
  parts.push(box(W + 0.5, 0.4, D + 0.5, x, y0 + h, z, C.post, { rough: 0.6 }));
  parts.push(box(W + 1.2, 0.5, D + 1.2, x, y0 + h + 0.4, z, C.green, { rough: 0.8 }));
  parts.push(box(W + 1.25, 0.12, D + 1.25, x, y0 + h + 0.58, z, C.blue, { rough: 0.8 }));
  parts.push(box(W + 1.6, 0.35, D + 1.6, x, y0 + h + 0.9, z, C.green, { rough: 0.8 }));
  parts.push(box(W + 1.65, 0.08, D + 1.65, x, y0 + h + 1.0, z, C.red, { rough: 0.8 }));
  return parts;
}

/** A fortress gate: granite platform with arched gateways, a two-tier pavilion. Faces ±z. */
function gate({ W, D, H, arches }) {
  const P = [];
  P.push(box(W, H, D, 0, 0, 0, C.granite, { rough: 0.9, pat: PAT.STONE }));
  P.push(box(W + 0.6, 0.5, D + 0.6, 0, H - 0.1, 0, C.graniteDark, { rough: 0.9 }));
  // the arches, dark openings on both faces with a round head
  const aw = arches === 3 ? 3.6 : 4.6, ah = H * 0.62;
  for (let a = 0; a < arches; a++) {
    const ax = arches === 3 ? (a - 1) * (W * 0.26) * (a === 1 ? 0 : 1) : 0;
    for (const s of [-1, 1]) {
      P.push(box(aw, ah, 0.3, ax, 0, s * (D / 2 + 0.05), C.arch, { rough: 1 }));
      const head = new THREE.CylinderGeometry(aw / 2, aw / 2, 0.3, 18, 1, false, 0, Math.PI);
      head.rotateX(Math.PI / 2); head.rotateZ(Math.PI / 2); head.rotateY(0);
      head.translate(ax, ah, s * (D / 2 + 0.05));
      P.push(mk(head, C.arch, { rough: 1 }));
    }
  }
  // lower storey and roof, upper storey and roof
  const fw = W * 0.62, fd = D * 0.62;
  P.push(...frame(fw, fd, 4.2, H + 0.4, { walls: false }));
  P.push(...hipRoof(fw + 6, fd + 5.5, 2.2, 1.0, H + 5.6));
  P.push(box(fw * 0.82, 2.6, fd * 0.7, 0, H + 6.9, 0, C.wood, { rough: 0.8 }));
  P.push(...frame(fw * 0.82, fd * 0.7, 2.6, H + 6.9, { walls: true }));
  P.push(...hipRoof(fw + 5, fd + 6, 4.2, 1.3, H + 10.6));
  return P;
}

function palace(L) {
  const P = [];
  const half = 35;
  // the wall round the block, open at the south gate
  const wall = (x, z, w, d) => {
    P.push(box(w, 1.0, d, x, 0, z, C.graniteDark, { rough: 0.9 }));
    P.push(box(w, 2.2, d, x, 1.0, z, C.plaster, { rough: 0.9 }));
    P.push(box(w + 0.6, 0.45, d + 0.8, x, 3.2, z, C.tile, { rough: 0.7 }));
  };
  wall(0, -half, half * 2, 1.2);
  wall(-half, 0, 1.2, half * 2);
  wall(half, 0, 1.2, half * 2);
  wall(-half / 2 - 8, half, half - 16, 1.2);
  wall(half / 2 + 8, half, half - 16, 1.2);
  // Gwanghwamun in the south wall
  for (const g of gate({ W: 30, D: 11, H: 7.5, arches: 3 })) P.push(g.translate(0, 0, half));
  // Geunjeongjeon on its two-step granite terrace
  const hz = -8;
  P.push(box(36, 1.1, 26, 0, 0, hz, C.granite, { rough: 0.9, pat: PAT.STONE }));
  P.push(box(31, 1.1, 21, 0, 1.1, hz, C.granite, { rough: 0.9, pat: PAT.STONE }));
  P.push(box(14, 2.2, 3, 0, 0, hz + 13.5, C.granite, { rough: 0.9, pat: PAT.STONE }));   // the stair
  P.push(...frame(25, 14, 6.5, 2.2, { z: hz, walls: true }));
  P.push(...hipRoof(31, 20, 2.4, 0.9, 9.9, { z: hz }));
  P.push(box(21, 3, 11, 0, 10.6, hz, C.wood, { rough: 0.8 }));
  P.push(...frame(21, 11, 3, 10.6, { z: hz, walls: true }));
  P.push(...hipRoof(28, 18, 5, 1.4, 14.4, { z: hz }));
  // cloisters down the east and west sides of the court
  for (const s of [-1, 1]) {
    P.push(box(6, 0.5, 44, s * 26, 0, 6, C.granite, { rough: 0.9, pat: PAT.STONE }));
    P.push(...frame(5, 42, 3.4, 0.5, { x: s * 26, z: 6, spacing: 4.2 }));
    P.push(...hipRoof(8, 46, 2, 0.4, 5.2, { x: s * 26, z: 6, NU: 8, NV: 30 }));
  }
  return {
    parts: P,
    colliders: [
      { box: [half, 2, 0.6], at: [0, 2, -half] }, { box: [0.6, 2, half], at: [-half, 2, 0] }, { box: [0.6, 2, half], at: [half, 2, 0] },
      { box: [15, 4, 5.5], at: [0, 4, half] }, { box: [18, 6, 13], at: [0, 6, hz] },
    ],
  };
}

function sungnyemun() {
  const P = gate({ W: 24, D: 10, H: 7, arches: 1 });
  // stubs of the city wall either side
  for (const s of [-1, 1]) {
    P.push(box(14, 5.5, 7, s * 19, 0, 0, C.granite, { rough: 0.95, pat: PAT.STONE }));
    P.push(box(14, 1.2, 1.2, s * 19, 5.5, 3, C.graniteDark, { rough: 0.95 }));
  }
  return { parts: P, colliders: [{ box: [26, 4, 5], at: [0, 4, 0] }] };
}

function namsanTower() {
  const P = [];
  P.push(cyl(13, 12, 3, 0, 0, 0, C.concrete, { rough: 0.85 }));
  P.push(cyl(10, 10, 8, 0, 3, 0, C.white, { rough: 0.6, glow: 0.4, pat: PAT.GLASS }));
  P.push(cyl(4.4, 3.1, 74, 0, 11, 0, C.white, { rough: 0.55 }, 28));
  // the pod: dark glass, a lit band, a cap
  P.push(cyl(5, 9.2, 3, 0, 78, 0, C.pod, { rough: 0.3, metal: 0.4 }));
  P.push(cyl(9.2, 9.6, 4.2, 0, 81, 0, C.pod, { rough: 0.15, metal: 0.5, glow: 1, pat: PAT.GLASS }));
  P.push(cyl(9.8, 9.8, 0.6, 0, 85.2, 0, C.white, { rough: 0.5, glow: 2.5 }));
  P.push(cyl(9.4, 8.6, 3.2, 0, 85.8, 0, C.pod, { rough: 0.15, metal: 0.5, glow: 0.8, pat: PAT.GLASS }));
  P.push(cyl(8.6, 3.4, 2.5, 0, 89, 0, C.white, { rough: 0.5 }));
  // mast in red and white
  for (let k = 0; k < 8; k++) P.push(cyl(2.2 - k * 0.2, 2.0 - k * 0.2, 5.5, 0, 91.5 + k * 5.5, 0, k % 2 ? C.white : C.red, { rough: 0.5, glow: k === 7 ? 3 : 0 }, 12));
  P.push(cyl(0.35, 0.12, 8, 0, 135.5, 0, C.red, { glow: 6 }, 8));
  return { parts: P, colliders: [{ cyl: [44, 4.5], at: [0, 44, 0] }, { cyl: [5.5, 10], at: [0, 5.5, 0] }] };
}

/** A lofted tower: a plan ring (rounded square or chamfered slab) scaled by height. */
function loft(levels, ringAt, hex, o) {
  const pos = [];
  const rings = [];
  for (let l = 0; l <= levels; l++) rings.push(ringAt(l / levels));
  for (let l = 0; l < levels; l++) {
    const a = rings[l], b = rings[l + 1];
    for (let k = 0; k < a.length; k++) {
      const k2 = (k + 1) % a.length;
      pos.push(...a[k], ...b[k2], ...b[k], ...a[k], ...a[k2], ...b[k2]);
    }
  }
  // a flat cap on the top ring
  const top = rings[levels];
  const cy = top[0][1];
  for (let k = 0; k < top.length; k++) pos.push(0, cy, 0, ...top[k], ...top[(k + 1) % top.length]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return mk(g, hex, o);
}
const roundedSquare = (half, r, y, n = 6) => {
  const pts = [];
  for (const [cx, cz, a0] of [[1, 1, 0], [-1, 1, Math.PI / 2], [-1, -1, Math.PI], [1, -1, Math.PI * 1.5]]) {
    for (let i = 0; i <= n; i++) {
      const a = a0 + (i / n) * Math.PI / 2;
      pts.push([cx * (half - r) + Math.cos(a) * r, y, cz * (half - r) + Math.sin(a) * r]);
    }
  }
  return pts;
};

function lotte() {
  const P = [];
  const Ht = 480;
  P.push(box(150, 26, 70, 0, 0, 40, 0xc9c6bf, { rough: 0.6, glow: 0.5, pat: PAT.GLASS }));   // the mall
  P.push(loft(48, (t) => {
    const half = 34 - 24 * Math.pow(t, 1.25);
    return roundedSquare(half, half * (0.25 + 0.5 * t), t * Ht * 0.9);
  }, C.lotte, { rough: 0.12, metal: 0.6, glow: 0.7, pat: PAT.GLASS }));
  // the crown: four corner blades rising past the roof, slightly apart
  for (const [sx, sz] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) {
    const g = new THREE.BoxGeometry(5, Ht * 0.12, 5);
    g.translate(sx * 6.5, Ht * 0.9 + Ht * 0.06, sz * 6.5);
    P.push(mk(g, C.lotte, { rough: 0.12, metal: 0.6, glow: 0.9, pat: PAT.GLASS }));
  }
  P.push(cyl(0.6, 0.3, 14, 0, Ht, 0, C.red, { glow: 6 }, 8));
  return { parts: P, colliders: [] };
}

function sixtyThree() {
  const P = [];
  const Ht = 200;
  P.push(loft(30, (t) => {
    const w = 30 * (1 - 0.52 * t), d = 13 * (1 - 0.1 * t), c = 6 * (1 - 0.3 * t), y = t * Ht;
    return [[w, y, -d + c], [w, y, d - c], [w - c, y, d], [-w + c, y, d], [-w, y, d - c], [-w, y, -d + c], [-w + c, y, -d], [w - c, y, -d]];
  }, C.gold, { rough: 0.18, metal: 0.85, glow: 0.6, pat: PAT.GLASS }));
  P.push(box(90, 10, 50, 0, 0, 0, 0xb8b2a4, { rough: 0.6, glow: 0.4, pat: PAT.GLASS }));
  return { parts: P, colliders: [] };
}

function ddp() {
  // a superellipsoid, long and low, with a lifted swoop on one side
  const g = new THREE.SphereGeometry(1, 72, 24, 0, Math.PI * 2, 0, Math.PI / 2);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const r = Math.hypot(x, z), a = Math.atan2(z, x);
    const k = Math.pow(Math.abs(Math.cos(a)) ** 3 + Math.abs(Math.sin(a)) ** 3, -1 / 3);   // round the plan toward a square
    const swoop = 1 + 0.35 * Math.max(0, Math.cos(a - 0.6)) ** 2 * Math.min(1, r * r * 1.5);
    p.setXYZ(i, x * k * 34, Math.pow(Math.max(y, 0), 0.6) * 17 * swoop, z * k * 27);
  }
  g.computeVertexNormals();
  return { parts: [mk(g, C.alu, { rough: 0.35, metal: 0.75, glow: 1, pat: PAT.PANEL })], colliders: [{ box: [30, 9, 23], at: [0, 9, 0] }] };
}

function bridge(L, gen, idx) {
  const P = [];
  const len = L.z1 - L.z0, deckY = 13, W = 26;
  const z0 = L.z0, x = L.x;
  P.push(box(W, 1.6, len, 0, deckY - 1.6, 0, C.deck, { rough: 0.8 }));                 // deck
  P.push(box(W * 0.8, 2.2, len, 0, deckY - 3.8, 0, idx % 2 ? C.rail : C.pier, { rough: 0.7 }));   // girder
  for (const s of [-1, 1]) {
    P.push(box(0.4, 1.1, len, s * (W / 2 - 0.2), deckY, 0, C.rail, { rough: 0.6 }));
    if (L.banpo) {   // rainbow lights down the side
      const n = 14;
      for (let k = 0; k < n; k++) {
        const hue = new THREE.Color().setHSL(k / n, 0.9, 0.55);
        P.push(box(0.3, 0.5, len / n, s * (W / 2 + 0.15), deckY - 1.4, -len / 2 + (k + 0.5) * len / n, hue.getHex(), { rough: 0.5, glow: 4 }));
      }
    }
  }
  // piers in pairs
  for (let z = -len / 2 + 60; z < len / 2 - 30; z += 75) {
    for (const s of [-1, 1]) P.push(cyl(1.6, 1.4, deckY - 3.8 + 8, s * 7, -8, z, C.pier, { rough: 0.85 }, 12));
    P.push(box(W * 0.75, 2, 4, 0, deckY - 5.8, z, C.pier, { rough: 0.85 }));
  }
  // steel arches on every other bridge
  if (idx === 2) for (let z = -len / 2 + 60; z + 150 < len / 2; z += 150) {
    for (const s of [-1, 1]) {
      const pts = [];
      for (let k = 0; k <= 24; k++) { const t = k / 24; pts.push(new THREE.Vector3(s * (W / 2 - 1), deckY + Math.sin(t * Math.PI) * 22, z + t * 150)); }
      const tube = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 48, 0.9, 8, false);
      P.push(mk(tube, 0x3a6ea5, { rough: 0.5, metal: 0.4 }));
    }
  }
  // lamps along the deck
  for (let z = -len / 2 + 20; z < len / 2; z += 40) for (const s of [-1, 1]) {
    P.push(box(0.2, 7, 0.2, s * (W / 2 - 0.6), deckY, z, C.rail, { rough: 0.6 }));
    P.push(box(1.0, 0.3, 0.5, s * (W / 2 - 1.1), deckY + 7, z, C.lamp, { rough: 0.5, glow: 5 }));
  }
  // ramps down into the parks at the ends
  const hN = gen.heightAt(x, z0 - 90), hS = gen.heightAt(x, L.z1 + 90);
  for (const [zEnd, h, s] of [[-len / 2, hN, -1], [len / 2, hS, 1]]) {
    const g = new THREE.BoxGeometry(W, 1.6, 90);
    const rise = deckY - 1.6 - h;
    const pa = g.attributes.position;
    for (let i = 0; i < pa.count; i++) {
      const t = (pa.getZ(i) * s + 45) / 90;   // 0 at the bridge end, 1 at the far end of the ramp
      pa.setY(i, pa.getY(i) + deckY - 0.8 - rise * t);
    }
    g.translate(0, 0, zEnd + s * 45);
    P.push(mk(g, C.deck, { rough: 0.8 }));
  }
  return { parts: P, colliders: [], at: [x, 0, (L.z0 + L.z1) / 2] };
}

export function material(atmosphere) {
  const u = atmosphere.uniforms;
  const m = new THREE.MeshStandardNodeMaterial({ vertexColors: true, side: THREE.DoubleSide });
  const surf = attribute('aSurf', 'vec4');
  const rib = attribute('aRib', 'float');
  const base = attribute('color', 'vec3');
  const isP = (k) => step(k - 0.5, surf.w).mul(step(surf.w, k + 0.5));
  const glass = isP(PAT.GLASS), tile = isP(PAT.TILE), panel = isP(PAT.PANEL), stone = isP(PAT.STONE);
  const wp = positionWorld;
  // glass: floor slabs every 4.2 m, mullions every 1.6 m round the plan; tile: ribs down the slope; panels
  const floorY = floor(wp.y.div(4.2));
  const slab = step(fract(wp.y.div(4.2)), 0.16);
  const col = floor(wp.x.add(wp.z).div(1.6));
  const mull = step(fract(wp.x.add(wp.z).div(1.6)), 0.08);
  const ribs = step(0.5, fract(rib.div(0.32))).mul(0.35).add(0.65);
  // dressed granite: courses 0.55 m high, blocks offset course to course
  const course = floor(wp.y.div(0.55));
  const stoneJoint = max(step(fract(wp.y.div(0.55)), 0.06), step(fract(wp.x.add(wp.z).div(1.3).add(course.mod(2).mul(0.5))), 0.04));
  const seam = max(step(fract(wp.x.add(wp.z.mul(0.7)).div(2.4)), 0.05), step(fract(wp.y.div(1.5)), 0.06));
  const colour = base
    .mul(mix(float(1), mix(float(1), float(0.55), slab.add(mull).min(1)), glass))
    .mul(mix(float(1), ribs, tile))
    .mul(mix(float(1), float(0.7), seam.mul(panel)))
    .mul(mix(float(1), float(0.78), stoneJoint.mul(stone)));
  // undersides (bridge decks, the viaduct, eaves) catch only the warm bounce from the ground: cool them back
  m.colorNode = colour.mul(mix(vec3(1), vec3(0.7, 0.78, 0.92), step(normalWorld.y, -0.5)));
  m.roughnessNode = surf.x;
  m.metalnessNode = surf.y;
  // the sky in the glass and the metal
  const toEye = normalize(wp.sub(cameraPosition));
  const r = reflect(toEye, normalWorld);
  const sunSide = max(dot(normalize(r.xz.add(vec2(1e-5, 0))), u.sunFlat), 0).pow(3);
  const horizon = mix(u.horizonAway, u.horizonSun, sunSide);
  const sky = mix(mix(horizon, u.mid, smoothstep(0.02, 0.3, r.y)), u.zenith, smoothstep(0.3, 0.85, r.y));
  const refl = mix(horizon.mul(0.2), sky, smoothstep(-0.1, 0.05, r.y));
  const fres = pow(float(1).sub(max(dot(toEye.negate(), normalWorld), 0)), 3).mul(0.7).add(0.15);
  const shiny = glass.mul(float(1).sub(slab)).add(panel.mul(0.5)).add(surf.y.mul(0.3)).min(1);
  // night: lit windows in the glass, LED dots on the panels, lamps and the tower's bands glow
  const lit = step(hash(floorY.mul(91.7).add(col.mul(13.1))), 0.45).mul(glass).mul(float(1).sub(slab)).mul(float(1).sub(mull));
  const dots = panel.mul(step(0.93, hash(floor(wp.x.div(1.2)).add(floor(wp.y.div(1.2)).mul(57.3)).add(floor(wp.z.div(1.2)).mul(17.1)))));
  const glowCol = base.mul(surf.z).mul(float(1).sub(glass)).mul(float(1).sub(panel))
    .add(vec3(1.0, 0.82, 0.55).mul(lit).mul(surf.z).mul(1.6))
    .add(vec3(0.85, 0.9, 1.0).mul(dots).mul(2.5));
  m.emissiveNode = refl.mul(fres).mul(shiny).mul(float(1).sub(u.lamps.mul(0.8))).mul(0.8).add(glowCol.mul(u.lamps));
  return m;
}

/** Build every landmark the generator placed, add them to the scene, and give the near ones colliders. */
export function createLandmarks({ scene, physics, gen, atmosphere }) {
  const mat = material(atmosphere);
  const group = new THREE.Group();
  group.name = 'landmarks';
  const { RAPIER, world } = physics;
  const statics = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  let bridges = 0;
  for (const L of gen.landmarks) {
    const built = L.kind === 'palace' ? palace(L) : L.kind === 'gate' ? sungnyemun() : L.kind === 'namsan' ? namsanTower()
      : L.kind === 'lotte' ? lotte() : L.kind === '63' ? sixtyThree() : L.kind === 'ddp' ? ddp() : L.kind === 'bridge' ? bridge(L, gen, bridges++) : null;
    if (!built) continue;
    const at = built.at ?? [L.x, L.y - 0.3, L.z];
    const mesh = new THREE.Mesh(mergeGeometries(built.parts), mat);
    mesh.position.set(...at);
    mesh.name = `landmark-${L.kind}`;
    const near = L.kind !== 'lotte' && L.kind !== '63' && L.kind !== 'bridge';
    mesh.castShadow = near;
    mesh.receiveShadow = true;
    group.add(mesh);
    for (const c of built.colliders) {
      const desc = c.box ? RAPIER.ColliderDesc.cuboid(...c.box) : RAPIER.ColliderDesc.cylinder(...c.cyl);
      world.createCollider(desc.setTranslation(at[0] + c.at[0], at[1] + c.at[1], at[2] + c.at[2]), statics);
    }
  }
  scene.add(group);
  return { group };
}
