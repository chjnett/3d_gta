// The police: cruisers dispatched from the street grid out of sight once the player is wanted, more of them per
// star. A cruiser routes along the streets toward the player (greedy, junction to junction), drives straight at
// them once it can see them, rams a fleeing car, and when it is close and slow its two officers get out. On foot
// an officer runs in to make the arrest (a bust, when the player is slow or stopped beside them) and, from two
// stars, stops to shoot when they have a clear line. Officers are Rapier character controllers, so walls stop
// them and the player's bullets find them with ray casts. When the stars go, everyone gets back in and drives off.
import * as THREE from 'three/webgpu';
import { createHuman } from '../characters/human.js';
import { createCarVisual } from '../vehicles/carModel.js';
import { createVehiclePhysics, CAR_SPECS } from '../vehicles/vehiclePhysics.js';
import { GROUP, groups } from '../physics/physics.js';
import { BLOCK, LANE, POLICE_COLOR } from '../world/gen.js';
import { createWeaponMesh, muzzleOf, aimPose, hasLineOfSight } from './gunfx.js';
import { events } from '../core/events.js';
import { PURSUIT_ROLES, pursuitSlot, pursuitSpeed } from './policeTactics.js';

const MODEL = 8;                       // CAR_SPECS[8]: Police Cruiser
const SPEC = CAR_SPECS[MODEL];
const NPC = 0x0010;                    // collision group for people with bodies (officers)
const HALF = 0.55, RADIUS = 0.32, CENTER = HALF + RADIUS + 0.02;
const MODEL_OFFSET = 0.08;
const OFFICER_GROUPS = groups(NPC, GROUP.STATIC | GROUP.PLAYER | GROUP.VEHICLE | GROUP.TRAFFIC | NPC);
const CRUISERS_BY_STARS = [0, 1, 2, 3, 4, 5];
// Officers' guns. acc: hit chance up close; fall: lost per metre; dmg per pellet; burst: shots per trigger pull
// (gap seconds apart); cd: [min, max] seconds between pulls; reload in seconds; range in metres.
const OFFICER_GUNS = {
  pistol: { id: 'pistol', clip: 12, reload: 1.8, cd: [0.75, 1.5], burst: 1, gap: 0, pellets: 1, dmg: 5, acc: 0.66, fall: 0.017, range: 34 },
  shotgun: { id: 'shotgun', clip: 6, reload: 2.6, cd: [1.1, 1.7], burst: 1, gap: 0, pellets: 5, dmg: 3.2, acc: 0.78, fall: 0.04, range: 18 },
  rifle: { id: 'rifle', clip: 30, reload: 2.4, cd: [0.9, 1.6], burst: 3, gap: 0.11, pellets: 1, dmg: 4.2, acc: 0.58, fall: 0.011, range: 48 },
};
/** Better guns with more stars: pistols, then a shotgun in each car from three stars, rifles from four. */
const gunFor = (stars, side) => (stars >= 4 ? (side > 0 ? OFFICER_GUNS.rifle : OFFICER_GUNS.shotgun) : stars >= 3 && side > 0 ? OFFICER_GUNS.shotgun : OFFICER_GUNS.pistol);
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const yawOf = (r) => Math.atan2(2 * (r.w * r.y + r.x * r.z), 1 - 2 * (r.y * r.y + r.x * r.x));

let capMaterial = null, vestMaterial = null;
function dressOfficer(human) {
  capMaterial ??= new THREE.MeshStandardNodeMaterial({ color: 0x141c2e, roughness: 0.7 });
  vestMaterial ??= new THREE.MeshStandardNodeMaterial({ color: 0xc8e021, roughness: 0.6, emissive: 0x1a2200 });
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.118, 0.122, 0.09, 14), capMaterial);
  cap.position.set(0, 0.2, -0.005);
  const brim = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.012, 0.09), capMaterial);
  brim.position.set(0, 0.165, 0.1);
  const vest = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.36, 0.26), vestMaterial);
  vest.position.set(0, -0.02, 0.005);
  for (const m of [cap, brim, vest]) m.castShadow = true;
  human.bones.head.add(cap, brim);
  human.bones.chest.add(vest);
}

