// Seoul city buses in the city's colours — blue trunk lines (간선), green branch lines (지선), red express (광역)
// and yellow circulars (순환) — with orange LED route signs front, side and back.
//
// The bus itself is modelled in Blender (tools/blender/bus.py -> public/models/bus.glb): a low-floor body with real
// window and door openings, flush glazing, a saloon with seats, yellow poles and ceiling lights, rabbit-ear
// mirrors, the roof pod and dual rear wheels. Here every opaque part is merged into one geometry tagged with a part
// id, shaded by one material per livery (the glb's `paint` / `paint2` take the route's colours); the glass is a
// second, see-through draw that glows from the saloon lights at night. Far away a low-poly shell stands in (no
// openings, no saloon). Until the glb has loaded — or if it is missing — the older box-built bus is used.
import * as THREE from 'three/webgpu';
import { attribute, vec3, float, step, texture, uv, mix } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { rbox, wheelGeometry, skyReflection, glassInside } from './carModel.js';
import { lin } from '../lib/core.js';

// part ids line up with the car kit's where they overlap (the shared wheel uses TRIM 2, CHROME 3, RUBBER 8)
const P = {
  MAIN: 0, GLASS: 1, TRIM: 2, CHROME: 3, HEAD: 4, TAIL: 5, LOWER: 6, PLATE: 7, RUBBER: 8, ROOF: 9, AMBER: 10,
  WALL: 11, FLOOR: 12, SEAT: 13, RAIL: 14, LIGHT: 15, GREY: 16, RIM: 17,
};
/** glb material name -> part id */
const PART_OF = {
  paint: P.MAIN, paint2: P.LOWER, roof: P.ROOF, trim_black: P.TRIM, trim_grey: P.GREY, glass: P.GLASS, lamp_white: P.HEAD,
  lamp_red: P.TAIL, lamp_amber: P.AMBER, lens: P.TRIM, chrome: P.CHROME, tyre: P.RUBBER, rim: P.RIM, wheel_well: P.RUBBER,
  plate: P.PLATE, interior_wall: P.WALL, floor: P.FLOOR, seat: P.SEAT, rail: P.RAIL, interior_light: P.LIGHT,
};

export const BUS_SPEC = { half: [1.25, 1.65, 5.6], cy: 1.65, radius: 0.5, track: 1.03, wheelZ: 3.25, wheelZr: -2.35, mass: 11000 };
const L = 11.2, W = 2.5, HALF = L / 2;

export const ROUTES = [
  { kind: 'blue', no: '472', to: '신사역' }, { kind: 'blue', no: '143', to: '정릉' }, { kind: 'blue', no: '740', to: '덕은동' },
  { kind: 'blue', no: '370', to: '강동' }, { kind: 'blue', no: '262', to: '여의도' }, { kind: 'blue', no: '501', to: '서울역' },
  { kind: 'green', no: '6411', to: '구로' }, { kind: 'green', no: '7016', to: '상명대' }, { kind: 'green', no: '1711', to: '공덕역' },
  { kind: 'green', no: '2012', to: '성수' }, { kind: 'red', no: '9401', to: '분당' }, { kind: 'red', no: 'M7731', to: '일산' },
  { kind: 'yellow', no: '01A', to: '남산' },
];
const LIVERY = {
  blue: [0x2e66c8, 0xdfe6ee], green: [0x4bae4f, 0xe9efe2], red: [0xd23a2e, 0xefe9e6], yellow: [0xf0b81c, 0x3b3f45],
};

