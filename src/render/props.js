// Everything that stands on the ground besides buildings, as shared prototypes drawn instanced per chunk:
// Washingtonia palms with drooping fronds and a dead skirt, the kit's pines and oaks, boulders, street lamps,
// traffic signals, hip roofs, back-yard pools, rooftop plant, hydrants, bins and news boxes.
import * as THREE from 'three/webgpu';
import {
  Fn, vec3, vec4, float, attribute, texture, uv, positionLocal, positionGeometry, positionWorld, normalGeometry,
  normalize, mix, smoothstep, step, sin, cos, instanceIndex, hash, transformNormalToView, max, abs, fract, pow, dot,
  cameraPosition, time, uniform, fwidth, log2, length, dFdx, dFdy,
} from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ThinMaterial } from '../lib/shading.js';
import { SPECIES, leafTexture, grow, solid, barkMaterial, leafMaterial } from '../lib/trees.js';
import { Rng, lin } from '../lib/core.js';
import { g, LAYER } from '../lib/globals.js';
import { city } from './ground.js';
import { createSignKit } from './signs.js';
import { getScreenKit } from './screens.js';

const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s3 = new THREE.Vector3(), p3 = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);

function instanced(geometry, material, count, fill, { cast = true, receive = true, name } = {}) {
  if (!count) return null;
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  for (let i = 0; i < count; i++) { fill(i); mesh.setMatrixAt(i, m4); }
  mesh.castShadow = cast;
  mesh.receiveShadow = receive;
  mesh.computeBoundingSphere();
  if (name) mesh.name = name;
  return mesh;
}
const place = (x, y, z, yaw, sx, sy = sx, sz = sx) => {
  q.setFromAxisAngle(up, yaw);
  m4.compose(p3.set(x, y, z), q, s3.set(sx, sy, sz));
};

