// Headless vehicle tuning: acceleration, top speed, braking and a steady turn on flat ground.
import { createPhysics } from '../src/physics/physics.js';
import { createVehiclePhysics, CAR_SPECS } from '../src/vehicles/vehiclePhysics.js';

const physics = await createPhysics();
const { RAPIER, world } = physics;
const ground = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
world.createCollider(RAPIER.ColliderDesc.cuboid(5000, 0.5, 5000).setTranslation(0, -0.5, 0), ground);
for (const [idx, spec] of CAR_SPECS.entries()) {
  const car = createVehiclePhysics(physics, spec, { x: idx * 40, y: 0.5, z: 0, yaw: 0 });
  const run = (sec, setup) => { setup(); let s; for (let t = 0; t < sec * 60; t++) { s = car.step(1 / 60); world.step(); } return s; };
  run(2, () => Object.assign(car.input, { throttle: 0, brake: 0, steer: 0 }));
  const y0 = car.body.translation().y;
  let t100 = null;
  for (let t = 0; t < 60 * 30; t++) { car.input.throttle = 1; car.step(1 / 60); world.step(); if (t100 === null && car.speed() > 27.8) t100 = t / 60; }
  const top = car.speed();
  let stopT = 0; car.input.throttle = 0; car.input.brake = 1;
  const start = car.body.translation().z;
  while (car.speed() > 0.5 && stopT < 20) { car.step(1 / 60); world.step(); stopT += 1 / 60; }
  const dist = car.body.translation().z - start;
  car.input.brake = 0;
  // turn at ~15 m/s
  for (let t = 0; t < 60 * 6; t++) { car.input.throttle = car.speed() < 15 ? 0.6 : 0; car.step(1 / 60); world.step(); }
  car.input.steer = 1;
  let lat = 0; const p0 = car.body.translation();
  for (let t = 0; t < 60 * 4; t++) { car.input.throttle = car.speed() < 15 ? 0.6 : 0; car.step(1 / 60); world.step(); }
  const r = car.body.rotation();
  console.log(`${spec.name}: rest y ${y0.toFixed(2)} 0-100 ${t100?.toFixed(1)}s top ${(top * 3.6).toFixed(0)} km/h stop ${stopT.toFixed(1)}s/${dist.toFixed(0)}m turn speed ${car.speed().toFixed(1)} upright ${(1 - 2 * (r.x * r.x + r.z * r.z)).toFixed(2)} susp ${car.ctrl.wheelSuspensionLength(0)?.toFixed(2)}`);
}
