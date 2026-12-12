// Chunk streaming. The world is cut into CHUNK-metre squares around the player; workers build their terrain at
// one of three LODs by ring distance, and the props that stand on them once. Near chunks get physics (a
// heightfield plus boxes and posts for what stands on them). A coarse horizon mesh and a far skyline fill
// everything beyond the streamed square, and hide themselves inside it.
import * as THREE from 'three/webgpu';
import { CHUNK, LOD_SEGMENTS } from './gen.js';
import { city } from '../render/ground.js';
import { createBuildingMesh, BUILDING_STRIDE } from '../render/buildings.js';

const keyOf = (cx, cz) => `${cx},${cz}`;
const lodFor = (ring) => (ring <= 1 ? 0 : ring <= 2 ? 1 : 2);
const tierFor = (ring) => (ring <= 1 ? 0 : ring <= 2 ? 1 : 2);

export class WorkerPool {
  constructor(count, seed) {
    this.workers = [];
    this.pending = new Map();
    this.nextId = 1;
    this.ready = Promise.all(Array.from({ length: count }, () => new Promise((resolve) => {
      const w = new Worker(new URL('./chunk.worker.js', import.meta.url), { type: 'module' });
      w.busy = 0;
      w.onmessage = (e) => {
        if (e.data.type === 'ready') { resolve(); return; }
        w.busy--;
        const job = this.pending.get(e.data.id);
        this.pending.delete(e.data.id);
        job?.resolve(e.data.result);
      };
      w.onerror = (e) => console.error('[worker]', e.message ?? e);
      w.postMessage({ type: 'init', seed });
      this.workers.push(w);
    })));
  }
  get idle() { return this.workers.reduce((n, w) => n + (w.busy < 2 ? 1 : 0), 0); }
  run(msg) {
    const w = this.workers.reduce((a, b) => (b.busy < a.busy ? b : a));
    w.busy++;
    const id = this.nextId++;
    return new Promise((resolve) => { this.pending.set(id, { resolve }); w.postMessage({ ...msg, id }); });
  }
}

export function terrainGeometry(r) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(r.pos, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(r.nor, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(r.col, 3));
  geometry.setAttribute('aWeights', new THREE.BufferAttribute(r.wts, 4));
  geometry.setAttribute('aUrban', new THREE.BufferAttribute(r.urb, 4));
  geometry.setIndex(new THREE.BufferAttribute(r.idx, 1));
  geometry.computeBoundingSphere();
  return geometry;
}

export class ChunkManager {
  constructor({ scene, gen, pool, physics, groundMaterial, buildingMaterial, propKit, radius = 4, onContent, onUnload, onPhysics }) {
    Object.assign(this, { scene, gen, pool, physics, groundMaterial, buildingMaterial, propKit, radius, onContent, onUnload, onPhysics });
    this.chunks = new Map();
    this.center = { cx: 1e9, cz: 1e9 };
    this.group = new THREE.Group();
    this.group.name = 'chunks';
    scene.add(this.group);
    this.inflight = 0;
    this.stats = { terrainMs: 0, built: 0 };
  }

  chunkAt(x, z) { return { cx: Math.floor(x / CHUNK), cz: Math.floor(z / CHUNK) }; }