function busGeometry(lod) {
  const g = [];
  const b = (w, h, d, x, y, z, part, r = 0.04) => g.push(rbox(w, h, d, r, part, lod, x, y + h / 2, z));
  // lower skirt in the second colour, cut around the wheels; the upper body in the line colour
  const axles = [BUS_SPEC.wheelZ, BUS_SPEC.wheelZr];
  const cuts = [[-HALF, axles[1] - 0.68], [axles[1] + 0.68, axles[0] - 0.68], [axles[0] + 0.68, HALF]];
  for (const [z0, z1] of cuts) b(W, 0.68, z1 - z0, 0, 0.4, (z0 + z1) / 2, P.LOWER, 0.06);
  b(W, 2.12, L, 0, 1.06, 0, P.MAIN, 0.16);
  // arches: dark wells over the wheels
  for (const z of axles) b(W - 0.1, 0.12, 1.36, 0, 1.0, z, P.TRIM, 0.02);
  // a white band between skirt and windows
  b(W + 0.012, 0.18, L - 0.4, 0, 1.12, 0, P.LOWER, 0.02);
  // side windows with pillars, both sides
  for (const s of [1, -1]) {
    b(0.03, 1.42, L - 1.9, s * (W / 2 + 0.002), 1.38, -0.55, P.GLASS, 0.01);
    if (!lod) for (let z = -5.0; z < 4.3; z += 1.32) b(0.04, 1.42, 0.1, s * (W / 2 + 0.008), 1.38, z, P.MAIN, 0.01);
  }
  // kerb side (-x): front and middle doors, glass to the floor in a dark frame
  for (const [z0, z1] of [[4.2, 5.3], [-0.4, 0.9]]) {
    b(0.05, 2.5, z1 - z0 + 0.12, -(W / 2 + 0.01), 0.38, (z0 + z1) / 2, P.TRIM, 0.01);
    b(0.06, 2.36, (z1 - z0) / 2 - 0.05, -(W / 2 + 0.02), 0.45, z0 + (z1 - z0) * 0.25, P.GLASS, 0.01);
    b(0.06, 2.36, (z1 - z0) / 2 - 0.05, -(W / 2 + 0.02), 0.45, z0 + (z1 - z0) * 0.75, P.GLASS, 0.01);
  }
  // windscreen, the LED sign box above it, bumper, lamps
  b(W - 0.2, 1.88, 0.05, 0, 0.92, HALF + 0.005, P.GLASS, 0.02);
  b(W - 0.2, 0.36, 0.06, 0, 2.82, HALF + 0.01, P.TRIM, 0.02);
  b(W + 0.04, 0.34, 0.18, 0, 0.32, HALF - 0.02, P.TRIM, 0.06);
  for (const s of [1, -1]) {
    b(0.42, 0.16, 0.06, s * 0.88, 0.74, HALF + 0.01, P.HEAD, 0.03);
    b(0.12, 0.1, 0.06, s * 1.13, 0.74, HALF + 0.01, P.AMBER, 0.02);
    // rear: tall tail-lamp clusters
    b(0.16, 0.7, 0.06, s * 1.08, 0.7, -HALF - 0.01, P.TAIL, 0.02);
    b(0.16, 0.14, 0.06, s * 1.08, 1.45, -HALF - 0.01, P.AMBER, 0.02);
    // rabbit-ear mirrors on arms reaching forward
    if (!lod) {
      b(0.06, 0.06, 0.55, s * 1.18, 2.72, HALF + 0.2, P.TRIM, 0.02);
      b(0.06, 0.5, 0.06, s * 1.22, 2.25, HALF + 0.46, P.TRIM, 0.02);
      b(0.12, 0.42, 0.24, s * 1.25, 1.95, HALF + 0.46, P.TRIM, 0.03);
    }
  }
  b(0.52, 0.12, 0.03, 0, 0.5, HALF + 0.08, P.PLATE, 0.01);
  b(0.52, 0.12, 0.03, 0, 0.5, -HALF - 0.08, P.PLATE, 0.01);
  b(W - 0.3, 0.7, 0.05, 0, 2.15, -HALF - 0.005, P.GLASS, 0.02);
  b(W + 0.04, 0.3, 0.16, 0, 0.32, -HALF + 0.02, P.TRIM, 0.06);
  // roof: the air-con pod and a hatch
  b(1.7, 0.3, 3.2, 0, 3.18, -0.6, P.ROOF, 0.12);
  if (!lod) b(0.8, 0.08, 0.9, 0, 3.18, 3.0, P.ROOF, 0.03);
  return mergeGeometries(g);
}

const geoCache = new Map();
function geometry(lod) {
  if (!geoCache.has(lod)) {
    const wheel = wheelGeometry(BUS_SPEC.radius, lod, { spokes: 8, w: 0.3 });
    geoCache.set(lod, { body: busGeometry(lod), wheel });
  }
  return geoCache.get(lod);
}