// ------------------------------------------------------------------ palms
function frondTexture() {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const x = c.getContext('2d');
  const rng = new Rng(17);
  // u across the frond (0..1, rib at 0.5), v along it (0 base, 1 tip). Grey shade in rgb, coverage in alpha.
  for (let i = 0; i < 70; i++) {
    const v = i / 70;
    const py = size * (1 - v);
    const reach = size * 0.5 * Math.sin(Math.min(1, v * 1.25) * Math.PI) * (0.75 + rng.next() * 0.3);
    for (const s of [-1, 1]) {
      const shade = 120 + rng.next() * 100;
      x.strokeStyle = `rgba(${shade},${shade},${shade},1)`;
      x.lineWidth = 3.2;
      x.beginPath();
      x.moveTo(size / 2, py);
      x.quadraticCurveTo(size / 2 + s * reach * 0.5, py - 6, size / 2 + s * reach, py - 14 - rng.next() * 10);
      x.stroke();
    }
  }
  x.strokeStyle = 'rgba(200,190,150,1)';
  x.lineWidth = 4;
  x.beginPath(); x.moveTo(size / 2, size); x.lineTo(size / 2, 0); x.stroke();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.NoColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function palmGeometry(seed) {
  const rng = new Rng(seed);
  const H = 10 + rng.next() * 3;
  const lean = new THREE.Vector3(rng.next() - 0.5, 0, rng.next() - 0.5).normalize().multiplyScalar(0.6 + rng.next() * 1.4);
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, -0.3, 0), new THREE.Vector3(lean.x * 0.2, H * 0.3, lean.z * 0.2),
    new THREE.Vector3(lean.x * 0.7, H * 0.7, lean.z * 0.7), new THREE.Vector3(lean.x, H, lean.z),
  ]);
  const trunk = new THREE.TubeGeometry(curve, 18, 1, 9, false);
  // taper the tube: flared base, thin neck
  const tp = trunk.attributes.position, tuv = trunk.attributes.uv;
  for (let i = 0; i < tp.count; i++) {
    const t = tuv.getX(i);
    const c = curve.getPoint(t);
    const r = 0.2 + 0.1 * (1 - t) + 0.22 * Math.max(0, 1 - t * 12);
    p3.set(tp.getX(i), tp.getY(i), tp.getZ(i)).sub(c).multiplyScalar(r).add(c);
    tp.setXYZ(i, p3.x, p3.y, p3.z);
  }
  trunk.computeVertexNormals();
  const top = curve.getPoint(1);

  // fronds: V-folded strips that arc out and droop; the lowest ring is the dead brown skirt
  const pos = [], nor = [], uvs = [], dead = [], idx = [];
  let base = 0;
  const fronds = 15 + rng.int(0, 5);
  for (let f = 0; f < fronds + 7; f++) {
    const isDead = f >= fronds;
    const az = (f / (isDead ? 7 : fronds)) * Math.PI * 2 + rng.next() * 0.4;
    const el = isDead ? -1.25 + rng.next() * 0.2 : 0.75 - rng.next() * 1.1;
    const len = isDead ? 1.6 + rng.next() * 0.6 : 3.4 + rng.next() * 1.4;
    const dir = new THREE.Vector3(Math.cos(az), 0, Math.sin(az));
    const side = new THREE.Vector3(-dir.z, 0, dir.x);
    const steps = 9;
    for (let k = 0; k <= steps; k++) {
      const t = k / steps;
      const along = len * t;
      const rise = Math.sin(el) * along - (isDead ? 0 : 0.42 * along * along / len) * 1.6;
      const centre = new THREE.Vector3().copy(top).addScaledVector(dir, Math.cos(el) * along * (isDead ? 0.4 : 1)).add(new THREE.Vector3(0, rise - 0.1, 0));
      const w = (isDead ? 0.35 : 0.85) * Math.sin(Math.min(1, t * 1.3 + 0.05) * Math.PI) + 0.05;
      const fold = w * 0.3;
      for (const [sx, drop, uu] of [[-1, -fold, 0], [0, 0, 0.5], [1, -fold, 1]]) {
        const pnt = centre.clone().addScaledVector(side, sx * w).add(new THREE.Vector3(0, drop, 0));
        pos.push(pnt.x, pnt.y, pnt.z);
        const nrm = new THREE.Vector3(0, 1, 0).addScaledVector(side, -sx * 0.4).addScaledVector(dir, 0.2).normalize();
        nor.push(nrm.x, nrm.y, nrm.z);
        uvs.push(uu, t);
        dead.push(isDead ? 1 : 0, t);
      }
    }
    for (let k = 0; k < steps; k++) {
      const a = base + k * 3;
      for (const o of [0, 1]) {
        idx.push(a + o, a + 3 + o, a + 1 + o, a + 1 + o, a + 3 + o, a + 4 + o);
      }
    }
    base += (steps + 1) * 3;
  }
  const crown = new THREE.BufferGeometry();
  crown.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  crown.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  crown.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  crown.setAttribute('aDead', new THREE.Float32BufferAttribute(dead, 2));
  crown.setIndex(idx);
  return { trunk, crown, top, H };
}

function palmMaterials(atmosphere, wind) {
  const u = atmosphere.uniforms;
  const trunk = new THREE.MeshStandardNodeMaterial({ roughness: 0.95 });
  trunk.colorNode = vec3(0.2, 0.16, 0.12).mul(sin(uv().x.mul(160)).mul(0.5).add(0.5).mul(0.35).add(0.75)).mul(mix(float(0.7), float(1.05), uv().x));
  const map = frondTexture();
  const tex = texture(map, uv());
  const crown = new ThinMaterial({ side: THREE.DoubleSide, roughness: 0.7 });
  const dead = attribute('aDead', 'vec2');
  const own = hash(instanceIndex.add(3));
  const green = mix(vec3(0.11, 0.17, 0.05), vec3(0.2, 0.24, 0.08), own);
  const brown = vec3(0.24, 0.16, 0.08);
  const tint = mix(green, brown, dead.x).mul(mix(float(0.65), float(1.1), dead.y));
  const texel = uv().mul(256);
  const mip = max(log2(max(length(dFdx(texel)), length(dFdy(texel)))), 0);
  const a = tex.a.mul(mip.mul(0.3).add(1));
  crown.colorNode = vec4(tint.mul(tex.r.mul(0.9).add(0.35)), a.sub(0.45).div(max(fwidth(a), 0.03)).add(0.5).saturate());
  crown.alphaTest = 0.5;
  crown.positionNode = Fn(() => {
    const t = wind.uniforms.time;
    const phase = own.mul(6.28);
    const reach = dead.y.mul(dead.y);
    const gust = sin(t.mul(1.3).add(phase).add(positionGeometry.x.mul(0.8))).mul(0.18).add(sin(t.mul(3.7).add(phase.mul(2)).add(positionGeometry.z)).mul(0.06));
    const amp = reach.mul(wind.uniforms.strength).mul(float(1).sub(dead.x.mul(0.7)));
    return positionLocal.add(vec3(wind.uniforms.dir.x, -0.35, wind.uniforms.dir.y).mul(gust.mul(amp)));
  })();
  const into = pow(dot(normalize(positionWorld.sub(cameraPosition)), u.sunDir).saturate(), 3);
  crown.thin = { transmit: green.mul(vec3(1.5, 1.4, 0.6)).mul(into.mul(0.7).add(0.35)), wrap: 0.25 };
  return { trunk, crown };
}