export function createPolice({ scene, physics, gen, atmosphere, fx, audio, onShot, navigation = null }) {
  const { RAPIER, world } = physics;
  const group = new THREE.Group();
  group.name = 'police';
  scene.add(group);
  const cars = [], officers = [];
  const byBody = new Map();            // rigid body handle → cruiser or officer
  let ctx = null, dispatchT = 1, seed = 900, blockT = 5, damageBudget = 8;
  const tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3();
  function hold(c){
    // S is also reverse in the player controller: negative speed must be braked with W.
    const speed=c.phys.speed();
    Object.assign(c.phys.input,{throttle:speed< -1?1:0,brake:speed>1?1:0,steer:0,handbrake:1});
  }

  // ------------------------------------------------------------------ cruisers
  /** A cruiser at a spot (x, z, yaw); mode 'chase' drives, 'block' stands across the road as a roadblock. */
  function placeCruiser(x, z, yaw, mode = 'chase', node = null, height = null, role = 'rear') {
    const y = height ?? gen.heightAt(x, z);
    const visual = createCarVisual(MODEL, POLICE_COLOR, atmosphere, { siren: true });
    const root = new THREE.Group();
    visual.group.position.y = MODEL_OFFSET;
    root.add(visual.group);
    group.add(root);
    const phys = createVehiclePhysics(physics, SPEC, { x, y: y + 0.6, z, yaw });
    const c = {
      kind: 'cruiser', phys, visual, root, hp: 100, crew: 2, crewMax: 2, lost: 0, best: Infinity, bestT: 0, mode, next: node ?? { i: Math.round(x / BLOCK), j: Math.round(z / BLOCK) }, prev: null,
      target: new THREE.Vector3(x, y, z), direct: false, sees: false, think: 0, stuckT: 0, revT: 0, flipT: 0, hitCd: 0, leaveT: 0,
      position: root.position, yaw, speed: 0, role, slot: null, goalDistance: Infinity,
    };
    // crashes hurt it; a wreck's crew gets out
    phys.onImpact = (hit) => { if (hit > 1.5) c.hp -= (hit - 1.5) * 3; if (c.hp <= 0 && c.mode !== 'dead') c.mode = 'dead'; };
    byBody.set(phys.body.handle, c);
    cars.push(c);
    syncCar(c);
    return c;
  }

  /** Roadblock: two cruisers across the road at the junction ahead of a fleeing car, crews out behind them. */
  function spawnRoadblock(player, vel) {
    const sp = Math.hypot(vel.x, vel.z);
    if (sp < 1) return null;
    const dx = vel.x / sp, dz = vel.z / sp;
    if(navigation){
      const poses=navigation.roadblock(player,vel,cars);if(!poses)return null;
      return poses.map(p=>{
        const c=placeCruiser(p.x,p.z,p.yaw,'block',null,p.y,'intercept');
        const side=Math.cos(p.yaw)*dx-Math.sin(p.yaw)*dz>0?1:-1;
        spawnOfficer(c,side,-1.2);spawnOfficer(c,side,1.2);return c;
      });
    }
    const alongX = Math.abs(dx) > Math.abs(dz);
    for (const ahead of [130, 160, 100]) {
      const i = Math.round((player.x + dx * ahead) / BLOCK), j = Math.round((player.z + dz * ahead) / BLOCK);
      if (!gen.node(i, j)) continue;
      const jx = i * BLOCK, jz = j * BLOCK;
      // on the road leading into the junction from the player's side, across both lanes
      const back = 14;
      const bx = alongX ? jx - Math.sign(dx) * back : jx, bz = alongX ? jz : jz - Math.sign(dz) * back;
      if (Math.hypot(bx - player.x, bz - player.z) < 60) continue;
      if (cars.some((c) => c.root.position.distanceTo(tmp.set(bx, c.root.position.y, bz)) < 20)) return null;
      const yaw = alongX ? 0 : Math.PI / 2;            // the cars' length across the road
      const made = [];
      for (const off of [-2.6, 2.6]) {
        const c = placeCruiser(alongX ? bx : bx + off, alongX ? bz + off : bz, yaw + (off > 0 ? Math.PI : 0), 'block', { i, j });
        // crew out on the far side of the block from the player
        const r = c.phys.body.rotation(), cy = yawOf(r), rx = Math.cos(cy), rz = -Math.sin(cy);
        const side = rx * dx + rz * dz > 0 ? 1 : -1;
        spawnOfficer(c, side, -1.2); spawnOfficer(c, side, 1.2);
        made.push(c);
      }
      return made;
    }
    return null;
  }

  function spawnCruiser(player, camDir) {
    const role=PURSUIT_ROLES.find(role=>!cars.some(c=>c.mode==='chase'&&c.role===role))||'support';
    if(navigation){
      const p=navigation.spawn(player,role,cars,ctx);if(!p)return null;
      return placeCruiser(p.x,p.z,p.yaw,'chase',null,p.y,role);
    }
    // a junction 90–160 m away, behind the camera if possible
    let best = null, bestScore = -Infinity;
    const ci = Math.round(player.x / BLOCK), cj = Math.round(player.z / BLOCK);
    for (let j = cj - 2; j <= cj + 2; j++) for (let i = ci - 2; i <= ci + 2; i++) {
      if (!gen.node(i, j)) continue;
      const x = i * BLOCK, z = j * BLOCK, d = Math.hypot(x - player.x, z - player.z);
      if (d < 80 || d > 175) continue;
      if (cars.some((c) => c.root.position.distanceTo(tmp.set(x, c.root.position.y, z)) < 14)) continue;
      const behind = -((x - player.x) * camDir.x + (z - player.z) * camDir.z) / d;
      const score = behind + Math.random() * 0.6;
      if (score > bestScore) { bestScore = score; best = { i, j, x, z }; }
    }
    if (!best) return null;
    return placeCruiser(best.x, best.z, Math.atan2(player.x - best.x, player.z - best.z), 'chase', { i: best.i, j: best.j },null,role);
  }

  function removeCruiser(c) {
    byBody.delete(c.phys.body.handle);
    c.phys.dispose();
    group.remove(c.root);
    cars.splice(cars.indexOf(c), 1);
    for (const o of officers) if (o.car === c) o.car = null;
  }

  function syncCar(c) {
    const t = c.phys.body.translation(), r = c.phys.body.rotation();
    c.root.position.set(t.x, t.y, t.z);
    c.root.quaternion.set(r.x, r.y, r.z, r.w);
    c.yaw = yawOf(r);
    c.speed = c.phys.speed();
    const ctrl = c.phys.ctrl;
    c.visual.wheels.forEach((w, i) => {
      w.pivot.position.y = c.phys.mount - (ctrl.wheelSuspensionLength(i) ?? 0.26) - MODEL_OFFSET;
      w.pivot.rotation.y = i < 2 ? c.phys.steer : 0;
      w.spin.rotation.x = ctrl.wheelRotation(i) ?? 0;
    });
  }

  const edgeTo = (i, j, di, dj) => (di === 1 ? gen.edgeX(i, j) : di === -1 ? gen.edgeX(i - 1, j) : dj === 1 ? gen.edgeZ(i, j) : gen.edgeZ(i, j - 1));
  /** The next junction toward the player from junction `n` (not back the way we came unless it is a dead end). */
  function route(c, player) {
    const n = c.next;
    let best = null, bd = Infinity;
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      if (!edgeTo(n.i, n.j, di, dj)) continue;
      const m = { i: n.i + di, j: n.j + dj };
      let d = Math.hypot(m.i * BLOCK - player.x, m.j * BLOCK - player.z);
      if (c.prev && c.prev.i === m.i && c.prev.j === m.j) d += 400;
      if (d < bd) { bd = d; best = m; }
    }
    if (best) { c.prev = n; c.next = best; }
  }

  /** Clear line from `a` to `b` (both with heights), ignoring these bodies? */
  function clearLine(a, b, ignore) {
    return hasLineOfSight(physics,a,b,ignore);
  }

  function driveCruiser(c, dt, P) {
    const body = c.phys.body, inp = c.phys.input;
    if (c.mode === 'block' || c.mode === 'dead') {hold(c);return;}
    const p = body.translation(), r = body.rotation();
    const yaw = yawOf(r), speed = c.phys.speed();
    c.hitCd -= dt;
    // fell through or rolled over
    const ground = gen.heightAt(p.x, p.z,p.y);
    if (p.y < ground - 3) { body.setTranslation({ x: p.x, y: ground + 1, z: p.z }, true); body.setLinvel({ x: 0, y: 0, z: 0 }, true); }
    const upY = 1 - 2 * (r.x * r.x + r.z * r.z);
    c.flipT = upY < 0.45 ? c.flipT + dt : 0;
    if (c.flipT > 2) { c.phys.reset(); c.flipT = 0; }
    if (c.mode === 'dead' || c.crew + c.lost < c.crewMax && c.mode !== 'leave') {
      hold(c);
      return;
    }
    const target = P.inCar ? P.carPos : P.feet;
    const dx = target.x - p.x, dz = target.z - p.z, dPlayer = Math.hypot(dx, dz);
    // think a few times a second: can we see them? where next?
    if ((c.think -= dt) <= 0) {
      c.think = 0.25;
      if (c.mode === 'leave') {
        c.target.set(p.x - dx * 4, 0, p.z - dz * 4);
        c.direct = true;
      } else {
        const eye = tmp.set(p.x, p.y + 1.3, p.z);
        c.sees = dPlayer < 60 && clearLine(eye, new THREE.Vector3(target.x, target.y + 1.1, target.z), [body.handle, ...P.ignore]);
        c.slot=pursuitSlot(c.role,P);
        if(navigation){
          const plan=navigation.plan(c,c.slot);
          c.direct=!!plan;
          if(plan){c.target.copy(plan.point);c.goalDistance=plan.distance;c.slot={...c.slot,...plan.goal};}
          else {hold(c);return;}
        }else if (c.direct = c.sees || dPlayer < 35) {
          c.target.set(c.slot.x,c.slot.y,c.slot.z);c.goalDistance=Math.hypot(c.target.x-p.x,c.target.z-p.z);
        } else {
          // junction to junction, in the right-hand lane (the median can hold viaduct pillars)
          const laneTarget = () => {
            let di, dj;
            if (c.prev) { di = c.next.i - c.prev.i; dj = c.next.j - c.prev.j; }
            else { const ax = c.next.i * BLOCK - p.x, az = c.next.j * BLOCK - p.z; [di, dj] = Math.abs(ax) > Math.abs(az) ? [Math.sign(ax), 0] : [0, Math.sign(az)]; }
            return c.target.set(c.next.i * BLOCK - dj * LANE, 0, c.next.j * BLOCK + di * LANE);
          };
          laneTarget();
          if (Math.hypot(c.target.x - p.x, c.target.z - p.z) < 10 || !gen.node(c.next.i, c.next.j)) { route(c, P.search ?? target); laneTarget(); }
        }
      }
    }
    const tx = c.target.x - p.x, tz = c.target.z - p.z, dT = Math.hypot(tx, tz);
    const ang = wrap(Math.atan2(tx, tz) - yaw);
    let want;
    if (c.mode === 'leave') want = 13;
    else if (c.direct) {
      want=pursuitSpeed(c.role,P,p,c.slot,c.goalDistance);
    } else want = Math.min(24, 7 + dT * 0.32);   // slow into each junction: the next leg may turn
    if (Math.abs(ang) > 0.9) want = Math.min(want, 8);
    // Brake before the assigned slot; never overshoot into the suspect at full speed.
    if(c.direct&&!c.slot?.moving)want=Math.min(want,Math.sqrt(Math.max(0,c.goalDistance-2)*9));
    // Keep a gap from another unit rather than piling every car onto the same bumper.
    for(const other of cars){
      if(other===c)continue;
      const dx=other.position.x-p.x,dz=other.position.z-p.z;
      const ahead=dx*Math.sin(yaw)+dz*Math.cos(yaw),side=Math.abs(dx*Math.cos(yaw)-dz*Math.sin(yaw));
      if(ahead>0&&ahead<16&&side<2.1)want=Math.min(want,Math.max(0,(ahead-6)*1.3));
    }
    // unstick: pushing but not moving → back up, nose swinging toward the target
    if (c.revT > 0) {
      c.revT -= dt;
      Object.assign(inp, { throttle: 0, brake: 1, steer: THREE.MathUtils.clamp(-ang * 2, -1, 1), handbrake: 0 });
      return;
    }
    if (want > 1 && Math.abs(speed) < 1.2) c.stuckT += dt; else c.stuckT = Math.max(0, c.stuckT - dt);
    if (c.stuckT > 1.4) { c.stuckT = 0; c.revT = 1.3; }
    const maxSteer=SPEC.steer/(1+Math.abs(speed)/14),lookahead=Math.max(3,Math.min(dT,8+Math.abs(speed)*.6));
    inp.steer = Math.abs(ang)>1.5?Math.sign(ang):THREE.MathUtils.clamp(Math.atan(4*SPEC.wheelZ*Math.sin(ang)/lookahead)/maxSteer,-1,1);
    inp.handbrake = want === 0 && Math.abs(speed) < 4 ? 1 : 0;
    if (speed < want - 0.5) { inp.throttle = Math.min(1, (want - speed) * 0.4 + 0.3); inp.brake = 0; }
    else if (speed > want + 2) { inp.throttle = 0; inp.brake = speed > 1.5 ? 1 : 0; }
    else { inp.throttle = 0; inp.brake = 0; }
  }

  // ------------------------------------------------------------------ officers
  function spawnOfficer(c, side, along = 0) {
    const r = c.phys.body.rotation(), p = c.phys.body.translation();
    const yaw = yawOf(r);
    const rx = Math.cos(yaw), rz = -Math.sin(yaw), fx = Math.sin(yaw), fz = Math.cos(yaw);
    let x = p.x + rx * side * 1.7 + fx * along, z = p.z + rz * side * 1.7 + fz * along;
    if(navigation){
      let exit=navigation.project({x,y:p.y,z,anchor:p,margin:.55});
      if(Math.hypot(exit.x-x,exit.z-z)>.7){
        const shift=along||(c.crew===2?-1.2:1.2);
        exit=navigation.project({x:p.x-rx*side*1.7+fx*shift,y:p.y,z:p.z-rz*side*1.7+fz*shift,anchor:p,margin:.55});
      }
      x=exit.x;z=exit.z;
    }
    const y = Math.max(gen.heightAt(x, z,p.y), p.y - 0.4);
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(x, y + CENTER, z));
    const collider = world.createCollider(RAPIER.ColliderDesc.capsule(HALF, RADIUS)
      .setCollisionGroups(OFFICER_GROUPS), body);
    const ctrl = world.createCharacterController(0.03);
    ctrl.enableAutostep(0.45, 0.2, true);
    ctrl.enableSnapToGround(0.45);
    ctrl.setMaxSlopeClimbAngle((52 * Math.PI) / 180);
    const human = createHuman(seed++, { district: 'police' });
    dressOfficer(human);
    const weapon = gunFor(ctx?.stars ?? 1, c.crew === 2 ? 1 : -1);
    const gun = createWeaponMesh(weapon.id);
    human.bones.handR.add(gun);
    group.add(human.mesh);
    const o = {
      kind: 'officer', human, gun, body, collider, ctrl, car: c, hp: 100, state: 'chase',
      post:new THREE.Vector3(x,y,z),
      feet: new THREE.Vector3(x, y, z), yaw: yaw + side * Math.PI / 2, vy: 0, vel: new THREE.Vector3(), wish: new THREE.Vector3(),
      speed: 0, aim: 0, pitch: 0, fireCd: 0.8 + Math.random(), los: false, losT: 0, bust: 0, blockedT: 0, detour: 0, detourT: 0,
      downT: 0, spin: 0, fly: new THREE.Vector3(), flinch: 0, wp: null, wpT: 0,
      weapon, clip: weapon.clip, reload: 0, burst: 0, flank: side >= 0 ? 1 : -1, crouch: 0, cover: false, peekT: Math.random() * 1.5,
      hitDir: new THREE.Vector3(), hitT: 0,
    };
    byBody.set(body.handle, o);
    officers.push(o);
    c.crew--;
    return o;
  }

  function removeOfficer(o) {
    byBody.delete(o.body.handle);
    world.removeCharacterController(o.ctrl);
    world.removeRigidBody(o.body);
    group.remove(o.human.mesh);
    o.human.mesh.geometry.dispose?.();
    officers.splice(officers.indexOf(o), 1);
  }

  function stepOfficer(o, dt) {
    if (o.state === 'down') {
      o.downT += dt;
      if (o.fly.lengthSq() > 0) {
        o.fly.y -= 18 * dt;
        o.feet.addScaledVector(o.fly, dt);
        const g = gen.heightAt(o.feet.x, o.feet.z,o.feet.y);
        if (o.feet.y <= g && o.fly.y < 0) { o.feet.y = g; o.fly.set(0, 0, 0); }
      }
      return;
    }
    const k = 10;
    o.vel.x += (o.wish.x - o.vel.x) * Math.min(1, dt * k);
    o.vel.z += (o.wish.z - o.vel.z) * Math.min(1, dt * k);
    o.vy -= 24 * dt;
    const pos = o.body.translation();
    const delta = { x: o.vel.x * dt, y: o.vy * dt, z: o.vel.z * dt };
    o.ctrl.computeColliderMovement(o.collider, delta, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, OFFICER_GROUPS);
    const m = o.ctrl.computedMovement();
    if (o.ctrl.computedGrounded() && o.vy < 0) o.vy = -1;
    // fell out of the world (a chunk's physics not in yet): stand on the height map
    let ny = pos.y + m.y;
    const g = gen.heightAt(pos.x + m.x, pos.z + m.z,pos.y-CENTER);
    if (ny - CENTER < g - 2) { ny = g + CENTER; o.vy = 0; }
    if(navigation&&ny-CENTER<g-.15){ny=g+CENTER;o.vy=0;}
    o.body.setNextKinematicTranslation({ x: pos.x + m.x, y: ny, z: pos.z + m.z });
    o.feet.set(pos.x + m.x, ny - CENTER, pos.z + m.z);
    o.speed = Math.hypot(m.x, m.z) / dt;
    const wishSp = Math.hypot(o.wish.x, o.wish.z);
    o.blockedT = wishSp > 1 && o.speed < wishSp * 0.3 ? o.blockedT + dt : Math.max(0, o.blockedT - dt);
  }

  /** A point near the player (at chest height) with a clear line from the officer and to the player, or null. */
  const eyeA = new THREE.Vector3(), wpB = new THREE.Vector3(), chest = new THREE.Vector3();
  function waypoint(o, target) {
    eyeA.set(o.feet.x, o.feet.y + 1.4, o.feet.z);
    chest.set(target.x, target.y + 1.2, target.z);
    const ignore = [o.body.handle, ...(ctx?.ignore ?? [])];
    let best = null, bd = Infinity;
    for (const r of [3, 6, 10]) for (let k = 0; k < 10; k++) {
      const a = (k / 10) * Math.PI * 2;
      wpB.set(target.x + Math.cos(a) * r, 0, target.z + Math.sin(a) * r);
      wpB.y = gen.heightAt(wpB.x, wpB.z,target.y) + 1.2;
      const cost = eyeA.distanceTo(wpB) + r;
      if (cost >= bd) continue;
      if (!clearLine(eyeA, wpB, ignore) || !clearLine(wpB, chest, ignore)) continue;
      bd = cost; best = wpB.clone();
    }
    return best;
  }

  /** Knock an officer down: shot dead, or hit by a car (`fly` velocity). */
  function down(o, fly) {
    if (o.state === 'down') return;
    o.state = 'down'; o.downT = 0; o.hp = 0; o.aim = 0;
    if (o.car) {o.car.lost++;if(o.car.lost>=o.car.crewMax)o.car.mode='dead';}
    o.collider.setEnabled(false);
    if (fly) { o.fly.copy(fly); o.spin = (Math.random() - 0.5) * 10; }
  }

  // ------------------------------------------------------------------ the physics step
  physics.onBeforeStep((dt) => {
    if (!ctx) return;
    for (const c of cars) { driveCruiser(c, dt, ctx); c.phys.step(dt); }
    for (const o of officers) stepOfficer(o, dt);
  });

  return {
    cars, officers, group,
    /** Who owns the rigid body behind a ray hit: a cruiser, an officer, or nothing. */
    ownerOf(collider) { const h = collider?.parent()?.handle; return h == null ? null : byBody.get(h) ?? null; },
    /** A bullet hits an officer. Returns 'down' when it kills. */
    shootOfficer(o, dmg, dir) {
      if (o.state === 'down') return null;
      o.hp -= dmg; o.flinch = 0.3;
      // stagger back from the hit; a hurt officer goes for cover
      o.vel.x += dir.x * 2.4; o.vel.z += dir.z * 2.4;
      o.hitDir.set(dir.x, 0, dir.z); o.hitT = 0.35;
      if (o.hp < 60 && o.peekT > 0) o.peekT = -0.01;
      o.burst = 0;
      if (o.hp <= 0) { down(o, new THREE.Vector3(dir.x * 2.6, 1.4, dir.z * 2.6)); return 'down'; }
      return 'hit';
    },
    shootCruiser(c, dmg) {
      if (c.mode === 'dead') return null;
      c.hp -= dmg;
      if (c.hp <= 0) { c.mode = 'dead'; return 'down'; }
      return 'hit';
    },
    /** Testing: put a cruiser on the road near the player now. */
    dispatch(player, camDir) { return spawnCruiser(player, camDir); },
    /** Testing: a roadblock ahead of a car at `player` moving along `vel`. */
    roadblock(player, vel) { return spawnRoadblock(player, vel); },
    clear() {
      for (const o of [...officers]) removeOfficer(o);
      for (const c of [...cars]) removeCruiser(c);
      ctx=null;dispatchT=1;blockT=5;damageBudget=8;
    },
    /**
     * Per frame, before the physics step.
     * P: { stars, feet, inCar, carPos, vel, speed, ignore[], camDir, armed, search, busy } (search: where they last saw
     * the player, once they have lost them; busy: being busted/wasted)
     * Returns { seen, bust (0..1+), shots: [{ dmg, from }], crimes: [{ type, at }] }.
     */
    update(dt, P) {
      ctx = P;
      const out = { seen: false, bust: 0, shots: [], crimes: [], sirenDist: Infinity };
      const target = P.inCar ? P.carPos : P.feet;
      const wanted = P.stars > 0 && !P.busy;
      if(!wanted)dispatchT=Math.min(dispatchT,1);
      damageBudget=Math.min(12,damageBudget+dt*(4+P.stars*1.5));
      // dispatch
      const want = wanted ? CRUISERS_BY_STARS[P.stars] : 0;
      const active = cars.filter((c) => c.mode === 'chase').length;
      if ((dispatchT -= dt) <= 0) {
        dispatchT = 3.5 - P.stars * 0.4;
        if (active < want && cars.length<8) spawnCruiser(target, P.camDir);
      }
      // from three stars, a car on the run meets roadblocks
      if (wanted && P.stars >= 3 && P.inCar && Math.abs(P.speed) > 8 && (blockT -= dt) <= 0) {
        blockT = 26 - P.stars * 2;
        if (cars.length<6&&!cars.some(c=>c.mode==='block')&&spawnRoadblock(target, P.vel)) events.emit('police:roadblock', {});
      }
      for (const c of [...cars]) {
        if(c.phys.hp<=0)c.mode='dead';
        const dist = c.root.position.distanceTo(target);
        if (!wanted && (c.mode === 'chase' || c.mode === 'block')) c.mode = 'leave';
        if (wanted && c.mode === 'leave') c.mode = 'chase';
        if (c.mode === 'leave' && c.crew + c.lost >= c.crewMax) c.leaveT += dt;
        // no closer for a long while (wedged somewhere, or lost in the grid): recall it; another is sent
        if (c.mode === 'chase' && c.crew === c.crewMax) {
          if (dist < c.best - 3) { c.best = dist; c.bestT = 0; } else c.bestT += dt;
          if (c.bestT > 14 && dist > 35) { removeCruiser(c); continue; }
        }
        const gone = dist > 270 || (c.mode === 'leave' && (dist > 110 || c.leaveT > 25)) || (c.mode === 'dead' && dist > 120);
        if (gone && !officers.some((o) => o.car === c && o.state !== 'down')) { removeCruiser(c); continue; }
        if (c.mode === 'block') {
          out.sirenDist = Math.min(out.sirenDist, dist);
          // the player got past (or round) it: back to the chase
          if (dist > 200) { c.mode = 'chase'; c.best = Infinity; }
        }
        if (c.mode === 'chase') {
          out.sirenDist = Math.min(out.sirenDist, dist);
          if (c.sees && dist < 45) out.seen = true;
          // bail out: close and slow (or the player has stopped)
          const playerSlow = !P.inCar || Math.abs(P.speed) < 4;
          if (c.crew === c.crewMax && c.lost === 0 && dist < 30 && Math.abs(c.speed) < 2.5 && playerSlow) { spawnOfficer(c, 1); spawnOfficer(c, -1); }
          // rammed by the player's car
          if (P.inCar && dist < 5.6 && c.hitCd <= 0) {
            const rel = Math.hypot(P.vel.x - c.phys.body.linvel().x, P.vel.z - c.phys.body.linvel().z);
            if (rel > 8 && Math.abs(P.speed) > Math.abs(c.speed)) { c.hitCd = 2.5; c.hp -= rel; out.crimes.push({ type: 'cruiserHit', at: c.root.position }); }
          }
        }
        if (c.mode === 'dead' && c.crew > 0) { while (c.crew > 0) spawnOfficer(c, c.crew === 2 ? 1 : -1); }
        c.visual.setLod(dist < 70 ? 0 : 1);
      }
      // officers
      // they shoot from three stars, or from two when the player has a gun out; otherwise they come to arrest
      const shootLevel = P.stars >= 3 || (P.stars > 0 && P.armed);
      for (const o of [...officers]) {
        const d = Math.hypot(target.x - o.feet.x, target.z - o.feet.z);
        if (o.state === 'down') {
          if (o.downT > 25 || d > 150) removeOfficer(o);
          continue;
        }
        // the player's car hits an officer
        if (P.inCar && d < 2.2 && Math.abs(P.speed) > 4) {
          down(o, new THREE.Vector3(P.vel.x * 0.75, Math.min(9, 2 + Math.abs(P.speed) * 0.25), P.vel.z * 0.75));
          out.crimes.push({ type: 'copDown', at: o.feet });
          continue;
        }
        const regroup=wanted&&o.car?.mode!=='block'&&P.inCar&&Math.abs(P.speed)>6&&d>32;
        if ((!wanted||regroup) && o.state === 'chase') o.state = 'return';
        if (wanted&&!regroup && o.state === 'return') o.state = 'chase';
        o.flinch = Math.max(0, o.flinch - dt);
        // line of sight, a few times a second
        if ((o.losT -= dt) <= 0) {
          o.losT = 0.3;
          o.los = d < 70 && clearLine(tmp.set(o.feet.x, o.feet.y + 1.5, o.feet.z), new THREE.Vector3(target.x, target.y + (P.inCar ? 0.9 : 1.2), target.z), [o.body.handle, ...P.ignore]);
        }
        if (o.state === 'chase' && o.los) out.seen = true;
        let goal = null, run = 5.4, shoot = false, faceTarget = false;
        if (o.state === 'chase') {
          const holdingBlock=o.car?.mode==='block'&&d>o.weapon.range;
          goal = holdingBlock?o.post:target;
          // no clear line to the player close by (a corner, a wall): head for a spot that sees both
          if (!holdingBlock&&!o.los && d < 30) {
            if ((o.wpT -= dt) <= 0) { o.wpT = 0.6; o.wp = waypoint(o, target); }
            if (o.wp) { goal = o.wp; if (Math.hypot(o.wp.x - o.feet.x, o.wp.z - o.feet.z) < 0.8) o.wp = null; }
          } else o.wp = null;
          const W = o.weapon;
          // reloading, or hurt and between bursts: get down behind the cruiser (the side away from the player)
          if (o.hp < 60 && shootLevel) { o.peekT -= dt; if (o.peekT < -2.2) o.peekT = 1.6; }
          let cover = null;
          if (o.car && o.car.mode !== 'leave' && shootLevel && (holdingBlock||o.reload > 0 || (o.hp < 60 && o.peekT < 0))) {
            const cp = o.car.root.position;
            const ax = cp.x - target.x, az = cp.z - target.z, al = Math.hypot(ax, az) || 1;
            cover = holdingBlock?o.post:tmp2.set(cp.x + (ax / al) * 2.5, cp.y, cp.z + (az / al) * 2.5);
            if (cover.distanceTo(o.feet) > 28) cover = null;
          }
          o.cover = !!cover;
          shoot = shootLevel && o.los && o.reload <= 0 && !cover && d < W.range && d > (P.stars >= 4 ? 1.5 : 3.6);
          if (cover) {
            goal = cover.distanceTo(o.feet) > 0.7 ? cover : null;
            run = 5.8;
          } else if (shoot && d < W.range * 0.7) {
            // fire while side-stepping round the player (each of a pair goes the other way), keeping some distance
            const tx = -(target.z - o.feet.z) / d * o.flank, tz = (target.x - o.feet.x) / d * o.flank;
            const back = d < 9 ? -1 : d > 16 ? 0.4 : 0;
            goal = tmp2.set(o.feet.x + (tx + ((target.x - o.feet.x) / d) * back) * 3, 0, o.feet.z + (tz + ((target.z - o.feet.z) / d) * back) * 3);
            run = o.hp < 35 ? 1.2 : 1.9;
            if (o.blockedT > 0.4) { o.flank = -o.flank; o.blockedT = 0; }
          }
          if (o.hp < 35) run = Math.min(run, 3);                   // limping
          if (d < (P.inCar ? 2.4 : 1.25)) { goal = null; faceTarget = true; }
          if (d < 6 && !cover) run = Math.min(run, 2.2);
          // the arrest: close beside a slow or stopped player
          const reach = P.inCar ? 3.4 : 2.1, slow = P.inCar ? Math.abs(P.speed) < 1.5 : P.speed < 2.4;
          o.bust = d < reach && slow && !P.busy && !P.firing && !P.armed ? o.bust + dt : Math.max(0, o.bust - dt * 2);
          out.bust = Math.max(out.bust, o.bust);
        } else {
          // back to the car (or just away, if it is gone)
          if (o.car && o.car.mode !== 'dead') {
            goal = o.car.root.position;
            if (o.feet.distanceTo(goal) < 2.6) { o.car.crew++; o.car.best = Infinity; removeOfficer(o); continue; }
          } else if (d > 70) { removeOfficer(o); continue; }
          else goal = tmp2.set(o.feet.x * 2 - target.x, 0, o.feet.z * 2 - target.z);
          run = 3.6;
          o.bust = 0;
        }
        // movement
        o.wish.set(0, 0, 0);
        if (goal) {
          let gx = goal.x - o.feet.x, gz = goal.z - o.feet.z;
          const gl = Math.hypot(gx, gz) || 1;
          gx /= gl; gz /= gl;
          if (o.blockedT > 0.6 && o.detourT <= 0) { o.detour = Math.random() < 0.5 ? 1.1 : -1.1; o.detourT = 1.2; o.blockedT = 0; }
          if (o.detourT > 0) {
            o.detourT -= dt;
            const c = Math.cos(o.detour), s = Math.sin(o.detour);
            [gx, gz] = [gx * c - gz * s, gx * s + gz * c];
          }
          if(navigation){
            const allowed=navigation.project({x:o.feet.x+gx*2,y:o.feet.y,z:o.feet.z+gz*2,anchor:o.feet});
            const dx=allowed.x-o.feet.x,dz=allowed.z-o.feet.z,len=Math.hypot(dx,dz);
            if(len>.15)o.wish.set(dx/len*run,0,dz/len*run);
          }else o.wish.set(gx * run, 0, gz * run);
        }
        // facing: toward the player when aiming, else along the way
        const wantAim = shoot || (o.state === 'chase' && shootLevel && o.los && d < 32);
        o.aim += ((wantAim ? 1 : 0) - o.aim) * Math.min(1, dt * 6);
        let face = o.yaw;
        if (wantAim || faceTarget) face = Math.atan2(target.x - o.feet.x, target.z - o.feet.z);
        else if (Math.hypot(o.wish.x, o.wish.z) > 0.3) face = Math.atan2(o.wish.x, o.wish.z);
        o.yaw += wrap(face - o.yaw) * Math.min(1, dt * 10);
        o.pitch = Math.atan2((target.y + (P.inCar ? 0.8 : 1.2)) - (o.feet.y + 1.4), Math.max(1, d));
        // fire: bursts, pellets, a magazine and reloads; worse aim against a fast or distant target, or when hurt
        o.fireCd -= dt;
        o.hitT = Math.max(0, o.hitT - dt);
        if (o.reload > 0 && (o.reload -= dt) <= 0) { o.reload = 0; o.clip = o.weapon.clip; }
        o.crouch += ((o.cover && !goal ? 1 : 0) - o.crouch) * Math.min(1, dt * 8);
        if (shoot && o.aim > 0.85 && o.fireCd <= 0 && o.flinch <= 0 && !P.busy) {
          const W = o.weapon;
          o.human.mesh.updateWorldMatrix(true,true);
          const from=muzzleOf(o.gun,new THREE.Vector3());
          const chest=new THREE.Vector3(target.x,target.y+(P.inCar?.9:1.25),target.z);
          if(!clearLine(from,chest,[o.body.handle,...P.ignore])){o.losT=0;o.burst=0;continue;}
          if (o.burst <= 0) o.burst = W.burst;
          o.burst--;
          o.fireCd = o.burst > 0 ? W.gap : (W.cd[0] + Math.random() * (W.cd[1] - W.cd[0])) * (1.2 - P.stars * 0.06);
          fx.flash(from);
          let dmg = 0;
          for (let k = 0; k < W.pellets; k++) {
            const hitChance = THREE.MathUtils.clamp(W.acc - d * W.fall - Math.abs(P.speed) * 0.028 - (P.inCar ? 0.08 : 0) - (o.hp < 60 ? 0.08 : 0) - (P.firing ? 0.06 : 0), 0.08, 0.85);
            const hit = Math.random() < hitChance;
            const aimAt = new THREE.Vector3(target.x, target.y + (P.inCar ? 0.9 : 1.25), target.z);
            if (!hit) aimAt.add(new THREE.Vector3(Math.random() - 0.5, Math.random() * 0.8 - 0.3, Math.random() - 0.5).multiplyScalar(2.6));
            if (k < 2) fx.tracer(from, aimAt, true);
            if (!hit && k < 2) fx.impact(aimAt);
            if (hit) dmg += W.dmg * (1 + (P.stars - 1) * 0.15) * (P.inCar ? 0.55 : 1);
          }
          onShot?.(from, d);
          if (dmg > 0&&damageBudget>0){const applied=Math.min(dmg,damageBudget);damageBudget-=applied;out.shots.push({dmg:applied,from});}
          if (--o.clip <= 0) { o.reload = W.reload; o.burst = 0; }
        }
      }
      return out;
    },
    /** Per frame, after physics: visuals follow, people animate. */
    sync(dt) {
      for (const c of cars) syncCar(c);
      for (const o of officers) {
        const m = o.human.mesh;
        m.position.copy(o.feet);
        if (o.state === 'down') {
          if (o.fly.lengthSq() > 0) m.rotation.x += o.spin * dt;
          else { m.rotation.x += (-Math.PI / 2 - m.rotation.x) * Math.min(1, dt * 8); m.position.y += 0.15; }
          m.rotation.y = o.yaw;
          o.human.animate(dt, { speed: 0, grounded: true });
          // limp: arms and legs thrown out
          const b = o.human.bones;
          b.armL.rotation.z = 1.2; b.armR.rotation.z = -1.0; b.armL.rotation.x = -0.6;
          b.thighL.rotation.z = 0.25; b.thighR.rotation.z = -0.15; b.shinR.rotation.x = 0.7;
          continue;
        }
        m.rotation.set(0, o.yaw, 0);
        o.human.animate(dt, { speed: o.speed, grounded: true });
        if (o.aim > 0.02) aimPose(o.human, o.pitch, o.aim);
        if (o.flinch > 0) o.human.bones.spine.rotation.x -= o.flinch * 0.8;
        if (o.hitT > 0) {
          // lean away from the bullet
          const k = o.hitT / 0.35, side = o.hitDir.x * Math.cos(o.yaw) - o.hitDir.z * Math.sin(o.yaw);
          o.human.bones.chest.rotation.z += side * 0.5 * k;
          o.human.bones.head.rotation.x -= 0.3 * k;
        }
        if (o.crouch > 0.02) {
          // down behind the car
          const b = o.human.bones, c = o.crouch;
          m.position.y -= 0.42 * c;
          b.thighL.rotation.x -= 1.5 * c; b.thighR.rotation.x -= 1.5 * c;
          b.shinL.rotation.x += 1.9 * c; b.shinR.rotation.x += 1.9 * c;
          b.spine.rotation.x += 0.35 * c;
        }
      }
    },
  };
}
