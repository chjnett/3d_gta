import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import RAPIER from '@dimforge/rapier3d-compat';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {buildDrivingNetwork} from '../../src/world/real/roadNetwork.js';
import {guardrailSpans,roadDecorations,ribbonGeometry} from '../../src/world/real/roadVisuals.js';

test('actual expressways without bridge tags have barriers on both edges',()=>{
  const n=buildDrivingNetwork(JSON.parse(readFileSync(new URL('../../src/public/gis/han.json',import.meta.url))));
  for(const id of [46676451,525738552,474954574]){
    const road=n.roads.get(id),spans=guardrailSpans(road,n);
    assert.equal(road.bridge,false);
    for(const side of [-1,1]){
      const length=spans.filter(p=>p.side===side).reduce((s,p)=>s+p.end-p.s,0);
      assert.ok(length>road.length*.75,`${road.name}: ${side} edge is unprotected`);
    }
  }
});
test('ground streets stay open, raised approaches are protected, junctions keep openings',()=>{
  const roads=[
    {id:1,nodes:[1,2],points:[[0,0],[120,0]],height:.12,width:10,lanes:3,kind:'trunk'},
    {id:2,nodes:[2,3],points:[[120,0],[220,0]],height:12,width:10,lanes:3,kind:'primary',bridge:true},
    {id:3,nodes:[4,1],points:[[0,-100],[0,0]],height:.12,width:8,lanes:2,kind:'secondary'},
    {id:4,nodes:[5,6],points:[[400,0],[500,0]],height:.12,width:8,lanes:2,kind:'residential'},
  ];
  const n=buildDrivingNetwork({roads}),main=n.roads.get(1),spans=guardrailSpans(main,n);
  assert.equal(guardrailSpans(n.roads.get(4),n).length,0);
  assert.ok(guardrailSpans(n.roads.get(3),n).length>0,'elevated approach needs protection without a bridge tag');
  assert.ok(!spans.some(p=>p.side===-1&&p.s<4),'junction must not be fenced closed');
  assert.ok(spans.some(p=>p.side===-1&&p.s>20),'opening must not remove the rest of the rail');
});
test('the rendered guardrail mesh physically stops a sideways impact',async()=>{
  await RAPIER.init();
  const n=buildDrivingNetwork({roads:[{id:1,nodes:[1,2],points:[[0,0],[80,0]],height:.12,width:10,lanes:3,kind:'trunk'}]}),r=n.roads.get(1);
  const rail=roadDecorations(r,n).rail,ground=ribbonGeometry(r);
  for(const geometry of [...rail,ground])geometry.deleteAttribute('uv');
  const merged=mergeGeometries([...rail,ground]);assert.ok(merged);
  const w=new RAPIER.World({x:0,y:-9.81,z:0});
  try{
    w.createCollider(RAPIER.ColliderDesc.trimesh(merged.attributes.position.array,new Uint32Array(merged.index.array)).setFriction(.8));
    const body=w.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(40,.8,0).setLinvel(0,0,12).setCcdEnabled(true).lockRotations());
    w.createCollider(RAPIER.ColliderDesc.cuboid(2,.35,.9).setMass(1450),body);
    let maxZ=0,minY=Infinity;
    for(let i=0;i<180;i++){w.step();maxZ=Math.max(maxZ,body.translation().z);minY=Math.min(minY,body.translation().y);}
    assert.ok(maxZ<4.5,`vehicle crossed the rail at z=${maxZ}`);
    assert.ok(minY>.35,'vehicle dropped off the road');
  }finally{w.free();rail.forEach(g=>g.dispose());ground.dispose();merged.dispose();}
});
