// Real grass blades in tiles that follow the player, using the kit's blade shader (wind gusts, light through the
// blades, shaded roots). Density and height come from a coarse grid per tile; tiles rebuild as they change
// distance band, a few per frame, and thin out to a ragged edge where the ground shader carries on alone.
import * as THREE from 'three/webgpu';
import { bladeGeometry, createBladeMaterial } from '../lib/grass.js';
import { Rng, lin } from '../lib/core.js';
import { LAYER } from '../lib/globals.js';

const PALETTE = { root: 0x2f3414, mid: 0x7b8238, tip: 0xc9bb72, dry: 0xb39a58 };

export function createGrassField({ gen, atmosphere, wind, radius = 52, tile = 8, density = 16 }) {
  const pal = Object.fromEntries(Object.entries(PALETTE).map(([k, v]) => [k, new THREE.Vector3(...lin(v))]));
  const material = createBladeMaterial({ pal, u: atmosphere.uniforms, wind, lit: atmosphere.sunlineAt });
  const proto = bladeGeometry();
  const group = new THREE.Group();
  group.name = 'grass';
  const tiles = new Map();
  const G = 5;   // samples per tile side for density and height

  const band = (d) => (d < 18 ? 0 : d < 34 ? 1 : 2);

  function build(tx, tz, b) {
    const x0 = tx * tile, z0 = tz * tile;
    const step = tile / (G - 1);
    const dens = new Float32Array(G * G), hts = new Float32Array(G * G);
    let any = 0;
    for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) {
      const x = x0 + i * step, z = z0 + j * step;
      dens[j * G + i] = gen.grassAt(x, z);
      hts[j * G + i] = gen.heightAt(x, z);
      any = Math.max(any, dens[j * G + i]);
    }
    if (any < 0.05) return null;
    const lawn = gen.surface(x0 + tile / 2, z0 + tile / 2, hts[12], 0).lawn > 0.5;
    const sample = (arr, fx, fz) => {
      const i = Math.min(G - 2, Math.floor(fx)), j = Math.min(G - 2, Math.floor(fz));
      const u = fx - i, v = fz - j;
      return (arr[j * G + i] * (1 - u) + arr[j * G + i + 1] * u) * (1 - v) + (arr[(j + 1) * G + i] * (1 - u) + arr[(j + 1) * G + i + 1] * u) * v;
    };
    const rng = new Rng((tx * 73856093) ^ (tz * 19349663));
    const scale = [1, 1.35, 1.8][b];
    const n = Math.round(density * tile * tile / (scale * scale * scale));
    const roots = [], shapes = [];
    let minY = Infinity, maxY = -Infinity;
    for (let k = 0; k < n; k++) {
      const fx = rng.next() * (G - 1), fz = rng.next() * (G - 1);
      const g = sample(dens, fx, fz);
      if (g < 0.05 || rng.next() > g * 1.1) continue;
      const x = x0 + fx * step, z = z0 + fz * step;
      const y = sample(hts, fx, fz) - 0.03;
      const clump = gen.noise.fbm(x / 5, z / 5, 2) * 0.5 + 0.5;
      const hgt = (lawn ? 0.09 + rng.next() * 0.07 : 0.28 + clump * 0.45 * rng.next() ** 0.5) * scale * (0.5 + 0.5 * g);
      roots.push(x, y, z, rng.next() * Math.PI * 2);
      shapes.push(hgt, (0.02 + rng.next() * 0.016) * scale, 0.12 + rng.next() * 0.4, lawn ? rng.next() * 0.4 : clump * 0.6 + rng.next() * 0.4);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y + hgt);
    }
    const count = roots.length / 4;
    if (!count) return null;
    const geometry = proto.clone();
    geometry.setAttribute('aRoot', new THREE.InstancedBufferAttribute(new Float32Array(roots), 4));
    geometry.setAttribute('aShape', new THREE.InstancedBufferAttribute(new Float32Array(shapes), 4));
    geometry.instanceCount = count;
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(x0 + tile / 2, (minY + maxY) / 2, z0 + tile / 2), Math.hypot(tile, tile, maxY - minY) / 2 + 1);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.receiveShadow = true;
    mesh.layers.set(LAYER.NO_REFLECT);
    return mesh;
  }

  return {
    group,
    update(focus, budget = 3) {
      const ctx = Math.floor(focus.x / tile), ctz = Math.floor(focus.z / tile);
      const R = Math.ceil(radius / tile);
      for (const [k, t] of tiles) {
        const d = Math.hypot((t.tx + 0.5) * tile - focus.x, (t.tz + 0.5) * tile - focus.z);
        if (d > radius + tile * 2) { if (t.mesh) { group.remove(t.mesh); t.mesh.geometry.dispose(); } tiles.delete(k); }
      }
      const todo = [];
      for (let dz = -R; dz <= R; dz++) for (let dx = -R; dx <= R; dx++) {
        const tx = ctx + dx, tz = ctz + dz;
        const d = Math.hypot((tx + 0.5) * tile - focus.x, (tz + 0.5) * tile - focus.z);
        if (d > radius) continue;
        const key = `${tx},${tz}`;
        const t = tiles.get(key);
        const b = band(d);
        if (!t || t.band !== b) todo.push({ key, tx, tz, b, d, t });
      }
      todo.sort((a, b) => a.d - b.d);
      for (const job of todo.slice(0, budget)) {
        if (job.t?.mesh) { group.remove(job.t.mesh); job.t.mesh.geometry.dispose(); }
        const mesh = build(job.tx, job.tz, job.b);
        if (mesh) group.add(mesh);
        tiles.set(job.key, { tx: job.tx, tz: job.tz, band: job.b, mesh });
      }
    },
  };
}
