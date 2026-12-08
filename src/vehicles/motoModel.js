// Motorbikes for Seoul's traffic: the 125 cc delivery scooter with its top box (배달 오토바이) and a commuter
// motorcycle, both modelled in Blender (tools/blender/moto.py -> public/models/moto.glb), each with a rider in a
// helmet. A bike is one opaque geometry tagged with part ids (one material per paint / box colour pair), the
// steering head (fork, bars, lamp) as its own mesh so it can turn, and two wheels that spin on their axles.
// The rider is the game's own person (characters/human.js) posed on the seat, hands on the bars.
import * as THREE from 'three/webgpu';
import { attribute, vec3, float, step } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { skyReflection } from './carModel.js';
import { createHuman } from '../characters/human.js';
import { lin } from '../lib/core.js';

const P = { PAINT: 0, BOX: 1, SEAT: 2, TRIM: 3, METAL: 4, CHROME: 5, TYRE: 6, RIM: 7, HEAD: 8, TAIL: 9, AMBER: 10, PLATE: 11 };
const PART_OF = {
  paint: P.PAINT, box: P.BOX, seat: P.SEAT, trim_black: P.TRIM, metal: P.METAL, chrome: P.CHROME, tyre: P.TYRE, rim: P.RIM,
  lamp_white: P.HEAD, lamp_red: P.TAIL, lamp_amber: P.AMBER, plate: P.PLATE,
};

/** Physics and layout per model (body origin on the ground, +z forward), in the shape traffic expects. */
export const MOTO_SPECS = {
  scooter: { name: 'Delivery scooter', half: [0.36, 0.62, 1.0], cy: 0.62, radius: 0.27, wheelZ: 0.67, wheelZr: -0.66, mass: 240,
    seat: 0.87, hipZ: -0.12, head: [0, 0.95, 0.58], bars: 1.06, feet: 'board' },
  bike: { name: 'Commuter bike', half: [0.38, 0.62, 1.02], cy: 0.62, radius: 0.3, wheelZ: 0.66, wheelZr: -0.64, mass: 260,
    seat: 0.97, hipZ: -0.2, head: [0, 0.98, 0.52], bars: 1.08, feet: 'pegs' },
};
export const MOTO_MODELS = Object.keys(MOTO_SPECS);

// body colours (white and silver lead, as on Seoul's delivery fleets) and delivery-box colours (unbranded)
const PAINTS = { scooter: [0xe9e9e4, 0xe9e9e4, 0xb9bcc0, 0x1c1d20, 0xb3261e, 0x23406e, 0xe2d6b8], bike: [0x16171a, 0xa8221c, 0xb9bcc0, 0x1f4f8a, 0x2c2d30] };
const BOXES = [0x2fb5a6, 0x2fb5a6, 0xd23a2e, 0xf2f2ee, 0x1b1c1f, 0xf0b81c, 0x3a78c8];
const HELMETS = [0xf2f2ee, 0x16171a, 0xb3261e, 0xf0b81c, 0x9aa0a6, 0x2fb5a6, 0x23406e];

let ASSET = null;

