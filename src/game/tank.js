// The army's tank (model: tools/tank/tank.cpp → public/models/tank.glb) joins the police when they come for you.
// One at a time. It drives the street grid toward you, swings its turret onto you, and from three stars (two if
// you are armed) fires its main gun: a shell, a fireball, smoke, and a blast that throws cars and people. A
// kinematic body, so it shoves your car aside. Pistol rounds only scratch it; enough of them knock it out.
import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { GROUP, groups } from '../physics/physics.js';
import { BLOCK, LANE } from '../world/gen.js';

const HALF = { x: 1.8, y: 0.82, z: 3.95 };        // hull collider (centre 0.85 up)
const TOP = 13, TURN = 0.75;                        // m/s on a straight, rad/s hull turn
const TURRET_RATE = 0.8, RELOAD = 6.0, RANGE = 170;
const BLAST_R = 8, BLAST_DMG = 85;
const WHEEL_R = 0.33;

let asset = null;
/** Load the model once (missing file: no tank, the game carries on). */
export function loadTank(url = './models/tank.glb') {
  return new GLTFLoader().loadAsync(url).then((gltf) => {
    gltf.scene.traverse((o) => {
      if (!o.isMesh) return;
      // the renderer's node materials, with the glTF's colours, digital camouflage texture, vertex weathering and lamp glow
      const m = o.material;
      const n = new THREE.MeshStandardNodeMaterial({ color: m.color, map: m.map, roughness: m.roughness, metalness: m.metalness, vertexColors: !!o.geometry.attributes.color });
      if (m.emissive && m.emissive.getHex()) { n.emissive = m.emissive.clone(); n.emissiveIntensity = 2; }
      n.name = m.name;
      o.material = n;
      o.castShadow = true; o.receiveShadow = true;
    });
    asset = gltf.scene;
    return true;
  }).catch((e) => { console.warn('tank model not loaded', e); return false; });
}

