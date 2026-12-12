import test from 'node:test';
import assert from 'node:assert/strict';
import { Interactions } from '../src/core/interactions.js';
import { registerTrafficBoarding } from '../src/game/trafficBoarding.js';

function setup() {
  const interactions=new Interactions(),calls=[];
  const agent={model:2,color:4,spec:{name:'SUV'},speed:8};
  let at={x:10,y:4,z:20,yaw:Math.PI/2};
  const vehicle={phys:{body:{setLinvel:(v)=>calls.push({velocity:v})}}};
  const vehicles={spawnDynamic:options=>{calls.push({spawn:options});return vehicle;}};
  agent.unregister=registerTrafficBoarding({agent,interactions,vehicles,pose:()=>at,remove:a=>{calls.push({removed:a});a.unregister();}});
  return {agent,interactions,calls,vehicle,move:value=>{at=value;}};
}

test('boarding uses the live vehicle pose, preserves identity and hands off momentum once',()=>{
  const f=setup(),interaction=f.interactions.update({x:12,y:4,z:20});
  assert.match(interaction.label,/운전석/);
  f.move({x:12,y:4,z:22,yaw:Math.PI/2});
  assert.equal(interaction.action(),f.vehicle);
  assert.deepEqual(f.calls[0].spawn,{model:2,color:4,x:12,y:4,z:22,yaw:Math.PI/2});
  assert.equal(f.calls[1].velocity.x,8);
  assert.equal(f.calls[2].removed,f.agent);
  assert.equal(f.interactions.items.size,0);
  assert.equal(interaction.action(),f.vehicle);
  assert.equal(f.calls.length,3);
});

test('cars outside reach or on another road level cannot be selected',()=>{
  const f=setup();
  assert.equal(f.interactions.update({x:14,y:4,z:20}),null);
  assert.equal(f.interactions.update({x:10,y:0,z:20}),null);
  assert.ok(f.interactions.update({x:12,y:4,z:20}));
});

test('removing traffic or wrecking it invalidates even a cached boarding action',()=>{
  const f=setup(),interaction=f.interactions.update({x:10,y:4,z:20});
  f.agent.unregister();
  assert.equal(interaction.action(),null);
  assert.equal(f.interactions.update({x:10,y:4,z:20}),null);
  assert.equal(f.calls.length,0);
});
