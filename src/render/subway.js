// Seoul Metro Line 2 (2호선), on a viaduct over one of the city's east-west avenues the way it runs above the
// streets of Seongsu and Sindorim: a concrete box girder on single piers in the road's median, two tracks with
// catenary, and elevated stations every few blocks (side platforms behind screen doors, a long roof with the
// line's green band, a concourse slung under the tracks and covered stairs down to both pavements). Past the
// city's last junctions the line crosses whatever water lies there on the same girder, then dips into a portal
// and runs on underground, where the two tracks meet in a loop, so trains go round and round.
//
// Four-car trains of the green-striped stainless stock run on a timetable of their own: accelerate, cruise,
// brake to the platform, open up for a while, go. The player rides them: the stairs take you up to a platform,
// E boards a train standing there, and you stand in its second car, which is fitted out inside (benches, poles,
// straps, strip lights, a line map over each door) so the city goes by through its windows.
import * as THREE from 'three/webgpu';
import { attribute, vec3, float, step, texture, uv } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { BLOCK, ROAD, WALK } from '../world/gen.js';
import { mk, box, cyl, material, PAT } from './landmarks.js';
import { rbox, tag, skyReflection } from '../vehicles/carModel.js';
import { lin } from '../lib/core.js';

const GREEN = 0x33a23d;
const TRACK = 1.75;                          // track centre from the line's centre
const CAR_LEN = 17.5, CARS = 4, GAP = 0.9;
const TRAIN_LEN = CARS * CAR_LEN + (CARS - 1) * GAP;
const PLAT_LEN = 78;
const VMAX = 19, ACC = 1.0, DEC = 1.15, DWELL = 12;
const STAIR_Z = ROAD + WALK / 2;             // stairs run along the middle of the pavement
const WEST = ['충정로', '아현', '이대', '신촌', '홍대입구'];
const EAST = ['을지로입구', '을지로3가', '동대문역사문화공원', '신당', '왕십리', '한양대', '뚝섬', '성수'];
const ROMAN = {
  시청: 'City Hall', 충정로: 'Chungjeongno', 아현: 'Ahyeon', 이대: 'Ewha Womans Univ.', 신촌: 'Sinchon', 홍대입구: 'Hongik Univ.',
  을지로입구: 'Euljiro 1-ga', 을지로3가: 'Euljiro 3-ga', 동대문역사문화공원: 'Dongdaemun History & Culture Park', 신당: 'Sindang',
  왕십리: 'Wangsimni', 한양대: 'Hanyang Univ.', 뚝섬: 'Ttukseom', 성수: 'Seongsu',
};
const pickEven = (list, n) => (n <= 0 ? [] : n === 1 ? [list[list.length - 1]]
  : Array.from({ length: n }, (_, k) => list[Math.round((k * (list.length - 1)) / (n - 1))]));

// ------------------------------------------------------------------------------------------------ the route

/** Pick the avenue: the longest unbroken east-west street near downtown that no landmark block touches. */
function chooseRow(gen) {
  const dti = Math.round(gen.DT.x / BLOCK), dtj = Math.round(gen.DT.z / BLOCK);
  let best = null;
  for (let j = dtj - 4; j <= dtj + 4; j++) {
    let i0 = dti;
    if (!gen.edgeX(i0, j) && !gen.edgeX(i0 - 1, j)) continue;
    let a = i0, b = i0;
    while (gen.edgeX(a - 1, j)) a--;
    while (gen.edgeX(b, j)) b++;
    if (b - a < 6) continue;
    const touched = gen.landmarks.some((L) => L.bj !== undefined && (L.bj === j || L.bj === j - 1) && L.bi >= a - 1 && L.bi <= b);
    const score = (b - a) - Math.abs(j - dtj) * 2.5 - (touched ? 100 : 0);
    if (!best || score > best.score) best = { j, a, b, score };
  }
  return best;
}

/** The rail-top profile along x, and where the line goes underground at each end. */
function profile(gen, row) {
  const z0 = row.j * BLOCK, xa = row.a * BLOCK, xb = row.b * BLOCK;
  let ground = -Infinity;
  for (let x = xa; x <= xb; x += 8) ground = Math.max(ground, gen.heightAt(x, z0));
  const D = ground + 10.3;
  const SLOPE = 0.075;
  const end = (x0, dir) => {
    // stay up over anything low (water, a riverside park), then dip at SLOPE until the ground covers the train
    let lastLow = -1;
    for (let t = 0; t <= 700; t += 10) if (gen.heightAt(x0 + dir * t, z0) < 2.5) lastLow = t;
    const t0 = (lastLow >= 0 ? lastLow + 45 : 25);
    const y = (t) => (t <= t0 ? D : D - SLOPE * (t - t0));
    let portal = null;
    for (let t = t0; t <= t0 + 600; t += 2) if (gen.heightAt(x0 + dir * t, z0) >= y(t) + 5.2) { portal = t; break; }
    if (portal === null) portal = t0 + 400;
    return { t0, portal, y };
  };
  const W = end(xa, -1), E = end(xb, 1);
  const xW = xa - W.portal - 120, xE = xb + E.portal + 120;
  const yAt = (x) => (x < xa ? W.y(xa - x) : x > xb ? E.y(x - xb) : D);
  return { z0, xa, xb, D, xW, xE, portalW: xa - W.portal, portalE: xb + E.portal, yAt, len: xE - xW };
}

