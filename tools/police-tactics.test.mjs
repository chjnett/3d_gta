import test from 'node:test';
import assert from 'node:assert/strict';
import {PURSUIT_ROLES,pursuitSlot,pursuitSpeed} from '../src/game/policeTactics.js';
import {buildDrivingNetwork} from '../src/world/real/roadNetwork.js';
import {createPoliceNavigation} from '../src/world/real/policeNavigation.js';
import {createPhysics} from '../src/physics/physics.js';
import {hasLineOfSight} from '../src/game/gunfx.js';

const P={inCar:true,carPos:{x:-4,y:18,z:250},feet:{x:-4,y:18,z:250},vel:{x:0,z:16},speed:16,yaw:0};
function navigation(roads){const data={roads},network=buildDrivingNetwork(data),provider={data,indicesNear:()=>({roads:roads.map((_,i)=>i)})};return {network,nav:createPoliceNavigation({network,provider})};}
const road={id:1,nodes:[1,2],points:[[0,0],[0,500]],height:18,bridge:true,width:14,lanes:4,oneway:'yes'};
test('pursuit roles bracket a moving car instead of all targeting its centre',()=>{
  const slots=PURSUIT_ROLES.map(r=>pursuitSlot(r,P));
  assert.ok(slots[0].z>P.carPos.z&&slots[3].z<P.carPos.z);
  assert.ok(slots[1].x>P.carPos.x&&slots[2].x<P.carPos.x);
  for(let i=0;i<slots.length;i++)for(let j=i+1;j<slots.length;j++)assert.ok(Math.hypot(slots[i].x-slots[j].x,slots[i].z-slots[j].z)>5);
  const slot=slots[0];assert.equal(pursuitSpeed('intercept',P,{x:slot.x,y:18,z:slot.z+50},slot,50),0);
});
test('stationary containment stops outside the suspect and keeps officers in firing range',()=>{
  const stopped={...P,vel:{x:0,z:0},speed:0};
  for(const role of PURSUIT_ROLES){const slot=pursuitSlot(role,stopped);assert.ok(Math.hypot(slot.x-P.carPos.x,slot.z-P.carPos.z)>=10);assert.equal(pursuitSpeed(role,stopped,slot,slot,1),0);}
});
test('formation slots stay inside the correct bridge carriageway and at deck height',()=>{
  const parallel={...road,id:2,nodes:[3,4],points:[[12,0],[12,500]]};
  const {nav}=navigation([road,parallel]);
  for(const role of PURSUIT_ROLES){const p=nav.project(pursuitSlot(role,{...P,vel:{x:0,z:0},speed:0}));assert.ok(p.x>=-5.6&&p.x<=5.6);assert.equal(p.road.id,1);assert.equal(p.y,18);}
});
test('disconnected overpasses cannot become police shortcuts',()=>{
  const other={...road,id:2,nodes:[3,4],points:[[-100,300],[100,300]],height:.12,bridge:false};
  const {nav}=navigation([road,other]);
  const c={position:{x:0,y:18,z:200},speed:10};
  assert.equal(nav.plan(c,{x:70,y:.12,z:300}),null);
});
test('connected road routes and roadblock poses preserve actual surface coordinates',()=>{
  const next={...road,id:2,nodes:[2,3],points:[[0,500],[200,500]]};
  const {nav}=navigation([road,next]),c={position:{x:0,y:18,z:200},speed:10};
  assert.ok(nav.plan(c,{x:100,y:18,z:500}));
  const block=nav.roadblock(P.carPos,P.vel,[]);assert.equal(block.length,2);
  assert.ok(block.every(p=>p.y===18&&p.z>P.carPos.z+80&&Math.abs(p.x)<7));
});
test('two-lane bridge roadblocks stagger diagonally without hanging off the deck',()=>{
  const narrow={...road,width:7.6,lanes:2}, {nav}=navigation([narrow]);
  const block=nav.roadblock(P.carPos,P.vel,[]);assert.equal(block.length,2);
  assert.ok(Math.abs(block[0].z-block[1].z)>=6);
  for(const p of block){const halfWidth=Math.abs(Math.sin(p.yaw))*2.25+Math.abs(Math.cos(p.yaw))*.88;assert.ok(Math.abs(p.x)+halfWidth<narrow.width/2);}
});
test('cover still blocks gunfire when it is less than a metre from the target',async()=>{
  const physics=await createPhysics(),{world,RAPIER:R}=physics;
  const from={x:0,y:1,z:0},to={x:0,y:1,z:10};
  const body=world.createRigidBody(R.RigidBodyDesc.fixed().setTranslation(0,1,9.7));
  world.createCollider(R.ColliderDesc.cuboid(1,1,.1),body);world.step();
  assert.equal(hasLineOfSight(physics,from,to),false);
  assert.equal(hasLineOfSight(physics,from,to,[body.handle]),true);
  assert.equal(hasLineOfSight(physics,from,{x:0,y:1,z:8}),true);
  world.free();
});
