// Seoul city buses: a low-floor 11 m body in the city's colours — blue trunk lines (간선), green branch lines
// (지선), red express (광역) and yellow circulars (순환) — with a long window band, two doors on the kerb side,
// the forward "rabbit-ear" mirrors, a roof air-con pod and orange LED route signs front, side and back.
// Built from boxes in the car kit's part scheme; one material per livery, so a bus is three draws.
import * as THREE from 'three/webgpu';
import { attribute, vec3, float, step, texture, uv } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { rbox, wheelGeometry, skyReflection } from './carModel.js';
import { lin } from '../lib/core.js';

// part ids line up with the car kit's where they overlap (the shared wheel uses TRIM 2, CHROME 3, RUBBER 8)
const P = { MAIN: 0, GLASS: 1, TRIM: 2, CHROME: 3, HEAD: 4, TAIL: 5, LOWER: 6, PLATE: 7, RUBBER: 8, ROOF: 9, AMBER: 10 };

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
    .add(vec3(0.82, 0.8, 0.72).mul(is(P.PLATE)));
  m.roughnessNode = float(0.3).mul(is(P.MAIN).add(is(P.LOWER))).add(float(0.05).mul(is(P.GLASS))).add(float(0.7).mul(is(P.TRIM).add(is(P.ROOF))))
    .add(float(0.9).mul(is(P.RUBBER))).add(float(0.2).mul(is(P.CHROME).add(is(P.HEAD)).add(is(P.TAIL)).add(is(P.AMBER)))).add(float(0.5).mul(is(P.PLATE)));
  m.metalnessNode = float(0.3).mul(is(P.MAIN).add(is(P.LOWER))).add(float(0.5).mul(is(P.GLASS))).add(float(1).mul(is(P.CHROME)));
  const { refl, fres } = skyReflection(u);
  const gloss = is(P.MAIN).add(is(P.LOWER)).mul(fres.mul(0.6).add(0.05)).add(is(P.GLASS).mul(fres.mul(0.8).add(0.18)));
  // at night the saloon is lit: the windows glow a cool white
  m.emissiveNode = vec3(1, 0.95, 0.85).mul(is(P.HEAD)).mul(u.lamps.mul(8).add(0.15))
    .add(vec3(1, 0.015, 0.01).mul(is(P.TAIL)).mul(u.lamps.mul(1.1).add(0.18)))
    .add(vec3(1, 0.45, 0.05).mul(is(P.AMBER)).mul(u.lamps.mul(0.6).add(0.08)))
    .add(vec3(0.75, 0.85, 0.95).mul(is(P.GLASS)).mul(u.lamps.mul(0.55)))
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

/** A bus for `route` (one of ROUTES). Same shape as createCarVisual's result, so traffic can drive it. */
export function createBusVisual(route, atmosphere) {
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

