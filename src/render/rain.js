// Rain: streaks in a box that travels with the camera, falling and wrapping in the vertex stage, slanted by the
// wind, faced toward the camera around the vertical axis. Opacity follows the weather's rain amount.
import * as THREE from 'three/webgpu';
import { Fn, vec3, float, attribute, positionGeometry, cameraPosition, normalize, cross, time, fract, uniform, mix, smoothstep, length } from 'three/tsl';
import { Rng } from '../lib/core.js';
import { g, LAYER } from '../lib/globals.js';

export function createRain({ count = 12000, box = 46 } = {}) {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0], 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  const seeds = new Float32Array(count * 4);
  const rng = new Rng(3);
  for (let i = 0; i < count; i++) seeds.set([rng.next(), rng.next(), rng.next(), 0.7 + rng.next() * 0.6], i * 4);
  geometry.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 4));
  geometry.instanceCount = count;

  const amount = g(0);
  const wind = g(new THREE.Vector2(0.8, 0.3));
  const seed = attribute('aSeed', 'vec4');
  const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  material.positionNode = Fn(() => {
    const speed = seed.w.mul(14);
    const cell = vec3(seed.x, fract(seed.y.sub(time.mul(speed).div(box))), seed.z);
    const origin = cameraPosition.sub(vec3(box / 2, box * 0.35, box / 2));
    const wrapped = fract(cell.sub(cameraPosition.div(box)).add(10)).mul(box);
    const base = cameraPosition.sub(vec3(box / 2, box * 0.4, box / 2)).add(wrapped);
    const view = normalize(cameraPosition.sub(base).mul(vec3(1, 0, 1)).add(vec3(1e-4, 0, 0)));
    const side = cross(vec3(0, 1, 0), view);
    const slant = vec3(wind.x, 0, wind.y).mul(0.08);
    const len = float(0.55).mul(seed.w);
    return base.add(side.mul(positionGeometry.x).mul(0.012)).add(vec3(0, 1, 0).add(slant).mul(positionGeometry.y).mul(len));
  })();
  const fade = Fn(() => float(1));
  material.colorNode = vec3(0.7, 0.74, 0.8);
  material.opacityNode = amount.mul(0.32).mul(positionGeometry.y);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.layers.set(LAYER.NO_REFLECT);
  mesh.renderOrder = 5;
  mesh.name = 'rain';
  return { mesh, amount, wind, update() { mesh.visible = amount.value > 0.01; } };
}
