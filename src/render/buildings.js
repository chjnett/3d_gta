// Buildings: one unit box, instanced, and one facade shader that draws every style from the box's own metres.
// Curtain-wall glass towers, punched-glazed offices, pastel stucco, brick, and stucco houses; storefronts with
// awnings on the ground floors; roofs with parapets and gravel; lit windows at night, a different set per
// building. Windows are fitted to each face (a whole number of bays), so no glazed is ever cut by a corner.
import * as THREE from 'three/webgpu';
import {
  Fn, vec2, vec3, float, attribute, positionGeometry, normalGeometry, positionWorld, mix, smoothstep, step, abs,
  floor, fract, round, max, min, hash, select, If, Discard, sin, texture, cameraPosition, normalWorld, normalize,
  reflect, dot, pow,
} from 'three/tsl';
import { city } from './ground.js';

export const BUILDING_STRIDE = 16;

let unitBox = null;
function box() {
  if (!unitBox) {
    unitBox = new THREE.BoxGeometry(1, 1, 1);
    unitBox.translate(0, 0.5, 0);
    unitBox.deleteAttribute('uv');
  }
  return unitBox;
}

export function createBuildingMaterial({ atmosphere, textures, cut = false }) {
  const u = atmosphere.uniforms;
  const info = attribute('aInfo', 'vec4');      // style, seed, floor height, lit share
  const size = attribute('aBox', 'vec4');       // w, h, d, flags (1 podium, 2 crown)
  const tint = attribute('aTint', 'vec3');
  const noise = texture(textures.noise);
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.8, metalness: 0 });

  const p = positionGeometry, nrm = normalGeometry;
  const style = info.x;
  const isS = (k) => step(k - 0.5, style).mul(step(style, k + 0.5));
  const isGlass = isS(0), isOffice = isS(1), isStucco = isS(2), isBrick = isS(3), isHouse = isS(4);
  const isWare = isS(5), isCont = isS(6), isRow = isS(7), isHotel = isS(8), isApt = isS(9);
  const metal = isWare.add(isCont);
  const local = vec3(p.x.add(0.5).mul(size.x), p.y.mul(size.y), p.z.add(0.5).mul(size.z));
  const onX = step(0.5, abs(nrm.x));
  const roof = step(0.5, nrm.y);
  const faceW = mix(size.x, size.z, onX);
  const along = mix(local.x, local.z, onX);
  const faceId = select(onX.greaterThan(0.5), select(nrm.x.greaterThan(0), float(1), float(2)), select(nrm.z.greaterThan(0), float(3), float(4)));
  const seed = info.y;
  const floorH = info.z;
  const v = local.y;

  // bays fitted to the face
  const bay = isGlass.mul(1.55).add(isOffice.mul(3.1)).add(isStucco.mul(3.5)).add(isBrick.mul(3.3)).add(isHouse.mul(4.2))
    .add(isWare.mul(6.5)).add(isCont.mul(3)).add(isRow.mul(2.3)).add(isHotel.mul(3.7)).add(isApt.mul(2.9));
  const cols = max(round(faceW.div(bay)), 1);
  const fu = fract(along.div(faceW).mul(cols));
  const col = floor(along.div(faceW).mul(cols));
  const storeH = float(4.6).mul(float(1).sub(isGlass).mul(float(1).sub(isHouse)).mul(float(1).sub(metal)).mul(float(1).sub(isApt)));
  const above = max(v.sub(storeH), 0);
  const fv = fract(above.div(floorH));
  const level = floor(above.div(floorH));
  const cell = hash(level.mul(157.1).add(col.mul(311.7)).add(seed.mul(9173.3)).add(faceId.mul(17.3)));
  const isStore = step(v, storeH).mul(step(0.5, storeH));
  const topFloor = step(size.y.sub(1.4), v);     // parapet band at the top of each box

  // glazed masks per style: the opening, the pane inside its frame, and a sill under it
  const win = (u0, u1, v0, v1) => step(u0, fu).mul(step(fu, u1)).mul(step(v0, fv)).mul(step(fv, v1));
  const opening = (u0, u1, v0, v1, f) => ({ o: win(u0, u1, v0, v1), p: win(u0 + f, u1 - f, v0 + f * 1.4, v1 - f * 1.4), sill: win(u0 - 0.03, u1 + 0.03, v0 - 0.045, v0) });
  const W = [
    [isGlass, opening(0.035, 0.965, 0.2, 0.97, 0.012)],
    [isOffice, opening(0.18, 0.82, 0.3, 0.86, 0.03)],
    [isStucco, opening(0.3, 0.7, 0.28, 0.8, 0.045)],
    [isBrick, opening(0.28, 0.72, 0.26, 0.8, 0.04)],
    [isHouse, opening(0.32, 0.68, 0.34, 0.78, 0.05)],
    [isRow, opening(0.26, 0.74, 0.2, 0.84, 0.05)],
    [isHotel, opening(0.1, 0.9, 0.16, 0.86, 0.025)],
    [isApt, opening(0.05, 0.95, 0.3, 0.88, 0.025)],
  ];
  // apartment slabs keep their narrow end walls blank, for the block number
  const aptEnd = isApt.mul(step(faceW, 18));
  // warehouses: a clerestory strip under the eaves; containers: none
  const houseKeep = mix(float(1), step(0.35, cell), isHouse);
  const sum = (k) => W.reduce((acc, [w, o]) => acc.add(o[k].mul(w)), float(0)).mul(houseKeep);
  const clere = isWare.mul(step(size.y.sub(3.7), v)).mul(step(v, size.y.sub(2.5)));
  const styleWin = sum('o').mul(float(1).sub(aptEnd)).add(clere.mul(step(0.08, fu)).mul(step(fu, 0.92)));
  // offices and brick split each pane with a centre mullion; glass towers keep one sheet
  const split = float(1).sub(step(abs(fu.sub(0.5)), 0.012).mul(isOffice.add(isBrick)));
  const stylePane = sum('p').mul(split).mul(float(1).sub(aptEnd)).add(clere.mul(step(0.1, fu)).mul(step(fu, 0.9)).mul(step(size.y.sub(3.6), v)).mul(step(v, size.y.sub(2.6))));
  const styleSill = sum('sill').mul(float(1).sub(isGlass).sub(isHotel)).mul(float(1).sub(styleWin));
  const storeWin = step(0.06, fu).mul(step(fu, 0.94)).mul(step(0.25, v)).mul(step(v, 3.4));
  const storePane = step(0.085, fu).mul(step(fu, 0.915)).mul(step(0.32, v)).mul(step(v, 3.3)).mul(float(1).sub(step(abs(v.sub(2.6)), 0.04)));
  const notTop = float(1).sub(topFloor), notRoof = float(1).sub(roof);
  const glazed = mix(styleWin.mul(notTop), storeWin, isStore).mul(notRoof);
  const pane = mix(stylePane.mul(notTop), storePane, isStore).mul(notRoof);
  const frame = glazed.sub(pane).max(0);
  const sill = styleSill.mul(notTop).mul(float(1).sub(isStore)).mul(notRoof);
  // a thin ledge at every slab on masonry, so floors read even where windows are sparse
  const ledge = step(fv, 0.035).mul(step(0.5, level.add(0.5))).mul(isStucco.add(isOffice).add(isRow)).mul(float(1).sub(isStore)).mul(notRoof).mul(float(1).sub(glazed));
  // hotels: a balcony slab at every floor with its shadow under it; row houses: shutters and a cornice
  const balcony = isHotel.mul(step(fv, 0.12)).mul(step(0.5, level)).mul(float(1).sub(isStore)).mul(notRoof).mul(notTop);
  const balconyShade = isHotel.mul(step(0.12, fv)).mul(step(fv, 0.24)).mul(step(0.5, level)).mul(float(1).sub(isStore)).mul(notRoof).mul(notTop);
  const shutters = isRow.mul(win(0.13, 0.24, 0.2, 0.84).add(win(0.76, 0.87, 0.2, 0.84))).mul(step(0.4, hash(seed.mul(3.3)))).mul(notTop).mul(float(1).sub(isStore)).mul(notRoof);
  const shutterCol = mix(mix(vec3(0.08, 0.22, 0.14), vec3(0.08, 0.14, 0.3), step(0.6, hash(seed.mul(5.1)))), vec3(0.85, 0.84, 0.8), step(0.85, hash(seed.mul(5.1))));
  const cornice = isRow.mul(topFloor).mul(notRoof);
  // the block number (101, 102...) in big seven-segment digits high on each end wall, and the builder's stripe
  const label = attribute('aLabel', 'float');
  // read left to right from outside: faces looking down -z and +x run `along` the other way
  const flip = max(step(nrm.z, -0.5), step(0.5, nrm.x));
  const alongR = mix(along, faceW.sub(along), flip);
  const nx = alongR.sub(faceW.mul(0.5).sub(5.7)).div(3.8);
  const dk = floor(nx);
  const dxl = fract(nx).mul(3.8).div(3.1), dyl = v.sub(size.y.sub(11)).div(6);
  const inDigit = step(0, nx).mul(step(nx, 3)).mul(step(dxl, 1)).mul(step(0, dyl)).mul(step(dyl, 1));
  const bits = floor(label.div(select(dk.lessThan(0.5), float(1), select(dk.lessThan(1.5), float(128), float(16384))))).mod(128);
  const seg = (i) => floor(bits.div(2 ** i)).mod(2);
  const band = (a0, a1, x) => step(a0, x).mul(step(x, a1));
  const digit = seg(0).mul(band(0.9, 1, dyl)).mul(band(0.1, 0.9, dxl))
    .add(seg(1).mul(band(0.84, 1, dxl)).mul(band(0.5, 0.96, dyl)))
    .add(seg(2).mul(band(0.84, 1, dxl)).mul(band(0.04, 0.5, dyl)))
    .add(seg(3).mul(band(0, 0.1, dyl)).mul(band(0.1, 0.9, dxl)))
    .add(seg(4).mul(band(0, 0.16, dxl)).mul(band(0.04, 0.5, dyl)))
    .add(seg(5).mul(band(0, 0.16, dxl)).mul(band(0.5, 0.96, dyl)))
    .add(seg(6).mul(band(0.45, 0.55, dyl)).mul(band(0.1, 0.9, dxl)))
    .min(1).mul(inDigit).mul(aptEnd).mul(notRoof);
  const aptHue = hash(seed.mul(61.7));
  const aptStripe = isApt.mul(step(size.y.sub(3.4), v)).mul(step(v, size.y.sub(1.6))).mul(notRoof);
  const stripeCol = mix(mix(vec3(0.1, 0.32, 0.2), vec3(0.12, 0.22, 0.45), step(0.33, aptHue)), vec3(0.55, 0.22, 0.1), step(0.7, aptHue));
  // warehouse roller doors, a few bays along each face
  const door = isWare.mul(step(0.18, fu)).mul(step(fu, 0.82)).mul(step(v, 5.2)).mul(step(0.4, hash(col.add(seed.mul(13.1)).add(faceId)))).mul(notRoof);
  const doorCol = vec3(0.3, 0.32, 0.34).mul(step(0.5, fract(v.mul(3.5))).mul(0.15).add(0.85));
  // corrugated metal: ribs across the sheet, dark corner posts on the containers
  const rib = abs(sin(along.mul(Math.PI).div(mix(float(0.2), float(0.15), isCont)))).mul(0.16).add(0.84);
  const ribs = mix(float(1), rib, metal);
  const post = isCont.mul(max(step(min(along, faceW.sub(along)), 0.14), max(step(v, 0.12), step(size.y.sub(0.12), v)))).mul(notRoof);

  // walls
  const n8 = noise.sample(vec2(along.div(9), v.div(23)).add(seed.mul(13.1)));
  const streak = noise.sample(vec2(along.div(1.4).add(seed.mul(7.7)), v.div(11))).g;
  const brick = Fn(() => {
    const row = floor(v.div(0.075));
    const bx = fract(along.div(0.23).add(row.mod(2).mul(0.5)));
    const mortar = max(step(fract(v.div(0.075)), 0.14), step(bx, 0.07));
    return mix(float(1).add(hash(row.add(floor(along.div(0.23)).mul(31))).sub(0.5).mul(0.25)), float(1.5), mortar);
  })();
  const wallBase = tint.mul(n8.r.sub(0.5).mul(0.22).add(1)).mul(mix(float(1), brick, isBrick)).mul(ribs);
  const grime = smoothstep(0, 5, v).mul(0.18).add(0.82).mul(float(1).sub(smoothstep(0.62, 0.9, streak).mul(0.06)));
  const corner = smoothstep(0, 0.5, min(along, faceW.sub(along))).mul(0.12).add(0.88);
  // glass towers: spandrel bands at each slab, metal mullions
  const spandrel = isGlass.mul(step(fv, 0.2));
  const mullion = vec3(0.32, 0.33, 0.34);
  // storefront awnings, a colour per bay
  const awningCol = mix(mix(vec3(0.42, 0.06, 0.05), vec3(0.06, 0.2, 0.12), step(0.33, hash(col.add(seed.mul(77))))), vec3(0.06, 0.1, 0.3), step(0.7, hash(col.add(seed.mul(77)))));
  const awning = isStore.mul(step(3.55, v)).mul(step(v, 4.25)).mul(step(0.5, hash(col.add(seed.mul(41)))));

  // glass: cool blue-grey, each pane a hair different so reflections break up; towers carry their own tint
  const glassBase = mix(vec3(0.07, 0.09, 0.11), tint.mul(0.35).add(vec3(0.02, 0.035, 0.05)), isGlass);
  const glass = glassBase.mul(cell.mul(0.3).add(0.85));
  const frameCol = mix(mix(vec3(0.16, 0.15, 0.14), vec3(0.78, 0.76, 0.72), isStucco.add(isHouse).add(isRow).add(isHotel)), vec3(0.3, 0.31, 0.33), isGlass.add(isWare));

  const blinds = mix(float(1), float(1.8), step(0.82, cell).mul(float(1).sub(isGlass)));

  // roof: gravel and tar, a parapet rim, crowns lit at night
  const edge = min(min(local.x, size.x.sub(local.x)), min(local.z, size.z.sub(local.z)));
  const rim = step(edge, 0.45);
  const gravel = vec3(0.16, 0.155, 0.15).mul(noise.sample(positionWorld.xz.div(1.7)).r.mul(0.5).add(0.75));

  const wall = mix(wallBase.mul(grime).mul(corner), mullion, isGlass.mul(float(1).sub(spandrel)).mul(float(1).sub(glazed)));
  const wallSp = mix(wall, tint.mul(0.55), spandrel);
  const masonry = mix(wallSp, wallBase.mul(1.18), sill.add(ledge.mul(0.6)).min(1));
  const dressed = mix(mix(mix(mix(masonry, wallBase.mul(1.25).min(1), cornice), vec3(0.93, 0.93, 0.91), balcony), masonry.mul(0.4), balconyShade), shutterCol, shutters);
  const facade0 = mix(mix(mix(mix(mix(dressed, frameCol, frame), glass.mul(blinds), pane), awningCol, awning), doorCol, door), tint.mul(0.45), post);
  const facade = mix(mix(facade0, stripeCol, aptStripe), vec3(0.1, 0.13, 0.2), digit);
  const roofCol = mix(mix(gravel, wallBase.mul(0.9), rim), mix(vec3(0.34, 0.35, 0.36).mul(rib), wallBase.mul(0.85), isCont), metal);
  m.colorNode = mix(facade, roofCol, roof);

  // glass is a mirror for the sky; walls are matte
  m.roughnessNode = mix(mix(float(0.85), float(0.45), isGlass), mix(float(0.04), float(0.12), cell), pane).sub(city.wetness.mul(0.25)).max(0.04);
  m.metalnessNode = mix(isGlass.mul(0.55).mul(float(1).sub(frame)), float(0.6), pane);

  // the sky in the glass: reflect the view about the face and look the colour up in the atmosphere's gradient,
  // so panes go blue overhead, warm toward the sun and dark where they reflect the street. Fresnel keeps
  // head-on panes dark enough to see the blinds.
  const toEye = normalize(positionWorld.sub(cameraPosition));
  const r = reflect(toEye, normalWorld);
  const sunSide = max(dot(normalize(r.xz.add(vec2(1e-5, 0))), u.sunFlat), 0).pow(3);
  const horizon = mix(u.horizonAway, u.horizonSun, sunSide);
  const skyUp = mix(mix(horizon, u.mid, smoothstep(0.02, 0.25, r.y)), u.zenith, smoothstep(0.25, 0.8, r.y));
  const skyRefl = mix(horizon.mul(0.18), skyUp, smoothstep(-0.12, 0.04, r.y));
  const fres = pow(float(1).sub(max(dot(toEye.negate(), normalWorld), 0)), 3).mul(0.75).add(0.18);
  const reflection = skyRefl.mul(fres).mul(pane).mul(cell.mul(0.4).add(0.6)).mul(float(1).sub(u.lamps.mul(0.8))).mul(0.55);

  // night: a share of windows lit, warm or cool by building, shops lit warm, crowns glowing
  const litShare = info.w;
  const lit = step(cell, litShare).mul(pane).mul(float(1).sub(isStore));
  const coolBuilding = step(0.6, hash(seed.mul(51.7))).mul(float(1).sub(isHouse));
  const roomTone = hash(cell.mul(91.3));
  const warm = mix(mix(vec3(1.0, 0.68, 0.38), vec3(1.0, 0.86, 0.62), roomTone), vec3(0.74, 0.86, 1.0), coolBuilding.mul(step(0.25, roomTone)));
  // rooms vary: a lamp at the back, a bright ceiling panel, a TV glow
  const flicker = cell.mul(cell).mul(1.1).add(0.25);
  const shop = isStore.mul(pane).mul(step(0.25, hash(col.add(seed.mul(9.1))))).mul(smoothstep(3.4, 0.4, v).mul(0.6).add(0.4));
  const crown = step(1.5, size.w).mul(float(1).sub(roof)).mul(step(fract(v.div(1.2)), 0.25));
  const glow = warm.mul(lit).mul(flicker).mul(1.5).add(vec3(1.0, 0.8, 0.55).mul(shop).mul(1.4)).add(vec3(0.9, 0.95, 1.0).mul(crown).mul(3));
  m.emissiveNode = glow.mul(u.lamps).add(facade.mul(u.bounce).mul(0.22).mul(notRoof)).add(reflection);

  if (cut) {
    const base = m.colorNode;
    m.colorNode = Fn(() => {
      const dx = abs(positionWorld.x.sub(city.cutCenter.x)), dz = abs(positionWorld.z.sub(city.cutCenter.y));
      If(max(dx, dz).lessThan(city.cutHalf), () => { Discard(); });
      return base;
    })();
  }
  return m;
}