// ------------------------------------------------------------------------------------------------ the structure

const C = {
  girder: 0xbab8b2, slab: 0x7b7975, rail: 0x6b6661, wall: 0xd8d6cf, pier: 0xb3b1ab, steel: 0x6f7880, plat: 0xc9c6bf,
  roof: 0x55606a, glass: 0x9fbac6, tactile: 0xe2be1d, panel: 0xb4b9be, dark: 0x2b3035,
};
const steel = { rough: 0.45, metal: 0.8 };
const glassO = { rough: 0.08, metal: 0.55 };

/** A box along x from x1 to x2 (rail tops y1 → y2), offset (z, y-from-rail, height, z-width), tilted with the slope. */
function along(x1, y1, x2, y2, z0, z, y0, h, w, hex, o) {
  const len = Math.hypot(x2 - x1, y2 - y1);
  const g = new THREE.BoxGeometry(len + 0.02, h, w);
  g.translate(0, y0 + h / 2, z);
  g.rotateZ(Math.atan2(y2 - y1, x2 - x1));
  g.translate((x1 + x2) / 2, (y1 + y2) / 2, z0);
  return mk(g, hex, o);
}

function buildStructure(gen, R, stations) {
  const parts = [], colliders = [];
  const inStation = (x) => stations.some((s) => Math.abs(x - s.x) < PLAT_LEN / 2 + 1);
  const x0 = R.portalW - 4, x1 = R.portalE + 4;
  const STEP = 8;
  for (let x = x0; x < x1; x += STEP) {
    const xe = Math.min(x + STEP, x1), ya = R.yAt(x), yb = R.yAt(xe);
    const seg = (z, y0, h, w, hex, o) => parts.push(along(x, ya, xe, yb, R.z0, z, y0, h, w, hex, o));
    seg(0, -2.3, 1.85, 7.6, C.girder);
    seg(0, -2.7, 0.42, 5.0, C.girder);
    seg(0, -0.45, 0.28, 7.2, C.slab, { rough: 0.95 });
    for (const t of [TRACK, -TRACK]) for (const r of [0.7175, -0.7175]) seg(t + r, -0.17, 0.17, 0.08, C.rail, { rough: 0.35, metal: 0.85 });
    for (const t of [TRACK, -TRACK]) seg(t, 4.85, 0.04, 0.04, 0x1e1e1e, steel);   // contact wires
    if (!inStation((x + xe) / 2)) for (const s of [1, -1]) {
      seg(s * 3.7, -0.45, 1.35, 0.22, C.wall);
      seg(s * 3.7, 0.9, 0.08, 0.42, C.wall);
    }
  }
  // portals where the line meets the ground
  for (const [xp, dir] of [[R.portalW, -1], [R.portalE, 1]]) {
    const y = R.yAt(xp);
    parts.push(box(1.2, 7.6, 10.4, xp + dir * 0.6, y - 2.4, R.z0, C.girder));
    parts.push(box(1.4, 1.0, 10.8, xp + dir * 0.6, y + 5.2, R.z0, C.girder));
  }
  // piers: three a block in the median, every 32 m beyond the junctions while the deck is high enough
  const piers = [];
  for (let i = R.xa / BLOCK; i < R.xb / BLOCK; i++) for (const s of [24, 48, 72]) piers.push(i * BLOCK + s);
  for (const dir of [-1, 1]) {
    const from = dir < 0 ? R.xa : R.xb;
    for (let t = 32; ; t += 32) {
      const x = from + dir * t;
      if (dir < 0 ? x < R.portalW + 10 : x > R.portalE - 10) break;
      piers.push(x);
    }
  }
  for (const x of piers) {
    const g = Math.min(gen.heightAt(x, R.z0), gen.heightAt(x, R.z0 + 1), gen.heightAt(x, R.z0 - 1));
    const top = R.yAt(x) - 2.7, base = Math.max(g, -8) - 0.5;
    if (top - base < 1.5) continue;
    parts.push(mk(new THREE.CylinderGeometry(0.75, 0.75, top - 1.0 - base, 16, 1).translate(x, base + (top - 1 - base) / 2, R.z0), C.pier));
    parts.push(box(2.2, 1.0, 5.6, x, top - 1.0, R.z0, C.pier));
    colliders.push({ box: [0.78, (top - base) / 2, 0.78], at: [x, (top + base) / 2, R.z0] });
  }
  // catenary portals every 48 m along the open deck
  for (let x = Math.ceil((R.portalW + 20) / 48) * 48; x < R.portalE - 20; x += 48) {
    if (inStation(x)) continue;
    const y = R.yAt(x);
    for (const s of [1, -1]) parts.push(box(0.18, 5.5, 0.18, x, y - 0.45, R.z0 + s * 3.95, C.steel, steel));
    parts.push(box(0.16, 0.22, 8.2, x, y + 5.0, R.z0, C.steel, steel));
  }
  for (const st of stations) station(st, R, parts, colliders);
  return { parts, colliders };
}

