import test from 'node:test';
import assert from 'node:assert/strict';
import {COLLECTION,cleanSettings,readSettings,saveSettings,circuitHref,PARKED_ROAD_INPUT} from '../src/world/garage/catalog.js';
import {createVehiclePhysics} from '../src/vehicles/vehiclePhysics.js';
import {createPhysics} from '../src/physics/physics.js';
import {createAircraftPhysics} from '../src/world/garage/aircraft.js';
test('collection persistence sanitises untrusted state and tolerates unavailable storage',()=>{
  const value=cleanSettings({name:'  MY GARAGE  ',selected:'unknown',colors:{astra:'#123abc',vela:'url(x)'}});assert.equal(value.name,'MY GARAGE');assert.equal(value.selected,'astra');assert.equal(value.colors.astra,'#123abc');assert.equal(value.colors.vela,COLLECTION[1].color);
  const store={value:null,getItem(){return this.value;},setItem(k,v){this.value=v;}};saveSettings(value,store);assert.deepEqual(readSettings(store),value);
  const broken={getItem(){throw Error();},setItem(){throw Error();}};assert.doesNotThrow(()=>saveSettings(value,broken));assert.equal(readSettings(broken).selected,'astra');
  const desc=Object.getOwnPropertyDescriptor(globalThis,'localStorage');Object.defineProperty(globalThis,'localStorage',{configurable:true,get(){throw Error();}});try{assert.doesNotThrow(()=>readSettings());assert.doesNotThrow(()=>saveSettings(value));}finally{if(desc)Object.defineProperty(globalThis,'localStorage',desc);else delete globalThis.localStorage;}
  assert.equal(circuitHref('astra'),'?world=circuit&garageCar=astra');assert.equal(circuitHref('sora'),null);assert.equal(circuitHref('../../bad'),null);
});
test('parked road collection stays in its bays for a full minute rather than reversing on the brake input',async()=>{
  const p=await createPhysics(),R=p.RAPIER;p.world.createCollider(R.ColliderDesc.cuboid(200,.2,200).setTranslation(0,-.2,0).setFriction(.9));
  const cars=COLLECTION.filter(e=>e.kind!=='plane').map(e=>{const c=createVehiclePhysics(p,e.spec,e.bay);if(e.kind==='bike')c.body.setEnabledRotations(false,true,false,true);Object.assign(c.input,PARKED_ROAD_INPUT);return c;});p.onBeforeStep(d=>cars.forEach(c=>c.step(d)));
  for(let i=0;i<120;i++)p.step(1/60);const positions=cars.map(c=>({...c.body.translation()}));for(let i=0;i<3600;i++)p.step(1/60);
  cars.forEach((c,i)=>{const at=c.body.translation(),before=positions[i];assert(Math.hypot(at.x-before.x,at.z-before.z)<.02,c.spec.name);});cars.forEach(c=>c.dispose());
  // Rapier 0.21 retains a vehicle-query borrow until process teardown; explicit world.free() throws.
});
for(const entry of COLLECTION.filter(e=>e.kind==='plane'))test(`${entry.name} taxis, takes off, banks, brakes and resets without leaving non-finite state`,async()=>{
  const physics=await createPhysics(),{world,RAPIER:R}=physics;world.createCollider(R.ColliderDesc.cuboid(3000,.2,3000).setTranslation(0,-.2,0).setFriction(.9));
  const a=createAircraftPhysics(physics,entry.spec,{x:0,y:.1,z:0,yaw:0});physics.onBeforeStep(dt=>a.step(dt));
  a.input.throttle=1;for(let i=0;i<1200;i++)physics.step(1/60);assert(a.airspeed>30,`taxi speed ${a.airspeed}`);assert(a.grounded);
  a.input.pitch=.6;for(let i=0;i<600;i++)physics.step(1/60);const p=a.body.translation();assert(p.y>8,`altitude ${p.y}`);assert(!a.grounded);assert(p.z>400);
  a.input.pitch=0;a.input.roll=.5;for(let i=0;i<80;i++)physics.step(1/60);assert(Math.abs(a.bank)>.1);assert(Object.values(a.body.translation()).every(Number.isFinite));
  a.input.roll=0;a.input.pitch=-.15;a.input.throttle=.15;
  for(let i=0;i<2400;i++){if(a.body.translation().y<.65){a.input.pitch=0;a.input.throttle=0;a.input.brake=1;}physics.step(1/60);}
  assert(a.grounded,'descended back to physical ground');assert(a.speed()<.5,'wheel brakes stop the landed aircraft');
  a.reset({x:0,y:.1,z:0,yaw:0});for(let i=0;i<180;i++)physics.step(1/60);assert(a.grounded);assert(a.speed()<.5);assert.equal(a.throttle,0);world.free();
});
