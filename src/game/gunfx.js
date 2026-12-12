// Gunfire pieces shared by the player and the police: a pistol mesh for the hand, the aiming pose on the
// procedural rig, pooled tracers, muzzle flashes and impact puffs, and a ray test against a standing person.
// The pooled meshes are never hidden, only parked far below the world, so their pipelines compile at load
// and the first shot does not stall.
import * as THREE from 'three/webgpu';

export function hasLineOfSight(physics,from,to,ignore=[]){
  const x=to.x-from.x,y=to.y-from.y,z=to.z-from.z,d=Math.hypot(x,y,z);
  if(d<.05)return true;
  const hit=physics.castRay(from,{x:x/d,y:y/d,z:z/d},d,ignore);
  return !hit||hit.toi>=d-.03;
}

const PARK = -5000;

export function createGunFx(scene) {
  const group = new THREE.Group();
  group.name = 'gunfx';
  scene.add(group);
  const glow = (color, opacity = 1) => new THREE.MeshBasicNodeMaterial({ color, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });
  const tracerMat = glow(new THREE.Color(1.0, 0.82, 0.45).multiplyScalar(6), 0.9);
  const copMat = glow(new THREE.Color(1.0, 0.55, 0.35).multiplyScalar(6), 0.9);
  const flashMat = glow(new THREE.Color(1.0, 0.7, 0.3).multiplyScalar(14));
  const puffMat = new THREE.MeshBasicNodeMaterial({ color: 0x9a948a, transparent: true, opacity: 0.55, depthWrite: false });
  const bloodMat = new THREE.MeshBasicNodeMaterial({ color: 0x6a0a0a, transparent: true, opacity: 0.85, depthWrite: false });
  const tracerGeo = new THREE.BoxGeometry(0.025, 0.025, 1);
  const flashGeo = new THREE.OctahedronGeometry(0.11, 0);
  const puffGeo = new THREE.IcosahedronGeometry(0.09, 0);

  const pool = (n, geo, mat) => Array.from({ length: n }, () => {
    const m = new THREE.Mesh(geo, mat);
    m.position.y = PARK;
    m.castShadow = false; m.receiveShadow = false;
    group.add(m);
    return { mesh: m, life: 0, vel: new THREE.Vector3() };
  });
  const tracers = pool(14, tracerGeo, tracerMat), copTracers = pool(14, tracerGeo, copMat);
  const flashes = pool(8, flashGeo, flashMat), puffs = pool(16, puffGeo, puffMat), blood = pool(12, puffGeo, bloodMat);
  const take = (list) => list.reduce((a, b) => (b.life < a.life ? b : a));

  return {
    tracer(from, to, cop = false) {
      const t = take(cop ? copTracers : tracers);
      const len = from.distanceTo(to);
      t.mesh.position.copy(from).lerp(to, 0.5);
      t.mesh.scale.set(1, 1, Math.max(0.01, len));
      t.mesh.lookAt(to);
      t.life = 0.06;
    },
    flash(at) {
      const f = take(flashes);
      f.mesh.position.copy(at);
      f.mesh.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
      f.mesh.scale.setScalar(0.8 + Math.random() * 0.6);
      f.life = 0.05;
    },
    impact(at, flesh = false) {
      for (let k = 0; k < (flesh ? 3 : 2); k++) {
        const p = take(flesh ? blood : puffs);
        p.mesh.position.copy(at);
        p.vel.set(Math.random() - 0.5, Math.random() * 0.8 + 0.2, Math.random() - 0.5).multiplyScalar(flesh ? 1.6 : 1.1);
        p.mesh.scale.setScalar(flesh ? 0.7 : 1);
        p.life = flesh ? 0.35 : 0.5;
      }
    },
    update(dt) {
      for (const list of [tracers, copTracers, flashes]) for (const o of list) {
        if (o.life > 0 && (o.life -= dt) <= 0) o.mesh.position.y = PARK;
      }
      for (const list of [puffs, blood]) for (const o of list) {
        if (o.life <= 0) continue;
        o.life -= dt;
        o.mesh.position.addScaledVector(o.vel, dt);
        o.mesh.scale.multiplyScalar(1 + dt * 1.6);
        if (o.life <= 0) o.mesh.position.y = PARK;
      }
    },
  };
}