function station(st, R, parts, colliders) {
  const D = R.D, z0 = R.z0, xc = st.x, L = PLAT_LEN;
  const p = (g) => parts.push(g);
  for (const s of [1, -1]) {
    const zc = z0 + s * 4.88;
    p(box(L, 1.5, 3.06, xc, D - 0.45, zc, C.plat, { pat: PAT.STONE, rough: 0.7 }));
    p(box(L, 0.02, 0.32, xc, D + 1.05, z0 + s * 3.68, C.tactile, { rough: 0.6 }));
    // screen doors: a glass wall with posts, a green lit header
    p(box(L, 2.1, 0.05, xc, D + 1.05, z0 + s * 3.42, C.glass, glassO));
    for (let x = -L / 2; x <= L / 2; x += 4.4) p(box(0.1, 2.1, 0.12, xc + x, D + 1.05, z0 + s * 3.42, C.dark, steel));
    p(box(L, 0.36, 0.14, xc, D + 3.15, z0 + s * 3.42, GREEN, { glow: 0.5 }));
    // outer glass fence, roof columns, benches
    p(box(L, 1.25, 0.08, xc, D + 1.05, z0 + s * 6.38, C.glass, glassO));
    p(box(L, 0.08, 0.14, xc, D + 2.3, z0 + s * 6.38, C.steel, steel));
    for (let x = -L / 2 + 3; x <= L / 2 - 3; x += 12) {
      p(box(0.32, 4.3, 0.32, xc + x, D + 1.05, z0 + s * 6.05, C.steel, steel));
      if (Math.abs(x) > 4) p(box(1.8, 0.45, 0.5, xc + x + 3, D + 1.05, z0 + s * 5.5, 0x8a5a36, { rough: 0.6 }));
    }
    p(box(L + 2, 0.6, 0.12, xc, D + 4.95, z0 + s * 6.78, GREEN, { glow: 0.35 }));
    colliders.push({ box: [L / 2, 0.75, 1.53], at: [xc, D + 0.3, zc] });
    colliders.push({ box: [L / 2, 0.6, 0.05], at: [xc, D + 1.65, z0 + s * 6.38] });
    colliders.push({ box: [L / 2, 1.05, 0.05], at: [xc, D + 2.1, z0 + s * 3.42] });
    for (const e of [-1, 1]) {   // the platform's ends: a glass gate, so nobody walks off the viaduct
      p(box(0.08, 1.25, 2.9, xc + e * L / 2, D + 1.05, zc, C.glass, glassO));
      colliders.push({ box: [0.05, 1.0, 1.5], at: [xc + e * L / 2, D + 2.05, zc] });
    }
  }
  // a shallow barrel roof
  const roof = new THREE.CylinderGeometry(9.5, 9.5, L + 2, 24, 1, true, -0.78, 1.56);
  roof.rotateZ(Math.PI / 2);
  roof.translate(xc, D + 5.35 - 9.5 * Math.cos(0.78) + 0.0, z0);
  p(mk(roof, C.roof, { rough: 0.5, metal: 0.6 }));
  p(box(L + 2, 0.25, 13.6, xc, D + 5.25, z0, C.roof, { rough: 0.6, metal: 0.4 }));
  // the concourse under the tracks, and covered stairs down to both pavements
  const fy = D - 6.0;
  p(box(18, 3.3, 14.6, xc - 2, fy, z0, C.panel, { pat: PAT.PANEL, metal: 0.4, rough: 0.4 }));
  p(box(18.06, 1.1, 14.66, xc - 2, fy + 1.3, z0, 0x6d8796, { pat: PAT.GLASS, glow: 1, rough: 0.1, metal: 0.5 }));
  colliders.push({ box: [9, 1.65, 7.3], at: [xc - 2, fy + 1.65, z0] });
  st.feet = [];
  for (const s of [1, -1]) {
    const zc = z0 + s * STAIR_Z, g0 = st.ground[s > 0 ? 0 : 1];
    const rise = fy - g0, run = rise / 0.6;              // ~31° stairs
    const xs = xc + 7, xe = xs + run;
    // landing beside the concourse, then the flight descending eastward
    p(box(9, 0.3, 2.6, xc + 2.5, fy - 0.3, zc, C.plat, { pat: PAT.STONE }));
    for (const x of [xc - 1.6, xc + 6.6]) p(box(0.25, fy - 0.3 - g0, 0.25, x, g0, zc, C.steel, steel));
    const n = Math.round(rise / 0.18);
    for (let k = 0; k < n; k++) {
      const top = fy - k * (rise / n);
      p(box(run / n + 0.02, 0.18, 2.3, xs + run * ((k + 0.5) / n), top - 0.18, zc, C.plat, { rough: 0.8 }));
    }
    const ang = Math.atan2(-rise, run);
    const slab = new THREE.BoxGeometry(Math.hypot(run, rise), 0.25, 2.3);
    slab.rotateZ(ang); slab.translate(xs + run / 2, g0 + rise / 2 - 0.25, zc);
    p(mk(slab, C.girder));
    for (const side of [1, -1]) {
      const rail = new THREE.BoxGeometry(Math.hypot(run, rise), 1.0, 0.05);
      rail.rotateZ(ang); rail.translate(xs + run / 2, g0 + rise / 2 + 0.6, zc + side * 1.17);
      p(mk(rail, C.glass, glassO));
    }
    // canopy over the stairs and landing
    const can = new THREE.BoxGeometry(Math.hypot(run, rise) + 1.2, 0.12, 2.9);
    can.rotateZ(ang); can.translate(xs + run / 2 + 0.3, g0 + rise / 2 + 2.6, zc);
    p(mk(can, C.glass, { rough: 0.1, metal: 0.4 }));
    p(box(9.2, 0.14, 2.9, xc + 2.5, fy + 2.4, zc, C.roof, steel));
    for (const x of [xe - 0.2, xs + run * 0.5]) p(box(0.12, 2.6, 0.12, x, g0 + ((xe - x) / run) * rise, zc + s * 1.35, C.steel, steel));
    // the entrance sign: a green "2" totem at the foot
    p(cyl(0.06, 0.06, 2.6, xe + 1.0, g0, zc + s * 0.9, C.steel, steel, 10));
    p(box(0.7, 0.7, 0.12, xe + 1.0, g0 + 2.4, zc + s * 0.9, GREEN, { glow: 0.9 }));
    // colliders: the flight as a ramp, the landing
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), ang);
    colliders.push({ box: [Math.hypot(run, rise) / 2, 0.15, 1.15], at: [xs + run / 2, g0 + rise / 2 - 0.12, zc], rot: q });
    colliders.push({ box: [4.5, 0.15, 1.3], at: [xc + 2.5, fy - 0.15, zc] });
    st.feet.push(new THREE.Vector3(xe + 1.6, g0, zc - s * 0.3));
  }
  st.platform = new THREE.Vector3(xc, D + 1.05, z0);
}

