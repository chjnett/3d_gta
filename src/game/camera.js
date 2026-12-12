// Camera rig: third-person over the shoulder on foot, a chase camera that swings in behind the car, first-person
// (head or bonnet), mouse look, wheel zoom, and a spring arm that ray-casts so walls never come between the
// camera and the player.
import * as THREE from 'three/webgpu';

export function createCameraRig({ camera, physics }) {
  const st = {
    mode: 'third', yaw: Math.PI, pitch: -0.12, dist: 4.4, carDist: 7.2, fov: 60,
    pos: new THREE.Vector3(), look: new THREE.Vector3(), idle: 99, armLen: 4.4, shake: 0,
    acc: new THREE.Vector3(), pv: new THREE.Vector3(), t: 0,
  };
  const tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3(), dir = new THREE.Vector3();
  const ignoreBodies = [];

  function input(inp, dt) {
    const s = 0.0024;
    if (inp.mouse.dx || inp.mouse.dy) st.idle = 0; else st.idle += dt;
    st.yaw -= inp.mouse.dx * s;
    st.pitch = THREE.MathUtils.clamp(st.pitch - inp.mouse.dy * s, -1.25, 0.9);
    if (inp.mouse.wheel) {
      if (st.inCar) st.carDist = THREE.MathUtils.clamp(st.carDist + inp.mouse.wheel * 0.8, 4.5, 14);
      else st.dist = THREE.MathUtils.clamp(st.dist + inp.mouse.wheel * 0.5, 2, 9);
    }
    if (inp.pressed('KeyV')) st.mode = st.mode === 'third' ? 'first' : 'third';
  }

  /**
   * @param target { position: Vector3 (feet or car origin), yaw, inCar, speed, quaternion? }
   */
  function update(dt, target) {
    st.inCar = target.inCar;
    ignoreBodies.length = 0;
    if (target.ignore) ignoreBodies.push(...target.ignore);
    const k = 1 - Math.exp(-dt * (target.inCar ? 6 : 14));
    if (st.mode === 'first') {
      if (target.inCar) {
        // the driver's head: pushed about by the car's acceleration (sway in corners, nod under braking) and
        // buzzing a little with road speed
        const e = target.eye ?? { x: 0, y: 1.18, z: 0.35 };
        if (target.vel && dt > 0) {
          const k2 = Math.min(1, dt * 5);
          st.acc.x += ((target.vel.x - st.pv.x) / dt - st.acc.x) * k2;
          st.acc.z += ((target.vel.z - st.pv.z) / dt - st.acc.z) * k2;
          st.pv.set(target.vel.x, 0, target.vel.z);
        }
        st.t += dt;
        const hs = Math.sin(target.yaw), hc = Math.cos(target.yaw);
        const lon = st.acc.x * hs + st.acc.z * hc, lat = st.acc.x * hc - st.acc.z * hs;
        const sway = THREE.MathUtils.clamp(lat * 0.006, -0.06, 0.06), surge = THREE.MathUtils.clamp(lon * 0.006, -0.05, 0.05);
        const buzz = Math.min(30, Math.abs(target.speed)) * 0.00025 * (Math.sin(st.t * 43) + 0.6 * Math.sin(st.t * 71));
        tmp.set(e.x-sway,e.y+(target.roadView?.08:0)+buzz-Math.abs(surge)*.2,e.z-(target.roadView?.14:0)-surge).applyQuaternion(target.quaternion).add(target.position);
        camera.position.copy(tmp);
        // look ahead along the car and a little into the turn; mouse freelook drifts back to centre
        if (st.idle > 1.2) {
          st.yaw += (wrap(target.yaw + Math.PI + (target.steer ?? 0) * 0.45 - st.yaw)) * Math.min(1, dt * 3);
          st.pitch += (-0.07 - surge * 0.4 - st.pitch) * Math.min(1, dt * 3);
        }
      } else {
        camera.position.copy(target.position).add(tmp.set(0, 1.66, 0));
        tmp.set(Math.sin(target.yaw), 0, Math.cos(target.yaw)).multiplyScalar(0.12);
        camera.position.add(tmp);
      }
      let pitch=st.pitch;
      if(target.roadView&&target.quaternion){
        const q=target.quaternion;
        pitch+=Math.asin(THREE.MathUtils.clamp(2*(q.y*q.z-q.w*q.x),-.35,.35))*.7;
      }
      dir.set(-Math.sin(st.yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(st.yaw) * Math.cos(pitch));
      camera.lookAt(tmp2.copy(camera.position).add(dir));
      fovTo(target.inCar ? target.roadView ? 58+Math.min(4,Math.abs(target.speed)*.09) : 70 + Math.min(12, Math.abs(target.speed) * 0.2) : 72, dt);
      return;
    }
    // third person
    let pivot, dist;
    if (target.inCar) {
      // swing in behind the car when the mouse is left alone and the car moves
      if (st.idle > 1.0 && Math.abs(target.speed) > 2) {
        const behind = target.yaw + (target.speed < -1 ? 0 : Math.PI);
        st.yaw += wrap(behind - st.yaw) * Math.min(1, dt * 2.6);
        st.pitch += (-0.16 - st.pitch) * Math.min(1, dt * 2);
      }
      pivot = tmp.copy(target.position).add(tmp2.set(0, 1.55, 0));
      dist = st.carDist + Math.min(4, Math.abs(target.speed) * 0.05);
      fovTo(62 + Math.min(16, Math.abs(target.speed) * 0.28), dt);
    } else {
      pivot = tmp.copy(target.position).add(tmp2.set(0, 1.55, 0));
      // over the right shoulder
      pivot.add(tmp2.set(Math.cos(st.yaw), 0, -Math.sin(st.yaw)).multiplyScalar(0.45));
      dist = st.dist;
      fovTo(60 + (target.speed > 6 ? 5 : 0), dt);
    }
    dir.set(Math.sin(st.yaw) * Math.cos(st.pitch), -Math.sin(st.pitch), Math.cos(st.yaw) * Math.cos(st.pitch));
    // spring arm
    let len = dist;
    const hit = physics.castRay({ x: pivot.x, y: pivot.y, z: pivot.z }, { x: dir.x, y: dir.y, z: dir.z }, dist + 0.3, ignoreBodies);
    if (hit) len = Math.max(0.6, hit.toi - 0.3);
    st.armLen = len < st.armLen ? len : st.armLen + (len - st.armLen) * Math.min(1, dt * 3);
    const want = pivot.clone().addScaledVector(dir, st.armLen);
    // never under the ground
    if (target.groundAt) want.y = Math.max(want.y, target.groundAt(want.x, want.z) + 0.4);
    if (!st.init) { st.pos.copy(want); st.look.copy(pivot); st.init = true; }
    st.pos.lerp(want, target.inCar ? Math.min(1, k * 2.2) : 1);
    st.look.lerp(pivot, target.inCar ? k * 2.5 : 1);
    camera.position.copy(st.pos);
    if (st.shake > 0) { camera.position.x += (Math.random() - 0.5) * st.shake; camera.position.y += (Math.random() - 0.5) * st.shake; st.shake *= 0.9; }
    camera.lookAt(st.look);
  }

  function fovTo(f, dt) {
    st.fov += (f - st.fov) * Math.min(1, dt * 3);
    if (Math.abs(camera.fov - st.fov) > 0.01) { camera.fov = st.fov; camera.updateProjectionMatrix(); }
  }

  return {
    state: st, input, update,
    get yaw() { return st.yaw; },
    /** Yaw the camera looks along (for movement): camera forward is -z rotated by this. */
    get moveYaw() { return st.yaw; },
    shake(a) { st.shake = Math.max(st.shake, a); },
  };
}

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