// ------------------------------------------------------------------ street furniture
function lampGeometry() {
  const pole = new THREE.CylinderGeometry(0.07, 0.11, 8, 8); pole.translate(0, 4, 0);
  const arm = new THREE.BoxGeometry(2.3, 0.1, 0.1); arm.translate(1.1, 7.85, 0);
  const head = new THREE.BoxGeometry(0.7, 0.16, 0.34); head.translate(2.2, 7.75, 0);
  const base = new THREE.CylinderGeometry(0.2, 0.24, 0.5, 8); base.translate(0, 0.25, 0);
  const parts = [pole, arm, head, base].map((geom, i) => {
    geom.deleteAttribute('uv');
    const glow = new Float32Array(geom.attributes.position.count);
    if (i === 2) for (let k = 0; k < glow.length; k++) glow[k] = geom.attributes.normal.getY(k) < -0.5 ? 1 : 0;
    geom.setAttribute('aGlow', new THREE.BufferAttribute(glow, 1));
    return geom;
  });
  return mergeGeometries(parts);
}

function signalGeometry() {
  const parts = [];
  const add = (geom, bulb = 0) => {
    geom.deleteAttribute('uv');
    const a = new Float32Array(geom.attributes.position.count).fill(bulb);
    geom.setAttribute('aBulb', new THREE.BufferAttribute(a, 1));
    parts.push(geom);
  };
  const pole = new THREE.CylinderGeometry(0.11, 0.13, 6, 8); pole.translate(0, 3, 0); add(pole);
  const arm = new THREE.CylinderGeometry(0.07, 0.09, 5.2, 6); arm.rotateZ(Math.PI / 2); arm.translate(2.6, 5.7, 0); add(arm);
  for (const hx of [3.6, 0]) {
    const hy = hx ? 5.2 : 2.9;
    const housing = new THREE.BoxGeometry(0.36, 1.05, 0.28); housing.translate(hx, hy, 0); add(housing);
    [[1, 0.32], [2, 0], [3, -0.32]].forEach(([b, dy]) => {
      const lamp = new THREE.CircleGeometry(0.11, 10); lamp.rotateY(Math.PI); lamp.translate(hx, hy + dy, -0.145); add(lamp, b);
    });
  }
  return mergeGeometries(parts);
}

function clutterGeometries() {
  const hydrant = mergeGeometries([
    new THREE.CylinderGeometry(0.14, 0.16, 0.6, 10).translate(0, 0.3, 0),
    new THREE.SphereGeometry(0.15, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, 0.6, 0),
    new THREE.CylinderGeometry(0.06, 0.06, 0.42, 6).rotateZ(Math.PI / 2).translate(0, 0.42, 0),
  ].map((x) => (x.deleteAttribute('uv'), x)));
  const bin = new THREE.CylinderGeometry(0.28, 0.25, 0.95, 12).translate(0, 0.475, 0);
  const news = new THREE.BoxGeometry(0.45, 1.05, 0.42).translate(0, 0.525, 0);
  return [hydrant, bin, news];
}

/**
 * A Korean concrete utility pole (전신주), 10.5 m: a tapered grey shaft with the yellow-and-black warning band near
 * the foot, two steel crossarms with insulators (local x runs across the street), a transformer can on the curb side
 * and the telecom junction box. Vertex colours; its wires come from the chunk worker as line segments.
 */