// ------------------------------------------------------------------------------------------------ signs

const FONT = "'Apple SD Gothic Neo', 'Noto Sans KR', 'Malgun Gothic', sans-serif";
function nameSign(name, atmosphere) {
  const c = document.createElement('canvas');
  c.width = 1024; c.height = 256;
  const x = c.getContext('2d');
  x.fillStyle = '#f7f7f4'; x.fillRect(0, 0, 1024, 256);
  x.fillStyle = '#33a23d'; x.fillRect(0, 216, 1024, 40);
  x.beginPath(); x.arc(118, 108, 74, 0, Math.PI * 2); x.fill();
  x.fillStyle = '#fff'; x.font = `800 104px ${FONT}`; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText('2', 118, 114);
  x.fillStyle = '#16181a';
  let size = 120;
  x.font = `800 ${size}px ${FONT}`;
  const w = x.measureText(name).width;
  if (w > 760) { size *= 760 / w; x.font = `800 ${size}px ${FONT}`; }
  x.fillText(name, 600, 92);
  x.fillStyle = '#4a4d50'; x.font = `600 40px ${FONT}`;
  const en = ROMAN[name] ?? '';
  x.fillText(en.length > 30 ? en.slice(0, 30) : en, 600, 174);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  const m = new THREE.MeshBasicNodeMaterial();
  m.colorNode = texture(t, uv()).rgb.mul(atmosphere.uniforms.lamps.mul(0.5).add(0.92));
  return m;
}

// ------------------------------------------------------------------------------------------------ trains

