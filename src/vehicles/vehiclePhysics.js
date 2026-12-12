// Drivable car on Rapier's ray-cast vehicle controller: four sprung wheels, rear-wheel drive, speed-sensitive
// steering, a handbrake that lets the rear step out, aero drag and downforce, and anti-roll that keeps it on
// its wheels in fast corners. No rendering here, so it can be tuned headless (tools/vehicle-test.mjs).
import { GROUP, groups } from '../physics/physics.js';

// Body origin = ground level under the car at rest. Wheel mount y and rest length put the wheel centres at radius.
export const CAR_SPECS = [
  { name: 'Sedan', mass: 1400, half: [0.88, 0.36, 2.25], cy: 0.72, wheelZ: 1.4, track: 0.8, radius: 0.34, engine: 8200, brake: 60, grip: 2.6, top: 50, steer: 0.55 },
  { name: 'Coupe', mass: 1300, half: [0.9, 0.3, 2.15], cy: 0.62, wheelZ: 1.36, track: 0.82, radius: 0.34, engine: 9200, brake: 70, grip: 3.0, top: 66, steer: 0.5 },
  { name: 'SUV', mass: 1950, half: [0.95, 0.48, 2.35], cy: 0.95, wheelZ: 1.45, track: 0.84, radius: 0.4, engine: 10400, brake: 75, grip: 2.4, top: 46, steer: 0.52 },
  { name: 'Cab', mass: 1450, half: [0.88, 0.36, 2.25], cy: 0.72, wheelZ: 1.4, track: 0.8, radius: 0.34, engine: 7800, brake: 60, grip: 2.6, top: 48, steer: 0.55 },
  { name: 'Hatchback', mass: 1150, half: [0.84, 0.36, 1.93], cy: 0.72, wheelZ: 1.25, track: 0.76, radius: 0.32, engine: 7200, brake: 60, grip: 2.7, top: 46, steer: 0.58 },
  { name: 'Pickup', mass: 2100, half: [0.98, 0.42, 2.62], cy: 0.95, wheelZ: 1.75, track: 0.86, radius: 0.42, engine: 11500, brake: 75, grip: 2.4, top: 46, steer: 0.5 },
  { name: 'Supercar', mass: 1350, half: [0.96, 0.27, 2.2], cy: 0.55, wheelZ: 1.38, track: 0.86, radius: 0.35, engine: 14000, brake: 90, grip: 3.5, top: 88, steer: 0.48 },
  { name: 'Van', mass: 2300, half: [0.96, 0.5, 2.45], cy: 0.95, wheelZ: 1.65, track: 0.86, radius: 0.38, engine: 10500, brake: 72, grip: 2.3, top: 40, steer: 0.5 },
  { name: 'Police Cruiser', mass: 1500, half: [0.88, 0.36, 2.25], cy: 0.72, wheelZ: 1.4, track: 0.8, radius: 0.34, engine: 10500, brake: 70, grip: 2.8, top: 60, steer: 0.55 },
];
// Rideable motorbikes: the same ray-cast controller on a narrow track (two wheel pairs ~0.4 m apart), light, with a
// low centre of mass and an upright spring so the body stays level; the lean is drawn on the visual (vehicles.js).
export const MOTO_RIDE_SPECS = {
  scooter: { name: 'Delivery scooter', moto: 'scooter', mass: 240, half: [0.34, 0.42, 0.95], cy: 0.6, com: 0.35, wheelZ: 0.67, wheelZr: -0.66, track: 0.2, radius: 0.27,
    engine: 1500, brake: 7, grip: 2.4, top: 24, steer: 0.5, upright: 40, aero: 0.25 },
  bike: { name: 'Commuter bike', moto: 'bike', mass: 260, half: [0.36, 0.42, 0.98], cy: 0.6, com: 0.38, wheelZ: 0.66, wheelZr: -0.64, track: 0.2, radius: 0.3,
    engine: 2300, brake: 8, grip: 2.6, top: 33, steer: 0.46, upright: 40, aero: 0.25 },
};
const REST = 0.3;
const MOUNT = (spec) => spec.radius + REST + 0.04;

