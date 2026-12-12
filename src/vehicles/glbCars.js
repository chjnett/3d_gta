// The Blender-modelled cars (tools/blender/<name>.py -> public/models/cars/<name>.glb), one per car model index
// (0 sedan, 1 coupe, 2 SUV, 3 taxi, 4 hatchback, 5 pickup, 6 supercar, 7 van, 8 police, 9 muscle car). Once loaded they replace
// the procedural cars everywhere: traffic, parked cars, the police and any car the player takes.
//
// A car is drawn with few meshes, since many are on screen: every opaque material of the glb is merged into one
// geometry whose vertices carry the material's colour, roughness, metalness and a "kind" (paint, lamp, siren,
// reflective trim), so one node material per paint colour shades the whole body; the glass is a second mesh.
// Wheels, the front doors and the steering wheel keep their own pivots for the player's car; parked cars are
// one merged mesh plus glass.
import * as THREE from 'three/webgpu';
import { attribute, vec3, float, mix, step, fract, time, uniform } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { CAR_SPECS } from './vehiclePhysics.js';
import { skyReflection, glassMaterial } from './carModel.js';
import { CAR_COLORS, POLICE_COLOR } from '../world/gen.js';

export const GLB_NAMES = ['sedan', 'coupe', 'suv', 'taxi', 'hatchback', 'pickup', 'supercar', 'van', 'police', 'musclecar'];
const WHEELS = ['wheel_lf', 'wheel_rf', 'wheel_lr', 'wheel_rr'];     // physics wheel order: +x front, -x front, +x rear, -x rear
const DOORS = ['door_dside_f', 'door_pside_f'];
const MOVING = [...WHEELS, ...DOORS, 'steeringw'];
const COLUMN = new THREE.Vector3(0, -Math.sin(0.384), Math.cos(0.384));
const DOOR_SWING = 1.1;

// vertex "kinds", shaded differently by the material
const K = { PLAIN: 0, PAINT: 1, LAMP_W: 2, LAMP_R: 3, AMBER: 4, SIREN_R: 5, SIREN_B: 6, SHINY: 7 };
const KIND_OF = {
  paint: K.PAINT, lamp_white: K.LAMP_W, headlight: K.LAMP_W, lamp_red: K.LAMP_R, tail: K.LAMP_R, lamp_amber: K.AMBER,
  siren_red: K.SIREN_R, siren_blue: K.SIREN_B, chrome: K.SHINY, rim: K.SHINY, lens: K.SHINY, livery_white: K.SHINY, livery_black: K.SHINY,
};
const isGlass = (name) => /glass|window|windscreen/.test(name) && !/frame/.test(name);

const ASSETS = [];   // per model index: { opaque, glass, parts: {name: {at, opaque, glass}}, parked: {opaque, glass} }

/** Bake one material into vertex attributes so many materials can share one draw call. */
function bake(geo, material) {
  const g = geo.clone();
  for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
  if (!g.attributes.normal) g.computeVertexNormals();
  const n = g.attributes.position.count;
  const name = (material?.name ?? '').toLowerCase();
  const c = material?.color ?? new THREE.Color(0.5, 0.5, 0.5);
  const col = new Float32Array(n * 3), rm = new Float32Array(n * 2), kind = new Float32Array(n);
  const k = KIND_OF[name] ?? (name.startsWith('paint') ? K.PAINT : K.PLAIN);
  for (let i = 0; i < n; i++) {
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    rm[i * 2] = material?.roughness ?? 0.5; rm[i * 2 + 1] = material?.metalness ?? 0;
    kind[i] = k;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('aRM', new THREE.BufferAttribute(rm, 2));
  g.setAttribute('aKind', new THREE.BufferAttribute(kind, 1));
  return g;
}
const plainGlass = (geo) => {
  const g = geo.clone();
  for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
  return g;
};
// mergeGeometries needs all-indexed or all-plain inputs: make everything indexed
const indexed = (g) => { if (!g.index) g.setIndex([...Array(g.attributes.position.count).keys()]); return g; };
const mergeOrNull = (list) => (list.length ? mergeGeometries(list.map(indexed)) : null);

/** The whole low-detail model (tools/blender/car_lod.py) merged into opaque + glass, in car space. */
async function loadLod(url) {
  const gltf = await new GLTFLoader().loadAsync(url);
  gltf.scene.updateMatrixWorld(true);
  const all = { opaque: [], glass: [] };
  gltf.scene.traverse((o) => {
    if (!o.isMesh || !o.visible) return;
    const m = Array.isArray(o.material) ? o.material[0] : o.material;
    const glass = isGlass((m?.name ?? '').toLowerCase()) || (m?.transparent && (m?.opacity ?? 1) < 0.9);
    const g = glass ? plainGlass(o.geometry) : bake(o.geometry, m);
    g.applyMatrix4(o.matrixWorld);
    (glass ? all.glass : all.opaque).push(g);
  });
  return { opaque: mergeOrNull(all.opaque), glass: mergeOrNull(all.glass) };
}

async function loadOne(i, base) {
  const lodP = loadLod(`${base}${GLB_NAMES[i]}_lod.glb`).catch(() => null);
  const gltf = await new GLTFLoader().loadAsync(`${base}${GLB_NAMES[i]}.glb`);
  gltf.scene.updateMatrixWorld(true);
  const body = { opaque: [], glass: [] };
  const parts = Object.fromEntries(MOVING.map((n) => [n, { at: null, opaque: [], glass: [] }]));
  const all = { opaque: [], glass: [] };          // everything in car space, for parked cars
  const inv = new THREE.Matrix4();
  gltf.scene.traverse((o) => {
    if (!o.isMesh || !o.visible) return;
    let p = o;
    while (p && !MOVING.includes(p.name)) p = p.parent;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    const geos = mats.length > 1 && o.geometry.groups.length
      ? o.geometry.groups.map((gr) => { const g = o.geometry.clone(); g.clearGroups(); g.setIndex(o.geometry.index ? [...o.geometry.index.array.slice(gr.start, gr.start + gr.count)] : [...Array(gr.count).keys()].map((x) => x + gr.start)); return [g, mats[gr.materialIndex]]; })
      : [[o.geometry, mats[0]]];
    for (const [geo, m] of geos) {
      const glass = isGlass((m?.name ?? '').toLowerCase()) || (m?.transparent && (m?.opacity ?? 1) < 0.9);
      const world = glass ? plainGlass(geo) : bake(geo, m);
      world.applyMatrix4(o.matrixWorld);
      (glass ? all.glass : all.opaque).push(world);
      if (p) {
        const part = parts[p.name];
        part.at ??= new THREE.Vector3().setFromMatrixPosition(p.matrixWorld);
        const local = world.clone().applyMatrix4(inv.copy(p.matrixWorld).invert());
        (glass ? part.glass : part.opaque).push(local);
      } else (glass ? body.glass : body.opaque).push(world);
    }
  });
  const merged = (o) => ({ opaque: mergeOrNull(o.opaque), glass: mergeOrNull(o.glass) });
  ASSETS[i] = {
    ...merged(body),
    parts: Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, { at: v.at, ...merged(v) }])),
    parked: merged(all),
  };
  ASSETS[i].lod = (await lodP) ?? ASSETS[i].parked;
}