const matCache = new Map();
function busMaterial(kind, atmosphere) {
  if (matCache.has(kind)) return matCache.get(kind);
  const u = atmosphere.uniforms;
  const part = attribute('aPart', 'float');
  const is = (k) => step(k - 0.5, part).mul(step(part, k + 0.5));
  const [main, lower] = LIVERY[kind];
  const m = new THREE.MeshStandardNodeMaterial();
  m.colorNode = vec3(...lin(main)).mul(is(P.MAIN))
    .add(vec3(...lin(lower)).mul(is(P.LOWER)))
    .add(vec3(0.02, 0.025, 0.03).mul(is(P.GLASS)))
    .add(vec3(0.03).mul(is(P.TRIM)))
    .add(vec3(0.7, 0.71, 0.72).mul(is(P.ROOF)))
    .add(vec3(0.85, 0.86, 0.88).mul(is(P.HEAD)))
    .add(vec3(0.42, 0.02, 0.02).mul(is(P.TAIL)))
    .add(vec3(0.8, 0.38, 0.04).mul(is(P.AMBER)))
    .add(vec3(0.012).mul(is(P.RUBBER)))
    .add(vec3(0.62).mul(is(P.CHROME)))
    .add(vec3(...lin(0xf2c230)).mul(is(P.PLATE)))
    .add(vec3(0.58, 0.6, 0.63).mul(is(P.WALL)))
    .add(vec3(0.07, 0.075, 0.08).mul(is(P.FLOOR)))
    .add(vec3(...lin(0x22508c)).mul(is(P.SEAT)))
    .add(vec3(...lin(0xe8b818)).mul(is(P.RAIL)))
    .add(vec3(0.9).mul(is(P.LIGHT)))
    .add(vec3(0.045, 0.048, 0.052).mul(is(P.GREY)))
    .add(vec3(0.45, 0.46, 0.48).mul(is(P.RIM)));
  const saloon = is(P.WALL).add(is(P.FLOOR)).add(is(P.SEAT)).add(is(P.RAIL));
  m.roughnessNode = float(0.3).mul(is(P.MAIN).add(is(P.LOWER))).add(float(0.05).mul(is(P.GLASS))).add(float(0.7).mul(is(P.TRIM).add(is(P.ROOF))))
    .add(float(0.9).mul(is(P.RUBBER))).add(float(0.2).mul(is(P.CHROME).add(is(P.HEAD)).add(is(P.TAIL)).add(is(P.AMBER)))).add(float(0.5).mul(is(P.PLATE)))
    .add(float(0.8).mul(saloon.add(is(P.GREY)))).add(float(0.4).mul(is(P.LIGHT).add(is(P.RIM))));
  m.metalnessNode = float(0.3).mul(is(P.MAIN).add(is(P.LOWER))).add(float(0.5).mul(is(P.GLASS))).add(float(1).mul(is(P.CHROME))).add(float(0.6).mul(is(P.RIM)));
  const { refl, fres } = skyReflection(u);
  const gloss = is(P.MAIN).add(is(P.LOWER)).mul(fres.mul(0.6).add(0.05)).add(is(P.GLASS).mul(fres.mul(0.8).add(0.18)));
  // at night the saloon is lit: the windows glow a cool white
  m.emissiveNode = vec3(1, 0.95, 0.85).mul(is(P.HEAD)).mul(u.lamps.mul(8).add(0.15))
    .add(vec3(1, 0.015, 0.01).mul(is(P.TAIL)).mul(u.lamps.mul(1.1).add(0.18)))
    .add(vec3(1, 0.45, 0.05).mul(is(P.AMBER)).mul(u.lamps.mul(0.6).add(0.08)))
    .add(vec3(0.75, 0.85, 0.95).mul(is(P.GLASS)).mul(u.lamps.mul(0.55)))
    .add(vec3(1, 0.98, 0.92).mul(is(P.LIGHT)).mul(u.lamps.mul(5).add(0.4)))
    .add(vec3(0.85, 0.9, 1.0).mul(saloon).mul(u.lamps.mul(0.22)))
    .add(refl.mul(gloss).mul(float(1).sub(u.lamps.mul(0.75))).mul(0.8));
  matCache.set(kind, m);
  return m;
}

// LED route signs: orange dot-matrix text on black, one small canvas per route
const FONT = "'Apple SD Gothic Neo', 'Noto Sans KR', 'Malgun Gothic', sans-serif";
const signCache = new Map();
function signMaterial(route, atmosphere, withDest) {
  const key = `${route.no}:${withDest}`;
  if (signCache.has(key)) return signCache.get(key);
  const c = document.createElement('canvas');
  c.width = 512; c.height = 96;
  const x = c.getContext('2d');
  x.fillStyle = '#050505'; x.fillRect(0, 0, 512, 96);
  x.fillStyle = '#ffa41c'; x.textBaseline = 'middle';
  x.font = `800 70px ${FONT}`;
  if (withDest) {
    x.textAlign = 'left'; x.fillText(route.no, 18, 50);
    x.font = `700 52px ${FONT}`; x.textAlign = 'right'; x.fillText(route.to, 494, 52);
  } else { x.textAlign = 'center'; x.fillText(route.no, 256, 50); }
  // dot-matrix: black grid lines over the glyphs
  x.fillStyle = 'rgba(0,0,0,0.55)';
  for (let i = 0; i < 512; i += 6) x.fillRect(i, 0, 2, 96);
  for (let j = 0; j < 96; j += 6) x.fillRect(0, j, 512, 2);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  const m = new THREE.MeshBasicNodeMaterial();
  m.colorNode = texture(t, uv()).rgb.mul(atmosphere.uniforms.lamps.mul(1.4).add(0.9));
  signCache.set(key, m);
  return m;
}
const planeGeo = new THREE.PlaneGeometry(1, 1);

