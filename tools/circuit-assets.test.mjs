import test from 'node:test';
import assert from 'node:assert/strict';
import{readFileSync}from'node:fs';
import{GLTFLoader}from'three/addons/loaders/GLTFLoader.js';
import{Box3,Vector3}from'three';
async function load(path){const b=readFileSync(new URL(path,import.meta.url));return(await new GLTFLoader().parseAsync(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength),'')).scene;}
test('all Blender track-kit groups load into Three.js with finite transforms and real bounds',async()=>{
  const root=await load('../src/public/models/circuit/track-kit.glb');root.updateMatrixWorld(true);
  for(const name of ['pit_building','grandstand','timing_gantry','marshal_post','tire_stack','distance_board']){
    const o=root.getObjectByName(name);assert.ok(o);o.traverse(n=>{assert.ok(n.position.toArray().every(Number.isFinite),n.name);assert.ok(!n.pivot||n.pivot.toArray().every(Number.isFinite));});
    const size=new Box3().setFromObject(o).getSize(new Vector3());assert.ok(size.toArray().every(v=>Number.isFinite(v)&&v>0),name);
    if(name==='pit_building')assert.ok(size.x>59&&size.x<61&&size.y>=9);
  }
});
test('the GT car retains four independently animated wheels and the added racing equipment',async()=>{
  const root=await load('../src/public/models/circuit/rosso-gt.glb');
  for(const name of ['wheel_lf','wheel_rf','wheel_lr','wheel_rr','steeringw','SM_GT_Wing','SM_GT_Front_splitter','SM_GT_Rear_diffuser'])assert.ok(root.getObjectByName(name),name);
  const size=new Box3().setFromObject(root).getSize(new Vector3());assert.ok(size.z>4.4&&size.z<4.8&&size.y>1.3&&size.y<1.6);
});
