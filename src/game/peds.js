// Pedestrians: people walking the sidewalks around the blocks near the player, each at their own pace,
// turning at corners and sometimes crossing at the zebra to the next block. A car that hits one sends them
// tumbling; they lie still for a while, then are gone.
import * as THREE from 'three/webgpu';
import { createHuman } from '../characters/human.js';
import { BLOCK, ROAD, WALK } from '../world/gen.js';
import { Rng } from '../lib/core.js';
import { events } from '../core/events.js';

const INSET = ROAD + WALK * 0.55;

export function createPeds({ scene, gen, count = 30 }) {
  const rng = new Rng(gen.seed * 11 + 5);
  const peds = [];
  const group = new THREE.Group();
  group.name = 'peds';
  scene.add(group);
  let seed = 1;

  // corner k (0..3) of block (bi, bj), walking the perimeter counter-clockwise seen from above
  const corner = (bi, bj, k, out) => {
    const x0 = bi * BLOCK + INSET, x1 = (bi + 1) * BLOCK - INSET, z0 = bj * BLOCK + INSET, z1 = (bj + 1) * BLOCK - INSET;
    const c = [[x0, z0], [x1, z0], [x1, z1], [x0, z1]][k];
    return out.set(c[0], 0, c[1]);
  };

  function spawn(focus) {
    for (let tries = 0; tries < 20; tries++) {
      const a = rng.next() * Math.PI * 2, r = 30 + rng.next() * 120;
      const bi = Math.floor((focus.x + Math.cos(a) * r) / BLOCK), bj = Math.floor((focus.z + Math.sin(a) * r) / BLOCK);
      if (!gen.blockType(bi, bj)) continue;
      const k = rng.int(0, 3), dir = rng.chance(0.5) ? 1 : -1;
      const from = corner(bi, bj, k, new THREE.Vector3()), to = corner(bi, bj, (k + dir + 4) % 4, new THREE.Vector3());
      const human = createHuman(seed++, { district: gen.blockType(bi, bj) });
      group.add(human.mesh);
      const p = from.clone().lerp(to, rng.next());
      const ped = { human, bi, bj, k: (k + dir + 4) % 4, dir, from, to, pos: p, yaw: 0, speed: 1.15 + rng.next() * 0.5, state: 'walk', t: 0, vel: new THREE.Vector3(), pause: 0 };
      peds.push(ped);
      return ped;
    }
  }

  function remove(p) { group.remove(p.human.mesh); p.human.mesh.geometry.dispose(); peds.splice(peds.indexOf(p), 1); }

  function nextLeg(p) {
    // at a corner: maybe cross to the neighbouring block, else continue round this one
    const cross = rng.chance(0.25);
    if (cross) {
      // the neighbour across the street beside this corner, in the walking direction
      const offs = [[[-1, 0], [0, -1]], [[1, 0], [0, -1]], [[1, 0], [0, 1]], [[-1, 0], [0, 1]]][p.k];
      const [dx, dz] = offs[rng.int(0, 1)];
      const nb = [p.bi + dx, p.bj + dz];
      if (gen.blockType(nb[0], nb[1])) {
        // matching corner on the neighbour
        const here = corner(p.bi, p.bj, p.k, new THREE.Vector3());
        let best = 0, bd = Infinity;
        for (let k = 0; k < 4; k++) { const d = corner(nb[0], nb[1], k, new THREE.Vector3()).distanceTo(here); if (d < bd) { bd = d; best = k; } }
        p.from.copy(here); p.to.copy(corner(nb[0], nb[1], best, new THREE.Vector3()));
        p.bi = nb[0]; p.bj = nb[1]; p.k = best;
        return;
      }
    }
    p.from.copy(corner(p.bi, p.bj, p.k, new THREE.Vector3()));
    p.k = (p.k + p.dir + 4) % 4;
    p.to.copy(corner(p.bi, p.bj, p.k, new THREE.Vector3()));
    if (rng.chance(0.08)) p.pause = 2 + rng.next() * 4;
  }

  return {
    peds,
    /** A bullet (or a beating) drops a walking person where they stand, thrown a little along `dir`. */
    hit(p, dir) {
      if (p.state !== 'walk') return;
      p.state = 'fly'; p.t = 0;
      p.vel.set(dir.x * 2.5, 1.6, dir.z * 2.5);
      p.spin = (Math.random() - 0.5) * 4;
      events.emit('ped:shot', { ped: p });
    },
    /** Gunfire at `pos`: people within `radius` stop dawdling and run, away from it. */
    panic(pos, radius = 30) {
      for (const p of peds) {
        if (p.state !== 'walk' || p.pos.distanceToSquared(pos) > radius * radius) continue;
        if (!(p.panic > 0)) { p.calm = p.speed; p.speed = 4.6 + Math.random(); }
        p.panic = 8; p.pause = 0;
        // head for whichever end of this leg is further from the danger
        if (p.to.distanceToSquared(pos) < p.from.distanceToSquared(pos)) { const t = p.to.clone(); p.to.copy(p.from); p.from.copy(t); p.dir = -p.dir; p.k = (p.k + p.dir + 4) % 4; }
      }
    },
    update(dt, { focus, hour, carHits }) {
      const night = hour < 5.5 || hour > 21.5;
      const want = night ? Math.round(count * 0.35) : count;
      for (const p of [...peds]) if (p.pos.distanceTo(focus) > 190 || (p.state === 'down' && p.t > 9)) remove(p);
      if (peds.length < want && Math.random() < 0.2) spawn(focus);
      for (const p of peds) {
        let speed = 0;
        if (p.state === 'walk') {
          if (p.panic > 0 && (p.panic -= dt) <= 0) p.speed = p.calm;
          if (p.pause > 0) p.pause -= dt;
          else {
            const d = p.to.clone().sub(p.pos); d.y = 0;
            const len = d.length();
            if (len < 0.3) nextLeg(p);
            else {
              d.multiplyScalar(1 / len);
              p.pos.addScaledVector(d, Math.min(len, p.speed * dt));
              const want = Math.atan2(d.x, d.z);
              p.yaw += Math.atan2(Math.sin(want - p.yaw), Math.cos(want - p.yaw)) * Math.min(1, dt * 6);
              speed = p.speed;
            }
          }
          p.pos.y = gen.heightAt(p.pos.x, p.pos.z);
          // cars: get hit
          for (const c of carHits) {
            const dx = p.pos.x - c.pos.x, dz = p.pos.z - c.pos.z;
            if (dx * dx + dz * dz < 4.4 && Math.abs(c.speed) > 4) {
              p.state = 'fly'; p.t = 0;
              p.vel.set(c.vel.x * 0.75 + dx, Math.min(9, 2 + Math.abs(c.speed) * 0.25), c.vel.z * 0.75 + dz);
              p.spin = (Math.random() - 0.5) * 12;
              events.emit('ped:knocked', { ped: p, byPlayer: !!c.player });
              break;
            }
          }
        } else if (p.state === 'fly') {
          p.t += dt;
          p.vel.y -= 18 * dt;
          p.pos.addScaledVector(p.vel, dt);
          const g = gen.heightAt(p.pos.x, p.pos.z);
          p.human.mesh.rotation.x += p.spin * dt;
          if (p.pos.y <= g && p.vel.y < 0) { p.pos.y = g; p.state = 'down'; p.t = 0; }
        } else if (p.state === 'down') {
          p.t += dt;
          p.human.mesh.rotation.x += (-Math.PI / 2 - p.human.mesh.rotation.x) * Math.min(1, dt * 8);
        }
        p.human.mesh.position.copy(p.pos);
        if (p.state === 'down') p.human.mesh.position.y += 0.15;
        p.human.mesh.rotation.y = p.yaw;
        p.human.animate(dt, { speed, grounded: p.state !== 'fly' });
      }
    },
  };
}