/** Load public/models/moto.glb once. Resolves false if it is missing (then traffic runs without bikes). */
export async function loadMotoModels(url = './models/moto.glb') {
  try {
    const gltf = await new GLTFLoader().loadAsync(url);
    gltf.scene.updateMatrixWorld(true);
    const out = Object.fromEntries(MOTO_MODELS.map((m) => [m, { body: [], steer: [], wheel_f: [], wheel_r: [], at: {} }]));
    gltf.scene.traverse((o) => {
      if (!o.isMesh) return;
      let top = o;
      while (top.parent && top.parent !== gltf.scene) top = top.parent;
      const [model, part] = top.name.split('__');
      if (!out[model] || !(part in out[model])) return;
      const g = o.geometry.clone();
      for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
      if (!g.index) g.setIndex([...Array(g.attributes.position.count).keys()]);
      const local = part !== 'body';
      g.applyMatrix4(local ? new THREE.Matrix4().copy(top.matrixWorld).invert().multiply(o.matrixWorld) : o.matrixWorld);
      if (local) out[model].at[part] = new THREE.Vector3().setFromMatrixPosition(top.matrixWorld);
      const id = PART_OF[o.material?.name] ?? P.TRIM;
      g.setAttribute('aPart', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count).fill(id), 1));
      out[model][part].push(g);
    });
    for (const m of MOTO_MODELS) {
      for (const k of ['body', 'steer', 'wheel_f', 'wheel_r']) {
        if (!out[m][k].length) throw new Error(`moto.glb lacks ${m}__${k}`);
        out[m][k] = mergeGeometries(out[m][k]);
        out[m][k].computeBoundingSphere();
      }
    }
    ASSET = out;
    return true;
  } catch (e) {
    console.warn('moto glb not loaded, no bikes in traffic:', e);
    return false;
  }
}
/** Starts loading at import (no boot step waits on it); traffic adds bikes once it resolves. */
export const motoModelsReady = typeof document !== 'undefined' ? loadMotoModels() : Promise.resolve(false);
export const motosReady = () => !!ASSET;

const matCache = new Map();
function motoMaterial(paint, box, atmosphere) {
  const key = `${paint}:${box}`;
  if (matCache.has(key)) return matCache.get(key);
  const u = atmosphere.uniforms;
  const part = attribute('aPart', 'float');
  const is = (k) => step(k - 0.5, part).mul(step(part, k + 0.5));
  const m = new THREE.MeshStandardNodeMaterial();
  m.colorNode = vec3(...lin(paint)).mul(is(P.PAINT))
    .add(vec3(...lin(box)).mul(is(P.BOX)))
    .add(vec3(0.012).mul(is(P.SEAT)))
    .add(vec3(0.01).mul(is(P.TRIM)))
    .add(vec3(0.16, 0.165, 0.17).mul(is(P.METAL)))
    .add(vec3(0.62).mul(is(P.CHROME)))
    .add(vec3(0.01).mul(is(P.TYRE)))
    .add(vec3(0.03).mul(is(P.RIM)))
    .add(vec3(0.85, 0.86, 0.88).mul(is(P.HEAD)))
    .add(vec3(0.42, 0.02, 0.02).mul(is(P.TAIL)))
    .add(vec3(0.8, 0.38, 0.04).mul(is(P.AMBER)))
    .add(vec3(0.86).mul(is(P.PLATE)));
  const gloss = is(P.PAINT).add(is(P.BOX).mul(0.4));
  m.roughnessNode = float(0.28).mul(is(P.PAINT)).add(float(0.5).mul(is(P.BOX))).add(float(0.75).mul(is(P.SEAT).add(is(P.TRIM))))
    .add(float(0.4).mul(is(P.METAL).add(is(P.RIM)))).add(float(0.15).mul(is(P.CHROME))).add(float(0.9).mul(is(P.TYRE)))
    .add(float(0.25).mul(is(P.HEAD).add(is(P.TAIL)).add(is(P.AMBER)))).add(float(0.5).mul(is(P.PLATE)));
  m.metalnessNode = float(0.25).mul(is(P.PAINT)).add(float(0.8).mul(is(P.METAL))).add(float(1).mul(is(P.CHROME))).add(float(0.6).mul(is(P.RIM)));
  const { refl, fres } = skyReflection(u);
  m.emissiveNode = vec3(1, 0.95, 0.85).mul(is(P.HEAD)).mul(u.lamps.mul(7).add(0.3))
    .add(vec3(1, 0.015, 0.01).mul(is(P.TAIL)).mul(u.lamps.mul(1.1).add(0.2)))
    .add(vec3(1, 0.45, 0.05).mul(is(P.AMBER)).mul(u.lamps.mul(0.5).add(0.06)))
    .add(refl.mul(gloss.mul(fres.mul(0.6).add(0.05)).add(is(P.CHROME).mul(fres.mul(0.4).add(0.25)))).mul(float(1).sub(u.lamps.mul(0.75))).mul(0.8));
  matCache.set(key, m);
  return m;
}

