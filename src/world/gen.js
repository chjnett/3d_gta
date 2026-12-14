// Seoul world generator. Pure functions of the seed: the same seed always gives the same river, hills, street
// grid, buildings and trees. Shared by the main thread and the chunk workers (no DOM, no three.js).
//
//   south (+z)   the Han River, a kilometre wide, with Yeouido in it and Gangnam on the far bank
//   centre       the city: Jongno's towers round Gwanghwamun, Myeongdong, Hongdae (west), Seongsu (east),
//                apartment complexes and villa streets further out, Namsan with its tower in the middle
//   east         the Jungnangcheon running down from the hills to the Han
//   north (-z)   Bukhansan: granite ridges under pine
import { createNoise, smoothstep, clamp, hash32, Rng, lerp } from '../lib/core.js';

export const CHUNK = 192;          // metres per terrain chunk (two blocks)
export const BLOCK = 96;           // road grid spacing
export const ROAD = 7;             // half width of the asphalt
export const WALK = 3.4;           // sidewalk width
export const CURB = ROAD + WALK;   // half width of the whole street corridor
export const LANE = 1.9;           // traffic lane offset from the centre line (right-hand traffic)
export const PARK_LANE = 5.5;      // parked cars along the curb
export const LAMP_OFF = ROAD + 0.75;
export const GRID = 64;            // road nodes per side in the node texture (covers ±GRID/2 blocks)
export const SEA = 0;
export const LOD_SEGMENTS = [96, 32, 12];
export const MAP = { size: 1024, extent: 3072 };   // minimap and water-depth grid: size² samples over ±extent metres

// Lamps along each street segment, by side (+1 / -1) and distance from the segment start.
export const LAMP_S = { '1': [16, 48, 80], '-1': [32, 64] };

export const STYLE = { GLASS: 0, OFFICE: 1, STUCCO: 2, BRICK: 3, HOUSE: 4, WAREHOUSE: 5, CONTAINER: 6, ROW: 7, HOTEL: 8, APT: 9, SHOP: 10, VILLA: 11 };

export const TINTS = {
  [STYLE.GLASS]: [0x2f4a57, 0x3a4f63, 0x4a4a42, 0x2e4f4a, 0x5a6470, 0x40392f],
  [STYLE.OFFICE]: [0xd9cfbd, 0xc9c2b4, 0xe3dccd, 0xb7b0a3, 0xcfc0a2, 0xa9a59c],
  [STYLE.STUCCO]: [0xe8b99c, 0xeee0c2, 0xc4d9c4, 0xe9bcb9, 0xdcc49c, 0xece6da, 0xd8a77f, 0xb9cfd8],
  [STYLE.BRICK]: [0x8e4a35, 0x7a3f2e, 0x9a5a40, 0x6e4a3a],
  [STYLE.HOUSE]: [0xf0e3c8, 0xe6c3a5, 0xd2e0cf, 0xf2d6cc, 0xe1d3b6, 0xf3efe6, 0xc9dbe3, 0xe8c08e],
  [STYLE.WAREHOUSE]: [0xb0b5b0, 0x8fa3b0, 0xc9b48f, 0x7f8f7a, 0xa8584a, 0xd0cdc2, 0x6f8796],
  [STYLE.CONTAINER]: [0xa8352a, 0x2c5a8c, 0x3f7a46, 0xd2752a, 0x8a8f92, 0x6e2a30, 0x2f6f78, 0xc9a23a, 0xe8e6e0],
  [STYLE.ROW]: [0xe36f5a, 0xf0c04a, 0x5fa8b8, 0x9fca8a, 0xe9a6b5, 0xf3e2b8, 0x7e9fd0, 0xd88a3e, 0xb86aa0, 0xf2f0e8],
  [STYLE.APT]: [0xf2efe8, 0xece6da, 0xe9e5de, 0xf4f1ea, 0xdfe3e2, 0xefe8dc],
  [STYLE.HOTEL]: [0xf3b8a0, 0x9fd6d0, 0xf7d98a, 0xc8b5e6, 0xf2a7b8, 0xf4efe4, 0xa9cbe8],
  // 상가: tile and granite cladding in beige, cream, grey and the odd pale blue
  [STYLE.SHOP]: [0xd9d2c4, 0xe6e1d6, 0xc8c2b6, 0xb9b7b2, 0xd8cbb0, 0xe9e4da, 0xa9aeb3, 0xc4ccd2, 0xcab9a0],
  // 빌라: red-brown and buff brick
  [STYLE.VILLA]: [0x8e4a35, 0x9a5a40, 0x7a3f2e, 0xb07a55, 0xa8674a, 0xc29a6e, 0x6e4a3a],
};
export const CAR_COLORS = [0xe8e8e6, 0x16181c, 0x8a1c1c, 0x1d3b6b, 0x9aa1a8, 0x5e6a74, 0xd8c79a, 0x2a5a3a, 0xc8551c, 0x4a2a5e, 0xe2b81e, 0x6f0f1a,
  0x2b7a8a, 0x86b8d8, 0xb3bda8, 0x3d2b1f, 0xe07fa0, 0x2f2f33, 0xf2efe6, 0x8c6a3c, 0x3f7f3a, 0xd23a2a];
/** Colour index for the black-and-white police livery (not a paint in CAR_COLORS). */
export const POLICE_COLOR = 100;
/** How many shop-sign labels there are (horizontal, vertical): see src/render/signs.js. */
export const SIGN_H = 48, SIGN_V = 32;
export const TAXI_COLOR = 10;
/** Car models: 0 sedan, 1 coupe, 2 SUV, 3 cab, 4 hatchback, 5 pickup, 6 supercar, 7 van, 8 police. */
const MODEL_MIX = {
  parked: [[0, 24], [1, 10], [2, 16], [4, 18], [5, 10], [6, 4], [7, 8]],
  traffic: [[0, 22], [1, 9], [2, 15], [3, 9], [4, 16], [5, 9], [6, 4], [7, 10], [8, 4]],
  downtown: [[0, 22], [1, 12], [2, 14], [3, 16], [4, 12], [6, 8], [7, 6], [8, 6]],
  industrial: [[0, 10], [2, 10], [4, 8], [5, 30], [7, 34]],
  beach: [[1, 18], [2, 16], [4, 16], [5, 14], [6, 12], [0, 14]],
};
/** A weighted model pick for a parked or moving car, by district. */
export function pickCar(rng, kind = 'parked') {
  const mix = MODEL_MIX[kind] ?? MODEL_MIX.parked;
  let t = rng.next() * mix.reduce((a, [, w]) => a + w, 0);
  let model = mix[0][0];
  for (const [m, w] of mix) { if ((t -= w) <= 0) { model = m; break; } }
  const color = model === 3 ? TAXI_COLOR : model === 8 ? POLICE_COLOR : rng.int(0, CAR_COLORS.length - 1);
  return { model, color };
}

// seven-segment digits for the numbers painted on apartment end walls (bits a b c d e f g)
const SEG = [0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7d, 0x07, 0x7f, 0x6f];
/** A three-digit number as 21 segment bits (hundreds in bits 0..6), for the facade shader. */
export const segBits = (num) => {
  const d = String(Math.max(0, Math.min(999, num | 0))).padStart(3, '0');
  return SEG[+d[0]] + SEG[+d[1]] * 128 + SEG[+d[2]] * 16384;
};