const TP = { BODY: 0, GLASS: 1, DARK: 2, STRIPE: 3, HEAD: 4, TAIL: 5, DOOR: 6, ROOF: 7, SIGN: 8 };
function carGeometry(cab, rider = false) {
  const g = [];
  const b = (w, h, d, x, y, z, part, r = 0.03) => g.push(rbox(w, h, d, r, part, 0, x, y + h / 2, z));
  // the rider's car draws its side glass and doors as single outward faces: from inside they vanish, and the
  // interior's own walls frame the view out
  const pane = (w, h, d, x, y, z, part, r) => {
    if (!rider) return b(w, h, d, x, y, z, part, r);
    const s = Math.sign(x), q = new THREE.PlaneGeometry(d, h).rotateY(s * Math.PI / 2).translate(x + s * w / 2, y + h / 2, z);
    g.push(tag(q, part));
  };
  const H = CAR_LEN / 2;
  b(3.12, 2.75, CAR_LEN, 0, 0.95, 0, TP.BODY, 0.28);
  b(2.6, 0.2, CAR_LEN - 0.8, 0, 3.6, 0, TP.ROOF, 0.08);
  for (const z of [-4.6, 4.6]) b(1.9, 0.36, 2.6, 0, 3.72, z, TP.ROOF, 0.12);
  b(2.8, 0.5, CAR_LEN - 1.0, 0, 0.45, 0, TP.DARK, 0.05);
  for (const z of [-5.9, 5.9]) {
    b(2.3, 0.55, 2.6, 0, 0.08, z, TP.DARK, 0.05);
    for (const dz of [-0.95, 0.95]) for (const s of [1, -1]) {
      const w = new THREE.CylinderGeometry(0.43, 0.43, 0.14, 14, 1);
      w.rotateZ(Math.PI / 2); w.translate(s * 0.72, 0.43, z + dz);
      g.push(rboxTag(w, TP.DARK));
    }
  }
  const doors = [-6.6, -2.2, 2.2, 6.6];
  for (const s of [1, -1]) {
    const X = s * 1.565;
    for (const zc of [-4.4, 0, 4.4]) pane(0.04, 1.05, 2.9, X, 2.0, zc, TP.GLASS, 0.01);
    for (const zc of [-8.0, 8.0]) if (!(cab && zc > 0)) pane(0.04, 1.05, 0.8, X, 2.0, zc, TP.GLASS, 0.01);
    for (const zc of doors) {
      pane(0.05, 2.15, 1.36, X, 1.0, zc, TP.DOOR, 0.01);
      for (const dz of [-0.33, 0.33]) pane(0.06, 0.95, 0.42, X * 1.004, 2.05, zc + dz, TP.GLASS, 0.01);
      b(0.07, 2.15, 0.03, X * 1.006, 1.0, zc, TP.DARK, 0.005);
    }
    b(0.05, 0.2, CAR_LEN - 0.6, s * 1.575, 1.72, 0, TP.STRIPE, 0.01);
    b(0.05, 0.07, CAR_LEN - 0.6, s * 1.575, 3.2, 0, TP.STRIPE, 0.01);
  }
  if (cab) {
    b(2.9, 1.3, 0.06, 0, 2.1, H + 0.005, TP.GLASS, 0.03);
    b(2.6, 0.26, 0.07, 0, 3.42, H + 0.005, TP.SIGN, 0.02);
    b(3.0, 0.42, 0.07, 0, 1.55, H + 0.01, TP.STRIPE, 0.03);
    for (const s of [1, -1]) {
      b(0.36, 0.16, 0.06, s * 1.05, 1.25, H + 0.02, TP.HEAD, 0.03);
      b(0.2, 0.16, 0.06, s * 0.62, 1.25, H + 0.02, TP.TAIL, 0.03);
    }
    b(3.0, 0.3, 0.3, 0, 0.5, H - 0.1, TP.DARK, 0.05);
  } else {
    b(1.7, 2.3, 0.6, 0, 1.0, H + 0.3, TP.DARK, 0.05);   // gangway bellows
  }
  return mergeGeometries(g);
}
const rboxTag = (geom, part) => tag(geom, part);

/**
 * The inside of a car, in its own frame (floor at y 1.1, +z forward): long benches between the doors, poles and
 * a rail of straps, strip lights in the ceiling, a green line map over each door, and walls that leave the
 * windows and the doors' glass open. The body is drawn from outside only, so from in here those openings are
 * the view out.
 */
/**
 * The Blender-modelled stock (tools/blender/subway_train.py): the driving car, a middle car with a pantograph and
 * one without (the rider's), each one object in the car's own frame. Every material is named "<part>_<what>",
 * and <part> picks how the train material shades it. Resolves to { cab, mid, plain } geometries, or null.
 */
export async function loadTrainModel(url) {
  try {
    const gltf = await new GLTFLoader().loadAsync(url);
    gltf.scene.updateMatrixWorld(true);
    const PART = { body: TP.BODY, glass: TP.GLASS, dark: TP.DARK, stripe: TP.STRIPE, head: TP.HEAD, tail: TP.TAIL, door: TP.DOOR, roof: TP.ROOF, sign: TP.SIGN };
    const out = {};
    for (const name of ['cab', 'mid', 'plain']) {
      const node = gltf.scene.getObjectByName(name);
      if (!node) return null;
      const parts = [];
      node.traverse((o) => {
        if (!o.isMesh) return;
        const g = o.geometry.clone().applyMatrix4(o.matrixWorld);
        parts.push(tag(g, PART[o.material.name.split('_')[0]] ?? TP.BODY));
      });
      out[name] = mergeGeometries(parts);
      out[name].computeBoundingSphere();
    }
    return out;
  } catch (e) {
    console.warn('subway train model not loaded, keeping the built-in cars', e);
    return null;
  }
}