// a full-face helmet: a shell in the rider's colour with a dark visor across the front
const helmetGeo = (() => {
  const g = new THREE.SphereGeometry(0.152, 18, 12);
  g.scale(1, 1.02, 1.12);
  const pos = g.attributes.position, col = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i), z = pos.getZ(i);
    col[i] = z > 0.06 && y > -0.07 && y < 0.06 ? 1 : 0;     // visor band
  }
  g.setAttribute('aVisor', new THREE.BufferAttribute(col, 1));
  g.translate(0, 0.1, 0.01);
  return g;
})();
const helmetMats = new Map();
function helmetMaterial(hex, atmosphere) {
  if (helmetMats.has(hex)) return helmetMats.get(hex);
  const visor = attribute('aVisor', 'float');
  const m = new THREE.MeshStandardNodeMaterial();
  m.colorNode = vec3(...lin(hex)).mul(float(1).sub(visor)).add(vec3(0.015, 0.017, 0.02).mul(visor));
  m.roughnessNode = float(0.25).sub(visor.mul(0.2));
  m.metalnessNode = visor.mul(0.5);
  const { refl, fres } = skyReflection(atmosphere.uniforms);
  m.emissiveNode = refl.mul(fres.mul(0.6).add(visor.mul(0.25)).add(0.04)).mul(float(1).sub(atmosphere.uniforms.lamps.mul(0.75)));
  helmetMats.set(hex, m);
  return m;
}

/** Sit a person on the bike: hips on the seat, hands on the bars, feet on the board or the pegs. */
export function poseRider(human, spec, settle = true) {
  const b = human.bones;
  if (settle) {
    human.animate(0, { sit: 1 });
    human.animate(1, { sit: 1 });    // settle the seated blend fully
  }
  const board = spec.feet === 'board';
  for (const s of ['L', 'R']) {
    b[`thigh${s}`].rotation.set(board ? -1.25 : -1.05, 0, s === 'L' ? 0.12 : -0.12);
    b[`shin${s}`].rotation.set(board ? 1.05 : 1.45, 0, 0);
    b[`foot${s}`].rotation.set(board ? 0.2 : -0.1, 0, 0);
    b[`arm${s}`].rotation.set(board ? -0.55 : -0.62, 0, s === 'L' ? 0.2 : -0.2);
    b[`fore${s}`].rotation.set(board ? -0.55 : -0.5, 0, 0);
  }
  b.spine.rotation.x = board ? 0.12 : 0.3;
  b.head.rotation.x = board ? -0.08 : -0.18;
  b.hips.position.y = 0.55;
}

/**
 * A bike with its rider: { group, wheels[2], body, steer, spec, model, setLod(l), setLean(r) }. `rng` (core Rng)
 * picks the paint, box and rider. Null until the glb has loaded.
 */