export function createTank({ scene, physics, gen, fx, audio }) {
  const { RAPIER, world } = physics;
  const group = new THREE.Group();
  group.name = 'tank';
  scene.add(group);

  // fireballs and smoke, pooled and parked below the world (no new pipelines mid-fight)
  const glow = new THREE.MeshBasicNodeMaterial({ color: new THREE.Color(1.0, 0.55, 0.18).multiplyScalar(9), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });
  const smokeMat = new THREE.MeshStandardNodeMaterial({ color: 0x2b2926, roughness: 1, transparent: true, opacity: 0.75, depthWrite: false });
  const ballGeo = new THREE.IcosahedronGeometry(1, 2);
  const pool = (n, mat) => Array.from({ length: n }, () => {
    const m = new THREE.Mesh(ballGeo, mat.clone());
    m.position.y = -5000; m.frustumCulled = false;
    group.add(m);
    return { m, life: 0, max: 1, vel: new THREE.Vector3(), r0: 1, r1: 2, a0: 1 };
  });
  const fires = pool(10, glow), smokes = pool(40, smokeMat);
  const take = (list) => list.reduce((a, b) => (b.life <= 0 ? b : a.life <= 0 ? a : a.life < b.life ? a : b));
  function puff(list, at, { r0, r1, life, vel, a0 = 1 }) {
    const p = take(list);
    p.m.position.copy(at); p.life = p.max = life; p.r0 = r0; p.r1 = r1; p.a0 = a0;
    p.vel.copy(vel ?? new THREE.Vector3());
    p.m.scale.setScalar(r0);
    p.m.material.opacity = a0;
  }
  function explosion(at, size = 1) {
    puff(fires, at, { r0: 0.6 * size, r1: 4.2 * size, life: 0.45, a0: 1 });
    puff(fires, at.clone().add(new THREE.Vector3(0, 1.2 * size, 0)), { r0: 0.4 * size, r1: 3 * size, life: 0.6, a0: 0.8 });
    for (let i = 0; i < 9 * size; i++) {
      const v = new THREE.Vector3(Math.random() - 0.5, 0.6 + Math.random(), Math.random() - 0.5).multiplyScalar(3.5 * size);
      puff(smokes, at.clone().addScaledVector(v, 0.15), { r0: 0.8 * size, r1: (2.4 + Math.random() * 1.6) * size, life: 1.6 + Math.random() * 1.6, vel: v, a0: 0.8 });
    }
    for (let i = 0; i < 8; i++) fx.impact(at.clone().add(new THREE.Vector3(Math.random() - 0.5, Math.random(), Math.random() - 0.5).multiplyScalar(2)));
  }

  let tank = null, spawnCd = 3;
  const tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3(), q = new THREE.Quaternion(), e = new THREE.Euler(0, 0, 0, 'YXZ');

  function spawn(player, camDir) {
    if (!asset) return null;
    // a junction 110–170 m away, out of sight behind the camera if there is one
    const ci = Math.round(player.x / BLOCK), cj = Math.round(player.z / BLOCK);
    let best = null, bestScore = -Infinity;
    for (let j = cj - 4; j <= cj + 4; j++) for (let i = ci - 4; i <= ci + 4; i++) {
      if (!gen.node(i, j)) continue;
      const x = i * BLOCK, z = j * BLOCK, d = Math.hypot(x - player.x, z - player.z);
      if (d < 100 || d > 180) continue;
      const behind = camDir ? -((x - player.x) * camDir.x + (z - player.z) * camDir.z) / d : 0;
      const score = behind - Math.abs(d - 135) / 60 + Math.random() * 0.3;
      if (score > bestScore) { bestScore = score; best = { i, j, x, z }; }
    }
    if (!best) return null;
    const root = asset.clone(true);
    const node = (name) => root.getObjectByName(name);
    const wheels = [];
    root.traverse((o) => { if (/^(wheel_|sprocket_|idler_)/.test(o.name)) wheels.push({ o, r: o.name.startsWith('sprocket') ? 0.37 : o.name.startsWith('idler') ? 0.32 : WHEEL_R }); });
    const holder = new THREE.Group();
    holder.add(root);
    group.add(holder);
    const y = gen.heightAt(best.x, best.z);
    const yaw = Math.atan2(player.x - best.x, player.z - best.z);
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(best.x, y, best.z));
    const collider = world.createCollider(RAPIER.ColliderDesc.cuboid(HALF.x, HALF.y, HALF.z).setTranslation(0, 0.85, 0).setMass(60000)
      .setCollisionGroups(groups(GROUP.TRAFFIC)), body);
    const turretCol = world.createCollider(RAPIER.ColliderDesc.cuboid(1.6, 0.45, 2.3).setTranslation(0, 2.05, -0.2)
      .setCollisionGroups(groups(GROUP.TRAFFIC)), body);
    tank = {
      kind: 'tank', root: holder, model: root, turret: node('turret'), gun: node('gun'), wheels, body, collider, turretCol,
      pos: new THREE.Vector3(best.x, y, best.z), yaw, speed: 0, turretYaw: 0, gunPitch: 0, recoil: 0,
      node: { i: best.i, j: best.j }, prev: null, target: new THREE.Vector3(best.x, y, best.z),
      hp: 100, mode: 'chase', reload: 3.5, los: false, losT: 0, leaveT: 0, smokeT: 0, stuckT: 0, pitch: 0, roll: 0,
    };
    tank.gunBase = tank.gun.position.clone();
    pose(tank, 0);
    return tank;
  }

  function remove() {
    if (!tank) return;
    world.removeRigidBody(tank.body);
    group.remove(tank.root);
    tank = null;
    spawnCd = 25;
  }

  // next junction: the neighbour closest to the goal (no U-turns unless it is a dead end)
  function route(t, goal) {
    const { i, j } = t.node;
    const opts = [];
    if (gen.edgeX(i, j)) opts.push({ i: i + 1, j });
    if (gen.edgeX(i - 1, j)) opts.push({ i: i - 1, j });
    if (gen.edgeZ(i, j)) opts.push({ i, j: j + 1 });
    if (gen.edgeZ(i, j - 1)) opts.push({ i, j: j - 1 });
    const fwd = opts.filter((o) => !t.prev || o.i !== t.prev.i || o.j !== t.prev.j);
    const list = fwd.length ? fwd : opts;
    if (!list.length) return;
    list.sort((a, b) => Math.hypot(a.i * BLOCK - goal.x, a.j * BLOCK - goal.z) - Math.hypot(b.i * BLOCK - goal.x, b.j * BLOCK - goal.z));
    t.prev = { ...t.node };
    t.node = list[0];
  }

  function pose(t, dt) {
    // sit on the ground: height under the middle, pitch from the ends, roll from the sides
    const fx = Math.sin(t.yaw), fz = Math.cos(t.yaw);
    const hF = gen.heightAt(t.pos.x + fx * 3, t.pos.z + fz * 3), hB = gen.heightAt(t.pos.x - fx * 3, t.pos.z - fz * 3);
    const hL = gen.heightAt(t.pos.x + fz * 1.5, t.pos.z - fx * 1.5), hR = gen.heightAt(t.pos.x - fz * 1.5, t.pos.z + fx * 1.5);
    t.pos.y = Math.max(gen.heightAt(t.pos.x, t.pos.z), (hF + hB) / 2);
    const k = dt ? Math.min(1, dt * 6) : 1;
    t.pitch += (Math.atan2(hB - hF, 6) - t.pitch) * k;
    t.roll += (Math.atan2(hL - hR, 3) - t.roll) * k;
    e.set(t.pitch, t.yaw, t.roll);
    q.setFromEuler(e);
    if (dt) {
      t.body.setNextKinematicTranslation({ x: t.pos.x, y: t.pos.y, z: t.pos.z });
      t.body.setNextKinematicRotation({ x: q.x, y: q.y, z: q.z, w: q.w });
    } else {
      t.body.setTranslation({ x: t.pos.x, y: t.pos.y, z: t.pos.z }, true);
      t.body.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }, true);
    }
  }

  const angDiff = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));

  function drive(t, dt, P, aim) {
    const dist = Math.hypot(aim.x - t.pos.x, aim.z - t.pos.z);
    let want = TOP;
    if (t.mode === 'dead') want = 0;
    else if (t.mode === 'chase') {
      // close enough with a clear shot: stop and fight; very close: back off to keep the gun on
      if (t.los && dist < 45) want = dist < 14 ? -4 : 0;
      const lane = () => {
        // the right-hand lane of the street toward the next junction
        const ax = t.node.i * BLOCK - t.pos.x, az = t.node.j * BLOCK - t.pos.z;
        const [di, dj] = Math.abs(ax) > Math.abs(az) ? [Math.sign(ax), 0] : [0, Math.sign(az)];
        t.target.set(t.node.i * BLOCK - dj * LANE, 0, t.node.j * BLOCK + di * LANE);
      };
      lane();
      if (Math.hypot(t.target.x - t.pos.x, t.target.z - t.pos.z) < 7) { route(t, aim); lane(); }
    } else if (t.mode === 'leave') {
      const away = tmp2.set(t.pos.x * 2 - aim.x, 0, t.pos.z * 2 - aim.z);
      if (Math.hypot(t.target.x - t.pos.x, t.target.z - t.pos.z) < 7) route(t, away);
      const ax = t.node.i * BLOCK - t.pos.x, az = t.node.j * BLOCK - t.pos.z;
      const [di, dj] = Math.abs(ax) > Math.abs(az) ? [Math.sign(ax), 0] : [0, Math.sign(az)];
      t.target.set(t.node.i * BLOCK - dj * LANE, 0, t.node.j * BLOCK + di * LANE);
    }
    const heading = Math.atan2(t.target.x - t.pos.x, t.target.z - t.pos.z);
    const err = angDiff(heading, t.yaw);
    // tracks pivot: slow right down for a sharp turn
    if (want > 0) want *= THREE.MathUtils.clamp(1.25 - Math.abs(err) * 1.1, 0.12, 1);
    t.yaw += THREE.MathUtils.clamp(err * 2, -TURN, TURN) * dt * (want < 0 ? 0 : 1);
    const acc = want > t.speed ? 3.2 : 6;
    t.speed += THREE.MathUtils.clamp(want - t.speed, -acc * dt, acc * dt);
    // stuck on something: back up a little and re-route
    t.stuckT = t.speed < 0.5 && want > 3 ? t.stuckT + dt : 0;
    t.pos.x += Math.sin(t.yaw) * t.speed * dt;
    t.pos.z += Math.cos(t.yaw) * t.speed * dt;
    pose(t, dt);
  }

  function fire(t, P, aimPt, out) {
    const muzzle = t.gun.localToWorld(tmp.set(0, 0, 5.3));
    const d = aimPt.distanceTo(muzzle);
    // worse against a fast target or from far away
    const spread = 0.6 + d * 0.012 + Math.abs(P.speed) * 0.09;
    const at = aimPt.clone().add(new THREE.Vector3((Math.random() - 0.5) * 2, (Math.random() - 0.4), (Math.random() - 0.5) * 2).multiplyScalar(spread));
    const dir = at.clone().sub(muzzle).normalize();
    const hit = physics.castRay(muzzle, dir, d + 25, [t.body.handle]);
    const impact = muzzle.clone().addScaledVector(dir, hit ? hit.toi : d + 4);
    impact.y = Math.max(impact.y, gen.heightAt(impact.x, impact.z) + 0.2);
    fx.tracer(muzzle, impact, true);
    fx.flash(muzzle);
    explosion(muzzle.clone().addScaledVector(dir, 1.2), 0.45);   // muzzle blast
    t.recoil = 0.45;
    audio?.gunshot?.(Math.max(0, d * 0.2));
    explosion(impact, 1);
    audio?.crash?.(28, { mass: 30000, glass: false });
    out.blasts.push({ at: impact, radius: BLAST_R, dmg: BLAST_DMG, from: muzzle.clone() });
    out.fired = true;
  }

  return {
    group,
    get tank() { return tank; },
    /** Does this collider belong to the tank? */
    owns(collider) { const h = collider?.parent()?.handle; return !!tank && h === tank.body.handle; },
    /** A bullet hits the tank: barely a scratch. Returns 'down' when it gives out. */
    shoot(dmg) {
      if (!tank || tank.mode === 'dead') return null;
      tank.hp -= dmg;
      if (tank.hp <= 0) { tank.mode = 'dead'; tank.speed = 0; explosion(tank.pos.clone().setY(tank.pos.y + 2), 1.3); return 'down'; }
      return 'hit';
    },
    /** Testing: put a tank on the road near `player` now. */
    spawn(player, camDir) { remove(); spawnCd = 0; return spawn(player, camDir); },
    clear: remove,
    explosion,
    /**
     * Before the physics step. P as for police.update, plus police: are cruisers out?
     * Returns { blasts: [{ at, radius, dmg, from }], fired }.
     */
    update(dt, P) {
      const out = { blasts: [], fired: false };
      const target = P.inCar ? P.carPos : P.feet;
      const wanted = P.stars > 0 && !P.busy;
      if (!tank) {
        if (wanted && P.police && (spawnCd -= dt) <= 0) { spawnCd = 8; spawn(target, P.camDir); }
        return out;
      }
      const t = tank;
      const dist = Math.hypot(target.x - t.pos.x, target.z - t.pos.z);
      if (!wanted && t.mode === 'chase') t.mode = 'leave';
      if (wanted && t.mode === 'leave') t.mode = 'chase';
      if (t.mode === 'leave' && (t.leaveT += dt) > 20 && dist > 120) { remove(); return out; }
      if (dist > 420 || (t.mode === 'dead' && (t.leaveT += dt) > 40 && dist > 80)) { remove(); return out; }

      // can the gunner see you? (a ray from the turret top every few frames)
      if ((t.losT -= dt) <= 0) {
        t.losT = 0.25;
        const eye = tmp.set(t.pos.x, t.pos.y + 2.6, t.pos.z);
        const to = tmp2.set(target.x, target.y + (P.inCar ? 0.9 : 1.3), target.z).sub(eye);
        const len = to.length();
        const hit = len < RANGE ? physics.castRay(eye, to.normalize(), len - 1.5, [t.body.handle, ...P.ignore]) : true;
        t.los = !hit;
      }
      drive(t, dt, P, target);

      if (t.mode === 'dead') return out;
      // turret onto the target (leading a moving one a little), gun elevation to the range
      const lead = Math.min(0.6, dist / 300);
      const aimPt = new THREE.Vector3(target.x + P.vel.x * lead, target.y + (P.inCar ? 0.8 : 1.0), target.z + P.vel.z * lead);
      const want = angDiff(Math.atan2(aimPt.x - t.pos.x, aimPt.z - t.pos.z), t.yaw);
      const err = angDiff(want, t.turretYaw);
      t.turretYaw += THREE.MathUtils.clamp(err, -TURRET_RATE * dt, TURRET_RATE * dt);
      const gunY = t.pos.y + 2.1;
      const wantPitch = THREE.MathUtils.clamp(-Math.atan2(aimPt.y - gunY, Math.max(1, dist)), -0.35, 0.15);
      t.gunPitch += THREE.MathUtils.clamp(wantPitch - t.gunPitch, -0.4 * dt, 0.4 * dt);
      // fire: three stars (two when you carry a gun), a clear line, the turret on target, loaded
      const shootLevel = P.stars >= 3 || (P.stars >= 2 && P.armed);
      t.reload -= dt;
      if (shootLevel && !P.busy && t.los && dist < RANGE && dist > 12 && Math.abs(err) < 0.04 && t.reload <= 0) {
        t.model.updateMatrixWorld(true);
        fire(t, P, aimPt, out);
        t.reload = RELOAD * (1.15 - P.stars * 0.05) + Math.random();
      }
      return out;
    },
    /** Per frame: the visuals follow the body, wheels roll, turret and gun pose, recoil, effects. */
    sync(dt) {
      for (const list of [fires, smokes]) for (const p of list) {
        if (p.life <= 0) continue;
        p.life -= dt;
        if (p.life <= 0) { p.m.position.y = -5000; continue; }
        const k = 1 - p.life / p.max;
        p.m.scale.setScalar(p.r0 + (p.r1 - p.r0) * Math.sqrt(k));
        p.m.position.addScaledVector(p.vel, dt);
        p.vel.multiplyScalar(Math.max(0, 1 - dt * 1.6));
        p.vel.y += dt * 0.6;
        p.m.material.opacity = p.a0 * (1 - k) * (1 - k * 0.3);
      }
      if (!tank) return;
      const t = tank;
      t.root.position.copy(t.pos);
      t.root.quaternion.copy(q.setFromEuler(e.set(t.pitch, t.yaw, t.roll)));
      for (const w of t.wheels) w.o.rotation.x += (t.speed / w.r) * dt * (w.o.quaternion.y !== 0 && Math.abs(w.o.quaternion.w) < 0.5 ? -1 : 1);
      t.turret.rotation.y = t.turretYaw;
      t.gun.rotation.x = t.gunPitch;
      t.recoil = Math.max(0, t.recoil - dt * 1.2);
      t.gun.position.copy(t.gunBase).z -= Math.min(0.45, t.recoil * 1.6);
      // a knocked-out tank burns
      if (t.mode === 'dead' || t.hp < 40) {
        if ((t.smokeT -= dt) <= 0) {
          t.smokeT = t.mode === 'dead' ? 0.08 : 0.25;
          puff(smokes, tmp.set(t.pos.x, t.pos.y + 2.2, t.pos.z), { r0: 0.5, r1: 2.2, life: 2.2, vel: new THREE.Vector3((Math.random() - 0.5) * 0.6, 2.2, (Math.random() - 0.5) * 0.6), a0: 0.7 });
          if (t.mode === 'dead' && Math.random() < 0.3) puff(fires, tmp.set(t.pos.x, t.pos.y + 1.8, t.pos.z), { r0: 0.4, r1: 1.3, life: 0.35, a0: 0.8 });
        }
      }
    },
  };
}
