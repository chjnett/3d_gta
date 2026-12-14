// Buildings: one unit box, instanced, and one facade shader that draws every style from the box's own metres.
// Curtain-wall glass towers, punched-glazed offices, stucco, brick, houses, and the Seoul street types: 상가
// (tile-clad shop blocks with ribbon windows and a sign on every floor), 빌라 (brick walk-ups over an open car
// park, window bars, air-con units) and apartment slabs with balcony rails. Windows have depth: the view ray is
// followed to the glass line, so reveals show at an angle and the sun throws the lintel's shadow on the glass,
// and behind each pane is a room (interior mapping: back wall, side walls, floor, ceiling, furniture, curtains)
// that lights up at night. Roofs: parapets and gravel, or the green waterproofing paint on low walk-ups.
// Windows are fitted to each face (a whole number of bays), so no window is ever cut by a corner.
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

/**
 * `strips`: every instance is one wall of a building traced from a map footprint, a box whose local x runs along
 * the wall and whose -z face is the facade; its other faces are dropped (the roof comes separately), so walls
 * meeting at any angle close up without the boxes' ends showing.
 */
export function createBuildingMaterial({ atmosphere, textures, cut = false, strips = false }) {
  const u = atmosphere.uniforms;
  const info = attribute('aInfo', 'vec4');      // style, seed, floor height, lit share
  const size = attribute('aBox', 'vec4');       // w, h, d, flags (1 podium, 2 crown, 4 tinted reflective glass)
  const tint = attribute('aTint', 'vec3');
  const noise = texture(textures.noise);
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.8, metalness: 0 });

  const p = positionGeometry, nrm = normalGeometry;
  const style = info.x;
  const isS = (k) => step(k - 0.5, style).mul(step(style, k + 0.5));
  const IS = Array.from({ length: 12 }, (_, k) => isS(k));
  const [isGlass, isOffice, isStucco, isBrick, isHouse, isWare, isCont, isRow, isHotel, isApt, isShop, isVilla] = IS;
  /** one constant per style, in STYLE order: GLASS OFFICE STUCCO BRICK HOUSE WARE CONT ROW HOTEL APT SHOP VILLA */
  const S = (vals) => vals.reduce((acc, v, k) => (v ? acc.add(IS[k].mul(v)) : acc), float(0));
  const metal = isWare.add(isCont);
  const brickish = isBrick.add(isVilla);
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
  const bay = S([1.55, 3.1, 3.5, 3.3, 4.2, 6.5, 3, 2.3, 3.7, 2.9, 2.4, 3.0]);
  const cols = max(round(faceW.div(bay)), 1);
  const bayW = faceW.div(cols);
  const fu = fract(along.div(faceW).mul(cols));
  const col = floor(along.div(faceW).mul(cols));
  // shops on the ground floor of the masonry styles; a villa's ground floor is its open car park (필로티)
  const storeH = S([0, 4.6, 4.6, 4.6, 0, 0, 0, 4.6, 4.6, 0, 4.6, 4.0]);   // (from the slab, 1.2 m below the street)
  const above = max(v.sub(storeH), 0);
  const fv = fract(above.div(floorH));
  const level = floor(above.div(floorH));
  const cell = hash(level.mul(157.1).add(col.mul(311.7)).add(seed.mul(9173.3)).add(faceId.mul(17.3)));
  const lowBand = step(v, storeH).mul(step(0.5, storeH));
  const piloti = lowBand.mul(isVilla);
  const isStore = lowBand.mul(float(1).sub(isVilla));
  const topFloor = step(size.y.sub(1.4), v);     // parapet band at the top of each box
  const notTop = float(1).sub(topFloor), notRoof = float(1).sub(roof);

  // ---- windows with depth. Each style has one opening per bay (u0..u1 across, v0..v1 up, in bay / floor units),
  // a frame f wide, and sits R metres back from the wall. The view ray is followed to the glass line: where it
  // leaves the opening on the way, the pixel shows the reveal (jamb, sill or lintel); inside, the frame and pane.
  const hasWin = S([1, 1, 1, 1, 1, 0, 0, 1, 1, 1, 1, 1]);
  const u0 = S([0.035, 0.18, 0.3, 0.28, 0.32, 0, 0, 0.26, 0.1, 0.05, 0.03, 0.3]);
  const u1 = S([0.965, 0.82, 0.7, 0.72, 0.68, 0, 0, 0.74, 0.9, 0.95, 0.97, 0.7]);
  const v0 = S([0.2, 0.3, 0.28, 0.26, 0.34, 0, 0, 0.2, 0.16, 0.3, 0.36, 0.3]);
  const v1 = S([0.97, 0.86, 0.8, 0.8, 0.78, 0, 0, 0.84, 0.86, 0.88, 0.9, 0.76]);
  const fr = S([0.012, 0.03, 0.045, 0.04, 0.05, 0, 0, 0.05, 0.025, 0.025, 0.012, 0.045]);
  const R = S([0.04, 0.2, 0.24, 0.24, 0.2, 0, 0, 0.24, 0.18, 0.36, 0.14, 0.2]);
  const winAt = (a, b) => step(u0, a).mul(step(a, u1)).mul(step(v0, b)).mul(step(b, v1)).mul(hasWin);
  const paneAt = (a, b) => step(u0.add(fr), a).mul(step(a, u1.sub(fr))).mul(step(v0.add(fr.mul(1.4)), b)).mul(step(b, v1.sub(fr.mul(1.4))));

  const viewDir = normalize(positionWorld.sub(cameraPosition));
  const vN = max(dot(viewDir, nrm).negate(), 0.06);          // into the wall
  const vT = mix(viewDir.x, viewDir.z, onX), vB = viewDir.y;   // along the face, up
  const fu2 = fu.add(vT.div(vN).mul(R).div(bayW));
  const fv2 = fv.add(vB.div(vN).mul(R).div(floorH));
  // apartment slabs keep their narrow end walls blank, for the block number; houses drop some windows
  const aptEnd = isApt.mul(step(faceW, 18));
  const houseKeep = mix(float(1), step(0.35, cell), isHouse);
  const winMask = notTop.mul(notRoof).mul(float(1).sub(aptEnd)).mul(houseKeep).mul(float(1).sub(lowBand));
  const open0 = winAt(fu, fv).mul(winMask);                    // the hole in the wall's face
  const open1 = winAt(fu2, fv2);                               // the same opening at the glass line
  const reveal = open0.mul(float(1).sub(open1));
  // offices and brick split each pane with a centre mullion; 상가 ribbons with a slim one every bay
  const split = float(1).sub(step(abs(fu2.sub(0.5)), 0.012).mul(isOffice.add(isBrick)));
  const pane = open0.mul(open1).mul(paneAt(fu2, fv2)).mul(split);
  const frame = open0.mul(open1).sub(pane).max(0);
  const glazed = open0;
  const revealShade = mix(mix(float(0.6), float(0.38), step(v1, fv2)), float(0.92), step(fv2, v0));

  // the sun through the opening: the lintel and a jamb throw a shadow on the glass
  const sN = dot(u.sunDir, nrm);
  const sT = mix(u.sunDir.x, u.sunDir.z, onX);
  const sunIn = winAt(fu2.add(sT.div(max(sN, 0.05)).mul(R).div(bayW)), fv2.add(u.sunDir.y.div(max(sN, 0.05)).mul(R).div(floorH)));
  const paneShade = mix(float(1), mix(float(0.5), float(1), sunIn), step(0.03, sN).mul(step(0.0, u.sunDir.y)));

  // ---- rooms behind the glass (interior mapping): the ray from the pane runs on into a room one bay wide, one
  // storey high and 4.5 m deep, and takes the colour of whichever surface it meets: back wall, side wall, floor
  // or ceiling. Furniture darkens the bottom of the back wall; some windows have their curtains or blinds drawn.
  const DEEP = 4.5;
  const hu = fu2.mul(bayW).clamp(0, bayW), hv = fv2.mul(floorH).clamp(0, floorH);
  const tBack = float(DEEP).div(vN);
  const tSide = select(vT.greaterThan(0), bayW.sub(hu).div(max(vT, 1e-3)), hu.div(max(vT.negate(), 1e-3)));
  const tVert = select(vB.greaterThan(0), floorH.sub(hv).div(max(vB, 1e-3)), hv.div(max(vB.negate(), 1e-3)));
  const hitBack = step(tBack, min(tSide, tVert));
  const hitSide = float(1).sub(hitBack).mul(step(tSide, tVert));
  const hitVert = float(1).sub(hitBack).sub(hitSide).max(0);
  const ceil = hitVert.mul(step(0, vB)), floorHit = hitVert.mul(float(1).sub(step(0, vB)));
  const backV = hv.add(vB.mul(tBack)), backU = hu.add(vT.mul(tBack)).div(bayW);
  const roomHue = hash(cell.mul(37.7).add(3.1));
  const roomWall = mix(mix(vec3(0.78, 0.74, 0.66), vec3(0.66, 0.69, 0.72), step(0.55, roomHue)), vec3(0.8, 0.78, 0.74), step(0.85, roomHue));
  const furnish = step(backV, float(0.75).add(hash(cell.mul(13.3)).mul(0.5))).mul(step(0.15, backU)).mul(step(backU, float(0.55).add(hash(cell.mul(5.9)).mul(0.4))));
  const picture = step(1.4, backV).mul(step(backV, 1.9)).mul(step(0.6, backU)).mul(step(backU, 0.85)).mul(step(0.5, roomHue));
  const tMin = min(tBack, min(tSide, tVert));
  const room = roomWall.mul(hitBack.mul(mix(float(1), float(0.32), max(furnish, picture.mul(0.7))))
    .add(hitSide.mul(0.72)))
    .add(vec3(0.86, 0.86, 0.84).mul(ceil))
    .add(mix(vec3(0.36, 0.25, 0.15), vec3(0.42, 0.42, 0.4), step(0.5, roomHue)).mul(floorHit))
    .mul(float(1).sub(smoothstep(1, 9, tMin).mul(0.45)));
  // how much each surface catches the ceiling light at night
  const roomLight = hitBack.mul(mix(float(1), float(0.45), furnish)).add(hitSide.mul(0.75)).add(ceil.mul(1.5)).add(floorHit.mul(0.55));
  const curtained = step(0.72, cell).mul(float(1).sub(isGlass));
  const curtainDrop = mix(v1, v0, hash(cell.mul(71.1)).mul(0.8).add(0.2));
  const curtain = curtained.mul(step(curtainDrop, fv2)).add(isShop.mul(step(0.6, cell)).mul(step(fv2, float(0.52)))).min(1);
  const curtainCol = mix(mix(vec3(0.82, 0.78, 0.68), vec3(0.72, 0.74, 0.76), step(0.5, hash(cell.mul(3.3)))), vec3(0.9, 0.9, 0.88), isShop);

  // ---- details at the wall's face
  const win = (a0, a1, b0, b1) => step(a0, fu).mul(step(fu, a1)).mul(step(b0, fv)).mul(step(fv, b1));
  const sill = step(u0.sub(0.03), fu).mul(step(fu, u1.add(0.03))).mul(step(v0.sub(0.045), fv)).mul(step(fv, v0)).mul(hasWin)
    .mul(float(1).sub(isGlass).sub(isHotel).sub(isShop).max(0)).mul(winMask).mul(float(1).sub(glazed));
  // warehouses: a clerestory strip under the eaves
  const clere = isWare.mul(step(size.y.sub(3.7), v)).mul(step(v, size.y.sub(2.5))).mul(step(0.08, fu)).mul(step(fu, 0.92)).mul(notRoof);
  // a thin ledge at every slab on masonry, so floors read even where windows are sparse
  const ledge = step(fv, 0.035).mul(step(0.5, level.add(0.5))).mul(isStucco.add(isOffice).add(isRow).add(isVilla)).mul(float(1).sub(lowBand)).mul(notRoof).mul(float(1).sub(glazed));
  // hotels: a balcony slab at every floor with its shadow under it; row houses: shutters and a cornice
  const balcony = isHotel.mul(step(fv, 0.12)).mul(step(0.5, level)).mul(float(1).sub(isStore)).mul(notRoof).mul(notTop);
  const balconyShade = isHotel.mul(step(0.12, fv)).mul(step(fv, 0.24)).mul(step(0.5, level)).mul(float(1).sub(isStore)).mul(notRoof).mul(notTop);
  const shutters = isRow.mul(win(0.13, 0.24, 0.2, 0.84).add(win(0.76, 0.87, 0.2, 0.84))).mul(step(0.4, hash(seed.mul(3.3)))).mul(notTop).mul(float(1).sub(isStore)).mul(notRoof);
  const shutterCol = mix(mix(vec3(0.08, 0.22, 0.14), vec3(0.08, 0.14, 0.3), step(0.6, hash(seed.mul(5.1)))), vec3(0.85, 0.84, 0.8), step(0.85, hash(seed.mul(5.1))));
  const cornice = isRow.mul(topFloor).mul(notRoof);
  // apartments: a balcony rail across the bottom of each big window, white slab edges between floors, and an
  // air-conditioner's outdoor unit (실외기) on the rail here and there; villas get the units and window bars
  const railBand = step(v0, fv).mul(step(fv, v0.add(0.2)));
  const rail = isApt.mul(open0).mul(railBand).mul(max(step(fract(along.div(0.11)), 0.16), step(v0.add(0.185), fv)));
  const slab = isApt.mul(step(fv, 0.06)).mul(notRoof).mul(float(1).sub(aptEnd)).mul(notTop);
  const acLeft = step(0.5, hash(cell.mul(2.1)));
  const acU0 = mix(u1.sub(0.3), u0.add(0.02), acLeft);
  const acUnit = isApt.add(isVilla).mul(step(0.66, cell)).mul(open0).mul(step(acU0, fu)).mul(step(fu, acU0.add(0.28)))
    .mul(step(v0, fv)).mul(step(fv, v0.add(0.17)));
  const acGrille = step(0.5, fract(v.mul(28))).mul(0.12).add(0.88);
  const bars = isVilla.mul(open0).mul(step(level, 1.5)).mul(max(step(fract(along.div(0.13)), 0.1), step(abs(fv.sub(mix(v0, v1, 0.5))), 0.01)));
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
  // 상가 cladding: 60 x 30 cm tiles with light joints, each tile a shade off
  const tile = Fn(() => {
    const tu = floor(along.div(0.6)), tv = floor(v.div(0.3));
    const joint = max(step(fract(along.div(0.6)), 0.025), step(fract(v.div(0.3)), 0.05));
    return mix(float(0.94).add(hash(tu.mul(17.1).add(tv.mul(3.7)).add(seed)).mul(0.12)), float(1.12), joint);
  })();
  const wallBase = tint.mul(n8.r.sub(0.5).mul(0.22).add(1)).mul(mix(float(1), brick, brickish)).mul(mix(float(1), tile, isShop)).mul(ribs);
  const grime = smoothstep(0, 5, v).mul(0.18).add(0.82).mul(float(1).sub(smoothstep(0.62, 0.9, streak).mul(0.06)));
  const corner = smoothstep(0, 0.5, min(along, faceW.sub(along))).mul(0.12).add(0.88);
  // glass towers: spandrel bands at each slab, metal mullions
  const spandrel = isGlass.mul(step(fv, 0.2));
  const mullion = vec3(0.32, 0.33, 0.34);
  // storefronts: a recessed glass front with a door, awnings in a colour per bay
  const storeWin = step(0.06, fu).mul(step(fu, 0.94)).mul(step(0.25, v)).mul(step(v, 3.4)).mul(isStore);
  const storePane = step(0.085, fu).mul(step(fu, 0.915)).mul(step(0.32, v)).mul(step(v, 3.3)).mul(float(1).sub(step(abs(v.sub(2.6)), 0.04))).mul(isStore);
  const awningCol = mix(mix(vec3(0.42, 0.06, 0.05), vec3(0.06, 0.2, 0.12), step(0.33, hash(col.add(seed.mul(77))))), vec3(0.06, 0.1, 0.3), step(0.7, hash(col.add(seed.mul(77)))));
  const awning = isStore.mul(step(3.55, v)).mul(step(v, 4.25)).mul(step(0.5, hash(col.add(seed.mul(41))))).mul(float(1).sub(isShop));
  // 필로티: the villa's open ground floor, dark, with columns at the corners and between the bays
  const colPitch = faceW.div(max(round(faceW.div(4.6)), 1));
  const column = step(min(along, faceW.sub(along)), 0.3).add(step(abs(fract(along.div(colPitch).add(0.5)).sub(0.5)).mul(colPitch), 0.18)).min(1);
  const pilotiBeam = step(storeH.sub(0.3), v);

  // glass: the room behind by day (dim), or a curtain; glass towers keep most of their own tint
  const glassBase = mix(vec3(0.07, 0.09, 0.11), tint.mul(0.35).add(vec3(0.02, 0.035, 0.05)), isGlass);
  const dayRoom = mix(room.mul(0.26), curtainCol.mul(0.55), curtain);
  // flag 4: the blue-green reflective glass of new-town 상가 ribbons (동탄, 판교): the rooms barely show through
  const tinted = floor(size.w.div(4)).mod(2);
  const tintedCol = vec3(0.1, 0.27, 0.32).mul(cell.mul(0.25).add(0.88)).add(room.mul(0.04));
  const paneCol = mix(mix(dayRoom.add(vec3(0.012, 0.016, 0.02)), glassBase.mul(cell.mul(0.3).add(0.85)).add(room.mul(0.05)), isGlass.mul(0.85)), tintedCol, tinted.mul(0.85)).mul(paneShade);
  const frameCol = mix(mix(vec3(0.16, 0.15, 0.14), vec3(0.78, 0.76, 0.72), isStucco.add(isHouse).add(isRow).add(isHotel).add(isApt).add(isVilla)), vec3(0.3, 0.31, 0.33), isGlass.add(isWare).add(isShop))
    .mul(paneShade);

  // roof: gravel and tar, a parapet rim; low villas and walk-ups have the green waterproofing paint
  const edge = min(min(local.x, size.x.sub(local.x)), min(local.z, size.z.sub(local.z)));
  const rim = step(edge, 0.45);
  const roofN = noise.sample(positionWorld.xz.div(1.7)).r.mul(0.5).add(0.75);
  const greenRoof = isVilla.add(isBrick.mul(step(size.y, 22))).add(isStucco.mul(step(size.y, 18))).add(isShop.mul(step(size.y, 16))).min(1);
  const gravel = mix(vec3(0.16, 0.155, 0.15), vec3(0.12, 0.3, 0.2), greenRoof).mul(roofN);

  const wall = mix(wallBase.mul(grime).mul(corner), mullion, isGlass.mul(float(1).sub(spandrel)).mul(float(1).sub(glazed)));
  const wallSp = mix(wall, tint.mul(0.55), spandrel);
  const masonry = mix(wallSp, wallBase.mul(1.18), sill.add(ledge.mul(0.6)).add(slab.mul(0.8)).min(1));
  const dressed = mix(mix(mix(mix(masonry, wallBase.mul(1.25).min(1), cornice), vec3(0.93, 0.93, 0.91), balcony), masonry.mul(0.4), balconyShade), shutterCol, shutters);
  const withWin = mix(mix(mix(dressed, wallBase.mul(grime).mul(revealShade), reveal), frameCol, frame), paneCol, pane);
  // through a shop's glass by day: the lit shop (shelves or tables in rows, a bright back wall), a frosted film
  // across the bottom, the shop's lettering in a band along the top; a shut one is dark behind its glass
  const bayH = hash(col.add(seed.mul(9.1))), open = step(0.25, bayH);
  const shopTone = mix(mix(vec3(0.84, 0.82, 0.78), vec3(0.88, 0.74, 0.55), step(0.45, bayH)), vec3(0.7, 0.8, 0.86), step(0.78, bayH));
  const shelf = step(0.8, fract(v.mul(2.3))).mul(step(0.6, v)).mul(step(v, 2.3)).mul(0.22);
  const fixture = step(0.5, fract(fu.mul(3).add(bayH))).mul(step(v, 1.1)).mul(0.3);
  // by day the shop is darker than the street: a bright band of ceiling light, goods and people below in shadow
  const ceilingLight = smoothstep(2.0, 2.4, v).mul(0.25);
  const inside = shopTone.mul(float(0.42).add(ceilingLight).sub(shelf.mul(0.5)).sub(fixture)).mul(mix(float(0.12), float(1), open));
  const film = step(0.32, v).mul(step(v, 0.95)).mul(step(0.35, hash(col.add(seed.mul(5.3)))));
  const letter = step(2.18, v).mul(step(v, 2.52)).mul(step(0.4, hash(col.add(seed.mul(2.9))))).mul(step(0.18, fu)).mul(step(fu, 0.82));
  const shopGlass = mix(mix(mix(glassBase.mul(1.1), inside, isShop.mul(0.85)), vec3(0.8, 0.82, 0.82), film.mul(isShop).mul(0.8)), awningCol.mul(1.6).min(1), letter.mul(isShop));
  const fronts = mix(mix(withWin, mix(vec3(0.16, 0.15, 0.14), vec3(0.3, 0.31, 0.33), isShop), storeWin), shopGlass, storePane);
  const villaGround = mix(mix(vec3(0.035, 0.035, 0.04).add(vec3(0.03).mul(v.div(4))), wallBase.mul(1.05), column), vec3(0.78, 0.77, 0.74), pilotiBeam);
  const dressed2 = mix(mix(mix(mix(fronts, villaGround, piloti), vec3(0.8, 0.8, 0.78), rail), vec3(0.62, 0.63, 0.62).mul(acGrille), acUnit), vec3(0.18, 0.19, 0.2), bars);
  const facade0 = mix(mix(mix(dressed2, awningCol, awning), doorCol, door), tint.mul(0.45), post);
  const clerePane = clere.mul(step(0.1, fu)).mul(step(fu, 0.9)).mul(step(size.y.sub(3.6), v)).mul(step(v, size.y.sub(2.6)));
  const facade1 = mix(facade0, glassBase, clerePane);
  const facade = mix(mix(facade1, stripeCol, aptStripe), vec3(0.1, 0.13, 0.2), digit);
  const roofCol = mix(mix(gravel, wallBase.mul(0.9), rim), mix(vec3(0.34, 0.35, 0.36).mul(rib), wallBase.mul(0.85), isCont), metal);
  m.colorNode = mix(facade, roofCol, roof);

  // glass is a mirror for the sky; walls are matte
  const glassy = pane.add(storePane).add(clerePane).min(1);
  m.roughnessNode = mix(mix(float(0.85), float(0.45), isGlass), mix(float(0.04), float(0.12), cell), glassy).sub(city.wetness.mul(0.25)).max(0.04);
  m.metalnessNode = mix(isGlass.mul(0.55).mul(float(1).sub(frame)), float(0.6).mul(float(1).sub(curtain.mul(0.7))), glassy);

  // the sky in the glass: reflect the view about the face and look the colour up in the atmosphere's gradient,
  // so panes go blue overhead, warm toward the sun and dark where they reflect the street. Fresnel keeps
  // head-on panes clear enough to see into the rooms.
  const r = reflect(viewDir, normalWorld);
  const sunSide = max(dot(normalize(r.xz.add(vec2(1e-5, 0))), u.sunFlat), 0).pow(3);
  const horizon = mix(u.horizonAway, u.horizonSun, sunSide);
  const skyUp = mix(mix(horizon, u.mid, smoothstep(0.02, 0.25, r.y)), u.zenith, smoothstep(0.25, 0.8, r.y));
  const skyRefl = mix(horizon.mul(0.18), skyUp, smoothstep(-0.12, 0.04, r.y));
  const fres = pow(float(1).sub(max(dot(viewDir.negate(), normalWorld), 0)), 3).mul(0.75).add(0.14);
  const reflection = skyRefl.mul(fres).mul(glassy).mul(cell.mul(0.4).add(0.6)).mul(float(1).sub(u.lamps.mul(0.8))).mul(mix(vec3(0.55), vec3(0.42, 0.62, 0.66), floor(size.w.div(4)).mod(2)));   // tinted glass reflects blue-green

  // night: a share of rooms lit, warm or cool by building, shops lit warm, crowns glowing. A lit room shows its
  // walls and ceiling in the lamp's colour; drawn curtains glow evenly.
  const litShare = info.w;
  const lit = step(cell, litShare).mul(pane);
  const coolBuilding = step(0.6, hash(seed.mul(51.7))).mul(float(1).sub(isHouse));
  const roomTone = hash(cell.mul(91.3));
  const warm = mix(mix(vec3(1.0, 0.68, 0.38), vec3(1.0, 0.86, 0.62), roomTone), vec3(0.74, 0.86, 1.0), coolBuilding.mul(step(0.25, roomTone)));
  const flicker = cell.mul(cell).mul(1.1).add(0.25);
  const roomGlow = mix(room.mul(roomLight).mul(1.5), curtainCol.mul(0.9), curtain);
  const shop = isStore.mul(storePane).mul(step(0.25, hash(col.add(seed.mul(9.1))))).mul(smoothstep(3.4, 0.4, v).mul(0.6).add(0.4));
  const pilotiLamp = piloti.mul(float(1).sub(column)).mul(step(2.2, v)).mul(step(v, 2.45)).mul(step(abs(fract(along.div(3)).sub(0.5)), 0.12));
  const crown = floor(size.w.div(2)).mod(2).mul(float(1).sub(roof)).mul(step(fract(v.div(1.2)), 0.25));
  const glow = warm.mul(lit).mul(roomGlow).mul(flicker.add(0.4)).add(vec3(1.0, 0.8, 0.55).mul(shop).mul(1.4))
    .add(vec3(0.9, 0.95, 1.0).mul(crown).mul(3)).add(vec3(0.9, 0.95, 1.0).mul(pilotiLamp).mul(2));
  m.emissiveNode = glow.mul(u.lamps).add(facade.mul(u.bounce).mul(0.22).mul(notRoof)).add(reflection);

  if (strips) {
    const base = m.colorNode;
    m.colorNode = Fn(() => {
      If(normalGeometry.z.greaterThan(-0.5), () => { Discard(); });
      return base;
    })();
  }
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
