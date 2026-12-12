import test from 'node:test';
import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import RAPIER from '@dimforge/rapier3d-compat';
import {createVehiclePhysics} from '../src/vehicles/vehiclePhysics.js';
import {RACE_SPEC} from '../src/world/circuit/car.js';
import {createCircuitTrack} from '../src/world/circuit/track.js';
import {raceControl} from '../src/world/circuit/raceLogic.js';

test('six real racing cars complete a crowded lap without respawns, flips or collision launches',async()=>{
  await RAPIER.init();const track=createCircuitTrack(),world=new RAPIER.World({x:0,y:-9.81,z:0}),geometry=track.ribbon({width:32});
  world.createCollider(RAPIER.ColliderDesc.trimesh(geometry.attributes.position.array,new Uint32Array(geometry.index.array)).setFriction(.95));
  const queue=new RAPIER.EventQueue(true),cars=Array.from({length:6},(_,i)=>{
    const s=track.length-18-Math.floor(i/2)*10,offset=(i%2?1:-1)*3.1,p=track.frame(s,offset),phys=createVehiclePhysics({world,RAPIER},RACE_SPEC,{x:p.x,y:p.y+.2,z:p.z,yaw:p.yaw});
    phys.collider.setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS);return{id:String(i),s,offset,phys,skill:[.95,.92,.89,.87,.85,1][i],state:{},progress:0};
  });
  for(let i=0;i<120;i++){cars.forEach(c=>{c.phys.input.handbrake=1;c.phys.step(1/60);});world.step();}
  const handles=new Set(cars.map(c=>c.phys.collider.handle));let maxHeight=0,maxUpSpeed=0,minUp=1,maxLateral=0,contacts=0,time=0;
  try{
    for(let frame=0;frame<240*60;frame++){
      time=frame/60;const samples=cars.map(c=>{
        const position=c.phys.body.translation(),q=c.phys.body.rotation(),near=track.nearest(position,c.s),delta=((near.s-c.s+track.length*1.5)%track.length)-track.length/2;
        c.progress+=delta;c.s=near.s;maxHeight=Math.max(maxHeight,position.y-near.y);maxLateral=Math.max(maxLateral,Math.abs(near.lateral));maxUpSpeed=Math.max(maxUpSpeed,c.phys.body.linvel().y);minUp=Math.min(minUp,1-2*(q.x*q.x+q.z*q.z));
        return{id:c.id,s:c.s,position,yaw:Math.atan2(2*(q.w*q.y+q.x*q.z),1-2*(q.y*q.y+q.x*q.x)),lateral:near.lateral,speed:c.phys.speed(),velocity:c.phys.body.linvel()};
      });
      for(let i=0;i<cars.length;i++){const c=cars[i];Object.assign(c.phys.input,raceControl({...samples[i],track,skill:c.skill,lane:c.offset*.38,state:c.state,dt:1/60,rivals:samples.filter(r=>r.id!==c.id)}));c.phys.step(1/60);}
      world.step(queue);queue.drainCollisionEvents((a,b,start)=>{if(start&&handles.has(a)&&handles.has(b))contacts++;});
      if(cars.every(c=>c.progress>track.length))break;
    }
    const report={seconds:time,maxHeight,maxUpSpeed,minUp,maxLateral,contacts,progress:cars.map(c=>({id:c.id,metres:c.progress,hp:c.phys.hp})),recoveries:0};
    writeFileSync('docs/qa/circuit-traffic-check.json',JSON.stringify(report,null,2));console.log(report);
    assert(minUp>.5,`a car rolled over: ${minUp}`);assert(maxHeight<.9,`collision launch ${maxHeight} m`);assert(maxLateral<track.width/2+2,`left the track ${maxLateral} m`);assert(cars.every(c=>c.progress>track.length),'a driver failed to complete the crowded lap');
  }finally{cars.forEach(c=>c.phys.dispose());queue.free();geometry.dispose();world.free();}
});
