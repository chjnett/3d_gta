// Cars the player can take: parked cars stream in with their chunks (one static mesh and a box collider each),
// and become real Rapier vehicles the moment the player gets in. Cars the player has driven stay in the world.
import * as THREE from 'three/webgpu';
import { glbCarReady, createGlbParked, setParkedLod } from '../vehicles/glbCars.js';
import { uniform } from 'three/tsl';
import { carGeometry, carMaterial, createCarVisual } from '../vehicles/carModel.js';
import { createVehiclePhysics, CAR_SPECS, MOTO_RIDE_SPECS } from '../vehicles/vehiclePhysics.js';
import { createMotoVisual, motosReady } from '../vehicles/motoModel.js';
import { Rng } from '../lib/core.js';
import { SPORTS_SPEC, createSportsCarVisual } from '../vehicles/sportsCar.js';
import { events } from '../core/events.js';

const MODEL_OFFSET = 0.08;
const MOTO_OFFSET = 0.11;      // a bike's body origin rests this far below the road (the car models sit 0.08 into it)

export function createVehicleSystem({ scene, physics, atmosphere, interactions }) {
  const { RAPIER, world } = physics;
  const parkedByChunk = new Map();
  const driven = [];          // dynamic vehicles
  const group = new THREE.Group();
  group.name = 'vehicles';
  scene.add(group);

  function spawnDynamic({ model, color, x, y, z, yaw }) {
    const sports = model === 'sports';                // the Blender-built berlinetta (vehicles/sportsCar.js)
    const moto = typeof model === 'string' && MOTO_RIDE_SPECS[model] ? model : null;   // 'scooter' | 'bike' (motoModel.js)
    const spec = sports ? SPORTS_SPEC : moto ? MOTO_RIDE_SPECS[moto] : CAR_SPECS[model];
    const brake = uniform(0);
    const visual = sports ? createSportsCarVisual(atmosphere, { brake })
      : moto ? createMotoVisual(moto, new Rng(color ?? 1), atmosphere, { rider: false })
      : createCarVisual(model, color, atmosphere, { brake, interior: true });
    const root = new THREE.Group();
    visual.group.position.y = moto ? MOTO_OFFSET : MODEL_OFFSET;  // the wheels below take it back off
    root.add(visual.group);
    group.add(root);
    const phys = createVehiclePhysics(physics, spec, { x, y: y + 0.15, z, yaw });
    const v = {
      model, color, spec, phys, visual, root, brake, name: spec.name, occupied: false, moto, lean: 0,
      position: new THREE.Vector3(), quaternion: new THREE.Quaternion(), yaw,
      get speed() { return phys.speed(); },
    };
    v.unregister = interactions.register({
      position: () => v.position, radius: moto ? 2.2 : 3.2, label: moto ? `Ride the ${spec.name}` : `Get in the ${spec.name}`,
      enabled: () => !v.occupied, action: () => v,
    });
    driven.push(v);
    syncVisual(v);
    // keep at most four cars the player has left behind
    const idle = driven.filter((d) => !d.occupied);
    if (idle.length > 4) removeDynamic(idle[0]);
    return v;
  }

  function removeDynamic(v) {
    v.unregister();
    v.phys.dispose();
    group.remove(v.root);
    driven.splice(driven.indexOf(v), 1);
  }

  function syncVisual(v) {
    const t = v.phys.body.translation(), r = v.phys.body.rotation();
    v.position.set(t.x, t.y, t.z);
    v.quaternion.set(r.x, r.y, r.z, r.w);
    v.root.position.copy(v.position);
    v.root.quaternion.copy(v.quaternion);
    v.yaw = Math.atan2(2 * (r.w * r.y + r.x * r.z), 1 - 2 * (r.y * r.y + r.x * r.x));
    const ctrl = v.phys.ctrl;
    v.visual.updateInstruments?.(v.phys.speed());
    if (v.moto) return syncMoto(v, ctrl);
    v.visual.wheels.forEach((w, i) => {
      const susp = ctrl.wheelSuspensionLength(i) ?? 0.26;
      w.pivot.position.y = v.phys.mount - susp - MODEL_OFFSET;
      w.pivot.rotation.y = i < 2 ? v.phys.steer : 0;
      if (v.visual.steering) v.visual.steering.rotation.z = -v.phys.steer * 2.6;   // the wheel turns ~2.6× the road wheels
      w.spin.rotation.x = ctrl.wheelRotation(i) ?? 0;
    });
    // the driver's door swings open as you get in or out, then shuts behind you
    if (v.visual.setDoor && v.doorAt != null) {
      const t = (performance.now() - v.doorAt) / 1000;
      const e = (x) => x * x * (3 - 2 * x);
      const open = t < 0.35 ? e(t / 0.35) : t < 1.0 ? 1 : t < 1.45 ? 1 - e((t - 1.0) / 0.45) : 0;
      v.visual.setDoor(0, open);
      if (t >= 1.45) v.doorAt = null;
    }
  }

  /** A bike: two wheels (front on the steered pair, rear on the driven pair) and the lean drawn into the turn. */
  function syncMoto(v, ctrl) {
    const now = performance.now(), dt = Math.min(0.1, (now - (v.lastSync ?? now)) / 1000);
    v.lastSync = now;
    const [front, rear] = v.visual.wheels;
    for (const [w, i] of [[front, 0], [rear, 2]]) {
      const susp = (ctrl.wheelSuspensionLength(i) + ctrl.wheelSuspensionLength(i + 1)) / 2 || 0.26;
      w.pivot.position.y = v.phys.mount - susp - MOTO_OFFSET;
      w.spin.rotation.x = ctrl.wheelRotation(i) ?? 0;
    }
    // roll ≈ atan(v·ω/g) (positive leans left), eased; parked bikes rest a little on the stand
    const speed = v.phys.speed(), yawRate = v.phys.body.angvel().y;
    const want = v.occupied ? Math.max(-0.7, Math.min(0.7, Math.atan((speed * yawRate) / 9.81))) : -0.12;
    v.lean += (want - v.lean) * Math.min(1, dt * 6);
    v.visual.setLean(v.lean, v.phys.steer);
    v.visual.setLod(0);
  }

  // ---------------------------------------------------------------- parked bikes: a few curb slots hold a scooter or a bike
  const motoSlot = (x, z) => {
    const h = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453;
    const f = h - Math.floor(h);
    return f < 0.07 ? (f < 0.05 ? 'scooter' : 'bike') : null;
  };
  function addParkedMoto(car) {
    const visual = createMotoVisual(car.moto, new Rng(car.color + 7), atmosphere, { rider: false });
    visual.group.position.set(car.x, car.y, car.z);
    visual.group.rotation.y = car.yaw + 0.25;
    visual.setLean(-0.12);
    visual.setLod(1);
    group.add(visual.group);
    car.mesh = visual.group;
    car.yaw += 0.25;
    return visual;
  }

  // ---------------------------------------------------------------- parked cars per chunk
  function onContent(c) {
    const p = c.content.parked;
    const list = [];
    for (let i = 0; i < p.length; i += 6) {
      const car = { x: p[i], y: p[i + 1], z: p[i + 2], yaw: p[i + 3], model: p[i + 4], color: p[i + 5], claimed: false };
      car.moto = motosReady() ? motoSlot(car.x, car.z) : null;
      if (car.moto) {
        car.visual = addParkedMoto(car);
        car.chunk = c;
        car.pos = new THREE.Vector3(car.x, car.y, car.z);
        car.unregister = interactions.register({
          position: () => car.pos, radius: 2.2, label: `Ride the ${MOTO_RIDE_SPECS[car.moto].name}`,
          enabled: () => !car.claimed, action: () => claim(car),
        });
        list.push(car);
        continue;
      }
      const glb = glbCarReady(car.model);
      const mesh = glb ? createGlbParked(car.model, car.color, atmosphere) : new THREE.Mesh(carGeometry(car.model, { withWheels: true, lod: 1 }).body, carMaterial(car.color, atmosphere));
      car.glb = glb;
      car.lod = glb ? 0 : 1;
      mesh.position.set(car.x, car.y + 0.02, car.z);
      mesh.rotation.y = car.yaw;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.name = 'parked-car';
      group.add(mesh);
      car.mesh = mesh;
      car.chunk = c;
      car.pos = new THREE.Vector3(car.x, car.y, car.z);
      car.unregister = interactions.register({
        position: () => car.pos, radius: 3.2, label: `Get in the ${CAR_SPECS[car.model].name}`,
        enabled: () => !car.claimed, action: () => claim(car),
      });
      list.push(car);
    }
    parkedByChunk.set(c.key, list);
    if (c.physics) onPhysics(c, true);
  }

  function onPhysics(c, on) {
    const list = parkedByChunk.get(c.key);
    if (!list) return;
    for (const car of list) {
      if (on && !car.body && !car.claimed) {
        const spec = car.moto ? MOTO_RIDE_SPECS[car.moto] : CAR_SPECS[car.model];
        car.body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(car.x, car.y, car.z).setRotation({ x: 0, y: Math.sin(car.yaw / 2), z: 0, w: Math.cos(car.yaw / 2) }));
        world.createCollider(RAPIER.ColliderDesc.cuboid(spec.half[0], spec.half[1] + 0.15, spec.half[2]).setTranslation(0, spec.cy, 0), car.body);
      } else if (!on && car.body) {
        world.removeRigidBody(car.body);
        car.body = null;
      }
    }
  }

  function onUnload(c) {
    const list = parkedByChunk.get(c.key);
    if (!list) return;
    for (const car of list) {
      if (car.body) world.removeRigidBody(car.body);
      group.remove(car.mesh);
      car.unregister();
    }
    parkedByChunk.delete(c.key);
  }

  function claim(car) {
    car.claimed = true;
    group.remove(car.mesh);
    if (car.body) { world.removeRigidBody(car.body); car.body = null; }
    car.unregister();
    return spawnDynamic(car.moto ? { ...car, model: car.moto, color: car.color + 7 } : car);
  }

  return {
    group, driven, spawnDynamic, onContent, onPhysics, onUnload,
    /** After each physics step and per frame: visuals follow the bodies. */
    update(focus) {
      for (const v of driven) syncVisual(v);
      // parked cars: drawn within two chunks, full detail and shadows only close to the player
      for (const list of parkedByChunk.values()) for (const car of list) {
        if (!car.mesh) continue;
        car.mesh.visible = car.chunk.ring <= 2;
        if (car.moto) {
          // a bike is five small meshes: drawn only within 90 m, shadows within 40 m
          const d2 = focus ? car.pos.distanceToSquared(focus) : 0;
          car.mesh.visible = d2 < 90 * 90;
          car.visual.setLod(d2 < 40 * 40 ? 0 : 1);
          continue;
        }
        const lod = focus && car.pos.distanceToSquared(focus) < 55 * 55 ? 0 : 1;
        if (car.glb) { const near = focus && car.pos.distanceToSquared(focus) < 45 * 45 ? 0 : 1; if (near !== car.lod) { car.lod = near; setParkedLod(car.mesh, near, near === 0); } continue; }
        if (lod !== car.lod) { car.lod = lod; car.mesh.geometry = carGeometry(car.model, { withWheels: true, lod }).body; }
        car.mesh.castShadow = lod === 0 || car.chunk.ring === 0;
      }
    },
    /** Physics step: drive every dynamic car (unoccupied ones just brake). */
    step(dt) {
      for (const v of driven) {
        if (!v.occupied) Object.assign(v.phys.input, { throttle: 0, brake: 0, steer: 0, handbrake: 1 });
        v.phys.step(dt);
      }
    },
    enter(v) { v.occupied = true; v.doorAt = performance.now(); events.emit('vehicle:enter', { vehicle: v }); },
    exit(v) { v.occupied = false; v.brake.value = 0; v.doorAt = performance.now(); events.emit('vehicle:exit', { vehicle: v }); },
  };
}
