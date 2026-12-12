import test from 'node:test';
import assert from 'node:assert/strict';
import RAPIER from '@dimforge/rapier3d-compat';
import {createCircuitTrack} from '../src/world/circuit/track.js';
import {createVehiclePhysics} from '../src/vehicles/vehiclePhysics.js';
import {raceControl} from '../src/world/circuit/raceLogic.js';
const track=createCircuitTrack();
test('track joins at the line, measures 2.6 km and projects signed lateral offsets',()=>{
  assert.ok(track.length>2500&&track.length<2700);
  const a=track.frame(0),b=track.frame(track.length);assert.ok(Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z)<1e-5);
  for(let s=0;s<track.length;s+=51){const p=track.frame(s,2),n=track.nearest(p);assert.ok(Math.min(Math.abs(n.s-s),track.length-Math.abs(n.s-s))<.2);assert.ok(Math.abs(n.lateral-2)<.1);}
});
test('actual track mesh supports a physical racing car and AI completes an entire lap',async()=>{
  await RAPIER.init();const world=new RAPIER.World({x:0,y:-9.81,z:0}),geo=track.ribbon({width:32});
  world.createCollider(RAPIER.ColliderDesc.trimesh(geo.attributes.position.array,new Uint32Array(geo.index.array)).setFriction(.95));
  const p=track.frame(20),physics={RAPIER,world},spec={name:'GT',mass:1380,half:[.96,.29,2.2],cy:.52,com:.32,wheelZ:1.35,track:.83,radius:.34,engine:16000,brake:105,grip:4.2,top:78,steer:.48,aero:2.3,armor:1.2};
  const car=createVehiclePhysics(physics,spec,{x:p.x,y:p.y+.2,z:p.z,yaw:p.yaw});
  let s=20,progress=0,maxLateral=0,minHeightError=Infinity,peakSpeed=0;
  try{
    for(let i=0;i<15000;i++){
      const pos=car.body.translation(),q=car.body.rotation(),yaw=Math.atan2(2*(q.w*q.y+q.x*q.z),1-2*(q.y*q.y+q.x*q.x)),n=track.nearest(pos,s);
      const delta=((n.s-s+track.length*1.5)%track.length)-track.length/2;progress+=delta;s=n.s;
      maxLateral=Math.max(maxLateral,Math.abs(n.lateral));minHeightError=Math.min(minHeightError,pos.y-n.y);peakSpeed=Math.max(peakSpeed,car.speed());
      if(i>120&&progress>track.length)break;
      Object.assign(car.input,raceControl({position:pos,yaw,speed:car.speed(),s,track,skill:.9}));car.step(1/60);world.step();
      if(pos.y<n.y-5)break;
    }
    console.log({progress,maxLateral,minHeightError,peakSpeed,hp:car.hp});
    assert.ok(progress>track.length,'AI did not complete a physical lap');assert.ok(maxLateral<track.width/2-1,'AI left the racing surface');assert.ok(minHeightError>-.6,'car fell through the track');assert.ok(car.hp>90,'unprovoked AI damage');
  }finally{
    // This isolated Node test owns the world until process exit. Rapier 0.21's
    // explicit world.free() throws after vehicle ray queries; the live game does
    // not free a running world either. Release the controller and JS geometry.
    car.dispose();geo.dispose();
  }
});