export function createVehiclePhysics(physics, spec, { x, y, z, yaw = 0 }) {
  const { RAPIER, world } = physics;
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic()
    .setTranslation(x, y, z)
    .setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) })
    .setLinearDamping(0.05).setAngularDamping(0.6).setCanSleep(false).setCcdEnabled(true));
  const [hx, hy, hz] = spec.half;
  const m = spec.mass;
  const inertia = { x: (m / 12) * ((hy * 2) ** 2 + (hz * 2) ** 2) * 1.2, y: (m / 12) * ((hx * 2) ** 2 + (hz * 2) ** 2) * 1.2, z: (m / 12) * ((hx * 2) ** 2 + (hy * 2) ** 2) * 1.2 };
  const collider = world.createCollider(RAPIER.ColliderDesc.roundCuboid(hx - 0.08, hy - 0.08, hz - 0.08, 0.08)
    .setTranslation(0, spec.cy, 0)
    // Rapier expects collider-local COM; the tuning value is chassis/ground-local.
    .setMassProperties(m, { x: 0, y: (spec.com ?? 0.42) - spec.cy, z: 0.05 }, inertia, { w: 1, x: 0, y: 0, z: 0 })
    .setFriction(0.4).setRestitution(0.1)
    .setCollisionGroups(groups(GROUP.VEHICLE))
    .setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS), body);
  const ctrl = world.createVehicleController(body);
  const mount = MOUNT(spec);
  const wheels = [
    [spec.track, spec.wheelZ], [-spec.track, spec.wheelZ], [spec.track, spec.wheelZr ?? -spec.wheelZ], [-spec.track, spec.wheelZr ?? -spec.wheelZ],
  ];
  wheels.forEach(([wx, wz], i) => {
    ctrl.addWheel({ x: wx, y: mount, z: wz }, { x: 0, y: -1, z: 0 }, { x: -1, y: 0, z: 0 }, REST, spec.radius);
    ctrl.setWheelSuspensionStiffness(i, 34);
    ctrl.setWheelSuspensionCompression(i, 3.2);
    ctrl.setWheelSuspensionRelaxation(i, 3.8);
    ctrl.setWheelMaxSuspensionTravel(i, 0.3);
    ctrl.setWheelMaxSuspensionForce(i, 1e6);
    ctrl.setWheelFrictionSlip(i, spec.grip);
    ctrl.setWheelSideFrictionStiffness(i, 1.0);
  });
  // Suspension rests on scenery, never another car, a pedestrian or a sensor.
  // Native flags also avoid reading raw collider properties inside Rapier's mutable query callback.
  const wheelFilter = RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC
    | RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC | RAPIER.QueryFilterFlags.EXCLUDE_SENSORS;

  const input = { throttle: 0, brake: 0, steer: 0, handbrake: 0 };
  let steer = 0, prevSpeed = 0, load = 0, hp = 100, hitCd = 0, primed = false;
  const v = { x: 0, y: 0, z: 0 };
  let api = null;   // the returned object (its onImpact is set by the owner)

  function step(dt) {
    const lin = body.linvel();
    const rot = body.rotation();
    // forward vector of the body (+z local)
    const fx = 2 * (rot.x * rot.z + rot.w * rot.y), fz = 1 - 2 * (rot.x * rot.x + rot.y * rot.y);
    const speed = lin.x * fx + lin.z * fz;          // signed forward speed
    const abs = Math.abs(speed);
    // a crash: the velocity jumped more in one step than tyres or brakes can do (only a collision does that)
    hitCd -= dt;
    const jolt = primed ? Math.hypot(lin.x - v.x, (lin.y - v.y) * 0.5, lin.z - v.z) : 0;   // landings count half
    primed = true;
    if (jolt > 2.6 && hitCd <= 0) {
      hitCd = 0.25;
      const hit = jolt - 2.6;
      hp = Math.max(0, hp - hit * (spec.armor ?? 5));
      api.onImpact?.(hit, jolt);
      impactListener?.(api, hit, jolt);
    }
    // weight transfer: braking loads the front tyres, accelerating the rear (grip follows the load)
    const accel = (speed - prevSpeed) / Math.max(dt, 1e-3);
    prevSpeed = speed;
    load += (clamp(-accel / 9.81, -0.6, 0.6) - load) * Math.min(1, dt * 6);
    // throttle drives, brake brakes when rolling forward and reverses when (nearly) stopped
    let engine = 0, brake = 0;
    if (input.throttle > 0) {
      if (speed < -1) brake = spec.brake * input.throttle; else engine = spec.engine * input.throttle * (1 - Math.min(1, Math.max(0, speed / spec.top)) ** 2);
      engine *= hp <= 0 ? 0 : 0.35 + 0.65 * (hp / 100);         // a wrecked engine loses power, then dies
    }
    if (input.brake > 0) {
      if (speed > 1) brake = Math.max(brake, spec.brake * input.brake); else engine = -spec.engine * 0.45 * input.brake * (speed > -12 ? 1 : 0);
    }
    if (!input.throttle && !input.brake) brake = 4;                 // engine braking / rolling resistance
    const maxSteer = spec.steer / (1 + abs / 14);
    steer += (input.steer * maxSteer - steer) * Math.min(1, dt * 9);
    // power oversteer: hard throttle while turning at moderate speed lets the tail step out
    const powerSlide = !spec.moto && input.throttle > 0.8 && abs > 6 && abs < 30 && Math.abs(input.steer) > 0.35 ? 0.72 : 1;
    for (let i = 0; i < 4; i++) {
      const rear = i >= 2;
      const grip = spec.grip * (spec.moto ? 1 : rear ? 1 - load * 0.35 : 1 + load * 0.35);
      ctrl.setWheelEngineForce(i, rear ? engine * 0.5 : 0);
      ctrl.setWheelSteering(i, rear ? 0 : steer);
      ctrl.setWheelBrake(i, rear && input.handbrake ? spec.brake * 1.5 : brake * (rear ? 0.6 : 1));
      ctrl.setWheelFrictionSlip(i, rear && input.handbrake ? grip * 0.45 : grip);
      ctrl.setWheelSideFrictionStiffness(i, rear && input.handbrake ? 0.45 : rear ? powerSlide : 1.0);
    }
    ctrl.updateVehicle(dt, wheelFilter);
    // aero drag and downforce
    const sp2 = lin.x * lin.x + lin.y * lin.y + lin.z * lin.z;
    const sp = Math.sqrt(sp2);
    if (sp > 0.1) {
      const drag = 0.42 * (spec.aero ?? 1) * sp * dt;
      body.applyImpulse({ x: -lin.x * drag, y: -lin.y * drag, z: -lin.z * drag }, true);
    }
    let grounded = 0;
    for (let i = 0; i < 4; i++) grounded += ctrl.wheelIsInContact(i) ? 1 : 0;
    if (grounded >= 2) body.applyImpulse({ x: 0, y: -sp2 * 1.4 * (spec.aero ?? 1) * dt, z: 0 }, true);
    // keep it upright in hard corners: damp roll rate a little
    const av = body.angvel();
    const rx = 1 - 2 * (rot.y * rot.y + rot.z * rot.z), rz = 2 * (rot.x * rot.z - rot.w * rot.y);   // right vector (+x local)
    const rollRate = av.x * fx + av.z * fz;
    if (spec.upright) {
      // a bike: spring the body back level about its forward axis (the rider balances it), damped
      const ry = 2 * (rot.x * rot.y + rot.w * rot.z);           // up-component of the right vector = sin(roll)
      const k = (ry * spec.upright + rollRate * spec.upright * 0.25) * m * dt;
      body.applyTorqueImpulse({ x: -fx * k, y: 0, z: -fz * k }, true);
    }
    if (grounded >= 3) body.applyTorqueImpulse({ x: -fx * rollRate * m * 0.6 * dt, y: 0, z: -fz * rollRate * m * 0.6 * dt }, true);
    v.x = lin.x; v.y = lin.y; v.z = lin.z;
    return { speed, grounded };
  }

  api = {
    onImpact: null,
    body, collider, ctrl, spec, input, mount,
    /** Body condition 0..100: crashes take it down; under 35 the engine smokes, at 0 it is dead. */
    get hp() { return hp; },
    repair() { hp = 100; },
    /** -0.6..0.6: positive while braking (weight forward), negative while accelerating. */
    get load() { return load; },
    get steer() { return steer; },
    step,
    speed() {
      const lin = body.linvel(), rot = body.rotation();
      return lin.x * 2 * (rot.x * rot.z + rot.w * rot.y) + lin.z * (1 - 2 * (rot.x * rot.x + rot.y * rot.y));
    },
    /** Upright again, on the spot (R key after a roll). */
    reset() {
      const p = body.translation(), rot = body.rotation();
      const yaw = Math.atan2(2 * (rot.w * rot.y + rot.x * rot.z), 1 - 2 * (rot.y * rot.y + rot.x * rot.x));
      body.setTranslation({ x: p.x, y: p.y + 1.5, z: p.z }, true);
      body.setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }, true);
      body.setLinvel({ x: 0, y: 0, z: 0 }, true);
      body.setAngvel({ x: 0, y: 0, z: 0 }, true);
      primed = false;
    },
    dispose() {
      world.removeVehicleController(ctrl);
      world.removeRigidBody(body);
    },
  };
  return api;
}

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
let impactListener = null;
/** One listener for every vehicle's crashes: (vehicle physics, hit strength, jolt in m/s). */
export function onVehicleImpact(fn) { impactListener = fn; }
