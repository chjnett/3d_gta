// The player on foot: a capsule moved by Rapier's kinematic character controller (steps, slopes, snapping to
// the ground), with its own gravity, jump, sprint and swimming at sea level, and a procedurally animated person.
import * as THREE from 'three/webgpu';
import { createHuman } from '../characters/human.js';
import { GROUP, groups } from '../physics/physics.js';
import { SEA } from '../world/gen.js';

const HALF = 0.55, RADIUS = 0.32, CENTER = HALF + RADIUS + 0.02;

export function createPlayer({ physics, scene, spawn }) {
  const { RAPIER, world } = physics;
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(spawn.x, spawn.y + CENTER, spawn.z));
  const collider = world.createCollider(RAPIER.ColliderDesc.capsule(HALF, RADIUS).setCollisionGroups(groups(GROUP.PLAYER, 0xffff & ~GROUP.PLAYER)), body);
  const controller = world.createCharacterController(0.03);
  controller.enableAutostep(0.45, 0.2, true);
  controller.enableSnapToGround(0.45);
  controller.setMaxSlopeClimbAngle((52 * Math.PI) / 180);
  controller.setMinSlopeSlideAngle((60 * Math.PI) / 180);
  controller.setApplyImpulsesToDynamicBodies(true);
  controller.setCharacterMass(80);

  const human = createHuman(7, { hero: true });
  scene.add(human.mesh);

  const state = {
    yaw: spawn.yaw ?? 0, vy: 0, grounded: false, speed: 0, swimming: false, active: true,
    feet: new THREE.Vector3(spawn.x, spawn.y, spawn.z), prev: new THREE.Vector3(spawn.x, spawn.y, spawn.z),
    vel: new THREE.Vector3(), wish: new THREE.Vector3(),
  };
  let jumpQueued = false;

  /** Per frame: read input relative to the camera's yaw. */
  function input(inp, camYaw) {
    const f = inp.axis('KeyS', 'KeyW'), r = inp.axis('KeyA', 'KeyD');
    const len = Math.hypot(f, r);
    const sprint = inp.held('ShiftLeft') || inp.held('ShiftRight');
    const walk = inp.held('AltLeft') || inp.held('KeyC');
    const target = len ? (sprint ? 7.4 : walk ? 1.7 : 4.3) : 0;
    // camera forward is -z rotated by yaw
    const sx = Math.sin(camYaw), cz = Math.cos(camYaw);
    const fx = -sx, fz = -cz, rx = cz, rz = -sx;
    state.wish.set((fx * f + rx * r) / (len || 1), 0, (fz * f + rz * r) / (len || 1)).multiplyScalar(target * (state.swimming ? 0.45 : 1));
    if (inp.pressed('Space')) jumpQueued = true;
  }

  function step(dt) {
    if (!state.active) return;
    // ease toward the wished velocity: quick on the ground, sluggish in the air
    const k = state.grounded ? 12 : 2.5;
    state.vel.x += (state.wish.x - state.vel.x) * Math.min(1, dt * k);
    state.vel.z += (state.wish.z - state.vel.z) * Math.min(1, dt * k);
    const pos = body.translation();
    const feetY = pos.y - CENTER;
    state.swimming = feetY < SEA - 1.25;
    if (state.swimming) {
      state.vy += ((SEA - 1.3 - feetY) * 3 - state.vy) * Math.min(1, dt * 4);
      if (jumpQueued) state.vy = 2.5;
    } else {
      state.vy -= 24 * dt;
      if (jumpQueued && state.grounded) { state.vy = 7.6; state.grounded = false; }
    }
    jumpQueued = false;
    const delta = { x: state.vel.x * dt, y: state.vy * dt, z: state.vel.z * dt };
    controller.computeColliderMovement(collider, delta, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS);
    const m = controller.computedMovement();
    state.grounded = controller.computedGrounded();
    if (state.grounded && state.vy < 0) state.vy = -1;
    // hit a ceiling
    if (state.vy > 0 && m.y < delta.y * 0.5) state.vy = 0;
    state.prev.copy(state.feet);
    body.setNextKinematicTranslation({ x: pos.x + m.x, y: pos.y + m.y, z: pos.z + m.z });
    state.feet.set(pos.x + m.x, pos.y + m.y - CENTER, pos.z + m.z);
    state.speed = Math.hypot(m.x, m.z) / dt;
  }

  /** Per frame, after physics: face the way we move, animate, place the mesh. */
  function update(dt, alpha = 1) {
    if (!state.active) return;
    const v = state.wish;
    if (Math.hypot(v.x, v.z) > 0.3) {
      const want = Math.atan2(v.x, v.z);
      let d = want - state.yaw;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      state.yaw += d * Math.min(1, dt * 10);
    }
    const p = state.prev.clone().lerp(state.feet, alpha);
    human.mesh.position.copy(p);
    if (state.swimming) human.mesh.position.y += 0.1;
    human.mesh.rotation.y = state.yaw;
    human.animate(dt, { speed: state.speed, grounded: state.grounded || state.swimming });
  }

  function teleport(x, y, z) {
    body.setTranslation({ x, y: y + CENTER, z }, true);
    body.setNextKinematicTranslation({ x, y: y + CENTER, z });
    state.feet.set(x, y, z); state.prev.copy(state.feet); state.vy = 0; state.vel.set(0, 0, 0);
  }

  function setActive(on, at) {
    state.active = on;
    human.mesh.visible = on;
    collider.setEnabled(on);
    if (on && at) teleport(at.x, at.y, at.z);
  }

  return {
    state, body, collider, human, input, step, update, teleport, setActive,
    get position() { return state.feet; },
  };
}
