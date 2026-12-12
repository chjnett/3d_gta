import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {Box3,Vector3} from 'three';
import {COLLECTION} from '../src/world/garage/catalog.js';
async function load(id){const b=readFileSync(new URL(`../src/public/models/garage/${id}.glb`,import.meta.url));const scene=(await new GLTFLoader().parseAsync(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength),'')).scene;scene.updateMatrixWorld(true);return scene;}
for(const entry of COLLECTION)test(`${entry.name}: real GLTF import, finite metre bounds, materials and mechanical pivots`,async()=>{
  const root=await load(entry.id),bounds=new Box3().setFromObject(root),size=bounds.getSize(new Vector3());let triangles=0,paint=false;
  root.traverse(o=>{assert(o.matrixWorld.elements.every(Number.isFinite),o.name);assert(!o.userData.pivot,o.name);if(o.isMesh){triangles+=(o.geometry.index?.count||o.geometry.attributes.position.count)/3;paint ||= o.material.name==='paint';assert(o.geometry.attributes.position.array.every(Number.isFinite),o.name);}});
  assert(paint);assert(size.toArray().every(v=>Number.isFinite(v)&&v>0));assert(Math.abs(bounds.min.y)<.02);
  if(entry.kind==='car'){assert(size.z>4.5&&size.z<5);assert(triangles<90000);for(const n of ['wheel_lf','wheel_rf','wheel_lr','wheel_rr','steeringw'])assert(root.getObjectByName(n),n);}
  if(entry.kind==='bike'){assert(size.z>1.9&&size.z<2.5);assert(triangles<45000);for(const n of ['wheel_f','wheel_r','steer'])assert(root.getObjectByName(n),n);}
  if(entry.kind==='plane'){assert(size.x>10&&size.z>8);assert(triangles<55000);for(const n of ['wheel_nose','wheel_left','wheel_right'])assert(root.getObjectByName(n),n);if(entry.id==='sora')assert(root.getObjectByName('propeller'));}
});
test('estate exports four operable doors and individual structural collision proxies',async()=>{
  const root=await load('estate');for(const n of ['door_1','door_2','door_3','hangar_door','garage_sign'])assert(root.getObjectByName(n),n);
  let proxies=0;root.traverse(o=>{assert(o.matrixWorld.elements.every(Number.isFinite));if(o.name.startsWith('COLBOX_'))proxies++;});assert(proxies>40);
});
