// Traffic: cars, buses and motorbikes that drive the street grid in their lane (right-hand traffic), queue behind each other and the
// player, stop at red lights, take turns on smooth curves through intersections, and spawn and vanish out of
// sight around the player. They are kinematic bodies, so the player's car hits something solid; hit one hard
// enough and it becomes a dynamic wreck. Motorbikes (delivery scooters and commuter bikes, each with a rider) keep
// to the kerb side of the lane, ride a little quicker and lean into the corners.
import * as THREE from 'three/webgpu';
import { createCarVisual } from '../vehicles/carModel.js';
import { createBusVisual, BUS_SPEC, ROUTES } from '../vehicles/busModel.js';
import { createMotoVisual, MOTO_SPECS, motosReady } from '../vehicles/motoModel.js';
import { busStopAt, STOP_S } from '../render/busStops.js';
import { CAR_SPECS } from '../vehicles/vehiclePhysics.js';
import { BLOCK, ROAD, LANE, signalState, pickCar } from '../world/gen.js';
import { GROUP, groups } from '../physics/physics.js';
import { Rng } from '../lib/core.js';
import { events } from '../core/events.js';
import { registerTrafficBoarding } from './trafficBoarding.js';

const DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]];     // +x, +z, -x, -z
const ENTER = ROAD + 2.5;                            // where a car leaves its lane for the intersection curve
const STOP = ROAD + 5.4;                             // stop line distance from the node
const MOTO_OFF = LANE + 0.95;                        // bikes ride toward the kerb side of the lane