const hex3 = (h) => [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255];

export function createWorldGen(seed = 1) {
  const n = createNoise(seed);
  const DT = { x: -20 + n.noise1(0.3, 1) * 60, z: -60 + n.noise1(0.7, 2) * 60 };   // downtown centre
  const CITY_R = 820;
  const COAST_Z = 720;
  const RIVER_X = 960;

  const coastZ = (x) => COAST_Z + n.fbm(x / 900, 3.7, 3) * 230 + n.fbm(x / 240, 8.1, 2) * 35;
  const riverX = (z) => RIVER_X + n.fbm(z / 1000, 11.3, 3) * 260;
  const riverW = (z) => 34 + smoothstep(-900, 700, z) * 34;
  /** the Han's south bank (Gangnam), about a kilometre across from the north shore */
  const farZ = (x) => coastZ(x) + 980 + n.fbm(x / 700, 21.7, 2) * 70;
  const NAMSAN = { x: DT.x + 250, z: DT.z + 260, r: 240, h: 92 };
  const YEOUIDO = { x: DT.x - 1150, z: coastZ(DT.x - 1150) + 440, rx: 640, rz: 170 };
  /** 0..1, the shape of Namsan */
  const namsan = (x, z) => {
    const d = Math.hypot(x - NAMSAN.x, z - NAMSAN.z) / NAMSAN.r;
    return d >= 1 ? 0 : 0.5 + 0.5 * Math.cos(Math.PI * d);
  };

  // Seoul is a city of hills: Inwangsan's granite ridge over the old town to the west, villa neighbourhoods
  // (달동네) climbing the slopes everywhere outside the downtown basin, a wide skirt of streets up Namsan's flanks
  // (해방촌). The basin, the riverside, the line-2 viaduct's avenue and the landmark blocks stay level (`flats`,
  // filled in once the road grid exists; the node pass runs without them, which only ever adds height).
  const INWANG = { x: DT.x - 720, z: DT.z - 430, r: 360, h: 150 };
  const peak = (x, z, P) => {
    const d = Math.hypot(x - P.x, (z - P.z) * 1.25) / P.r;
    return d >= 1 ? 0 : 0.5 + 0.5 * Math.cos(Math.PI * d);
  };
  const flats = [];        // { x0, x1, z0, z1, m } boxes (m: soft margin) where hills fade out
  const flatness = (x, z) => {
    let f = 0;
    for (const b of flats) {
      const dx = Math.max(b.x0 - x, 0, x - b.x1), dz = Math.max(b.z0 - z, 0, z - b.z1);
      f = Math.max(f, 1 - smoothstep(0, b.m, Math.hypot(dx, dz)));
      if (f >= 1) break;
    }
    return f;
  };
  /** Extra height of the city's hills at x, z (before the city mask). */
  function hills(x, z) {
    const basin = smoothstep(300, 820, Math.hypot(x - DT.x, (z - DT.z) * 1.1));
    const shore = smoothstep(-150, -480, z - coastZ(x));
    const north = 0.6 + 0.4 * smoothstep(DT.z + 250, DT.z - 450, z);
    const f = n.fbm(x / 650 + 3.3, z / 650 - 1.7, 3) + n.fbm(x / 230 - 7.1, z / 230 + 2.9, 2) * 0.05;
    let h = smoothstep(-0.1, 0.6, f) * 26 * north * basin * shore;
    // Namsan's skirt: streets climb a long way up its flanks before the forest takes over
    const sk = Math.hypot(x - NAMSAN.x, z - NAMSAN.z) / (NAMSAN.r * 2.1);
    if (sk < 1) h = Math.max(h, (0.5 + 0.5 * Math.cos(Math.PI * sk)) * 26 * shore);
    // Inwangsan: a bare granite ridge, rough on the tops
    const iw = peak(x, z, INWANG);
    if (iw > 0) h += iw * INWANG.h + iw * iw * n.ridged(x / 140, z / 140, 3) * 40;
    return flats.length ? h * (1 - flatness(x, z)) : h;
  }

  /** 1 inside the city plateau, 0 outside, a ragged edge 150 m deep. */
  function cityMask(x, z) {
    const d = Math.hypot((x - DT.x) * 0.92, (z - DT.z - 40) * 1.12) + n.fbm(x / 420, z / 420, 3) * 170;
    let m = 1 - smoothstep(CITY_R * 0.82, CITY_R * 1.05, d);
    m *= smoothstep(coastZ(x) - 80, coastZ(x) - 230, z);                 // not on the beach
    m *= smoothstep(70, 150, Math.abs(x - riverX(z)));                   // not in the river
    return m;
  }

  function heightAt(x, z) {
    let h = 9 + n.fbm(x / 700, z / 700, 4) * 26 + n.fbm(x / 170, z / 170, 3) * 4;
    const north = smoothstep(-420, -1500, z);
    if (north > 0) h += (n.ridged(x / 1100, z / 1100, 5) * 430 + n.fbm(x / 330, z / 330, 4) * 70 + 40) * north;
    const flank = smoothstep(1050, 1900, Math.abs(x - 200));
    if (flank > 0) h += n.ridged(x / 700 + 5.1, z / 700, 4) * 230 * flank;
    // the city plateau: gently rising inland
    const cm = cityMask(x, z);
    if (cm > 0) {
      const cityH = 7 - z * 0.005 + n.fbm(x / 900, z / 900, 2) * 3;
      h = lerp(h, cityH, smoothstep(0, 0.5, cm));
    }
    if (cm > 0) h += hills(x, z) * smoothstep(0.1, 0.6, cm);
    // Namsan rises out of the middle of the city
    const ns = namsan(x, z);
    if (ns > 0) h += ns * NAMSAN.h + ns * n.fbm(x / 90, z / 90, 3) * 9;
    // the Han: the north shore lowers to a riverside park, the bed lies a few metres down, the south bank
    // (Gangnam) climbs out again a kilometre on; Yeouido sits in the river to the west
    const cd = z - coastZ(x);
    const beach = smoothstep(-240, 25, cd);
    if (beach > 0) h = lerp(h, 2.4 - cd * 0.05 + n.fbm(x / 60, z / 60, 2) * 0.4 * (1 - beach), beach);
    if (cd > 0) {
      h = Math.max(h, -7);
      const fd = z - farZ(x);
      const south = smoothstep(-150, 10, fd);
      if (south > 0) h = lerp(h, 6 + n.fbm(x / 600, z / 600, 2) * 4 + smoothstep(200, 2200, fd) * 60 + smoothstep(900, 2200, fd) * n.ridged(x / 900, z / 900, 4) * 220, south);
      const e = ((x - YEOUIDO.x) / YEOUIDO.rx) ** 2 + ((z - YEOUIDO.z) / YEOUIDO.rz) ** 2;
      if (e < 1.3) h = lerp(h, 4.2, smoothstep(1.3, 0.85, e));
    }
    // the river: a channel carved down below sea level, wider toward its mouth
    const dx = Math.abs(x - riverX(z));
    const W = riverW(z);
    const bank = smoothstep(W + 75, W, dx);
    if (bank > 0) {
      const bed = -3.5 - smoothstep(W, 0, dx) * 3.5;
      h = lerp(h, Math.min(h, bed), bank);
    }
    return h;
  }

  // ---------------------------------------------------------------- road grid
  const H = GRID / 2;
  const nodes = new Uint8Array(GRID * GRID);
  for (let j = 0; j < GRID; j++) for (let i = 0; i < GRID; i++) {
    const x = (i - H) * BLOCK, z = (j - H) * BLOCK;
    nodes[j * GRID + i] = cityMask(x, z) > 0.62 && heightAt(x, z) > 2.5 && namsan(x, z) < 0.03 && peak(x, z, INWANG) < 0.004 ? 1 : 0;
  }
  // drop nodes with no neighbours, so no lone intersections
  const raw = nodes.slice();
  const rawAt = (i, j) => (i < 0 || j < 0 || i >= GRID || j >= GRID ? 0 : raw[j * GRID + i]);
  for (let j = 0; j < GRID; j++) for (let i = 0; i < GRID; i++) {
    if (!raw[j * GRID + i]) continue;
    if (!(rawAt(i + 1, j) || rawAt(i - 1, j) || rawAt(i, j + 1) || rawAt(i, j - 1))) nodes[j * GRID + i] = 0;
  }
  /** node by grid coordinate (world x = i * BLOCK) */
  const node = (i, j) => {
    const a = i + H, b = j + H;
    return a < 0 || b < 0 || a >= GRID || b >= GRID ? 0 : nodes[b * GRID + a];
  };
  const edgeX = (i, j) => node(i, j) && node(i + 1, j);   // street along x from node (i,j) to (i+1,j)
  const edgeZ = (i, j) => node(i, j) && node(i, j + 1);   // street along z from (i,j) to (i,j+1)
  const arms = (i, j) => edgeX(i, j) + edgeX(i - 1, j) + edgeZ(i, j) + edgeZ(i, j - 1);

  /** 0 nothing, 1 asphalt, 2 sidewalk. Same logic as the ground shader. */
  function roadAt(x, z) {
    const i = Math.round(x / BLOCK), j = Math.round(z / BLOCK);
    const ax = Math.abs(x - i * BLOCK), az = Math.abs(z - j * BLOCK);
    const i0 = Math.floor(x / BLOCK), j0 = Math.floor(z / BLOCK);
    const alongZ = edgeZ(i, j0) && ax < CURB;
    const alongX = edgeX(i0, j) && az < CURB;
    const cross = node(i, j) && ax < CURB && az < CURB;
    if (!(alongZ || alongX || cross)) return 0;
    const asphalt = (edgeZ(i, j0) && ax < ROAD) || (edgeX(i0, j) && az < ROAD) || (node(i, j) && ax < ROAD && az < ROAD);
    return asphalt ? 1 : 2;
  }

  // ---------------------------------------------------------------- blocks
  const blockCache = new Map();
  const dtDist = (x, z) => Math.hypot(x - DT.x, (z - DT.z) * 1.1);
  const bkey = (bi, bj) => bi * 100003 + bj;
  const fullBlock = (bi, bj) => node(bi, bj) && node(bi + 1, bj) && node(bi, bj + 1) && node(bi + 1, bj + 1);

  // landmark blocks: Gyeongbokgung behind Gwanghwamun north of the centre, Sungnyemun in its own square,
  // the DDP to the east. Each takes the whole block nearest its spot.
  const reserved = new Map();
  for (const [kind, tx, tz] of [['palace', DT.x - 30, DT.z - 400], ['gate', DT.x - 90, DT.z + 200], ['ddp', DT.x + 330, DT.z - 150]]) {
    let best = null, bd = Infinity;
    for (let bi = Math.floor(tx / BLOCK) - 5; bi <= Math.floor(tx / BLOCK) + 5; bi++) for (let bj = Math.floor(tz / BLOCK) - 5; bj <= Math.floor(tz / BLOCK) + 5; bj++) {
      if (!fullBlock(bi, bj) || reserved.has(bkey(bi, bj))) continue;
      const d = Math.hypot((bi + 0.5) * BLOCK - tx, (bj + 0.5) * BLOCK - tz);
      if (d < bd) { bd = d; best = [bi, bj]; }
    }
    if (best) reserved.set(bkey(...best), kind);
  }

  /**
   * The landmarks, in world metres: { kind, x, z, y, ... }. Kinds: namsan (the tower on the summit), lotte
   * (Jamsil, on the far bank), 63 (Yeouido), palace (Gwanghwamun and Geunjeongjeon, facing +z), gate
   * (Sungnyemun), ddp, bridge { x, z0, z1 }.
   */
  const landmarks = [];
  for (const [key, kind] of reserved) {
    const bi = Math.round(key / 100003), bj = key - bi * 100003;
    const x = (bi + 0.5) * BLOCK, z = (bj + 0.5) * BLOCK;
    landmarks.push({ kind, x, z, y: heightAt(x, z), bi, bj });
  }
  // the level ground: each landmark block, and the avenue line 2 rides over (render/subway.js reads subwayRow)
  for (const L of landmarks) flats.push({ x0: L.bi * BLOCK - CURB, x1: (L.bi + 1) * BLOCK + CURB, z0: L.bj * BLOCK - CURB, z1: (L.bj + 1) * BLOCK + CURB, m: 180 });
  const subwayRow = (() => {
    // the longest unbroken east-west street near downtown that no landmark block touches
    const dti = Math.round(DT.x / BLOCK), dtj = Math.round(DT.z / BLOCK);
    let best = null;
    for (let j = dtj - 4; j <= dtj + 4; j++) {
      const i0 = dti;
      if (!edgeX(i0, j) && !edgeX(i0 - 1, j)) continue;
      let a = i0, b = i0;
      while (edgeX(a - 1, j)) a--;
      while (edgeX(b, j)) b++;
      if (b - a < 6) continue;
      const touched = landmarks.some((L) => L.bj !== undefined && (L.bj === j || L.bj === j - 1) && L.bi >= a - 1 && L.bi <= b);
      const score = (b - a) - Math.abs(j - dtj) * 2.5 - (touched ? 100 : 0);
      if (!best || score > best.score) best = { j, a, b, score };
    }
    return best;
  })();
  if (subwayRow) flats.push({ x0: subwayRow.a * BLOCK - 40, x1: subwayRow.b * BLOCK + 40, z0: subwayRow.j * BLOCK - 30, z1: subwayRow.j * BLOCK + 30, m: 260 });
  for (const L of landmarks) L.y = heightAt(L.x, L.z);
  landmarks.push({ kind: 'namsan', x: NAMSAN.x, z: NAMSAN.z, y: heightAt(NAMSAN.x, NAMSAN.z) });
  { const x = DT.x + 1150, z = farZ(DT.x + 1150) + 380; landmarks.push({ kind: 'lotte', x, z, y: heightAt(x, z) }); }
  { const x = YEOUIDO.x + 470, z = YEOUIDO.z + 10; landmarks.push({ kind: '63', x, z, y: heightAt(x, z) }); }
  for (const x of [DT.x - 930, DT.x - 160, DT.x + 520, DT.x + 1350]) landmarks.push({ kind: 'bridge', x, z0: coastZ(x) - 60, z1: farZ(x) + 40, y: 0, banpo: x === DT.x - 160 });

  /** The far bank and Yeouido as skyline-only buildings (no collisions; nobody drives there). */
  function farBank() {
    const rng = new Rng(seed * 991 + 7);
    const out = [];
    const rec = (x, z, w, d, h, style, label = 0) => {
      const y0 = heightAt(x, z) - 2;
      const tint = hex3(rng.pick(TINTS[style]));
      out.push({ x, z, w, d, h: h + 2, y0, style, tint, seed: rng.next(), floor: style === STYLE.APT ? 2.8 : style === STYLE.GLASS ? 3.9 : 3.6, lit: 0.3 + rng.next() * 0.4, label });
    };
    for (let x = -2600; x < 2600; x += 70 + rng.next() * 30) {
      const z0 = farZ(x) + 60;
      const gangnam = Math.abs(x - (DT.x + 300)) < 450;
      for (let row = 0; row < 7; row++) {
        const z = z0 + row * (gangnam ? 85 : 70) + rng.next() * 20;
        if (rng.chance(0.15)) continue;
        if (gangnam && row > 1 && rng.chance(0.6)) rec(x, z, 30 + rng.next() * 20, 30 + rng.next() * 15, 60 + rng.next() * 140, rng.chance(0.6) ? STYLE.GLASS : STYLE.OFFICE);
        else rec(x, z, 45 + rng.next() * 15, 13, 2.8 * rng.int(15, 35), STYLE.APT, segBits(101 + rng.int(0, 30)));
      }
    }
    // Yeouido: towers along its spine
    for (let k = 0; k < 14; k++) {
      const x = YEOUIDO.x - 420 + k * 55 + rng.next() * 20, z = YEOUIDO.z + (rng.next() - 0.5) * 120;
      if (Math.abs(x - (YEOUIDO.x + 470)) < 70 || Math.abs(x - (DT.x - 930)) < 40) continue;
      rec(x, z, 25 + rng.next() * 15, 25 + rng.next() * 10, 50 + rng.next() * 140, rng.chance(0.6) ? STYLE.GLASS : STYLE.OFFICE);
    }
    return out;
  }

  function blockType(bi, bj) {
    if (!fullBlock(bi, bj)) return null;
    const landmark = reserved.get(bkey(bi, bj));
    if (landmark) return landmark;
    const cx = (bi + 0.5) * BLOCK, cz = (bj + 0.5) * BLOCK;
    const d = dtDist(cx, cz) + n.fbm(cx / 300, cz / 300, 2) * 90;
    const r = (hash32(bi, bj, seed * 13 + 1) % 1000) / 1000;
    if (d > 180 && r < 0.075) return 'park';
    if (d < 250) return "downtown";
    // the districts around the core: hotels along the shore, the docks and warehouses to the east,
    // the old town's painted row houses to the west
    const shore = cz - coastZ(cx);
    if (shore > -360) return 'beach';
    if (cx > DT.x + 270 + n.fbm(cz / 400, 5.1, 2) * 80) return 'industrial';
    if (cx < DT.x - 160 && d < 560) return 'oldtown';
    if (d < 470) return "midtown";
    return 'residential';
  }

  function groundY(x0, z0, x1, z1) {
    let lo = Infinity;
    for (const [x, z] of [[x0, z0], [x1, z0], [x0, z1], [x1, z1], [(x0 + x1) / 2, (z0 + z1) / 2]]) lo = Math.min(lo, heightAt(x, z));
    return lo;
  }

  /**
   * Everything that stands on one block, in world metres. Boxes have their base at y0 and are axis-aligned.
   * building: { x, z, w, d, h, y0, style, tint:[r,g,b], seed, floor, lit, roof? }
   */
  function block(bi, bj) {
    const key = bi * 100003 + bj;
    if (blockCache.has(key)) return blockCache.get(key);
    const type = blockType(bi, bj);
    const out = { type, bi, bj, buildings: [], roofs: [], props: [], trees: [], palms: [], parked: [], pools: [], hedges: [], signs: [], screens: [] };
    blockCache.set(key, out);
    if (!type) return out;
    const rng = new Rng(hash32(bi, bj, seed * 7 + 3));
    const x0 = bi * BLOCK + CURB + 1.0, x1 = (bi + 1) * BLOCK - CURB - 1.0;
    const z0 = bj * BLOCK + CURB + 1.0, z1 = (bj + 1) * BLOCK - CURB - 1.0;
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    const dd = dtDist(cx, cz);

    const add = (x, z, w, d, h, style, extra = {}) => {
      const y0 = groundY(x - w / 2, z - d / 2, x + w / 2, z + d / 2) - 1.2;
      const tint = hex3(rng.pick(TINTS[style]));
      const shade = 0.88 + rng.next() * 0.2;
      const b = {
        x, z, w, d, h: h + 1.2, y0, style, tint: tint.map((c) => c * shade), seed: rng.next(),
        floor: style === STYLE.GLASS ? 3.9 : style === STYLE.HOUSE ? 3.1 : style === STYLE.ROW ? 3.4 : style === STYLE.HOTEL ? 3.1
          : style === STYLE.VILLA ? 2.8 : style === STYLE.SHOP ? 3.5
          : style === STYLE.WAREHOUSE || style === STYLE.CONTAINER ? 99 : 3.6 + rng.next() * 0.4,
        lit: 0.25 + rng.next() * 0.45, ...extra,
      };
      out.buildings.push(b);
      return b;
    };
    /**
     * Hangul shop signs on a building: a panel over the shopfronts along each face, and on taller buildings a
     * stack of vertical panels up the wall. Signs: { x, y, z, w, h, yaw, label, vertical }.
     */
    const signs = (b, density = 1) => {
      const yG = b.y0 + 1.2;
      for (const [nx, nz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const faceW = nx ? b.d : b.w;
        const yaw = Math.atan2(nx, nz);
        const fx = b.x + nx * (b.w / 2 + 0.08), fz = b.z + nz * (b.d / 2 + 0.08);
        const at = (s) => (nx ? [fx, fz + s * -nx] : [fx + s * nz, fz]);   // s runs left to right seen from outside
        const slots = Math.floor(faceW / 6);
        for (let k = 0; k < slots; k++) {
          if (!rng.chance(0.7 * density)) continue;
          const w = rng.pick([3.6, 4.2, 5]);
          const [x, z] = at(-faceW / 2 + (k + 0.5) * (faceW / slots));
          out.signs.push({ x, y: yG + 3.95, z, w: Math.min(w, faceW / slots - 0.4), h: 0.95, yaw, label: rng.int(0, SIGN_H - 1), vertical: 0 });
        }
        // 상가: a sign band across most upper floors (academies, clinics, PC rooms...), one or two per floor
        if (b.style === STYLE.SHOP && faceW > 7) {
          const floors = Math.min(7, Math.floor((b.h - 4.6 - 1.6) / b.floor));
          for (let f = 0; f < floors; f++) {
            if (!rng.chance(0.75 * density)) continue;
            const n = faceW > 16 && rng.chance(0.5) ? 2 : 1;
            for (let k = 0; k < n; k++) {
              const w = Math.min(faceW / n - 0.8, 3.5 + rng.next() * 6);
              const [x, z] = at(-faceW / 2 + (k + 0.5) * (faceW / n) + (rng.next() - 0.5) * (faceW / n - w - 0.6));
              out.signs.push({ x, y: yG + 4.6 + f * b.floor + b.floor * 0.16, z, w, h: Math.min(1.0, b.floor * 0.28), yaw, label: rng.int(0, SIGN_H - 1), vertical: 0 });
            }
          }
        }
        if (b.h > 13 && faceW > 6 && rng.chance(0.55 * density)) {
          const count = rng.int(1, 3), side = rng.chance(0.5) ? 1 : -1;
          for (let k = 0; k < count; k++) {
            const L = Math.min(b.h - 8, 3.5 + rng.next() * 4.5);
            const [x, z] = at(side * (faceW / 2 - 1.1 - k * 1.45));
            out.signs.push({ x, y: yG + 5.6 + L / 2 + rng.next() * 2, z, w: 1.2, h: L, yaw, label: rng.int(0, SIGN_V - 1), vertical: 1 });
          }
        }
      }
    };
    const rooftop = (b, top) => {
      const y = b.y0 + top;
      const count = Math.floor(b.w * b.d / 260) + rng.int(0, 2);
      for (let k = 0; k < count; k++) {
        const s = 1.2 + rng.next() * 2.4;
        out.props.push({ kind: 0, x: b.x + (rng.next() - 0.5) * (b.w - s - 2), z: b.z + (rng.next() - 0.5) * (b.d - s - 2), y, sx: s, sy: 0.9 + rng.next() * 1.4, sz: s * (0.6 + rng.next() * 0.8) });
      }
      if (rng.chance(0.35) && b.w > 14) {
        out.props.push({ kind: 1, x: b.x + (rng.next() - 0.5) * (b.w - 8), z: b.z + (rng.next() - 0.5) * (b.d - 8), y, sx: 2.6, sy: 4.5, sz: 2.6 });
      }
      if (b.style === STYLE.VILLA || b.style === STYLE.SHOP || b.style === STYLE.BRICK) {
        // a stainless water tank on its stand, a rooftop room (옥탑방) on some, and now and then a church's neon cross
        if (rng.chance(0.6)) out.props.push({ kind: 1, x: b.x + (rng.next() - 0.5) * (b.w - 4), z: b.z + (rng.next() - 0.5) * (b.d - 4), y, sx: 1.6, sy: 1.8, sz: 1.6 });
        if (rng.chance(0.3) && b.w > 9 && b.d > 9) {
          const w = 3.5 + rng.next() * 2.5, d = 3 + rng.next() * 2;
          out.props.push({ kind: 5, x: b.x + (b.w / 2 - w / 2 - 0.6) * rng.sign(), z: b.z + (b.d / 2 - d / 2 - 0.6) * rng.sign(), y, sx: w, sy: 2.5, sz: d });
        }
        if (rng.chance(b.style === STYLE.SHOP ? 0.1 : 0.05)) out.props.push({ kind: 4, x: b.x + (rng.next() - 0.5) * (b.w - 4), z: b.z + (rng.next() - 0.5) * (b.d - 4), y, sx: 1, sy: 5 + rng.next() * 3, sz: 1 });
      }
    };

    if (type === 'downtown') {
      const hf = clamp(1 - dd / 260, 0.12, 1);
      const W = x1 - x0, D = z1 - z0;
      const plan = rng.next();
      const towers = [];
      if (plan < 0.42) towers.push([cx, cz, W * (0.5 + rng.next() * 0.2), D * (0.5 + rng.next() * 0.2)]);
      else if (plan < 0.78) {
        const along = rng.chance(0.5);
        for (const s of [-1, 1]) towers.push(along ? [cx + s * W / 4, cz, W * 0.42, D * (0.55 + rng.next() * 0.3)] : [cx, cz + s * D / 4, W * (0.55 + rng.next() * 0.3), D * 0.42]);
      } else {
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) towers.push([cx + sx * W / 4, cz + sz * D / 4, W * 0.4, D * 0.4]);
      }
      // a podium under the towers fills the street walls
      if (rng.chance(0.65)) {
        const ph = 8 + rng.next() * 6;
        signs(add(cx, cz, W - rng.next() * 6, D - rng.next() * 6, ph, rng.chance(0.5) ? STYLE.OFFICE : STYLE.STUCCO, { podium: 1 }), 0.7);
      }
      for (const [tx, tz, tw, td] of towers) {
        const style = rng.chance(0.55) ? STYLE.GLASS : STYLE.OFFICE;
        const h = (towers.length > 2 ? 30 : 45) + rng.next() * 35 + hf * (towers.length > 2 ? 70 : 175) * Math.pow(rng.next(), 0.6);
        // shaft, setback and crown share a style, tint and floor height so the windows line up
        const shaft = add(tx, tz, tw, td, h * 0.68, style);
        const yTop1 = shaft.h;
        const upper = { ...shaft, w: tw * (0.72 + rng.next() * 0.12), d: td * (0.72 + rng.next() * 0.12), y0: shaft.y0 + yTop1, h: h * 0.32, seed: shaft.seed };
        out.buildings.push(upper);
        if (rng.chance(0.6)) {
          const crown = { ...upper, w: upper.w * 0.55, d: upper.d * 0.55, y0: upper.y0 + upper.h, h: 4 + rng.next() * 6, crown: 1 };
          out.buildings.push(crown);
          if (h > 120) out.props.push({ kind: 2, x: tx, z: tz, y: crown.y0 + crown.h, sx: 0.5, sy: 14 + rng.next() * 16, sz: 0.5 });
        } else rooftop(upper, upper.h);
        rooftop({ ...shaft, w: shaft.w, d: shaft.d }, shaft.h);
      }
      // plaza planting
      for (let k = 0; k < 4; k++) if (rng.chance(0.5)) out.palms.push({ x: rng.chance(0.5) ? x0 + 2 : x1 - 2, z: z0 + rng.next() * (z1 - z0), s: 0.8 + rng.next() * 0.3 });
    } else if (type === 'midtown') {
      const depth = 17 + rng.next() * 8;
      const strip = (ax0, az0, ax1, az1, alongX) => {
        let s = alongX ? ax0 : az0;
        const end = alongX ? ax1 : az1;
        while (end - s > 9) {
          const len = Math.min(end - s, 14 + rng.next() * 22);
          const style = rng.pick([STYLE.SHOP, STYLE.SHOP, STYLE.SHOP, STYLE.OFFICE, STYLE.STUCCO, STYLE.BRICK]);
          const h = 9 + rng.next() * 18 + (dd < 330 ? rng.next() * 26 : 0);
          const gap = rng.chance(0.3) ? 1.5 : 0;
          const b = alongX
            ? add(s + len / 2, (az0 + az1) / 2, len - gap, az1 - az0, h, style)
            : add((ax0 + ax1) / 2, s + len / 2, ax1 - ax0, len - gap, h, style);
          rooftop(b, b.h);
          signs(b);
          s += len;
        }
      };
      strip(x0, z0, x1, z0 + depth, true);
      strip(x0, z1 - depth, x1, z1, true);
      strip(x0, z0 + depth, x0 + depth, z1 - depth, false);
      strip(x1 - depth, z0 + depth, x1, z1 - depth, false);
      // the courtyard is a car park
      const count = rng.int(1, 5);
      for (let k = 0; k < count; k++) out.parked.push({ x: cx + (rng.next() - 0.5) * 20, z: cz + (rng.next() - 0.5) * 18, yaw: rng.chance(0.5) ? 0 : Math.PI, ...pickCar(rng, 'parked') });
    } else if (type === 'residential' || type === 'beach') {
      const W = x1 - x0, D = z1 - z0;
      const riverside = type === 'beach';
      if (riverside || rng.chance(0.68)) {
        // an apartment complex (danji): parallel slabs numbered from 101, parking and trees between them
        let num = 101;
        const rows = 2;
        for (let r = 0; r < rows; r++) {
          const z = z0 + 9 + r * (D - 18);
          const two = !riverside && rng.chance(0.45);
          const floors = riverside ? rng.int(22, 35) : rng.int(12, 25);
          const parts = two ? [[x0 + W * 0.25, W * 0.44], [x0 + W * 0.75, W * 0.44]] : [[cx, W - 10]];
          for (const [x, w] of parts) {
            const b = add(x, z, w, 13, floors * 2.8, STYLE.APT, { label: segBits(num++) });
            b.floor = 2.8;
            out.props.push({ kind: 0, x: x + w * 0.3, z, y: b.y0 + b.h, sx: 4, sy: 3, sz: 7 });   // lift motor rooms
            out.props.push({ kind: 0, x: x - w * 0.3, z, y: b.y0 + b.h, sx: 4, sy: 3, sz: 7 });
          }
        }
        // parking down the middle, trees along it
        const cars = rng.int(4, 9);
        for (let c = 0; c < cars; c++) out.parked.push({ x: x0 + 6 + rng.next() * (W - 12), z: cz + (rng.chance(0.5) ? -4 : 4), yaw: rng.chance(0.5) ? 0 : Math.PI, ...pickCar(rng, 'parked') });
        for (let t = 0; t < 8; t++) out.trees.push({ x: x0 + 5 + (t + rng.next() * 0.5) * (W - 10) / 8, z: cz + (rng.chance(0.5) ? -11 : 11), species: rng.chance(0.3) ? 'pine' : 'oak', scale: 0.55 + rng.next() * 0.3 });
      } else {
        // villa streets: four- and five-storey walk-ups on small lots
        const n2 = 3;
        for (let a = 0; a < n2; a++) for (let c = 0; c < n2; c++) {
          if (a === 1 && c === 1) { out.trees.push({ x: cx, z: cz, species: 'oak', scale: 0.7 }); continue; }
          const lx = x0 + (a + 0.5) * W / n2, lz = z0 + (c + 0.5) * D / n2;
          const w = W / n2 - 5 - rng.next() * 3, d = D / n2 - 5 - rng.next() * 3;
          const style = rng.pick([STYLE.VILLA, STYLE.VILLA, STYLE.VILLA, STYLE.BRICK, STYLE.STUCCO]);
          const b = add(lx, lz, w, d, style === STYLE.VILLA ? 2.8 * rng.int(4, 5) + 1.4 : 3 * rng.int(4, 5) + 0.6, style);
          if (style !== STYLE.VILLA) b.floor = 3;
          rooftop(b, b.h);
          if (rng.chance(0.5) && style !== STYLE.VILLA) signs(b, 0.5);   // 빌라 ground floors are parking (필로티), no shops
          if (rng.chance(0.35)) out.parked.push({ x: lx + (rng.next() - 0.5) * w * 0.5, z: lz + (c === 0 ? -d / 2 - 2.5 : d / 2 + 2.5), yaw: 0, ...pickCar(rng, 'parked') });
        }
      }
    } else if (type === 'industrial') {
      // the docks: one or two big sheds with loading aprons, a container yard, storage tanks
      const W = x1 - x0, D = z1 - z0;
      const along = rng.chance(0.5);
      const sheds = rng.int(1, 2);
      for (let k = 0; k < sheds; k++) {
        const sw = along ? W * (sheds === 2 ? 0.44 : 0.7) : W * 0.5, sd = along ? D * 0.42 : D * (sheds === 2 ? 0.44 : 0.7);
        const sx = along ? x0 + sw / 2 + 2 + k * (W / 2) : x0 + sw / 2 + 2, sz = along ? z0 + sd / 2 + 2 : z0 + sd / 2 + 2 + k * (D / 2);
        const b = add(sx, sz, sw, sd, 8 + rng.next() * 7, STYLE.WAREHOUSE, { lit: 0.15 + rng.next() * 0.2 });
        if (rng.chance(0.5)) rooftop(b, b.h);
      }
      // container yard in the far half: stacks of one to three boxes in rows
      const yx0 = along ? x0 + 4 : cx + 4, yz0 = along ? cz + 4 : z0 + 4;
      const yx1 = x1 - 4, yz1 = z1 - 4;
      const tanks = rng.chance(0.35);
      if (tanks) {
        for (let k = 0; k < rng.int(2, 4); k++) {
          const r = 4 + rng.next() * 3, h = 9 + rng.next() * 8;
          const tx = yx0 + r + 1 + k * (2 * r + 3);
          if (tx + r > yx1) break;
          out.props.push({ kind: 3, x: tx, z: (yz0 + yz1) / 2, y: groundY(tx - r, yz0, tx + r, yz1) - 0.3, sx: r * 2, sy: h, sz: r * 2 });
        }
      } else {
        const CL = 12.2, CW = 2.44, CH = 2.6;
        for (let z = yz0 + CW / 2; z + CW / 2 < yz1; z += CW + (rng.chance(0.25) ? 4 : 0.35)) {
          for (let x = yx0 + CL / 2; x + CL / 2 < yx1; x += CL + 0.6) {
            if (rng.chance(0.2)) continue;
            const levels = rng.int(1, 3);
            const base = add(x, z, CL, CW, CH, STYLE.CONTAINER);
            for (let l = 1; l < levels; l++) {
              out.buildings.push({ ...base, y0: base.y0 + base.h + (l - 1) * CH, h: CH, tint: hex3(rng.pick(TINTS[STYLE.CONTAINER])), seed: rng.next() });
            }
          }
        }
      }
      const count = rng.int(2, 6);
      for (let k = 0; k < count; k++) {
        const x = along ? x0 + 6 + rng.next() * (W - 12) : cx - 6 - rng.next() * 6, z = along ? cz - 6 - rng.next() * 4 : z0 + 6 + rng.next() * (D - 12);
        out.parked.push({ x, z, yaw: along ? (rng.chance(0.5) ? Math.PI / 2 : -Math.PI / 2) : (rng.chance(0.5) ? 0 : Math.PI), ...pickCar(rng, 'industrial') });
      }
    } else if (type === 'oldtown') {
      // painted row houses shoulder to shoulder round the block, a garden court in the middle
      const depth = 13 + rng.next() * 4;
      const strip = (ax0, az0, ax1, az1, alongX) => {
        let s = alongX ? ax0 : az0;
        const end = alongX ? ax1 : az1;
        while (end - s > 5) {
          const len = Math.min(end - s, 5.5 + rng.next() * 5);
          const h = 3.4 * rng.int(2, 4) + 1.2 + rng.next() * 0.6;
          const r = rng.next();
          const style = r < 0.55 ? STYLE.SHOP : r < 0.8 ? STYLE.BRICK : STYLE.ROW;
          const b = alongX
            ? add(s + len / 2, (az0 + az1) / 2, len - 0.05, az1 - az0 - rng.next() * 1.5, h, style)
            : add((ax0 + ax1) / 2, s + len / 2, ax1 - ax0 - rng.next() * 1.5, len - 0.05, h, style);
          if (rng.chance(0.3)) out.props.push({ kind: 0, x: b.x, z: b.z, y: b.y0 + b.h, sx: 1.4, sy: 1.6, sz: 1.2 });   // chimney stack
          signs(b, 1.2);
          s += len;
        }
      };
      strip(x0, z0, x1, z0 + depth, true);
      strip(x0, z1 - depth, x1, z1, true);
      strip(x0, z0 + depth, x0 + depth, z1 - depth, false);
      strip(x1 - depth, z0 + depth, x1, z1 - depth, false);
      for (let k = 0; k < 6; k++) {
        const x = cx + (rng.next() - 0.5) * (x1 - x0 - 2 * depth - 6), z = cz + (rng.next() - 0.5) * (z1 - z0 - 2 * depth - 6);
        if (rng.chance(0.65)) out.trees.push({ x, z, species: 'oak', scale: 0.6 + rng.next() * 0.35 }); else out.palms.push({ x, z, s: 0.7 + rng.next() * 0.3 });
      }
    } else if (type === 'gate') {
      // Sungnyemun stands on a lawn island ringed with pines
      for (let k = 0; k < 14; k++) { const a = (k / 14) * Math.PI * 2; out.trees.push({ x: cx + Math.cos(a) * 32, z: cz + Math.sin(a) * 32, species: 'pine', scale: 0.55 + rng.next() * 0.2 }); }
    } else if (type === 'park') {
      const count = 18 + rng.int(0, 14);
      for (let k = 0; k < count; k++) {
        const x = x0 + 3 + rng.next() * (x1 - x0 - 6), z = z0 + 3 + rng.next() * (z1 - z0 - 6);
        if (rng.chance(0.4)) out.palms.push({ x, z, s: 0.8 + rng.next() * 0.4 });
        else out.trees.push({ x, z, species: 'oak', scale: 0.7 + rng.next() * 0.5 });
      }
    }
    // Seoul plants ginkgo and plane trees, not palms
    for (const p of out.palms) out.trees.push({ x: p.x, z: p.z, species: 'oak', scale: 0.5 + p.s * 0.2 });
    out.palms.length = 0;
    // LED video screens (전광판) on tall walls that face a street, downtown and in midtown. Their own random
    // stream, so the rest of the block stays as it was. Screens: { x, y, z, w, h, yaw, clip }.
    if (type === 'downtown' || type === 'midtown') {
      const sr = new Rng(hash32(bi, bj, seed * 17 + 5));
      for (const b of out.buildings) {
        if (b.h < 26 || b.style === STYLE.APT || !sr.chance(type === 'downtown' ? 0.45 : 0.22)) continue;
        // the face nearest the block's edge, if it stands right at the street
        const faces = [[1, 0, x1 - (b.x + b.w / 2)], [-1, 0, (b.x - b.w / 2) - x0], [0, 1, z1 - (b.z + b.d / 2)], [0, -1, (b.z - b.d / 2) - z0]]
          .filter((f) => f[2] < 9).sort((a, c) => a[2] - c[2]);
        if (!faces.length) continue;
        const [nx, nz] = faces[0];
        const faceW = nx ? b.d : b.w;
        if (faceW < 12) continue;
        const w = Math.min(faceW * (0.55 + sr.next() * 0.3), 26);
        const tall = sr.chance(0.3);           // some run up the corner as a tall portrait panel
        const sw = tall ? Math.min(w * 0.45, 9) : w, sh = tall ? Math.min(b.h - 14, sw * 2.2) : Math.min(w * 9 / 16, b.h - 14);
        const y = b.y0 + 1.2 + 9.5 + sh / 2 + sr.next() * Math.min(16, Math.max(0, b.h - 14 - sh - 6));   // where people look: 10–40 m up
        const off = tall ? (sr.chance(0.5) ? 1 : -1) * (faceW / 2 - sw / 2 - 0.6) : 0;
        const fx = b.x + nx * (b.w / 2 + 1.0), fz = b.z + nz * (b.d / 2 + 1.0);   // clear of sills and slab edges
        out.screens.push({ x: fx + (nx ? 0 : off), y, z: fz + (nx ? off : 0), w: sw, h: sh, yaw: Math.atan2(nx, nz), clip: sr.int(0, 63) });
      }
    }
    return out;
  }

  /** 'downtown' | 'midtown' | 'residential' | 'park' | null for the block under (x, z) */
  const blockAt = (x, z) => block(Math.floor(x / BLOCK), Math.floor(z / BLOCK));

  function builtAt(x, z, pad = 0.6) {
    const b = blockAt(x, z);
    if (!b.type) return false;
    for (const o of b.buildings) if (Math.abs(x - o.x) < o.w / 2 + pad && Math.abs(z - o.z) < o.d / 2 + pad) return true;
    for (const o of b.pools) if (Math.abs(x - o.x) < o.w / 2 + pad && Math.abs(z - o.z) < o.d / 2 + pad) return true;
    return false;
  }

  // ---------------------------------------------------------------- surface
  /** Ground composition at a point: natural weights plus urban layers. */
  function surface(x, z, h, slope) {
    const cd = z - coastZ(x);
    const fine = n.fbm(x / 23, z / 23, 2);
    // Inwangsan's granite: bare domes and slabs breaking through the pines toward the top
    const iw = peak(x, z, INWANG);
    const rock = Math.max(smoothstep(0.2, 0.36, slope + fine * 0.06), iw > 0.4 ? smoothstep(0.62, 0.85, iw + fine * 0.35 + n.ridged(x / 90, z / 90, 2) * 0.25) * 0.9 : 0);
    // the Han's banks: a riverside park of lawn down to a thin strip of sand and rip-rap
    const sandCoast = smoothstep(-60, -20, cd + fine * 15) * smoothstep(5.5, 3.2, h) + (cd > 0 ? smoothstep(-40, -5, z - farZ(x)) * smoothstep(4, 1, h) : 0);
    const river = Math.abs(x - riverX(z)) - riverW(z);
    const sandRiver = smoothstep(26, 6, river) * smoothstep(3.0, 0.6, h);
    const sand = clamp(Math.max(sandCoast, sandRiver * 0.8) * (1 - rock), 0, 1);
    const wet = smoothstep(1.2, 0.1, h);
    const cm = cityMask(x, z);
    const b = cm > 0.3 ? blockAt(x, z) : null;
    let paved = 0, lawn = 0;
    if (b && b.type) {
      if (b.type === 'downtown') paved = 1;
      else if (b.type === 'midtown') paved = 0.92;
      else if (b.type === 'residential') { lawn = 1; paved = 0; }
      else if (b.type === 'park') lawn = 1;
      else if (b.type === 'industrial') paved = 1;
      else if (b.type === 'oldtown') { paved = 0.85; lawn = 0.15; }
      else if (b.type === 'beach') { paved = 0.6; lawn = 0.4; }
      else if (b.type === 'palace' || b.type === 'ddp') { paved = 0.9; lawn = 0.1; }
      else if (b.type === 'gate') { lawn = Math.hypot(x - (b.bi + 0.5) * BLOCK, z - (b.bj + 0.5) * BLOCK) < 30 ? 1 : 0; paved = 1 - lawn; }
    } else if (cm > 0.4) {
      lawn = 0.0; paved = smoothstep(0.4, 0.9, cm) * 0.25;
    }
    if (cd > -260 && cd < -20 && h > 1) lawn = Math.max(lawn, smoothstep(-260, -180, cd) * (1 - paved));   // Hangang park
    if (cd > 0) {   // the far bank: park by the water, city behind
      const fd = z - farZ(x);
      paved = Math.max(paved, smoothstep(40, 140, fd) * 0.8);
      lawn = Math.max(lawn, smoothstep(-30, 0, fd) * (1 - smoothstep(40, 140, fd)));
    }
    const soil = clamp(smoothstep(0.1, 0.2, slope) * (1 - rock) * 0.6 + smoothstep(0.5, 0.0, h) * 0.5, 0, 1);
    const grass = clamp(1 - rock - soil - sand, 0, 1);
    return { grass, soil, rock, wet, sand, paved, lawn, cd };
  }

  /** Blade density for the grass field around the player. */
  function grassAt(x, z) {
    const h = heightAt(x, z);
    if (h < 0.6) return 0;
    if (roadAt(x, z)) return 0;
    const e = 1.5;
    const slope = 1 - 2 * e / Math.hypot(heightAt(x - e, z) - heightAt(x + e, z), 2 * e, heightAt(x, z - e) - heightAt(x, z + e));
    const s = surface(x, z, h, slope);
    if (s.paved > 0.5) return 0;
    if (s.lawn > 0.5 && builtAt(x, z, 0.3)) return 0;
    return clamp((s.grass * (1 - s.paved) + s.lawn * 0.7) * (1 - s.sand) * (1 - s.rock), 0, 1);
  }

  /** Probability of a wild tree (outside the city). */
  function treeAt(x, z, h, slope) {
    if (h < 3) return 0;
    if (namsan(x, z) > 0.05) return 0.95 * smoothstep(0.05, 0.2, namsan(x, z)) * (Math.hypot(x - NAMSAN.x, z - NAMSAN.z) > 22 ? 1 : 0);
    const iw = peak(x, z, INWANG);
    if (iw > 0.004) {
      // pine forest up Inwangsan, thinning out where the granite shows on the tops
      const bare = smoothstep(0.62, 0.85, iw + n.fbm(x / 23, z / 23, 2) * 0.35 + n.ridged(x / 90, z / 90, 2) * 0.25);
      return 0.9 * smoothstep(0.004, 0.06, iw) * (1 - bare) * smoothstep(0.6, 0.4, slope);
    }
    const cm = cityMask(x, z);
    if (cm > 0.25) return 0;
    const cd = z - coastZ(x);
    if (cd > -140) return 0;
    if (Math.abs(x - riverX(z)) < riverW(z) + 8) return 0;
    const forest = smoothstep(-0.2, 0.35, n.fbm(x / 520, z / 520, 3) + smoothstep(-300, -1200, z) * 0.4);
    return forest * smoothstep(0.45, 0.25, slope) * smoothstep(650, 420, h) * (1 - cm * 3) * 0.9;
  }

  function treeSpecies(x, z, h, rng) {
    const cd = z - coastZ(x);
    if (namsan(x, z) > 0) return rng.chance(0.6) ? 'pine' : 'oak';
    if (peak(x, z, INWANG) > 0) return rng.chance(0.75) ? 'pine' : 'oak';   // Korean red pine on the granite
    if (h > 140 || z < -1100) return rng.chance(0.7) ? 'pine' : 'spruce';
    return rng.chance(0.75) ? 'oak' : 'pine';
  }

  function zoneAt(x, z) {
    const h = heightAt(x, z);
    const cd = z - coastZ(x);
    if (cd > 0) {
      const e = ((x - YEOUIDO.x) / YEOUIDO.rx) ** 2 + ((z - YEOUIDO.z) / YEOUIDO.rz) ** 2;
      if (e < 1) return '여의도 Yeouido';
      if (z > farZ(x) - 20) return Math.abs(x - (DT.x + 1150)) < 450 ? '잠실 Jamsil' : '강남 Gangnam';
      return '한강 Han River';
    }
    if (namsan(x, z) > 0.15) return '남산 Namsan';
    if (Math.abs(x - riverX(z)) < riverW(z) + 90) return '중랑천 Jungnangcheon';
    if (cd > -180) return '한강공원 Hangang Park';
    const b = blockAt(x, z);
    const t = b.type ?? (cityMask(x, z) > 0.5 ? (dtDist(x, z) < 260 ? 'downtown' : dtDist(x, z) < 450 ? 'midtown' : 'residential') : null);
    if (t === 'palace') return '경복궁 Gyeongbokgung';
    if (t === 'gate') return '숭례문 Sungnyemun';
    if (t === 'ddp') return '동대문 Dongdaemun';
    if (t === 'downtown') return z < DT.z - 120 ? '광화문 Gwanghwamun' : '종로 Jongno';
    if (t === 'midtown') return '명동 Myeongdong';
    if (t === 'industrial') return '성수 Seongsu';
    if (t === 'oldtown') return '홍대 Hongdae';
    if (t === 'beach') return x < DT.x ? '마포 Mapo' : '용산 Yongsan';
    if (t === 'residential' || t === 'park') return x < DT.x ? '마포 Mapo' : z > DT.z ? '이태원 Itaewon' : '성북 Seongbuk';
    if (z < -700) return '북한산 Bukhansan';
    return '서울 Seoul';
  }

  return {
    landmarks, farBank, farZ, namsan, pickCar,
    seed, noise: n, DT, CITY_R, heightAt, subwayRow, cityMask, coastZ, riverX, riverW, nodes, node, edgeX, edgeZ, arms, roadAt,
    block, blockAt, blockType, builtAt, surface, grassAt, treeAt, treeSpecies, zoneAt, dtDist,
  };
}

/** Signal phase for an axis: 'green' | 'yellow' | 'red'. axis 0 = traffic along z, 1 = along x. */
export const SIGNAL_CYCLE = 26;
export function signalState(time, axis) {
  const t = ((time % SIGNAL_CYCLE) + SIGNAL_CYCLE) % SIGNAL_CYCLE;
  const local = axis === 0 ? t : (t + SIGNAL_CYCLE / 2) % SIGNAL_CYCLE;
  if (local < 10) return 'green';
  if (local < 12.5) return 'yellow';
  return 'red';
}