  /** Load what is near, drop what is far, re-LOD what moved rings. Call every frame. */
  update(focus) {
    const { cx, cz } = this.chunkAt(focus.x, focus.z);
    const moved = cx !== this.center.cx || cz !== this.center.cz;
    this.center = { cx, cz };
    const R = this.radius;
    if (moved) {
      for (const c of this.chunks.values()) {
        c.ring = Math.max(Math.abs(c.cx - cx), Math.abs(c.cz - cz));
        if (c.ring > R + 1) this.unload(c);
      }
      for (let dz = -R; dz <= R; dz++) for (let dx = -R; dx <= R; dx++) {
        const k = keyOf(cx + dx, cz + dz);
        if (!this.chunks.has(k)) this.chunks.set(k, { key: k, cx: cx + dx, cz: cz + dz, ring: Math.max(Math.abs(dx), Math.abs(dz)), lod: -1, want: -1, tier: -1, busy: false, content: null, physics: null });
      }
    }
    // queue work: nearest first, keep every worker fed
    const todo = [...this.chunks.values()].filter((c) => !c.busy && c.ring <= R).sort((a, b) => a.ring - b.ring);
    for (const c of todo) {
      if (this.pool.idle === 0) break;
      const lod = lodFor(c.ring);
      if (!c.content && !c.contentBusy) { this.requestContent(c); continue; }
      if (c.lod !== lod) this.requestTerrain(c, lod);
    }
    for (const c of this.chunks.values()) {
      if (c.content && c.tier !== tierFor(c.ring) && c.ring <= R) this.buildProps(c);
      // physics only for the ring around the player, and only once the full-detail heights are in
      const wantPhys = c.ring <= 1 && c.heights && c.content;
      if (wantPhys && !c.physics) this.addPhysics(c);
      else if (!wantPhys && c.physics && c.ring > 2) this.removePhysics(c);
    }
    this.updateCut(cx, cz);
  }