let gunMaterials = null;
const mats = () => (gunMaterials ??= {
  dark: new THREE.MeshStandardNodeMaterial({ color: 0x18191b, roughness: 0.45, metalness: 0.7 }),
  grip: new THREE.MeshStandardNodeMaterial({ color: 0x232220, roughness: 0.85, metalness: 0.1 }),
  wood: new THREE.MeshStandardNodeMaterial({ color: 0x5a3a22, roughness: 0.6, metalness: 0.05 }),
  steel: new THREE.MeshStandardNodeMaterial({ color: 0x3a3d42, roughness: 0.3, metalness: 0.9 }),
});
// Hand-held guns for a hand bone: the barrel points down the bone (-Y, along the hanging arm), +Z is the top.
// Parts: [box|cyl, size, position, material, rotation x]; the barrel tip is userData.muzzle.
const GUNS = {
  pistol: { muzzle: [0, -0.23, 0.035], parts: [
    ['box', [0.032, 0.19, 0.045], [0, -0.13, 0.035], 'dark'], ['box', [0.03, 0.05, 0.1], [0, -0.06, -0.01], 'grip', -0.25],
    ['cyl', [0.007, 0.02], [0, -0.228, 0.035], 'steel']] },
  shotgun: { muzzle: [0, -0.62, 0.05], parts: [
    ['cyl', [0.017, 0.62], [0, -0.31, 0.055], 'steel'], ['cyl', [0.015, 0.42], [0, -0.3, 0.02], 'dark'],
    ['box', [0.05, 0.18, 0.07], [0, -0.06, 0.035], 'dark'], ['box', [0.05, 0.14, 0.05], [0, -0.34, 0.02], 'wood'],
    ['box', [0.032, 0.05, 0.1], [0, 0, -0.02], 'wood', -0.3], ['box', [0.045, 0.24, 0.07], [0, 0.17, 0], 'wood', 0.12]] },
  rifle: { muzzle: [0, -0.6, 0.05], parts: [
    ['cyl', [0.011, 0.3], [0, -0.45, 0.05], 'steel'], ['box', [0.05, 0.22, 0.06], [0, -0.24, 0.05], 'dark'],
    ['box', [0.045, 0.2, 0.08], [0, -0.03, 0.04], 'dark'], ['box', [0.03, 0.18, 0.025], [0, -0.1, 0.095], 'steel'],
    ['box', [0.03, 0.05, 0.12], [0, 0, -0.03], 'grip', -0.25], ['box', [0.034, 0.05, 0.15], [0, -0.1, -0.05], 'dark', 0.18],
    ['box', [0.04, 0.2, 0.07], [0, 0.18, 0.03], 'grip']] },
};
const gunGeo = new Map();
/** A gun ('pistol', 'shotgun', 'rifle') for a hand bone. */
export function createWeaponMesh(kind = 'pistol') {
  const def = GUNS[kind] ?? GUNS.pistol, M = mats();
  const g = new THREE.Group();
  g.name = kind;
  def.parts.forEach(([shape, size, pos, mat, rx = 0], i) => {
    const key = `${kind}${i}`;
    if (!gunGeo.has(key)) gunGeo.set(key, shape === 'box' ? new THREE.BoxGeometry(...size) : new THREE.CylinderGeometry(size[0], size[0], size[1], 10));
    const m = new THREE.Mesh(gunGeo.get(key), M[mat]);
    m.position.set(...pos);
    m.rotation.x = rx;
    m.castShadow = true;
    g.add(m);
  });
  g.userData.muzzle = new THREE.Vector3(...def.muzzle);
  return g;
}
/** A small black pistol, parented to a hand bone; the barrel points down the bone (along the hanging arm). */
export const createPistolMesh = () => createWeaponMesh('pistol');
/** The world position of a pistol's muzzle. */
export const muzzleOf = (gun, out = new THREE.Vector3()) => out.copy(gun.userData.muzzle).applyMatrix4(gun.matrixWorld);

/**
 * Raise the gun: right arm straight out along the facing, left hand coming across to support it. Call after
 * human.animate() (which rewrites the arms each frame). `pitch` > 0 aims up. `k` 0..1 blends the pose in.
 */
export function aimPose(human, pitch = 0, k = 1) {
  const b = human.bones, L = THREE.MathUtils.lerp;
  b.armR.rotation.x = L(b.armR.rotation.x, -Math.PI / 2 - pitch, k);
  b.armR.rotation.y = L(b.armR.rotation.y, 0, k);
  b.armR.rotation.z = L(b.armR.rotation.z, 0.16, k);
  b.foreR.rotation.x = L(b.foreR.rotation.x, 0, k);
  b.armL.rotation.x = L(b.armL.rotation.x, -1.25 - pitch, k);
  b.armL.rotation.z = L(b.armL.rotation.z, -0.62, k);
  b.foreL.rotation.x = L(b.foreL.rotation.x, -0.35, k);
  b.chest.rotation.y = L(b.chest.rotation.y, 0.12, k);
}

/**
 * Ray against a standing person as an upright capsule (feet at `feet`): the distance along the unit ray
 * `dir` from `o` where it enters, or null. `top` is the head height.
 */
export function rayVsPerson(o, dir, feet, maxT, r = 0.34, top = 1.85) {
  const dx = dir.x, dz = dir.z, ox = o.x - feet.x, oz = o.z - feet.z;
  const a = dx * dx + dz * dz;
  if (a < 1e-6) return null;
  const b = ox * dx + oz * dz, c = ox * ox + oz * oz - r * r;
  const disc = b * b - a * c;
  if (disc < 0) return null;
  let t = (-b - Math.sqrt(disc)) / a;
  if (t < 0) t = (-b + Math.sqrt(disc)) / a;
  if (t < 0 || t > maxT) return null;
  const y = o.y + dir.y * t - feet.y;
  return y > 0.05 && y < top ? t : null;
}