export function createMotoVisual(model, rng, atmosphere, { rider = true } = {}) {
  if (!ASSET) return null;
  const spec = MOTO_SPECS[model], A = ASSET[model];
  const paint = rng.pick(PAINTS[model]);
  const delivery = model === 'scooter' && rng.next() < 0.8;
  const material = motoMaterial(paint, rng.pick(BOXES), atmosphere);
  const group = new THREE.Group();
  group.name = `moto-${model}`;
  group.rotation.order = 'YXZ';
  const lean = new THREE.Group();      // rolls about the contact line
  group.add(lean);
  let body = A.body;
  if (!delivery) {
    // a private scooter: no top box (drop the box and rack: everything above the seat behind the rider)
    body = stripBox(A.body);
  }
  const bodyMesh = new THREE.Mesh(body, material);
  bodyMesh.castShadow = true;
  bodyMesh.receiveShadow = true;
  bodyMesh.name = 'moto-body';
  lean.add(bodyMesh);
  const steer = new THREE.Group();
  steer.position.copy(A.at.steer);
  const steerMesh = new THREE.Mesh(A.steer, material);
  steerMesh.castShadow = true;
  steer.add(steerMesh);
  lean.add(steer);
  const wheels = ['wheel_f', 'wheel_r'].map((k) => {
    const pivot = new THREE.Group();
    pivot.position.copy(A.at[k]);
    const spin = new THREE.Group();
    const mesh = new THREE.Mesh(A[k], material);
    mesh.castShadow = true;
    mesh.name = 'moto-wheel';
    spin.add(mesh);
    pivot.add(spin);
    lean.add(pivot);
    return { pivot, spin, mesh, x: 0, z: A.at[k].z };
  });
  let person = null, helmet = null;
  if (rider) {
    person = createHuman(rng.int(1, 1e6), { district: delivery ? null : 'midtown' });
    poseRider(person, spec);
    person.mesh.position.set(0, spec.seat - 0.47, spec.hipZ);
    helmet = new THREE.Mesh(helmetGeo, helmetMaterial(rng.pick(HELMETS), atmosphere));
    helmet.castShadow = true;
    person.bones.head.add(helmet);
    lean.add(person.mesh);
  }
  // where a rider sits (the player, on a bike they ride), in the leaning frame
  const seat = new THREE.Object3D();
  seat.position.set(0, spec.seat - 0.47, spec.hipZ);
  lean.add(seat);
  let worn = null;
  let lod = 0;
  return {
    group, wheels, body: bodyMesh, material, spec, model, steer, rider: person, lean, seat,
    eye: { x: 0, y: spec.seat + 0.66, z: spec.hipZ + 0.12 },
    /** Pose someone else's person on the seat after their own animation ran this frame. */
    pose(human) { poseRider(human, spec, false); },
    /** The player puts on a helmet as they get on, and takes it off again. */
    mount(human) {
      worn = new THREE.Mesh(helmetGeo, helmetMaterial(rng.pick(HELMETS), atmosphere));
      worn.castShadow = true;
      human.bones.head.add(worn);
    },
    dismount() { worn?.removeFromParent(); worn = null; },
    setLod(l) {
      if (l === lod) return;
      lod = l;
      const near = l === 0;
      bodyMesh.castShadow = near;
      steerMesh.castShadow = near;
      for (const w of wheels) w.mesh.castShadow = near;
      if (person) person.mesh.castShadow = near;
      if (helmet) helmet.castShadow = near;
    },
    /** roll (radians, + leans to the bike's left) and the bars' turn */
    setLean(roll, steerAngle = 0) { lean.rotation.z = -roll; steer.rotation.y = steerAngle; },
  };
}

const stripped = new Map();
/** The scooter without its delivery box and rack (the box part and the black rack above the seat at the back). */
function stripBox(geo) {
  if (stripped.has(geo)) return stripped.get(geo);
  const src = geo.index ? geo : geo;
  const part = src.attributes.aPart, pos = src.attributes.position, idx = src.index.array;
  const keep = [];
  for (let t = 0; t < idx.length; t += 3) {
    let drop = false;
    for (let k = 0; k < 3; k++) {
      const v = idx[t + k], p = part.getX(v), y = pos.getY(v), z = pos.getZ(v);
      if (p === P.BOX || (y > 0.86 && z < -0.5 && (p === P.TRIM || p === P.CHROME))) drop = true;
    }
    if (!drop) keep.push(idx[t], idx[t + 1], idx[t + 2]);
  }
  const g = src.clone();
  g.setIndex(keep);
  g.computeBoundingSphere();
  stripped.set(geo, g);
  return g;
}