  /** How far around the centre every chunk has terrain / content: the far meshes hide inside that square. */
  updateCut(cx, cz) {
    const full = (test) => {
      let r = -1;
      for (let ring = 0; ring <= this.radius; ring++) {
        let ok = true;
        for (let dz = -ring; dz <= ring && ok; dz++) for (let dx = -ring; dx <= ring && ok; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== ring) continue;
          const c = this.chunks.get(keyOf(cx + dx, cz + dz));
          if (!c || !test(c)) ok = false;
        }
        if (!ok) break;
        r = ring;
      }
      return r;
    };
    const t = full((c) => c.mesh);
    const b = full((c) => c.buildings !== undefined);
    city.cutCenter.value.set((cx + 0.5) * CHUNK, (cz + 0.5) * CHUNK);
    city.cutHalf.value = t < 0 ? 0 : (t + 0.5) * CHUNK - 0.5;
    this.skylineCut = b < 0 ? 0 : (b + 0.5) * CHUNK;
    this.loadedRing = Math.min(t, b);
  }

  requestTerrain(c, lod) {
    c.busy = true;
    c.want = lod;
    const t0 = performance.now();
    this.pool.run({ type: 'terrain', key: c.key, cx: c.cx, cz: c.cz, lod }).then((r) => {
      c.busy = false;
      if (!this.chunks.has(c.key)) return;
      this.stats.terrainMs = performance.now() - t0;
      this.stats.built++;
      const geometry = terrainGeometry(r);
      if (c.mesh) { c.mesh.geometry.dispose(); c.mesh.geometry = geometry; } else {
        c.mesh = new THREE.Mesh(geometry, this.groundMaterial);
        c.mesh.position.set((c.cx + 0.5) * CHUNK, 0, (c.cz + 0.5) * CHUNK);
        c.mesh.receiveShadow = true;
        c.mesh.name = 'terrain';
        c.mesh.updateMatrix();
        c.mesh.matrixAutoUpdate = false;
        this.group.add(c.mesh);
      }
      c.mesh.castShadow = lod < 2;
      c.lod = lod;
      if (lod === 0) { c.heights = r.heights; c.segments = r.segments; }
    });
  }

  requestContent(c) {
    c.contentBusy = true;
    this.pool.run({ type: 'content', key: c.key, cx: c.cx, cz: c.cz }).then((r) => {
      c.contentBusy = false;
      if (!this.chunks.has(c.key)) return;
      c.content = r;
      const mesh = createBuildingMesh(r.buildings, this.buildingMaterial);
      c.buildings = mesh;
      if (mesh) this.group.add(mesh);
      this.onContent?.(c);
    });
  }

  buildProps(c) {
    const tier = tierFor(c.ring);
    if (c.props) { this.group.remove(c.props); disposeGroup(c.props); }
    c.props = this.propKit.build(c.content, tier);
    c.tier = tier;
    this.group.add(c.props);
  }

  addPhysics(c) {
    const { RAPIER, world } = this.physics;
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation((c.cx + 0.5) * CHUNK, 0, (c.cz + 0.5) * CHUNK));
    world.createCollider(RAPIER.ColliderDesc.heightfield(c.segments, c.segments, c.heights, { x: CHUNK, y: 1, z: CHUNK }).setFriction(0.9), body);
    const statics = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    const k = c.content;
    const b = k.buildings;
    for (let i = 0; i < b.length; i += BUILDING_STRIDE) {
      const [x, y0, z, w, h, d] = [b[i], b[i + 1], b[i + 2], b[i + 3], b[i + 4], b[i + 5]];
      world.createCollider(RAPIER.ColliderDesc.cuboid(w / 2, h / 2, d / 2).setTranslation(x, y0 + h / 2, z), statics);
    }
    const r = k.roofs;
    for (let i = 0; i < r.length; i += 9) world.createCollider(RAPIER.ColliderDesc.cuboid(r[i + 3] / 2, r[i + 5] / 3, r[i + 4] / 2).setTranslation(r[i], r[i + 1] + r[i + 5] / 3, r[i + 2]), statics);
    const post = (arr, stride, radius, height) => {
      for (let i = 0; i < arr.length; i += stride) world.createCollider(RAPIER.ColliderDesc.cylinder(height / 2, radius).setTranslation(arr[i], arr[i + 1] + height / 2, arr[i + 2]), statics);
    };
    const pr = k.props;   // dock storage tanks are solid
    for (let i = 0; i < pr.length; i += 7) if (pr[i] === 3) world.createCollider(RAPIER.ColliderDesc.cylinder(pr[i + 5] / 2, pr[i + 4] / 2).setTranslation(pr[i + 1], pr[i + 2] + pr[i + 5] / 2, pr[i + 3]), statics);
    post(k.palms, 5, 0.32, 5);
    post(k.lamps, 4, 0.16, 5);
    post(k.signals, 5, 0.18, 5);
    if (k.poles) post(k.poles, 5, 0.2, 6);
    for (let i = 0; i < k.trees.length; i += 6) world.createCollider(RAPIER.ColliderDesc.cylinder(2.5, 0.35 * k.trees[i + 4]).setTranslation(k.trees[i], k.trees[i + 1] + 2.5, k.trees[i + 2]), statics);
    for (let i = 0; i < k.rocks.length; i += 5) world.createCollider(RAPIER.ColliderDesc.ball(k.rocks[i + 3] * 0.8).setTranslation(k.rocks[i], k.rocks[i + 1] + k.rocks[i + 3] * 0.1, k.rocks[i + 2]), statics);
    c.physics = { body, statics };
    this.onPhysics?.(c, true);
  }

  removePhysics(c) {
    const { world } = this.physics;
    world.removeRigidBody(c.physics.body);
    world.removeRigidBody(c.physics.statics);
    c.physics = null;
    this.onPhysics?.(c, false);
  }

  unload(c) {
    if (c.physics) this.removePhysics(c);
    if (c.mesh) { this.group.remove(c.mesh); c.mesh.geometry.dispose(); }
    if (c.buildings) { this.group.remove(c.buildings); c.buildings.geometry.dispose(); c.buildings.dispose?.(); }
    if (c.props) { this.group.remove(c.props); disposeGroup(c.props); }
    this.onUnload?.(c);
    this.chunks.delete(c.key);
  }

  /** True when everything within `ring` of the centre has terrain, content and (ring 1) physics. */
  readyAround(ring) {
    for (const c of this.chunks.values()) {
      if (c.ring > ring) continue;
      if (!c.mesh || !c.content || (c.ring <= 1 && !c.physics)) return false;
    }
    return this.chunks.size > 0;
  }
}

function disposeGroup(group) {
  group.traverse((o) => {
    if (o.isInstancedMesh) o.dispose?.();
  });
}