function poleGeometry() {
  const parts = [];
  const tint = (geo, hex) => {
    const c = new THREE.Color(hex).convertSRGBToLinear();
    const n = geo.attributes.position.count, col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], i * 3);
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.deleteAttribute('uv');
    parts.push(geo);
  };
  tint(new THREE.CylinderGeometry(0.12, 0.19, 10.5, 10).translate(0, 5.25, 0), 0xb4b2ab);
  for (let k = 0; k < 4; k++) tint(new THREE.CylinderGeometry(0.192, 0.192, 0.2, 10, 1, true).translate(0, 1.3 + k * 0.4, 0), k % 2 ? 0x1a1a1a : 0xe0b020);
  tint(new THREE.BoxGeometry(2.0, 0.1, 0.1).translate(0, 10.05, 0), 0x3a3c3e);
  tint(new THREE.BoxGeometry(1.2, 0.09, 0.09).translate(0, 8.35, 0), 0x3a3c3e);
  for (const x of [-0.75, 0, 0.75]) tint(new THREE.CylinderGeometry(0.05, 0.07, 0.18, 6).translate(x, 10.18, 0), 0x6e7a70);
  for (const x of [-0.45, 0.45]) tint(new THREE.CylinderGeometry(0.045, 0.06, 0.15, 6).translate(x, 8.47, 0), 0x6e7a70);
  tint(new THREE.CylinderGeometry(0.26, 0.26, 0.85, 12).translate(0.42, 7.4, 0), 0x8a9094);
  tint(new THREE.BoxGeometry(0.06, 0.5, 0.06).translate(0.2, 7.45, 0), 0x3a3c3e);
  tint(new THREE.BoxGeometry(0.28, 0.42, 0.16).translate(0.2, 5.6, 0.12), 0x5a5e60);
  tint(new THREE.BoxGeometry(0.22, 0.3, 0.012).translate(0, 2.6, 0.2), 0xd8dad6);   // the pole's ID plate
  return mergeGeometries(parts);
}