function interiorGeometry() {
  const g = [], p = (x) => g.push(x);
  const Y0 = 1.1, W = 1.47, H = CAR_LEN / 2 - 0.3, TOP = 3.42;
  const wall = 0xe4e2da, seat = 0x2f5f9e, prio = 0xc9562c, metal = { rough: 0.3, metal: 0.9 };
  const doors = [-6.6, -2.2, 2.2, 6.6], wins = [[-4.4, 2.9], [0, 2.9], [4.4, 2.9], [-8.0, 0.8], [8.0, 0.8]];
  /** the parts of [-H, H] outside the holes [centre, width] */
  const solid = (holes) => {
    const cuts = holes.map(([c, w]) => [c - w / 2, c + w / 2]).sort((a, b) => a[0] - b[0]);
    const out = [];
    let z = -H;
    for (const [a, b] of cuts) { if (a > z + 0.01) out.push([z, Math.min(a, H)]); z = Math.max(z, b); }
    if (z < H - 0.01) out.push([z, H]);
    return out;
  };
  const doorHoles = doors.map((d) => [d, 1.4]);
  p(box(2 * W, 0.05, 2 * H, 0, Y0 - 0.05, 0, 0x7a8188, { rough: 0.7 }));
  p(box(2 * W, 0.05, 2 * H, 0, TOP, 0, 0xeeefec, { rough: 0.5 }));
  for (const x of [-0.6, 0.6]) p(box(0.16, 0.03, 2 * H - 0.8, x, TOP - 0.03, 0, 0xfffcf0, { glow: 1.6 }));
  for (const s of [1, -1]) {
    const X = s * W;
    for (const [a, b] of solid(doorHoles)) p(box(0.04, 0.92, b - a, X, Y0, (a + b) / 2, wall));
    for (const [a, b] of solid([...doorHoles, ...wins])) p(box(0.04, 1.06, b - a, X, Y0 + 0.92, (a + b) / 2, wall));
    p(box(0.04, TOP - 3.06, 2 * H, X, 3.06, 0, wall));
    for (const d of doors) {
      p(box(0.03, 0.95, 1.36, X - s * 0.01, Y0, d, 0xb9bdc0, metal));             // door leaves below their glass
      for (const dz of [-0.6, 0, 0.6]) p(box(0.03, 1.0, dz ? 0.16 : 0.24, X - s * 0.01, Y0 + 0.95, d + dz, 0xb9bdc0, metal));
      p(box(0.02, 0.12, 1.1, X - s * 0.04, 3.1, d, GREEN, { glow: 0.8 }));        // the line map over the door
    }
    // benches between the doors, priority seats in orange at the ends
    for (const [a, b] of solid(doors.map((d) => [d, 2.9]))) {
      const len = b - a - 0.1, zc = (a + b) / 2, col = Math.abs(zc) > 7 ? prio : seat;
      p(box(0.42, 0.38, len, X - s * 0.24, Y0, zc, 0x9aa0a6, metal));
      p(box(0.5, 0.1, len, X - s * 0.27, Y0 + 0.38, zc, col, { rough: 0.9 }));
      p(box(0.1, 0.52, len, X - s * 0.07, Y0 + 0.5, zc, col, { rough: 0.9 }));
      for (const z of [a + 0.08, b - 0.08]) p(box(0.05, 0.9, 0.05, X - s * 0.5, Y0, z, 0xc4c8cc, metal));   // armrest posts
    }
    // poles by the doors, the rail above the benches and its straps
    for (const d of doors) for (const dz of [-0.85, 0.85]) p(cyl(0.025, 0.025, TOP - Y0, X - s * 0.62, Y0, d + dz, 0xc4c8cc, metal, 8));
    p(box(0.04, 0.04, 2 * H - 0.4, X - s * 0.62, 2.95, 0, 0xc4c8cc, metal));
    for (let z = -H + 0.5; z < H - 0.4; z += 0.62) {
      if (doors.some((d) => Math.abs(z - d) < 0.5)) continue;
      p(box(0.02, 0.2, 0.02, X - s * 0.62, 2.75, z, 0x3a3d40));
      p(box(0.03, 0.03, 0.13, X - s * 0.62, 2.72, z, 0xf2f0ea, { rough: 0.5 }));
    }
    // adverts along the top of the walls, between the doors
    for (const [a, b] of solid(doorHoles)) {
      for (let z = a + 0.5; z < b - 0.5; z += 1.1) p(box(0.02, 0.28, 0.9, X - s * 0.03, 3.1, z, [0xf2c94c, 0x5aa9e6, 0xe0607e, 0x7fc8a9][Math.abs(Math.round(z * 3)) % 4], { glow: 0.25 }));
    }
  }
  for (const e of [-1, 1]) {   // end walls, the gangway door in each
    p(box(2 * W, TOP - Y0, 0.05, 0, Y0, e * H, wall));
    p(box(0.9, 2.0, 0.06, 0, Y0, e * (H - 0.02), 0x6d747a, metal));
    p(box(0.5, 0.6, 0.07, 0, Y0 + 1.2, e * (H - 0.03), 0x9fbac6, { rough: 0.1, metal: 0.3 }));
  }
  return mergeGeometries(g);
}