/** Load every car glb (in parallel). Resolves to the number loaded; missing ones keep the procedural car. */
export async function loadGlbCars(base = './models/cars/') {
  const res = await Promise.allSettled(GLB_NAMES.map((_, i) => loadOne(i, base)));
  res.forEach((r, i) => { if (r.status === 'rejected') console.warn(`car glb ${GLB_NAMES[i]} not loaded`, r.reason); });
  return res.filter((r) => r.status === 'fulfilled').length;
}
export const glbCarReady = (model) => typeof model === 'number' && !!ASSETS[model]?.opaque;

const cache = new Map();
const NO_BRAKE = uniform(0);
/** The body material for a paint colour: vertex colours, paint, lamps that light at night, brake lights, sirens. */
function bodyMaterial(colorIndex, atmosphere, brake = null, siren = false) {
  const key = brake ? null : `${colorIndex}|${siren}`;
  if (key && cache.has(key)) return cache.get(key);
  const u = atmosphere.uniforms;
  const kind = attribute('aKind', 'float'), rmA = attribute('aRM', 'vec2'), vcol = attribute('color', 'vec3');
  const is = (k) => step(k - 0.5, kind).mul(step(kind, k + 0.5));
  const paintHex = colorIndex === POLICE_COLOR ? 0xf2f2f2 : CAR_COLORS[colorIndex % CAR_COLORS.length] ?? 0x9aa1a8;
  const pc = new THREE.Color(paintHex);
  const isPaint = is(K.PAINT), shiny = is(K.SHINY);
  const night = float(1).sub(u.lamps.mul(0.75));
  const { refl, fres } = skyReflection(u);
  const m = new THREE.MeshStandardNodeMaterial();
  m.colorNode = mix(vcol, vec3(pc.r, pc.g, pc.b), isPaint);
  m.roughnessNode = mix(rmA.x, float(0.22), isPaint);
  m.metalnessNode = mix(rmA.y, float(0.35), isPaint);
  const b = brake ?? NO_BRAKE;
  const flash = (off) => step(fract(time.mul(2.2).add(off)), 0.42).mul(siren ? 6 : 0).add(0.3);
  m.emissiveNode = refl.mul(fres.mul(0.7).add(0.06)).mul(night).mul(isPaint.mul(0.8).add(shiny.mul(0.5)))
    .add(vec3(1, 0.95, 0.85).mul(u.lamps.mul(6).add(0.3)).mul(is(K.LAMP_W)))
    .add(vec3(1, 0.02, 0.01).mul(u.lamps.mul(1.1).add(b.mul(1.8)).add(0.25)).mul(is(K.LAMP_R)))
    .add(vec3(1, 0.45, 0.02).mul(0.35).mul(is(K.AMBER)))
    .add(vec3(1, 0.04, 0.03).mul(flash(0)).mul(is(K.SIREN_R)))
    .add(vec3(0.08, 0.25, 1).mul(flash(0.5)).mul(is(K.SIREN_B)));
  if (key) cache.set(key, m);
  return m;
}
let glassCache = null;
const glassFor = (atmosphere, interior) => (interior ? glassMaterial(atmosphere) : (glassCache ??= glassMaterial(atmosphere)));