// ------------------------------------------------------------------------------------------------ the Blender bus

const WHEEL_NODES = ['wheel_lf', 'wheel_rf', 'wheel_lr', 'wheel_rr'];   // +x front, -x front, +x rear, -x rear
let ASSET = null;

/** Load public/models/bus.glb once. Resolves false (and the box bus stays) if it is missing. */
export async function loadBusModel(url = './models/bus.glb') {
  try {
    const gltf = await new GLTFLoader().loadAsync(url);
    gltf.scene.updateMatrixWorld(true);
    const near = [], far = [], glass = [], wheels = Object.fromEntries(WHEEL_NODES.map((n) => [n, []]));
    gltf.scene.traverse((o) => {
      if (!o.isMesh) return;
      let top = o;
      while (top.parent && top.parent !== gltf.scene) top = top.parent;
      const name = top.name, matName = o.material?.name ?? 'trim_black';
      const g = o.geometry.clone();
      for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
      if (!g.index) g.setIndex([...Array(g.attributes.position.count).keys()]);
      const wheel = WHEEL_NODES.includes(name);
      g.applyMatrix4(wheel ? new THREE.Matrix4().copy(top.matrixWorld).invert().multiply(o.matrixWorld) : o.matrixWorld);
      const part = PART_OF[matName] ?? P.TRIM;
      g.setAttribute('aPart', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count).fill(part), 1));
      if (wheel) { wheels[name].push(g); return; }
      const lod1 = name.startsWith('lod1_'), detail = name.startsWith('int_') || name.startsWith('det_') || name.startsWith('door_');
      if (lod1) { far.push(g); return; }
      if (matName === 'glass') { glass.push(g); return; }
      near.push(g);
      if (!detail && name !== 'body') far.push(g);
    });
    const merge = (list) => { const m = mergeGeometries(list); m.computeBoundingSphere(); return m; };
    ASSET = {
      near: merge(near), far: merge(far), glass: merge(glass),
      wheels: WHEEL_NODES.map((n) => merge(wheels[n])),
    };
    return true;
  } catch (e) {
    console.warn('bus glb not loaded, using the box bus:', e);
    return false;
  }
}
/** Starts loading at import, so traffic gets the modelled bus without the boot sequence waiting on it. */
export const busModelReady = typeof document !== 'undefined' ? loadBusModel() : Promise.resolve(false);

/** See-through bus glass: sky reflections by day, the lit saloon showing through at night. */
let glassMat = null;
function busGlass(atmosphere) {
  if (glassMat) return glassMat;
  const u = atmosphere.uniforms;
  const m = new THREE.MeshStandardNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
  const { refl, fres } = skyReflection(u);
  m.colorNode = vec3(0.02, 0.025, 0.03);
  m.roughnessNode = float(0.03);
  m.metalnessNode = float(0.2);
  m.opacityNode = mix(fres.mul(0.45).add(0.5), fres.mul(0.55).add(0.18), glassInside).sub(u.lamps.mul(0.22));
  m.emissiveNode = refl.mul(fres.mul(0.9).add(0.12)).mul(float(1).sub(u.lamps.mul(0.75))).add(vec3(0.5, 0.55, 0.6).mul(u.lamps.mul(0.12)));
  glassMat = m;
  return m;
}

// sign planes in bus space (+z forward): the windscreen's top (leaning with the rake), the kerb-side window behind
// the front door, the rear window's top
const SIGNS = [
  { w: 2.0, h: 0.27, x: 0, y: 2.8, z: 5.487, ry: 0, rx: -0.088, dest: true },
  { w: 1.2, h: 0.24, x: -1.236, y: 2.47, z: 3.4, ry: -Math.PI / 2, rx: 0, dest: true },
  { w: 0.9, h: 0.24, x: 0, y: 2.66, z: -5.548, ry: Math.PI, rx: 0, dest: false },
];