/** An instanced mesh of boxes from packed building records (BUILDING_STRIDE floats each). */
export function createBuildingMesh(data, material) {
  const count = data.length / BUILDING_STRIDE;
  if (!count) return null;
  const geometry = box().clone();
  const infoA = new Float32Array(count * 4), boxA = new Float32Array(count * 4), tintA = new Float32Array(count * 3), labelA = new Float32Array(count);
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  const m4 = new THREE.Matrix4();
  for (let i = 0; i < count; i++) {
    const o = i * BUILDING_STRIDE;
    const [x, y0, z, w, h, d, style, seed, floor, lit, r, g, b, flags] = data.subarray(o, o + 14);
    m4.makeScale(w, h, d).setPosition(x, y0, z);
    mesh.setMatrixAt(i, m4);
    infoA.set([style, seed, floor, lit], i * 4);
    boxA.set([w, h, d, flags], i * 4);
    tintA.set([r, g, b], i * 3);
    labelA[i] = data[o + 14];
  }
  geometry.setAttribute('aInfo', new THREE.InstancedBufferAttribute(infoA, 4));
  geometry.setAttribute('aBox', new THREE.InstancedBufferAttribute(boxA, 4));
  geometry.setAttribute('aTint', new THREE.InstancedBufferAttribute(tintA, 3));
  geometry.setAttribute('aLabel', new THREE.InstancedBufferAttribute(labelA, 1));
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.computeBoundingSphere();
  mesh.name = 'buildings';
  return mesh;
}
