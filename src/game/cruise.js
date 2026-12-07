// Cruise: the car drives itself so you can just ride. A guide (an invisible traffic agent from traffic.js) runs
// a few metres ahead in the lane, turns at junctions, waits at red lights and queues behind cars. The real car
// chases it: pure-pursuit steering toward the guide, and a speed that holds a gap that grows with speed.
// Any driving key hands control back; C takes it again.
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export function createCruise({ traffic }) {
  let guide = null, on = false, lost = 0;
  const input = { throttle: 0, brake: 0, steer: 0, handbrake: 0 };

  function acquire(v) { guide = traffic.createGuide(v.position, v.yaw); return !!guide; }

  return {
    get on() { return on; },
    /** Turn cruise on or off for vehicle `v`. Returns whether it is on (off when there is no road to follow). */
    set(want, v) {
      on = !!want && !!v && acquire(v);
      if (!on) guide = null;
      lost = 0;
      return on;
    },
    /** Physics step: the inputs for the car, or null when cruise is off. */
    step(dt, v, time) {
      if (!on) return null;
      if (!guide && !acquire(v)) {
        // no lane here (mid-junction, off-road): coast and try again
        if ((lost += dt) > 6) on = false;
        return Object.assign(input, { throttle: 0, brake: 0.3, steer: 0, handbrake: 0 });
      }
      lost = 0;
      const speed = v.speed;
      const L = 7 + Math.max(0, speed) * 0.45;          // the gap to keep to the guide
      let gx = guide.pos.x - v.position.x, gz = guide.pos.z - v.position.z;
      guide.cruise = Math.hypot(gx, gz) > L + 3 ? 0 : 14;
      traffic.stepGuide(guide, dt, time);
      gx = guide.pos.x - v.position.x; gz = guide.pos.z - v.position.z;
      const sy = Math.sin(v.yaw), cy = Math.cos(v.yaw);
      const fwd = gx * sy + gz * cy, lat = gx * cy - gz * sy, d2 = gx * gx + gz * gz;
      if (fwd < -1 || d2 > 50 * 50) { guide = null; return Object.assign(input, { throttle: 0, brake: 0.5, steer: 0, handbrake: 0 }); }
      // pure pursuit: the arc through the guide, as a share of the steering lock the car has at this speed
      const wheelbase = v.spec.wheelZ * 2;
      const angle = Math.atan((2 * wheelbase * lat) / Math.max(d2, 9));
      const maxSteer = v.spec.steer / (1 + Math.abs(speed) / 14);
      const vt = clamp(guide.speed + (Math.sqrt(d2) - L) * 0.8, 0, 15) * (Math.abs(lat) > 6 ? 0.6 : 1);
      const e = vt - speed;
      return Object.assign(input, {
        steer: clamp(angle / maxSteer, -1, 1),
        throttle: e > 0 ? clamp(e * 0.35, 0, 1) : 0,
        brake: e < -0.6 ? clamp(-e * 0.35, 0, 1) : 0,
        handbrake: vt < 0.3 && Math.abs(speed) < 0.5 ? 1 : 0,
      });
    },
  };
}
