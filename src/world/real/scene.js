import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { positionWorld, sin, vec3, attribute, fract, floor, step, max, normalWorld, texture, mix } from 'three/tsl';
import { skyReflection } from '../../vehicles/carModel.js';
import { roadRibbon } from './provider.js';
import { g } from '../../lib/globals.js';
import { createKoreanEnvironment } from './koreanEnvironment.js';
import { ribbonGeometry as profiledRibbon, roadDecorations } from './roadVisuals.js';

const polygon = ring => new THREE.Shape(ring.map(p => new THREE.Vector2(p[0], -p[1])));
function contains(p, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}
function ribbonGeometry(r) {
  const data = roadRibbon(r.points, r.width, r.height);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
  g.setIndex(new THREE.BufferAttribute(data.indices, 1)); g.computeVertexNormals();
  return g;
}

export function createRealScene({ scene, physics, provider, atmosphere, koreanKit, network, textures }) {
  const { RAPIER, world } = physics;
  const materials = {
    road: new THREE.MeshStandardMaterial({ color: 0x42474a, roughness: 0.94, side: THREE.DoubleSide }),
    building: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }),
    park: new THREE.MeshStandardMaterial({ color: 0x69835a, roughness: 1, side: THREE.DoubleSide }),
    rail: new THREE.MeshStandardMaterial({ color: 0x9ba3a7, metalness: 0.6, roughness: 0.42 }),
    line: new THREE.MeshBasicMaterial({ color: 0xe3dfc9 }),
    white: new THREE.MeshStandardMaterial({color:0xe5e4d5,roughness:.72}),
    yellow: new THREE.MeshStandardMaterial({color:0xe1b93c,roughness:.72}),
    curb: new THREE.MeshStandardMaterial({color:0xaaa79a,roughness:.9,side:THREE.DoubleSide}),
  };
  const wet=g(0),asphalt=new THREE.MeshPhysicalNodeMaterial({side:THREE.DoubleSide});
  const grain=texture(textures.noise,positionWorld.xz.div(1.5)).b;
  const patches=texture(textures.noise,positionWorld.xz.div(24)).g;
  asphalt.colorNode=vec3(.048,.052,.054).mul(grain.mul(.22).add(.88)).mul(patches.mul(.22).add(.88)).mul(wet.mul(-.22).add(1));
  asphalt.roughnessNode=mix(.92,.29,wet);asphalt.clearcoatNode=wet.mul(.65);asphalt.clearcoatRoughness=.19;
  materials.road=asphalt;
  // Fine masonry courses over the low-rise brick meshes, with plain concrete on towers/roofs.
  const facade=new THREE.MeshStandardNodeMaterial({roughness:.87});
  const row=floor(positionWorld.y.div(.22));
  const horizontal=step(fract(positionWorld.y.div(.22)),.055);
  const vertical=step(fract(positionWorld.x.add(positionWorld.z).div(.48).add(fract(row.mul(.5)))),.045);
  const mortar=max(horizontal,vertical).mul(attribute('aOld','float')).mul(normalWorld.y.abs().oneMinus());
  facade.colorNode=attribute('color','vec3').mul(mortar.mul(-.27).add(1));
  materials.building=facade;
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(24000, 18000), new THREE.MeshStandardMaterial({ color: 0x858b77, roughness: 1 }));
  ground.rotation.x = -Math.PI / 2; ground.position.y = -0.07; ground.receiveShadow = true; scene.add(ground);
  // Real river boundaries and islands; sky reflection only in this first data integration.
  const time = g(0), { refl, fres } = skyReflection(atmosphere.uniforms);
  const waterMat = new THREE.MeshPhysicalNodeMaterial({ metalness: 0.25, roughness: 0.2, clearcoat: 0.9, side: THREE.DoubleSide });
  const ripple = sin(positionWorld.x.mul(0.045).add(positionWorld.z.mul(0.07)).add(time)).mul(0.013);
  waterMat.colorNode = vec3(0.055, 0.18, 0.22).add(ripple);
  waterMat.emissiveNode = refl.mul(fres.mul(0.7).add(0.06));
  const waterGeo = [];
  for (const area of provider.data.water) for (const ring of area.outer) {
    if (ring.length < 4) continue;
    const shape = polygon(ring);
    for (const hole of area.inner) if (hole.length > 3 && contains(hole[0], ring)) shape.holes.push(new THREE.Path(hole.map(p => new THREE.Vector2(p[0], -p[1]))));
    const g = new THREE.ShapeGeometry(shape); g.rotateX(-Math.PI / 2); g.translate(0, 0.03, 0); waterGeo.push(g);
  }
  const water = new THREE.Mesh(mergeGeometries(waterGeo), waterMat); water.name = 'han-river-osm'; scene.add(water); waterGeo.forEach(g => g.dispose());
  let key = '', group = null, bodies = [], loaded = {};
  const korean = createKoreanEnvironment({scene,provider,assets:koreanKit});
  let detailX=Infinity,detailZ=Infinity;
  const collider = (geometry,type) => {
    // Exact same triangle mesh as the visible road/building, no snapped or parallel proxy road.
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    body.userData={type};
    world.createCollider(RAPIER.ColliderDesc.trimesh(geometry.attributes.position.array, new Uint32Array(geometry.index.array)).setFriction(0.8), body);
    bodies.push(body);
  };
  function update(focus) {
    const next = `${Math.floor(focus.x / provider.chunkSize)},${Math.floor(focus.z / provider.chunkSize)}`;
    if (next === key) {
      if(Math.hypot(focus.x-detailX,focus.z-detailZ)>90){korean.rebuild(focus,provider.indicesNear(focus.x,focus.z,2));detailX=focus.x;detailZ=focus.z;}
      return;
    }
    key = next;
    if (group) { scene.remove(group); group.traverse(o => o.geometry?.dispose()); }
    bodies.forEach(b => world.removeRigidBody(b)); bodies = [];
    group = new THREE.Group(); group.name = 'real-world-near-chunks'; scene.add(group);
    const near = provider.indicesNear(focus.x, focus.z, 2);
    korean.rebuild(focus,near);
    detailX=focus.x;detailZ=focus.z;
    loaded = Object.fromEntries(Object.entries(near).map(([k, v]) => [k, v.size]));
    const batches = { road: [], building: [], park: [], rail: [], line: [],white:[],yellow:[],curb:[] };
    for (const i of near.roads) {
      const source = provider.data.roads[i],r=network.roads.get(source.id)||source;
      if (r.tunnel) continue; // No fabricated surface connection for tunnels.
      batches.road.push(profiledRibbon(r));
      const details=roadDecorations(r,network);
      for(const k of ['white','yellow','curb','rail'])batches[k].push(...details[k]);
      if (r.bridge) {
        for (let j = 0; j < r.points.length - 1; j++) {
          const a = r.points[j], b = r.points[j + 1], dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz);
          if (len < 0.1) continue;
          for (const side of [-1, 1]) {
            for(let s=r.lengths[j];s<r.lengths[j+1]-.05;s+=4){
              const end=Math.min(s+4,r.lengths[j+1]);
              if(![s,(s+end)/2,end].every(at=>network.barrierAllowed(r,at,side)))continue;
              const pa=network.pose(r,s,{offset:side*r.width/2}),pb=network.pose(r,end,{offset:side*r.width/2});
              const delta=new THREE.Vector3(pb.x-pa.x,pb.y-pa.y,pb.z-pa.z),g=new THREE.BoxGeometry(.22,.35,delta.length());
              g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,0,1),delta.normalize()));
              g.translate((pa.x+pb.x)/2,(pa.y+pb.y)/2+.17,(pa.z+pb.z)/2);batches.rail.push(g);
            }
          }
          if (len > 45) {
            const h=(r.heights[j]+r.heights[j+1])/2;
            const pier = new THREE.BoxGeometry(Math.max(1.2, r.width * 0.18), h, 2.5);
            pier.translate((a[0]+b[0])/2,h/2,(a[1]+b[1])/2);batches.rail.push(pier);
          }
        }
      }
    }
    const addedJunctions=new Set();
    for(const i of near.roads){const r=network.roads.get(provider.data.roads[i].id);if(!r||r.bridge)continue;
      for(const id of [r.nodes[0],r.nodes.at(-1)]){
        const n=network.nodes.get(id);if(n.roads.size<2||addedJunctions.has(id))continue;addedJunctions.add(id);
        const width=Math.max(...[...n.roads].map(id=>network.roads.get(id)?.width||0));
        const geo=new THREE.CircleGeometry(width/2,16);geo.rotateX(-Math.PI/2);geo.translate(n.point[0],n.height,n.point[1]);batches.road.push(geo);
      }
    }
    for (const i of near.buildings) {
      const b = provider.data.buildings[i];
      const geo = new THREE.ExtrudeGeometry(polygon(b.points), { depth: b.height, bevelEnabled: false });
      geo.rotateX(-Math.PI / 2);
      const color = new THREE.Color((b.height<27?[0xa16b50,0x9b5a42,0xb39a7e,0xa99172,0x975841]:[0xc5c7c2,0xa9b7bb,0xb5b8b4,0xc7bdab,0x9faeb6])[b.id%5]);
      const colors = new Float32Array(geo.attributes.position.count * 3);
      for (let n = 0; n < colors.length; n += 3) colors.set([color.r, color.g, color.b], n);
      geo.setAttribute('color', new THREE.BufferAttribute(colors, 3)); batches.building.push(geo);
      geo.setAttribute('aOld',new THREE.Float32BufferAttribute(new Float32Array(geo.attributes.position.count).fill(b.height<27?1:0),1));
    }
    for (const i of near.parks) {
      const geo = new THREE.ShapeGeometry(polygon(provider.data.parks[i].points));
      geo.rotateX(-Math.PI / 2); geo.translate(0, 0, 0); batches.park.push(geo);
    }
    for (const [type, geometries] of Object.entries(batches)) {
      if (!geometries.length) continue;
      // Normalize indexed/non-indexed geometry before merging the whole active area into one draw per type.
      const normalized = geometries.map(g => {
        const n = g.index ? g.toNonIndexed() : g;
        for (const a of Object.keys(n.attributes)) if (!['position', 'normal', ...(type === 'building' ? ['color','aOld'] : [])].includes(a)) n.deleteAttribute(a);
        return n;
      });
      const geo = mergeGeometries(normalized);
      // Rapier needs an index even for an unindexed merged mesh.
      geo.setIndex(Array.from({ length: geo.attributes.position.count }, (_, i) => i));
      const mesh = new THREE.Mesh(geo, materials[type]); mesh.name = `osm-${type}`;
      mesh.castShadow = type === 'building' || type === 'rail'; mesh.receiveShadow = true; group.add(mesh);
      if (type === 'road' || type === 'building' || type === 'rail' || type === 'curb') collider(geo,type);
      new Set([...geometries, ...normalized]).forEach(g => g.dispose());
    }
  }
  return { update, setWet(value){wet.value=value;}, tick(dt) { time.value += dt; }, get loaded() { return loaded; }, koreanStats:korean.stats };
}