export function createTraffic({ scene, physics, gen, atmosphere, vehicles, interactions, count = 34, buses = 6, motos = 10, stopExclude = null }) {
  const { RAPIER, world } = physics;
  const rng = new Rng(gen.seed * 3 + 1);
  const agents = [];
  const wrecks = [];
  const group = new THREE.Group();
  group.name = 'traffic';
  scene.add(group);

  const hasSignal = (i, j) => gen.arms(i, j) >= 3 && gen.dtDist(i * BLOCK, j * BLOCK) < 560;
  const edgeOn = (i, j, d) => {
    const [dx, dz] = DIRS[d];
    if (dx === 1) return gen.edgeX(i, j);
    if (dx === -1) return gen.edgeX(i - 1, j);
    if (dz === 1) return gen.edgeZ(i, j);
    return gen.edgeZ(i, j - 1);
  };
  /** lane point on the edge leaving node (i,j) in direction d, s metres along */
  const lanePoint = (i, j, d, s, out, off = LANE) => {
    const [dx, dz] = DIRS[d];
    return out.set(i * BLOCK + dx * s - dz * off, 0, j * BLOCK + dz * s + dx * off);
  };
  const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  /** A bus's offset from the centre line along its edge: it eases toward the kerb for the stop, then back. */
  const busOff = (a, s) => (a.stopHere ? (a.off ?? LANE) + 1.35 * smooth(STOP_S - 30, STOP_S - 5, s) * (1 - smooth(STOP_S + 3, STOP_S + 28, s)) : LANE);
  const enterEdge = (a) => {
    a.stopHere = !!a.bus && busStopAt(gen, a.i, a.j, a.d, stopExclude);
    a.served = a.s > STOP_S - 2; a.dwell = 0;
  };

  function spawn(focus, kind = 'car') {
    const bus = kind === 'bus', moto = kind === 'moto';
    // a random active edge 90..260 m from the focus
    for (let tries = 0; tries < 30; tries++) {
      const a = rng.next() * Math.PI * 2, r = 90 + rng.next() * 170;
      const i = Math.round((focus.x + Math.cos(a) * r) / BLOCK), j = Math.round((focus.z + Math.sin(a) * r) / BLOCK);
      const d = rng.int(0, 3);
      if (!gen.node(i, j) || !edgeOn(i, j, d)) continue;
      const s = 20 + rng.next() * 50;
      const p = lanePoint(i, j, d, s, new THREE.Vector3(), moto ? MOTO_OFF : LANE);
      if (agents.some((o) => o.pos.distanceToSquared(p) < 144)) continue;
      if (bus && agents.some((o) => o.pos.distanceToSquared(p) < 400)) continue;
      const zone = gen.blockAt(p.x, p.z).type;
      const { model, color } = bus ? { model: 'bus', color: 0 } : moto ? { model: rng.chance(0.7) ? 'scooter' : 'bike', color: 0 }
        : pickCar(rng, { downtown: 'downtown', industrial: 'industrial', beach: 'beach' }[zone] ?? 'traffic');
      const visual = bus ? createBusVisual(rng.pick(ROUTES), atmosphere) : moto ? createMotoVisual(model, rng, atmosphere)
        : createCarVisual(model, color, atmosphere);
      if (!visual) return null;
      group.add(visual.group);
      const spec = bus ? BUS_SPEC : moto ? MOTO_SPECS[model] : CAR_SPECS[model];
      const body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(p.x, gen.heightAt(p.x, p.z), p.z));
      const collider = world.createCollider(RAPIER.ColliderDesc.cuboid(spec.half[0], spec.half[1] + 0.1, spec.half[2]).setTranslation(0, spec.cy, 0)
        .setCollisionGroups(groups(GROUP.TRAFFIC)), body);
      const agent = {
        i, j, d, s, model, color, spec, visual, body, collider, pos: p, yaw: 0, speed: 8, cruise: 10 + rng.next() * 4,
        turn: null, wheelSpin: 0, blocked: 0, honked: 0, bus, moto, half: spec.half[2], length: spec.half[2] * 2, radius: moto ? 0.9 : 1.6,
      };
      if (bus) agent.cruise = 9 + rng.next() * 2;
      if (moto) { agent.cruise = 11 + rng.next() * 5; agent.off = MOTO_OFF; agent.lean = 0; agent.lastYaw = null; }
      agent.yaw = Math.atan2(DIRS[d][0], DIRS[d][1]);
      if (!bus) agent.unregister = registerTrafficBoarding({ agent, interactions, vehicles, pose: () => ({ x: agent.pos.x, y: agent.pos.y, z: agent.pos.z, yaw: agent.yaw }), remove });
      enterEdge(agent);
      agents.push(agent);
      return agent;
    }
    return null;
  }

  function remove(agent) {
    agent.unregister?.();
    world.removeRigidBody(agent.body);
    group.remove(agent.visual.group);
    agents.splice(agents.indexOf(agent), 1);
  }

  function chooseTurn(a) {
    const ni = a.i + DIRS[a.d][0], nj = a.j + DIRS[a.d][1];
    const back = (a.d + 2) % 4;
    const options = [];
    for (let d = 0; d < 4; d++) if (d !== back && edgeOn(ni, nj, d)) options.push(d, ...(d === a.d ? (a.bus ? [d, d, d, d, d] : [d, d]) : []));
    const nd = options.length ? rng.pick(options) : back;
    const off = a.off ?? LANE;
    const p0 = lanePoint(a.i, a.j, a.d, BLOCK - ENTER, new THREE.Vector3(), off);
    const p2 = lanePoint(ni, nj, nd, ENTER, new THREE.Vector3(), off);
    let p1;
    if (nd === a.d) p1 = p0.clone().lerp(p2, 0.5);
    else {
      // corner of the two lane lines
      const [dx, dz] = DIRS[a.d];
      p1 = Math.abs(dx) ? new THREE.Vector3(p2.x, 0, p0.z) : new THREE.Vector3(p0.x, 0, p2.z);
      if (nd === back) p1 = new THREE.Vector3(ni * BLOCK, 0, nj * BLOCK);
    }
    const len = p0.distanceTo(p1) + p1.distanceTo(p2);
    return { ni, nj, nd, p0, p1, p2, len, t: 0 };
  }

  const fwd = new THREE.Vector3(), tmp = new THREE.Vector3();
  function think(a, dt, obstacles, time) {
    // target speed: cruise, slow for turns, stop for lights and for whatever is ahead in our lane
    let target = a.turn ? (a.moto ? 7.5 : 6.5) : a.cruise;
    if (!a.turn) {
      const ni = a.i + DIRS[a.d][0], nj = a.j + DIRS[a.d][1];
      const toStop = BLOCK - STOP - a.s;
      if (hasSignal(ni, nj)) {
        const state = signalState(time, DIRS[a.d][0] ? 1 : 0);
        if (state !== 'green' && toStop > -0.5 && !(state === 'yellow' && toStop < 6)) target = Math.min(target, Math.max(0, toStop * 0.55 - 0.3));
      }
      if (BLOCK - ENTER - a.s < 18) target = Math.min(target, a.bus ? 5.5 : 8);
      // a bus pulls in to its stop, waits while people get on, then pulls out
      if (a.stopHere && !a.served) {
        const toStop = STOP_S - a.s;
        if (toStop < 45) target = Math.min(target, Math.max(0, toStop * 0.42));
        if (toStop < 0.8 && a.speed < 0.6) {
          target = 0;
          a.dwell += dt;
          if (a.dwell > 7) a.served = true;
        }
      }
    }
    if (a.turn && a.bus) target = Math.min(target, 4.8);
    fwd.set(Math.sin(a.yaw), 0, Math.cos(a.yaw));
    let blockedBy = null;
    for (const o of obstacles) {
      if (o === a) continue;
      tmp.subVectors(o.pos, a.pos);
      if (o.onFoot && tmp.lengthSq() < 144) target = 0;
      const ahead = tmp.dot(fwd);
      if (ahead <= 0 || ahead > 22) continue;
      const side = Math.abs(tmp.x * fwd.z - tmp.z * fwd.x);
      if (side > (o.radius ?? 1.6)) continue;
      const gap = ahead - (o.length ?? 4.8) / 2 - (a.half ?? 2.4);
      target = Math.min(target, Math.max(0, gap - 2.5) * 0.7);
      if (o.isPlayer && gap < 6) blockedBy = o;
    }
    a.blocked = blockedBy ? a.blocked + dt : 0;
    if (a.blocked > 2.5 && time - a.honked > 6) { a.honked = time; events.emit('traffic:honk', { agent: a }); }
    const accel = target > a.speed ? 3.2 : 9;
    a.speed += Math.sign(target - a.speed) * Math.min(Math.abs(target - a.speed), accel * dt);

    // move
    const dist = a.speed * dt;
    if (!a.turn) {
      a.s += dist;
      if (a.s >= BLOCK - ENTER) { a.turn = chooseTurn(a); a.turn.t = 0; }
      else {
        const [dx, dz] = DIRS[a.d];
        if (a.stopHere) {
          lanePoint(a.i, a.j, a.d, a.s, a.pos, busOff(a, a.s));
          const k = busOff(a, a.s + 0.5) - busOff(a, a.s - 0.5);
          a.yaw = Math.atan2(dx - dz * k, dz + dx * k);
        } else {
          lanePoint(a.i, a.j, a.d, a.s, a.pos, a.off ?? LANE);
          a.yaw = Math.atan2(dx, dz);
        }
      }
    }
    if (a.turn) {
      const T = a.turn;
      T.t = Math.min(1, T.t + dist / T.len);
      const t = T.t, mt = 1 - t;
      a.pos.set(mt * mt * T.p0.x + 2 * mt * t * T.p1.x + t * t * T.p2.x, 0, mt * mt * T.p0.z + 2 * mt * t * T.p1.z + t * t * T.p2.z);
      const tx = 2 * mt * (T.p1.x - T.p0.x) + 2 * t * (T.p2.x - T.p1.x), tz = 2 * mt * (T.p1.z - T.p0.z) + 2 * t * (T.p2.z - T.p1.z);
      if (Math.hypot(tx, tz) > 1e-4) a.yaw = Math.atan2(tx, tz);
      if (T.t >= 1) { a.i = T.ni; a.j = T.nj; a.d = T.nd; a.s = ENTER; a.turn = null; enterEdge(a); }
    }
    a.pos.y = gen.heightAt(a.pos.x, a.pos.z);
  }

  const q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  return {
    agents, wrecks,
    /**
     * A guide for the cruise autopilot: an invisible traffic agent in the lane the car at `pos` heading `yaw`
     * is on, a few metres ahead. It obeys lights and queues like the others. Null when no road runs that way.
     */
    createGuide(pos, yaw) {
      const hx = Math.sin(yaw), hz = Math.cos(yaw);
      let d = 0, best = -2;
      DIRS.forEach(([dx, dz], k) => { const v = dx * hx + dz * hz; if (v > best) { best = v; d = k; } });
      const [dx, dz] = DIRS[d];
      let i, j, s;
      if (dx) { j = Math.round(pos.z / BLOCK); i = dx > 0 ? Math.floor(pos.x / BLOCK) : Math.ceil(pos.x / BLOCK); s = Math.abs(pos.x - i * BLOCK); }
      else { i = Math.round(pos.x / BLOCK); j = dz > 0 ? Math.floor(pos.z / BLOCK) : Math.ceil(pos.z / BLOCK); s = Math.abs(pos.z - j * BLOCK); }
      if (!gen.node(i, j) || !edgeOn(i, j, d)) return null;
      s = Math.min(Math.max(s + 8, ENTER), BLOCK - ENTER - 0.5);
      const g = { i, j, d, s, pos: new THREE.Vector3(), yaw: Math.atan2(dx, dz), speed: 6, cruise: 14, turn: null, blocked: 0, honked: 0, radius: 1.6, length: 4.8 };
      lanePoint(i, j, d, s, g.pos);
      g.pos.y = gen.heightAt(g.pos.x, g.pos.z);
      return g;
    },
    /** Advance a guide one physics step (traffic ahead and signals hold it up). */
    stepGuide(g, dt, time) { think(g, dt, agents, time); },
    /** Physics step: AI, then hand the kinematic bodies their next pose. */
    step(dt, { focus, time, player }) {
      // keep the population up around the focus, drop the far ones
      for (const a of [...agents]) if (a.pos.distanceTo(focus) > 340) remove(a);
      const nBus = agents.reduce((n, a) => n + (a.bus ? 1 : 0), 0);
      const nMoto = agents.reduce((n, a) => n + (a.moto ? 1 : 0), 0);
      if (nBus < buses && Math.random() < 0.1) spawn(focus, 'bus');
      else if (nMoto < motos && motosReady() && Math.random() < 0.2) spawn(focus, 'moto');
      else if (agents.length - nBus - nMoto < count && Math.random() < 0.3) spawn(focus);
      const obstacles = agents.map((a) => a);
      if (player) obstacles.push(player);
      for (const a of agents) {
        think(a, dt, obstacles, time);
        q.setFromAxisAngle(up, a.yaw);
        a.body.setNextKinematicTranslation({ x: a.pos.x, y: a.pos.y, z: a.pos.z });
        a.body.setNextKinematicRotation({ x: q.x, y: q.y, z: q.z, w: q.w });
      }
      for (const w of [...wrecks]) {
        w.life -= dt;
        const t = w.body.translation();
        if (w.life < 0 || Math.hypot(t.x - focus.x, t.z - focus.z) > 360) {
          world.removeRigidBody(w.body); group.remove(w.visual.group); wrecks.splice(wrecks.indexOf(w), 1);
        }
      }
    },
    /** The player's car hit `agent` hard: it leaves the AI and becomes a physical wreck. */
    wreck(agent, impulse) {
      if (agent.bus) return;   // eleven tonnes: the player's car bounces off
      agent.unregister?.();
      agents.splice(agents.indexOf(agent), 1);
      agent.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
      const k = agent.moto ? agent.spec.mass / 1400 : 1;
      agent.collider.setMassProperties(agent.spec.mass, { x: 0, y: 0.5, z: 0 }, { x: 2400 * k, y: 2600 * k, z: 600 * k }, { w: 1, x: 0, y: 0, z: 0 });
      agent.collider.setCollisionGroups(groups(GROUP.TRAFFIC));
      const f = new THREE.Vector3(Math.sin(agent.yaw), 0, Math.cos(agent.yaw)).multiplyScalar(agent.speed);
      agent.body.setLinvel({ x: f.x + impulse.x, y: 1.5, z: f.z + impulse.z }, true);
      agent.body.setAngvel({ x: (Math.random() - 0.5) * 2, y: (Math.random() - 0.5) * 3, z: (Math.random() - 0.5) * 2 }, true);
      agent.life = 40;
      wrecks.push(agent);
      events.emit('traffic:wreck', { agent });
    },
    /** Per frame: visuals follow. */
    update(dt, focus) {
      for (const a of agents) {
        if (focus) a.visual.setLod(a.pos.distanceToSquared(focus) < 70 * 70 ? 0 : 1);
        a.visual.group.position.copy(a.pos);
        // pitch with the hill: the road height under the front and rear axles
        const hx = Math.sin(a.yaw) * a.half * 0.7, hz = Math.cos(a.yaw) * a.half * 0.7;
        const dh = gen.heightAt(a.pos.x + hx, a.pos.z + hz) - gen.heightAt(a.pos.x - hx, a.pos.z - hz);
        a.visual.group.rotation.order = 'YXZ';
        a.visual.group.rotation.set(-Math.atan2(dh, a.half * 1.4), a.yaw, 0);
        if (a.moto && dt > 0) {
          // lean into the turn: roll ≈ atan(v·ω / g), eased; the bars turn a little the same way
          let dy = a.lastYaw == null ? 0 : a.yaw - a.lastYaw;
          dy = Math.atan2(Math.sin(dy), Math.cos(dy));
          a.lastYaw = a.yaw;
          const roll = Math.max(-0.6, Math.min(0.6, Math.atan((a.speed * dy / dt) / 9.81)));
          a.lean += (roll - a.lean) * Math.min(1, dt * 5);
          a.visual.setLean(a.lean, Math.max(-0.3, Math.min(0.3, a.lean * 0.25)));
        }
        a.wheelSpin += (a.speed * dt) / a.spec.radius;
        a.visual.wheels.forEach((w, i) => { w.spin.rotation.x = a.wheelSpin; w.pivot.rotation.y = 0; });
      }
      for (const w of wrecks) {
        const t = w.body.translation(), r = w.body.rotation();
        w.visual.group.position.set(t.x, t.y, t.z);
        w.visual.group.quaternion.set(r.x, r.y, r.z, r.w);
      }
    },
  };
}