function trainMaterial(atmosphere) {
  const u = atmosphere.uniforms;
  const part = attribute('aPart', 'float');
  const is = (k) => step(k - 0.5, part).mul(step(part, k + 0.5));
  const m = new THREE.MeshStandardNodeMaterial();
  m.colorNode = vec3(...lin(0xc3c7cb)).mul(is(TP.BODY))
    .add(vec3(0.02, 0.025, 0.03).mul(is(TP.GLASS)))
    .add(vec3(0.025).mul(is(TP.DARK)))
    .add(vec3(...lin(GREEN)).mul(is(TP.STRIPE)))
    .add(vec3(0.85, 0.86, 0.88).mul(is(TP.HEAD)))
    .add(vec3(0.42, 0.02, 0.02).mul(is(TP.TAIL)))
    .add(vec3(...lin(0xd4d7da)).mul(is(TP.DOOR)))
    .add(vec3(...lin(0x9ba0a5)).mul(is(TP.ROOF)))
    .add(vec3(0.05, 0.03, 0.0).mul(is(TP.SIGN)));
  m.roughnessNode = float(0.28).mul(is(TP.BODY).add(is(TP.DOOR))).add(float(0.05).mul(is(TP.GLASS))).add(float(0.8).mul(is(TP.DARK)))
    .add(float(0.35).mul(is(TP.STRIPE))).add(float(0.6).mul(is(TP.ROOF))).add(float(0.2).mul(is(TP.HEAD).add(is(TP.TAIL)).add(is(TP.SIGN))));
  m.metalnessNode = float(0.85).mul(is(TP.BODY).add(is(TP.DOOR))).add(float(0.5).mul(is(TP.GLASS))).add(float(0.6).mul(is(TP.ROOF)));
  const { refl, fres } = skyReflection(u);
  const gloss = is(TP.BODY).add(is(TP.DOOR)).mul(fres.mul(0.5).add(0.22)).add(is(TP.GLASS).mul(fres.mul(0.8).add(0.16)));
  m.emissiveNode = vec3(1, 0.95, 0.85).mul(is(TP.HEAD)).mul(u.lamps.mul(6).add(0.3))
    .add(vec3(1, 0.02, 0.01).mul(is(TP.TAIL)).mul(u.lamps.mul(1.2).add(0.2)))
    .add(vec3(1, 0.55, 0.08).mul(is(TP.SIGN)).mul(u.lamps.mul(1.5).add(0.8)))
    .add(vec3(0.85, 0.92, 1.0).mul(is(TP.GLASS)).mul(u.lamps.mul(0.7)))
    .add(refl.mul(gloss).mul(float(1).sub(u.lamps.mul(0.75))).mul(0.85));
  return m;
}

// ------------------------------------------------------------------------------------------------ the system