function hipRoof() {
  // base at y 0 over [-0.5, 0.5]², ridge along x at y 1
  const v = [
    [-0.5, 0, -0.5], [0.5, 0, -0.5], [0.5, 0, 0.5], [-0.5, 0, 0.5], [-0.22, 1, 0], [0.22, 1, 0],
  ];
  const faces = [[0, 4, 5, 1], [1, 5, 2], [2, 5, 4, 3], [3, 4, 0]];
  const pos = [];
  for (const f of faces) {
    const tri = f.length === 4 ? [[f[0], f[1], f[2]], [f[0], f[2], f[3]]] : [f];
    for (const t of tri) for (const k of t) pos.push(...v[k]);
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geom.computeVertexNormals();
  return geom;
}

function rockGeometry(seed) {
  const geom = new THREE.IcosahedronGeometry(1, 2);
  const rng = new Rng(seed);
  const pos = geom.attributes.position;
  const k = [rng.next() * 9, rng.next() * 9, rng.next() * 9];
  for (let i = 0; i < pos.count; i++) {
    p3.set(pos.getX(i), pos.getY(i), pos.getZ(i));
    const n = 1 + 0.22 * Math.sin(p3.x * 3.1 + k[0]) * Math.sin(p3.y * 2.7 + k[1]) + 0.14 * Math.sin(p3.z * 5.3 + k[2] + p3.x * 2);
    p3.multiplyScalar(n);
    p3.y = p3.y * 0.62 + 0.25;
    pos.setXYZ(i, p3.x * 1.15, p3.y, p3.z);
  }
  geom.deleteAttribute('uv');
  return mergeGeometries([geom.toNonIndexed()]).toNonIndexed();
}

// ------------------------------------------------------------------ the kit
export const signals = { ns: g(new THREE.Vector3(0, 0, 1)), ew: g(new THREE.Vector3(1, 0, 0)) };   // red, yellow, green on/off

export function createPropKit({ atmosphere, wind, textures }) {
  const u = atmosphere.uniforms;
  const metal = (hex, rough = 0.6, metalness = 0.5) => new THREE.MeshStandardNodeMaterial({ color: hex, roughness: rough, metalness });

  // palms
  const palmMats = palmMaterials(atmosphere, wind);
  const palms = [1, 2, 3].map((s) => palmGeometry(s * 31));

  // trees from the kit: three variants per species, three tiers
  const maps = { conifer: leafTexture('conifer', 4), broadleaf: leafTexture('broadleaf', 5) };
  const speciesNames = ['pine', 'spruce', 'oak', 'birch'];
  const treeProto = {};
  const treeMats = {};
  for (const name of speciesNames) {
    const spec = { ...SPECIES[name] };
    if (name === 'oak') Object.assign(spec, { leaf: 0x4a5a28, leafDry: 0x7c7a3c, height: [8, 13] });   // coast live oak
    treeMats[name] = [barkMaterial(spec), leafMaterial(spec, maps[spec.kind], atmosphere, wind), leafMaterial(spec, maps[spec.kind], atmosphere, wind, true)];
    for (let v = 0; v < 3; v++) for (let tier = 0; tier < 3; tier++) {
      const seed = 101 + v * 17 + name.length;
      treeProto[`${name}:${v}:${tier}`] = { spec, ...(tier === 2 ? solid(spec, seed) : grow(spec, seed, tier === 1 ? 0.45 : 1)) };
    }
  }

  // LED video screens on downtown walls
  const screenKit = getScreenKit(atmosphere);

  // utility poles and their wires
  const poleGeom = poleGeometry();
  const poleMat = new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.05 });
  const wireMat = new THREE.LineBasicNodeMaterial({ color: 0x0b0b0c });

  // lamps
  const lampGeom = lampGeometry();
  const lampMat = metal(0x2c2e30, 0.5, 0.7);
  lampMat.emissiveNode = vec3(1.0, 0.72, 0.42).mul(attribute('aGlow', 'float')).mul(u.lamps).mul(14);

  // signals
  const sigGeom = signalGeometry();
  const sigMat = metal(0x2a2c22, 0.55, 0.4);
  const bulb = attribute('aBulb', 'float');
  const axis = attribute('aAxis', 'float');
  const state = mix(signals.ns, signals.ew, axis);
  const on = step(0.5, bulb).mul(step(bulb, 1.5)).mul(state.x).mul(vec3(1, 0.08, 0.04))
    .add(step(1.5, bulb).mul(step(bulb, 2.5)).mul(state.y).mul(vec3(1, 0.55, 0.05)))
    .add(step(2.5, bulb).mul(state.z).mul(vec3(0.1, 1, 0.45)));
  sigMat.colorNode = mix(vec3(0.05, 0.05, 0.04), vec3(0.04), step(0.5, bulb));
  sigMat.emissiveNode = on.mul(9);

  // hip roofs: clay tiles in rows
  const roofMat = new THREE.MeshStandardNodeMaterial({ roughness: 0.75 });
  const roofTint = attribute('aTint', 'vec3');
  roofMat.colorNode = roofTint.mul(step(fract(positionWorld.y.div(0.28)), 0.82).mul(0.25).add(0.75))
    .mul(hash(positionWorld.x.mul(3.3).floor().add(positionWorld.y.div(0.28).floor().mul(71))).mul(0.2).add(0.9));
  const roofGeom = hipRoof();

  // pools: white coping, turquoise water with moving caustics
  const poolMat = new THREE.MeshStandardNodeMaterial({ roughness: 0.1 });
  const pp = positionGeometry;
  const coping = max(step(0.42, abs(pp.x)), step(0.42, abs(pp.z)));
  const caustic = sin(positionWorld.x.mul(3.1).add(time.mul(1.3)).add(sin(positionWorld.z.mul(2.3).add(time)).mul(2))).mul(0.5).add(0.5);
  poolMat.colorNode = mix(vec3(0.02, 0.32, 0.38).mul(caustic.mul(0.4).add(0.8)), vec3(0.62, 0.6, 0.55), coping);
  poolMat.roughnessNode = mix(float(0.05), float(0.8), coping);
  poolMat.emissiveNode = vec3(0.0, 0.25, 0.32).mul(float(1).sub(coping)).mul(u.lamps.mul(1.5).add(0.05));
  const poolGeom = new THREE.BoxGeometry(1, 0.3, 1).translate(0, -0.1, 0);

  // rooftop plant: AC units, water tanks, masts with a red light
  const boxGeom = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  const tankGeom = new THREE.CylinderGeometry(0.5, 0.5, 1, 12).translate(0, 0.5, 0);
  const acMat = new THREE.MeshStandardNodeMaterial({ roughness: 0.5, metalness: 0.6 });
  acMat.colorNode = vec3(0.42, 0.43, 0.44).mul(step(fract(positionGeometry.y.mul(8)), 0.85).mul(0.15).add(0.85));
  // water tanks as on Seoul roofs: stainless, or blue / green fibreglass, with a darker band at each seam
  const tankMat = new THREE.MeshStandardNodeMaterial({ roughness: 0.45 });
  const tankHue = hash(positionWorld.x.floor().mul(7.1).add(positionWorld.z.floor().mul(3.3)));
  tankMat.colorNode = mix(mix(vec3(0.6, 0.62, 0.64), vec3(0.12, 0.3, 0.55), step(0.45, tankHue)), vec3(0.18, 0.42, 0.3), step(0.8, tankHue))
    .mul(step(0.08, fract(positionGeometry.y.mul(3))).mul(0.2).add(0.8));
  tankMat.metalnessNode = mix(float(0.7), float(0.05), step(0.45, tankHue));
  // a church's neon cross: white by day, red neon at night (from the sign kit's lamp uniform)
  const crossGeom = mergeGeometries([
    new THREE.BoxGeometry(0.22, 1, 0.22).translate(0, 0.5, 0),
    new THREE.BoxGeometry(0.62, 0.2, 0.22).translate(0, 0.72, 0),
  ]);
  const crossMat = new THREE.MeshStandardNodeMaterial({ roughness: 0.4 });
  crossMat.colorNode = mix(vec3(0.85), vec3(0.9, 0.08, 0.05), u.lamps);
  crossMat.emissiveNode = vec3(1, 0.06, 0.04).mul(u.lamps.mul(9).add(0.02));
  // rooftop room (옥탑방): a plastered hut with a green door and a small window
  const shedMat = new THREE.MeshStandardNodeMaterial({ roughness: 0.85 });
  const shedU = mix(positionGeometry.x, positionGeometry.z, step(0.5, abs(normalGeometry.x))).add(0.5);
  const shedDoor = step(0.15, shedU).mul(step(shedU, 0.38)).mul(step(positionGeometry.y, 0.8)).mul(step(0.5, abs(normalGeometry.z)));
  const shedWin = step(0.55, shedU).mul(step(shedU, 0.85)).mul(step(0.45, positionGeometry.y)).mul(step(positionGeometry.y, 0.75)).mul(float(1).sub(step(0.5, normalGeometry.y)));
  shedMat.colorNode = mix(mix(mix(vec3(0.72, 0.7, 0.64), vec3(0.14, 0.34, 0.24), step(0.5, normalGeometry.y)), vec3(0.1, 0.32, 0.22), shedDoor), vec3(0.06, 0.07, 0.08), shedWin);
  shedMat.emissiveNode = vec3(1.0, 0.8, 0.55).mul(shedWin).mul(u.lamps.mul(1.2));
  // storage tanks at the docks: white steel with weld bands and a rust stain at the foot
  const siloGeom = new THREE.CylinderGeometry(0.5, 0.5, 1, 28).translate(0, 0.5, 0);
  const siloMat = new THREE.MeshStandardNodeMaterial({ roughness: 0.55, metalness: 0.3 });
  siloMat.colorNode = vec3(0.82, 0.82, 0.8).mul(step(fract(positionGeometry.y.mul(7)), 0.94).mul(0.12).add(0.88)).mul(mix(vec3(0.75, 0.6, 0.48), vec3(1), step(0.06, positionGeometry.y)));
  const mastMat = new THREE.MeshStandardNodeMaterial({ roughness: 0.6 });
  mastMat.colorNode = mix(vec3(0.6, 0.05, 0.03), vec3(0.75), step(0.5, fract(positionGeometry.y.mul(6))));
  mastMat.emissiveNode = vec3(1, 0.05, 0.02).mul(step(0.96, positionGeometry.y)).mul(step(0.5, fract(time.mul(0.7)))).mul(u.lamps.mul(30).add(2));

  // rocks
  const rockGeoms = [5, 9, 14].map(rockGeometry);
  const rockMat = new THREE.MeshStandardNodeMaterial({ roughness: 0.92 });
  const nt = texture(textures.noise);
  rockMat.colorNode = vec3(0.3, 0.27, 0.23).mul(nt.sample(positionWorld.xz.div(3).add(positionWorld.y.div(5))).r.mul(0.6).add(0.6))
    .mul(mix(float(1.15), float(0.8), smoothstep(-0.2, 0.6, normalGeometry.y.negate())));

  const signKit = createSignKit({ atmosphere });

  // clutter
  const clutterGeoms = clutterGeometries();
  const clutterMats = [metal(0xa32a1c, 0.5, 0.3), metal(0x23402a, 0.6, 0.3), metal(0x23466e, 0.4, 0.4)];

  /** Build every prop mesh for one chunk. `tier` 0 near, 1 mid, 2 far. Returns a Group. */
  function build(c, tier) {
    const group = new THREE.Group();
    const add = (mesh) => { if (mesh) group.add(mesh); };
    const near = tier === 0;

    // palms
    const palmList = c.palms;
    const nPalm = palmList.length / 5;
    if (nPalm) {
      // far chunks draw every palm with one variant: two draws instead of six, and no shadow
      const nb = tier === 2 ? 1 : 3;
      const buckets = Array.from({ length: nb }, () => []);
      for (let i = 0; i < nPalm; i++) buckets[i % nb].push(i);
      buckets.forEach((list, v) => {
        if (!list.length) return;
        const fill = (k) => { const o = list[k] * 5; place(palmList[o], palmList[o + 1] - 0.1, palmList[o + 2], palmList[o + 4], palmList[o + 3]); };
        add(instanced(palms[v].trunk, palmMats.trunk, list.length, fill, { cast: tier < 2, name: 'palm-trunks' }));
        add(instanced(palms[v].crown, palmMats.crown, list.length, fill, { cast: near, name: 'palm-crowns' }));
      });
    }

    // trees
    const t = c.trees;
    const nTree = t.length / 6;
    if (nTree) {
      const buckets = new Map();
      for (let i = 0; i < nTree; i++) {
        const key = `${speciesNames[t[i * 6 + 3]]}:${t[i * 6 + 5]}:${tier}`;
        if (!buckets.has(key)) buckets.set(key, []);
        buckets.get(key).push(i);
      }
      const rng = new Rng(nTree * 7 + 1);
      for (const [key, list] of buckets) {
        const proto = treeProto[key];
        const [name] = key.split(':');
        const [bark, cards, solidMat] = treeMats[name];
        const mats = list.map((i) => {
          const o = i * 6;
          const h = (proto.spec.height[0] + (proto.spec.height[1] - proto.spec.height[0]) * rng.next()) * t[o + 4];
          return new THREE.Matrix4().compose(p3.set(t[o], t[o + 1] - 0.15, t[o + 2]), q.identity(), s3.set(h * (0.85 + rng.next() * 0.3), h, h * (0.85 + rng.next() * 0.3)));
        });
        const fill = (k) => m4.copy(mats[k]);
        if (tier < 2) add(instanced(proto.trunk, bark, list.length, fill, { cast: near, name: 'tree-trunks' }));
        add(instanced(proto.leaves, tier === 2 ? solidMat : cards, list.length, fill, { cast: tier < 2, name: 'tree-crowns' }));
      }
    }

    // rocks
    const r = c.rocks, nRock = r.length / 5;
    if (nRock) for (let v = 0; v < 3; v++) {
      const list = [];
      for (let i = v; i < nRock; i += 3) list.push(i);
      add(instanced(rockGeoms[v], rockMat, list.length, (k) => { const o = list[k] * 5; place(r[o], r[o + 1] - r[o + 3] * 0.25, r[o + 2], r[o + 4], r[o + 3]); }, { cast: tier < 2, name: 'rocks' }));
    }

    // roofs
    const rf = c.roofs, nRoof = rf.length / 9;
    if (nRoof) {
      const mesh = instanced(roofGeom.clone(), roofMat, nRoof, (i) => {
        const o = i * 9;
        const w = rf[o + 3], d = rf[o + 4];
        const turn = d > w;
        place(rf[o], rf[o + 1], rf[o + 2], turn ? Math.PI / 2 : 0, (turn ? d : w) + 1.0, rf[o + 5], (turn ? w : d) + 1.0);
      }, { name: 'roofs' });
      const tint = new Float32Array(nRoof * 3);
      for (let i = 0; i < nRoof; i++) tint.set(rf.subarray(i * 9 + 6, i * 9 + 9), i * 3);
      mesh.geometry.setAttribute('aTint', new THREE.InstancedBufferAttribute(tint, 3));
      add(mesh);
    }

    // pools
    const pl = c.pools, nPool = tier < 2 ? pl.length / 5 : 0;
    add(instanced(poolGeom, poolMat, nPool, (i) => { const o = i * 5; m4.compose(p3.set(pl[o], pl[o + 1], pl[o + 2]), q.identity(), s3.set(pl[o + 3], 1, pl[o + 4])); }, { cast: false, name: 'pools' }));

    // rooftop plant
    const pr = c.props, nProp = tier < 2 ? pr.length / 7 : 0;
    if (nProp) for (const [kind, geom, mat] of [[0, boxGeom, acMat], [1, tankGeom, tankMat], [2, boxGeom, mastMat], [3, siloGeom, siloMat], [4, crossGeom, crossMat], [5, boxGeom, shedMat]]) {
      const list = [];
      for (let i = 0; i < nProp; i++) if (pr[i * 7] === kind) list.push(i);
      add(instanced(geom, mat, list.length, (k) => { const o = list[k] * 7; m4.compose(p3.set(pr[o + 1], pr[o + 2], pr[o + 3]), q.identity(), s3.set(pr[o + 4], pr[o + 5], pr[o + 6])); }, { cast: tier < 2, name: 'rooftop' }));
    }

    // lamps and signals (thin things: only near chunks cast shadows)
    const l = c.lamps, nLamp = tier < 2 ? l.length / 4 : 0;
    add(instanced(lampGeom, lampMat, nLamp, (i) => place(l[i * 4], l[i * 4 + 1], l[i * 4 + 2], l[i * 4 + 3], 1), { cast: near, name: 'lamps' }));
    const sg = c.signals, nSig = tier < 2 ? sg.length / 5 : 0;
    if (nSig) {
      const geom = sigGeom.clone();
      const mesh = instanced(geom, sigMat, nSig, (i) => place(sg[i * 5], sg[i * 5 + 1], sg[i * 5 + 2], sg[i * 5 + 3], 1), { cast: near, name: 'signals' });
      const ax = new Float32Array(nSig);
      for (let i = 0; i < nSig; i++) ax[i] = sg[i * 5 + 4];
      geom.setAttribute('aAxis', new THREE.InstancedBufferAttribute(ax, 1));
      add(mesh);
    }

    // utility poles (near and mid) and their wires (near only: thin lines shimmer far off)
    const po = c.poles, nPole = po && tier < 2 ? po.length / 5 : 0;
    add(instanced(poleGeom, poleMat, nPole, (i) => place(po[i * 5], po[i * 5 + 1], po[i * 5 + 2], po[i * 5 + 3], 1), { cast: near, name: 'poles' }));
    if (c.wires?.length && tier === 0) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(c.wires, 3));
      geo.computeBoundingSphere();
      const wires = new THREE.LineSegments(geo, wireMat);
      wires.name = 'wires';
      add(wires);
    }

    // LED video screens (near and mid)
    if (c.screens?.length && tier < 2) for (const m of screenKit.build(c.screens)) add(m);

    // Hangul shop signs (near and mid)
    if (c.signs && c.signs.length && tier < 2) for (const m of signKit.build(c.signs)) add(m);

    // sidewalk clutter (near only)
    const cl = c.clutter, nCl = cl.length / 5;
    if (nCl && tier < 2) for (let kind = 0; kind < 3; kind++) {
      const list = [];
      for (let i = 0; i < nCl; i++) if (cl[i * 5] === kind) list.push(i);
      add(instanced(clutterGeoms[kind], clutterMats[kind], list.length, (k) => { const o = list[k] * 5; place(cl[o + 1], cl[o + 2], cl[o + 3], cl[o + 4], 1); }, { cast: near, name: 'clutter' }));
    }
    return group;
  }

  return { build };
}