/** Same shape as createCarVisual's result: { group, wheels[], body, material, spec, steering, eye, setLod, setDoor }. */
export function createGlbCarVisual(model, colorIndex, atmosphere, { brake = null, interior = false, siren = model === 8 } = {}) {
  const A = ASSETS[model], spec = CAR_SPECS[model];
  const material = bodyMaterial(colorIndex, atmosphere, brake, siren), glass = glassFor(atmosphere, interior);
  const group = new THREE.Group();
  group.name = `car-${GLB_NAMES[model]}`;
  const add = (parent, geo, mat, name) => {
    if (!geo) return null;
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = name;
    mesh.castShadow = mat !== glass;
    mesh.receiveShadow = true;
    if (mat === glass) mesh.renderOrder = 2;
    parent.add(mesh);
    return mesh;
  };
  const body = add(group, A.opaque, material, 'car-body');
  add(group, A.glass, glass, 'car-glass');
  const wheels = WHEELS.map((wn, i) => {
    const P = A.parts[wn];
    const x = i % 2 === 0 ? spec.track : -spec.track, z = i < 2 ? spec.wheelZ : -spec.wheelZ;
    const pivot = new THREE.Group();
    pivot.position.set(x, spec.radius, z);
    const spin = new THREE.Group();
    const mesh = add(spin, P.opaque, material, 'car-wheel');
    pivot.add(spin);
    group.add(pivot);
    return { pivot, spin, mesh, x, z };
  });
  const doors = DOORS.map((dn, i) => {
    const P = A.parts[dn];
    if (!P.at) return null;
    const pivot = new THREE.Group();
    pivot.position.copy(P.at);
    add(pivot, P.opaque, material, 'car-door');
    add(pivot, P.glass, glass, 'car-door-glass');
    group.add(pivot);
    return { pivot, sign: i === 0 ? -1 : 1 };
  });
  let steering = null;
  const sw = A.parts.steeringw;
  if (sw.at && sw.opaque) {
    const holder = new THREE.Group();
    holder.position.copy(sw.at);
    holder.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), COLUMN);
    steering = new THREE.Group();
    const m = add(steering, sw.opaque, material, 'car-steering');
    m.quaternion.copy(holder.quaternion).invert();
    holder.add(steering);
    group.add(holder);
  }
  const eye = sw.at ? { x: sw.at.x, y: sw.at.y + 0.38, z: sw.at.z - 0.45 } : { x: spec.track * 0.45, y: spec.cy + 0.6, z: -0.2 };
  // far away: the whole car as the low-detail model (wheels and doors stand still out there)
  const detail = [...group.children];
  const far = new THREE.Group();
  far.visible = false;
  add(far, A.lod.opaque, material, 'car-body-lod');
  add(far, A.lod.glass, glass, 'car-glass-lod');
  group.add(far);
  let lod = 0;
  return {
    group, wheels, body, material, spec, steering, eye,
    setLod(l) {
      if (interior || l === lod) return;
      lod = l;
      for (const o of detail) o.visible = l === 0;
      far.visible = l === 1;
    },
    setDoor(i, open) { if (doors[i]) doors[i].pivot.rotation.y = doors[i].sign * DOOR_SWING * open; },
  };
}

/** A parked car: the whole model as one mesh (plus glass), in a group placed like the parked mesh was. */
export function createGlbParked(model, colorIndex, atmosphere) {
  const A = ASSETS[model];
  const group = new THREE.Group();
  group.name = 'parked-car';
  const mat = bodyMaterial(colorIndex, atmosphere, null, false), glass = glassFor(atmosphere, false);
  // children: [0] near body, [1] near glass, [2] far body, [3] far glass (see setParkedLod)
  for (const [geo, m, vis] of [[A.parked.opaque, mat, true], [A.parked.glass, glass, true], [A.lod.opaque, mat, false], [A.lod.glass, glass, false]]) {
    const mesh = new THREE.Mesh(geo ?? new THREE.BufferGeometry(), m);
    mesh.visible = vis && !!geo;
    mesh.castShadow = m !== glass; mesh.receiveShadow = true;
    if (m === glass) mesh.renderOrder = 2;
    group.add(mesh);
  }
  group.userData.has = [!!A.parked.opaque, !!A.parked.glass, !!A.lod.opaque, !!A.lod.glass];
  return group;
}

/** Near (0) or far (1) detail for a parked car from createGlbParked; shadows only near. */
export function setParkedLod(group, lod, shadow) {
  const [a, b, c, d] = group.children, h = group.userData.has;
  a.visible = lod === 0 && h[0]; b.visible = lod === 0 && h[1];
  c.visible = lod === 1 && h[2]; d.visible = lod === 1 && h[3];
  a.castShadow = shadow; c.castShadow = false;
}