function createModelBus(route, atmosphere) {
  const material = busMaterial(route.kind, atmosphere);
  const group = new THREE.Group();
  const body = new THREE.Mesh(ASSET.near, material);
  body.castShadow = true;
  body.receiveShadow = true;
  body.name = 'bus-body';
  group.add(body);
  const glass = new THREE.Mesh(ASSET.glass, busGlass(atmosphere));
  glass.name = 'bus-glass';
  glass.renderOrder = 2;
  group.add(glass);
  const signs = SIGNS.map((p) => {
    const s = new THREE.Mesh(planeGeo, signMaterial(route, atmosphere, p.dest));
    s.scale.set(p.w, p.h, 1); s.position.set(p.x, p.y, p.z);
    s.rotation.set(p.rx, p.ry, 0, 'YXZ');
    s.name = 'bus-sign';
    group.add(s);
    return s;
  });
  const S = BUS_SPEC;
  const wheels = [[S.track, S.wheelZ], [-S.track, S.wheelZ], [S.track, S.wheelZr], [-S.track, S.wheelZr]].map(([wx, wz], i) => {
    const pivot = new THREE.Group();
    pivot.position.set(wx, S.radius, wz);
    const mesh = new THREE.Mesh(ASSET.wheels[i], material);
    mesh.castShadow = true;
    mesh.name = 'bus-wheel';
    const spin = new THREE.Group();
    spin.add(mesh);
    pivot.add(spin);
    group.add(pivot);
    return { pivot, spin, mesh, x: wx, z: wz };
  });
  let lod = 0;
  return {
    group, wheels, body, material, spec: S, route,
    setLod(l) {
      if (l === lod) return;
      lod = l;
      body.geometry = l ? ASSET.far : ASSET.near;
      body.castShadow = l === 0;
      glass.visible = l === 0;
      for (const w of wheels) w.mesh.castShadow = l === 0;
      for (const s of signs) s.visible = l === 0;
    },
  };
}

/** A bus for `route` (one of ROUTES). Same shape as createCarVisual's result, so traffic can drive it. */
export function createBusVisual(route, atmosphere) {
  if (ASSET) return createModelBus(route, atmosphere);
  return createBoxBus(route, atmosphere);
}

/** The older bus built from boxes, used until (or unless) the glb is loaded. */
function createBoxBus(route, atmosphere) {
  const near = geometry(0), far = geometry(1);
  const material = busMaterial(route.kind, atmosphere);
  const group = new THREE.Group();
  const body = new THREE.Mesh(near.body, material);
  body.castShadow = true;
  body.receiveShadow = true;
  body.name = 'bus-body';
  group.add(body);
  const sign = (w, h, x, y, z, ry, withDest) => {
    const s = new THREE.Mesh(planeGeo, signMaterial(route, atmosphere, withDest));
    s.scale.set(w, h, 1); s.position.set(x, y, z); s.rotation.y = ry;
    s.name = 'bus-sign';
    group.add(s);
  };
  sign(2.1, 0.3, 0, 3.0, HALF + 0.045, 0, true);
  sign(0.9, 0.26, 0, 2.7, -HALF - 0.04, Math.PI, false);
  sign(1.5, 0.26, -(W / 2 + 0.03), 2.92, 2.9, -Math.PI / 2, true);
  const S = BUS_SPEC;
  const wheels = [[S.track, S.wheelZ], [-S.track, S.wheelZ], [S.track, S.wheelZr], [-S.track, S.wheelZr]].map(([wx, wz]) => {
    const pivot = new THREE.Group();
    pivot.position.set(wx, S.radius, wz);
    const mesh = new THREE.Mesh(near.wheel, material);
    mesh.castShadow = true;
    mesh.name = 'bus-wheel';
    if (wx < 0) mesh.rotation.y = Math.PI;
    const spin = new THREE.Group();
    spin.add(mesh);
    pivot.add(spin);
    group.add(pivot);
    return { pivot, spin, mesh, x: wx, z: wz };
  });
  let lod = 0;
  return {
    group, wheels, body, material, spec: S, route,
    setLod(l) {
      if (l === lod) return;
      lod = l;
      const g = l ? far : near;
      body.geometry = g.body;
      body.castShadow = l === 0;
      for (const w of wheels) { w.mesh.geometry = g.wheel; w.mesh.castShadow = l === 0; }
      for (const c of group.children) if (c.name === 'bus-sign') c.visible = l === 0;
    },
  };
}

