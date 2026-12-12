// Bus stops: a Seoul-style glass shelter on the kerb-side pavement (roof, glass back wall, bench, a lit route
// board and ad box, the orange arrival-info LED under the roof, and a blue stop sign on a pole). Which street
// edges get a stop is a pure function of the grid, so the buses in traffic know where to pull in.
import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { BLOCK, ROAD, WALK } from '../world/gen.js';
import { box, cyl, material, PAT } from './landmarks.js';
import { getScreenKit } from './screens.js';

export const STOP_S = 60;                    // metres along the edge from its start node
export const STOP_OFF = ROAD + WALK * 0.56;  // shelter centre from the street's centre line
const DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]];

const hash = (i, j, d) => {
  let h = (i * 374761393 + j * 668265263 + d * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

/** Does the street edge leaving node (i, j) in direction d have a stop on its kerb side? */
export function busStopAt(gen, i, j, d, exclude) {
  const [dx, dz] = DIRS[d];
  if (!gen.node(i, j) || !gen.node(i + dx, j + dz)) return false;
  if (exclude && exclude(i, j, d)) return false;
  const mx = (i + dx / 2) * BLOCK, mz = (j + dz / 2) * BLOCK;
  if (gen.dtDist(mx, mz) > 1000) return false;
  return hash(i, j, d) < 0.3;
}

/** World position of the shelter, and its yaw (local +z faces the road). */
export function stopPose(i, j, d) {
  const [dx, dz] = DIRS[d];
  const x = i * BLOCK + dx * STOP_S - dz * STOP_OFF, z = j * BLOCK + dz * STOP_S + dx * STOP_OFF;
  return { x, z, yaw: Math.atan2(dz, -dx) };
}

function shelter() {
  const glass = { rough: 0.08, metal: 0.6 };
  const steel = { rough: 0.45, metal: 0.8 };
  return [
    box(5.0, 0.14, 2.0, 0, 2.6, 0, 0x2b3035, steel),                       // roof
    box(5.04, 0.22, 0.08, 0, 2.52, 1.0, 0x1f5fbf, { glow: 0.5 }),           // blue fascia
    ...[-2.4, 2.4].flatMap((x) => [box(0.09, 2.6, 0.09, x, 0, -0.85, 0x30353a, steel), box(0.09, 2.6, 0.09, x, 0, 0.85, 0x30353a, steel)]),
    box(4.7, 2.1, 0.03, 0, 0.35, -0.85, 0x9fb7c2, glass),                   // back glass
    box(4.8, 0.08, 0.1, 0, 2.45, -0.85, 0x30353a, steel),
    box(0.06, 2.1, 1.3, 2.4, 0.3, -0.1, 0xdfeeff, { glow: 1.3 }),           // lit ad box at the end
    box(2.6, 0.07, 0.42, -0.4, 0.44, -0.55, 0x8a5a36, { rough: 0.6 }),      // bench
    box(0.07, 0.44, 0.38, -1.6, 0, -0.55, 0x30353a, steel), box(0.07, 0.44, 0.38, 0.8, 0, -0.55, 0x30353a, steel),
    box(1.3, 0.9, 0.04, -1.2, 1.2, -0.82, 0x1d4fa8, { glow: 0.7 }),         // route board on the back wall
    box(1.3, 0.75, 0.045, -1.2, 1.27, -0.81, 0xf2f2ee, { glow: 0.6 }),
    box(1.5, 0.36, 0.1, 0.6, 2.08, 0.55, 0x101010, steel),                   // arrival-info LED (BIT)
    box(1.34, 0.22, 0.04, 0.6, 2.15, 0.61, 0xff9a1a, { glow: 2.2, rough: 0.3 }),
    box(0.05, 0.12, 0.05, 0.2, 2.44, 0.55, 0x30353a, steel), box(0.05, 0.12, 0.05, 1.0, 2.44, 0.55, 0x30353a, steel),
    cyl(0.05, 0.05, 3.1, -2.9, 0, 0.75, 0x6a7178, steel, 10),               // stop sign pole
    box(0.62, 0.62, 0.06, -2.9, 2.6, 0.75, 0x1f5fbf, { glow: 0.6 }),
    box(0.5, 0.18, 0.07, -2.9, 2.75, 0.75, 0xffffff, { glow: 0.6 }),
    box(5.2, 0.04, 2.2, 0, 0.0, 0, 0x8f8d88, { pat: PAT.STONE }),           // pad
  ];
}

/** Build every stop in the city as one mesh, with colliders for the back wall and the ad box. */
export function createBusStops({ scene, physics, gen, atmosphere, exclude }) {
  const parts = [];
  const proto = mergeGeometries(shelter());
  const { RAPIER, world } = physics;
  const statics = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  const m = new THREE.Matrix4(), q = new THREE.Quaternion();
  const stops = [];
  for (let j = -32; j < 32; j++) for (let i = -32; i < 32; i++) for (let d = 0; d < 4; d++) {
    if (!busStopAt(gen, i, j, d, exclude)) continue;
    const p = stopPose(i, j, d);
    const y = gen.heightAt(p.x, p.z) + 0.14;
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), p.yaw);
    m.compose(new THREE.Vector3(p.x, y, p.z), q, new THREE.Vector3(1, 1, 1));
    parts.push(proto.clone().applyMatrix4(m));
    const wall = new THREE.Vector3(0, 1.3, -0.85).applyQuaternion(q);
    world.createCollider(RAPIER.ColliderDesc.cuboid(2.4, 1.3, 0.06).setRotation(q).setTranslation(p.x + wall.x, y + wall.y, p.z + wall.z), statics);
    stops.push({ i, j, d, ...p, y });
  }
  if (!parts.length) return { stops };
  // the ad box at the shelter's end is a video panel on both faces
  const ads = [];
  for (const st of stops) {
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), st.yaw);
    for (const side of [1, -1]) {
      const c = new THREE.Vector3(2.4 + side * 0.036, 1.35, -0.1).applyQuaternion(q);
      ads.push(st.x + c.x, st.y + c.y, st.z + c.z, 1.12, 1.88, st.yaw + side * Math.PI / 2, Math.floor(hash(st.i, st.j, st.d + side * 7) * 64));
    }
  }
  for (const m of getScreenKit(atmosphere).build(new Float32Array(ads), 7, { frameDepth: 0 })) scene.add(m);
  const mesh = new THREE.Mesh(mergeGeometries(parts), material(atmosphere));
  mesh.name = 'bus-stops';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  scene.add(mesh);
  return { stops, mesh };
}
