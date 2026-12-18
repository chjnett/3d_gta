// PLAYER_M01: the textured Blender hero (25-year-old man, charcoal bomber, ivory tee, dark jeans, cream sneakers).
// Built in ../PLAYER_M01/v03 (Blender 5.3, 52 bones, ~19.9k triangles, own face texture set and alpha hair cards).
//
// The game keeps posing its own 20-bone skeleton (walk/run cycles, driving, aiming, the gun in the right hand):
// every frame the M01 skeleton is set to follow it. Each mapped M01 bone takes the game bone's rotation away
// from its bind pose, on top of its own rest pose turned so the limbs point the way the game's limbs do at bind
// (M01 is modelled in an A-pose, the game's skeleton has the arms hanging). Fingers and toes keep their rest pose.
import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';

let ASSET = null;

/** Load PLAYER_M01 (once, before the player is made). Returns null if it fails; the older hero is used then. */
export async function loadM01(url) {
  try {
    ASSET = await new GLTFLoader().loadAsync(url);
  } catch (e) {
    console.warn('PLAYER_M01 not loaded, using the older hero', e);
    ASSET = null;
  }
  return ASSET;
}

export const hasM01 = () => !!ASSET;

// game bone -> M01 bone (three.js drops the '.' from Blender names: upper_arm.L -> upper_armL)
const MAP = {
  hips: 'hips', spine: 'spine', chest: 'chest', neck: 'neck', head: 'head',
  shoulderL: 'clavicleL', armL: 'upper_armL', foreL: 'forearmL', handL: 'handL',
  shoulderR: 'clavicleR', armR: 'upper_armR', foreR: 'forearmR', handR: 'handR',
  thighL: 'thighL', shinL: 'shinL', footL: 'footL', thighR: 'thighR', shinR: 'shinR', footR: 'footR',
};
// limbs whose rest direction is turned to the game's bind direction: [M01 child bone, game bone, game child]
const ALIGN = {
  upper_armL: ['forearmL', 'armL', 'foreL'], forearmL: ['handL', 'foreL', 'handL'],
  upper_armR: ['forearmR', 'armR', 'foreR'], forearmR: ['handR', 'foreR', 'handR'],
  thighL: ['shinL', 'thighL', 'shinL'], shinL: ['footL', 'shinL', 'footL'],
  thighR: ['shinR', 'thighR', 'shinR'], shinR: ['footR', 'shinR', 'footR'],
};

/**
 * Attach PLAYER_M01 to a game character. `holder` is the object the game moves (the hero's mesh), `bones` the
 * game skeleton under it, `J` its bind joint positions. Returns { root, update() } — call update() after the
 * game has posed its bones each frame.
 */
export function attachM01(holder, bones, J) {
  const root = cloneSkinned(ASSET.scene);
  root.name = 'PLAYER_M01';
  const skinned = [];
  root.traverse((o) => {
    if (!o.isSkinnedMesh) return;
    o.castShadow = true;
    o.receiveShadow = true;
    o.frustumCulled = false;   // bounds follow the bind pose; the hero is always near the camera anyway
    skinned.push(o);
  });
  holder.add(root);
  holder.updateMatrixWorld(true);

  const skeleton = skinned[0].skeleton;
  const byName = Object.fromEntries(skeleton.bones.map((b) => [b.name, b]));
  const order = skeleton.bones.slice();   // glTF joint order lists parents before children

  // rest pose in the holder's space
  const inv = new THREE.Matrix4().copy(holder.matrixWorld).invert();
  const rest = new Map();
  for (const b of order) {
    const m = new THREE.Matrix4().multiplyMatrices(inv, b.matrixWorld);
    const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
    m.decompose(p, q, s);
    rest.set(b, { p, q, local: b.quaternion.clone(), localP: b.position.clone() });
  }
  // turn each limb's rest orientation so it points like the game's bind pose
  const align = new Map();
  for (const [name, [child, g, gc]] of Object.entries(ALIGN)) {
    const b = byName[name], c = byName[child];
    if (!b || !c) continue;
    const from = rest.get(c).p.clone().sub(rest.get(b).p).normalize();
    const to = new THREE.Vector3(...J[gc]).sub(new THREE.Vector3(...J[g])).normalize();
    align.set(b, new THREE.Quaternion().setFromUnitVectors(from, to));
  }
  // carry the alignment down the chain: a hand or foot keeps its rest orientation relative to the limb above
  const inherit = { handL: 'forearmL', handR: 'forearmR', footL: 'shinL', footR: 'shinR' };

  const gameOf = new Map();
  for (const [g, m] of Object.entries(MAP)) if (byName[m] && bones[g]) gameOf.set(byName[m], bones[g]);
  const hips = byName.hips, gHips = bones.hips;
  const hipScale = hips ? rest.get(hips).p.y / J.hips[1] : 1;
  const hipsBind = new THREE.Vector3(...J.hips);

  const world = new Map();
  const tq = new THREE.Quaternion(), gq = new THREE.Quaternion(), pq = new THREE.Quaternion();
  const tmp = new THREE.Matrix4(), gp = new THREE.Vector3(), gs = new THREE.Vector3(), v = new THREE.Vector3();
  const holderInv = new THREE.Matrix4();

  function update() {
    holder.updateMatrixWorld(true);
    holderInv.copy(holder.matrixWorld).invert();
    world.clear();
    for (const b of order) {
      const parentQ = b.parent && world.get(b.parent);
      const r = rest.get(b);
      const g = gameOf.get(b);
      if (g) {
        // the game bone's rotation in the holder's space (its bind rotation is the identity)
        tmp.multiplyMatrices(holderInv, g.matrixWorld).decompose(gp, gq, gs);
        const a = align.get(b) ?? (inherit[b.name] && align.get(byName[inherit[b.name]]));
        tq.copy(gq);
        if (a) tq.multiply(a);
        tq.multiply(r.q);
        // local = parentWorld^-1 * target
        if (parentQ) b.quaternion.copy(pq.copy(parentQ).invert().multiply(tq));
        else b.quaternion.copy(tq);
        world.set(b, tq.clone());
      } else {
        b.quaternion.copy(r.local);
        world.set(b, parentQ ? parentQ.clone().multiply(r.local) : r.q.clone());
      }
    }
    // hips: follow the game's bob, crouch and seat height (scaled to M01's longer legs)
    if (hips && gHips) {
      v.copy(gHips.position).sub(hipsBind).multiplyScalar(hipScale);       // holder space
      const pw = world.get(hips.parent) ?? rest.get(hips.parent)?.q;
      if (pw) v.applyQuaternion(pq.copy(pw).invert());                     // into the hips' parent space
      hips.position.copy(rest.get(hips).localP).add(v);
    }
  }
  update();
  return { root, update };
}