export function createSubway({ scene, physics, gen, atmosphere }) {
  const row = gen.subwayRow ?? chooseRow(gen);   // gen picks the same avenue (and keeps it level)
  if (!row) return null;
  const R = profile(gen, row);

  // stations every three blocks, centred on the city; the one nearest downtown is City Hall
  const blocks = [];
  for (let i = row.a; i < row.b; i++) blocks.push(i);
  const mid = Math.round(gen.DT.x / BLOCK - 0.5);
  const picks = blocks.filter((i) => ((i - mid) % 3 + 3) % 3 === 0 && i > row.a && i < row.b - 1);
  if (!picks.length) picks.push(blocks[Math.floor(blocks.length / 2)]);
  const hall = picks.reduce((a, i) => (Math.abs(i - mid) < Math.abs(a - mid) ? i : a), picks[0]);
  const west = picks.filter((i) => i < hall).reverse(), east = picks.filter((i) => i > hall);
  const names = new Map([[hall, '시청']]);
  pickEven(WEST, west.length).forEach((n, k) => names.set(west[k], n));
  pickEven(EAST, east.length).forEach((n, k) => names.set(east[k], n));
  const stations = picks.map((i) => {
    const x = i * BLOCK + BLOCK / 2;
    return { name: names.get(i), i, x, ground: [gen.heightAt(x + 12, R.z0 + STAIR_Z), gen.heightAt(x + 12, R.z0 - STAIR_Z)] };
  }).sort((a, b) => a.x - b.x);

  const mat = material(atmosphere);
  const { parts, colliders } = buildStructure(gen, R, stations);
  const mesh = new THREE.Mesh(mergeGeometries(parts), mat);
  mesh.name = 'subway-line2';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  scene.add(mesh);
  const { RAPIER, world } = physics;
  const statics = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  for (const c of colliders) {
    const d = RAPIER.ColliderDesc.cuboid(...c.box).setTranslation(...c.at);
    if (c.rot) d.setRotation(c.rot);
    world.createCollider(d, statics);
  }
  // name boards: on the concourse sides facing both pavements, and along the platforms facing the tracks
  for (const st of stations) {
    const boards = [];
    const add = (w, h, x, y, z, ry) => boards.push(new THREE.PlaneGeometry(w, h).rotateY(ry).translate(x, y, z));
    for (const sd of [1, -1]) {
      add(7.2, 1.8, st.x - 2, R.D - 4.6, R.z0 + sd * 7.35, sd > 0 ? 0 : Math.PI);
      // back to back, so the name reads from the platform and from the street
      for (const dx of [-24, 0, 24]) {
        add(3.2, 0.8, st.x + dx, R.D + 3.0, R.z0 + sd * 6.28, sd > 0 ? Math.PI : 0);
        add(3.2, 0.8, st.x + dx, R.D + 3.0, R.z0 + sd * 6.32, sd > 0 ? 0 : Math.PI);
      }
    }
    const signs = new THREE.Mesh(mergeGeometries(boards), nameSign(st.name, atmosphere));
    signs.name = 'subway-sign';
    scene.add(signs);
  }

  // trains: a loop coordinate u over both tracks (east on +z, back west on -z)
  const Lp = R.len, LOOP = Lp * 2;
  const trainMat = trainMaterial(atmosphere);
  const cabGeo = carGeometry(true), midGeo = carGeometry(false), riderGeo = carGeometry(false, true);
  const stops = [];
  for (const st of stations) {
    stops.push({ st, u: st.x + TRAIN_LEN / 2 - R.xW, dir: 1 });
    stops.push({ st, u: Lp + (R.xE - (st.x - TRAIN_LEN / 2)), dir: -1 });
  }
  stops.sort((a, b) => a.u - b.u);
  const trains = [];
  const N = Math.max(4, Math.min(12, Math.round(LOOP / 550)));   // a train every 40-50 s at each platform
  const inside = interiorGeometry();
  for (let k = 0; k < N; k++) {
    const g = new THREE.Group();
    g.name = 'subway-train';
    const cars = [];
    for (let c = 0; c < CARS; c++) {
      const m = new THREE.Mesh(c === 0 || c === CARS - 1 ? cabGeo : c === 1 ? riderGeo : midGeo, trainMat);
      m.castShadow = true;
      m.rotation.order = 'YXZ';
      if (c === CARS - 1) m.userData.flip = true;
      if (c === 1) { const room = new THREE.Mesh(inside, mat); room.name = 'subway-interior'; room.receiveShadow = true; m.add(room); }
      g.add(m);
      cars.push(m);
    }
    scene.add(g);
    trains.push({ u: (k * LOOP) / N, v: 0, dwell: 0, served: null, cars, group: g, at: null });
  }
  const wrapU = (u) => ((u % LOOP) + LOOP) % LOOP;
  /** world pose of a point `back` metres behind the head of a train at loop coordinate u */
  const pose = (u, back, out) => {
    const w = wrapU(u - back);
    const east = w < Lp;
    const x = east ? R.xW + w : R.xE - (w - Lp);
    const dir = east ? 1 : -1;
    const y = R.yAt(x);
    const slope = (R.yAt(x + dir) - R.yAt(x - dir)) / 2;
    out.set(x, y, R.z0 + (east ? TRACK : -TRACK));
    return { dir, slope };
  };
  const tmp = new THREE.Vector3();
  const nextStop = (t) => {
    let best = null, bd = Infinity;
    for (const s of stops) {
      if (s === t.served || (t.dwell > 0 && s === t.at)) continue;   // standing at a stop, the next one is the one after
      const d = wrapU(s.u - t.u);
      if (d < bd) { bd = d; best = s; }
    }
    return { stop: best, dist: bd };
  };
  const events = [];

  function update(dt) {
    for (const t of trains) {
      const { stop, dist } = nextStop(t);
      if (t.dwell > 0) {
        t.dwell -= dt;
        if (t.dwell <= 0) { t.served = t.at; events.push({ type: 'depart', train: t, stop: t.at }); t.at = null; }
      } else {
        const want = Math.min(VMAX, Math.sqrt(2 * DEC * Math.max(0, dist - 0.05)));
        t.v = want > t.v ? Math.min(want, t.v + ACC * dt) : Math.max(want, t.v - DEC * 2 * dt);
        const move = Math.min(t.v * dt, Math.max(0, dist));
        t.u = wrapU(t.u + move);
        if (dist - move < 0.12 && t.v < 0.6) {
          t.v = 0; t.dwell = DWELL; t.at = stop; t.u = wrapU(stop.u);
          events.push({ type: 'arrive', train: t, stop });
        }
        if (t.served && wrapU(t.u - t.served.u) > 200) t.served = null;
      }
      t.cars.forEach((m, c) => {
        const back = CAR_LEN / 2 + c * (CAR_LEN + GAP);
        const { dir, slope } = pose(t.u, back, tmp);
        m.position.copy(tmp);
        m.rotation.y = (dir > 0 ? Math.PI / 2 : -Math.PI / 2) + (m.userData.flip ? Math.PI : 0);
        m.rotation.x = (m.userData.flip ? 1 : -1) * Math.atan(slope);
      });
    }
  }

  return {
    stations, trains, R, mesh, DWELL,
    update,
    /** events since the last call: arrivals and departures */
    drain() { return events.splice(0); },
    /** the train standing at `st` with its doors open (on the platform on side `dir`, or either), or null */
    trainAt(st, dir = null) { return trains.find((t) => t.dwell > 0.5 && t.at?.st === st && (dir == null || t.at.dir === dir)) ?? null; },
    /** the next stop a train is heading for */
    nextStation(t) { return nextStop(t).stop?.st ?? null; },
    /** the second car of a train, where the rider stands: its pose (the car's own frame has +z forward) */
    seat(t) { const m = t.cars[1]; return { position: m.position, quaternion: m.quaternion, yaw: m.rotation.y, speed: t.v }; },
    /** dress every train in the modelled cars: driving cars at both ends, the rider's car second, the pantograph third */
    useModel(geo) {
      const kinds = [geo.cab, geo.plain, geo.mid, geo.cab];
      for (const t of trains) t.cars.forEach((m, c) => { m.geometry = kinds[c] ?? m.geometry; });
    },
    /** Is the kerb at (i, j, d) under a station's stairs? Bus stops keep away. */
    blocksStop(i, j, d) { return j === row.j && (d === 0 || d === 2); },
  };
}
