import test from 'node:test';
import assert from 'node:assert/strict';
import RAPIER from '@dimforge/rapier3d-compat';
import {createVehiclePhysics,CAR_SPECS} from '../src/vehicles/vehiclePhysics.js';
import {RACE_SPEC} from '../src/world/circuit/car.js';
import {GROUP,groups} from '../src/physics/physics.js';
await RAPIER.init();

test('vehicle centre of mass is measured from the ground origin, without adding the collider height twice',()=>{
  for(const spec of [RACE_SPEC,CAR_SPECS[0]]){
    const world=new RAPIER.World({x:0,y:-9.81,z:0}),car=createVehiclePhysics({world,RAPIER},spec,{x:0,y:.2,z:0});world.step();
    assert(Math.abs(car.body.localCom().y-(spec.com??.42))<1e-5,`${spec.name}: COM ${car.body.localCom().y}`);car.dispose();
  }
});

test('suspension sees the road through another vehicle, without using it as a launch ramp',()=>{
  const world=new RAPIER.World({x:0,y:-9.81,z:0});
  const floor=world.createCollider(RAPIER.ColliderDesc.cuboid(100,.2,100).setTranslation(0,-.2,0));
  const other=world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0,.055,0));
  world.createCollider(RAPIER.ColliderDesc.cuboid(4,.045,4).setCollisionGroups(groups(GROUP.TRAFFIC)),other);
  const car=createVehiclePhysics({world,RAPIER},RACE_SPEC,{x:0,y:-.1,z:0});world.step();car.step(1/60);
  for(let i=0;i<4;i++)assert.equal(car.ctrl.wheelGroundObject(i)?.handle,floor.handle,`wheel ${i} grounded on another vehicle`);
  car.dispose();world.free();
});

for(const [name,poses]of [
  ['rear impact',[[0,-12,0,22],[0,0,0,0]]],
  ['offset rear impact',[[1.5,-12,0,28],[0,0,0,8]]],
  ['head-on impact',[[0,-10,0,22],[.7,10,Math.PI,22]]],
])test(`${name}: real chassis contact dissipates speed without an explosive vertical kick`,()=>{
  const world=new RAPIER.World({x:0,y:-9.81,z:0});world.createCollider(RAPIER.ColliderDesc.cuboid(500,.2,500).setTranslation(0,-.2,0));
  const cars=poses.map(([x,z,yaw])=>createVehiclePhysics({world,RAPIER},RACE_SPEC,{x,y:.2,z,yaw}));
  for(let i=0;i<120;i++){cars.forEach(c=>c.step(1/60));world.step();}
  cars.forEach((c,i)=>{const yaw=poses[i][2],speed=poses[i][3];c.body.setLinvel({x:Math.sin(yaw)*speed,y:0,z:Math.cos(yaw)*speed},true);});
  let height=0,vy=0,damaged=false;
  for(let i=0;i<360;i++){cars.forEach(c=>c.step(1/60));world.step();for(const c of cars){height=Math.max(height,c.body.translation().y);vy=Math.max(vy,c.body.linvel().y);damaged ||= c.hp<99;assert(Object.values(c.body.translation()).every(Number.isFinite));}}
  assert(damaged,'chassis contact still causes physical crash damage');assert(height<1.2,`launch height ${height}`);assert(vy<5,`vertical impulse ${vy}`);cars.forEach(c=>c.dispose());
});
