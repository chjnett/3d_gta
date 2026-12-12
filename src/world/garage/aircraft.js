import * as THREE from 'three/webgpu';
import {GROUP,groups} from '../../physics/physics.js';
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
/** Small, forgiving flight model: forces act on a CCD Rapier body; ground wheels remain physical. */
export function createAircraftPhysics(physics,spec,pose){
  const {RAPIER,world}=physics;
  const body=world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(pose.x,pose.y,pose.z).setRotation({x:0,y:Math.sin(pose.yaw/2),z:0,w:Math.cos(pose.yaw/2)}).setCcdEnabled(true).setAngularDamping(2));
  const collider=world.createCollider(RAPIER.ColliderDesc.cuboid(.66,.58,3.65).setTranslation(0,1.5,-.2).setMass(spec.mass).setFriction(.12).setCollisionGroups(groups(GROUP.VEHICLE)),body);
  for(const [x,y,z,r]of [[0,.25,2.55,.25],[1.34,.31,-.9,.31],[-1.34,.31,-.9,.31]])world.createCollider(RAPIER.ColliderDesc.ball(r).setTranslation(x,y,z).setMass(1).setFriction(.02).setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min).setRestitution(.05).setCollisionGroups(groups(GROUP.VEHICLE)),body);
  world.createCollider(RAPIER.ColliderDesc.cuboid(5,.07,.65).setTranslation(0,1.3,-.6).setMass(1).setFriction(.2).setCollisionGroups(groups(GROUP.VEHICLE)),body);
  const input={throttle:0,pitch:0,roll:0,yaw:0,brake:0},q=new THREE.Quaternion(),up=new THREE.Vector3(),forward=new THREE.Vector3(),vel=new THREE.Vector3(),force=new THREE.Vector3();
  const api={body,collider,input,spec,grounded:true,altitude:0,airspeed:0,pitch:0,bank:0,throttle:0,hp:100,
    speed(){return vel.length();},repair(){api.hp=100;},
    reset(at=pose){body.resetForces(true);body.resetTorques(true);body.setTranslation({x:at.x,y:at.y,z:at.z},true);body.setRotation({x:0,y:Math.sin((at.yaw||0)/2),z:0,w:Math.cos((at.yaw||0)/2)},true);body.setLinvel({x:0,y:0,z:0},true);body.setAngvel({x:0,y:0,z:0},true);Object.assign(input,{throttle:0,pitch:0,roll:0,yaw:0,brake:1});api.throttle=0;api.hp=100;},
    step(dt){
      const p=body.translation(),r=body.rotation();q.set(r.x,r.y,r.z,r.w);up.set(0,1,0).applyQuaternion(q);forward.set(0,0,1).applyQuaternion(q);const v=body.linvel();vel.set(v.x,v.y,v.z);
      api.airspeed=Math.max(0,vel.dot(forward));api.altitude=Math.max(0,p.y);api.grounded=p.y<.65;
      api.pitch=Math.asin(clamp(forward.y,-1,1));api.bank=Math.atan2(-up.x,up.y);
      api.throttle=clamp(input.throttle,0,1);const speed=vel.length(),aoa=clamp(-Math.atan2(vel.dot(up),Math.max(8,api.airspeed)),-.4,.4);
      const cl=clamp(.22+4.4*aoa,-.5,1.35),pressure=.5*1.225*api.airspeed**2;
      let lift=pressure*spec.wingArea*cl;lift=Math.min(lift,spec.mass*9.81*3);
      force.copy(forward).multiplyScalar(spec.thrust*api.throttle*Math.max(.1,1-(speed/spec.maxSpeed)**2));force.addScaledVector(up,lift);
      if(speed>.1)force.addScaledVector(vel,-(pressure*spec.wingArea*(.025+.065*cl*cl)+speed*8)/speed);
      if(api.grounded){force.x-=vel.x*spec.mass*(input.brake?2.5:.07);force.z-=vel.z*spec.mass*(input.brake?2.5:.07);}
      // Self-stabilising angular rates keep a keyboard approach controllable.
      const authority=clamp(api.airspeed/32,.08,1),targetPitch=api.grounded?clamp(input.pitch*.38,-.06,.23):input.pitch*.48;
      const pitchRate=(targetPitch-api.pitch)*1.5*authority;
      const local=new THREE.Vector3(-pitchRate,(input.yaw*.28+api.bank*.13)*authority,-input.roll*.8*authority+api.bank*.48);
      if(api.grounded){local.y=input.yaw*clamp(speed*.07,0,.6);local.z=0;if(api.airspeed<32)local.x=api.pitch*.8;}
      if(api.pitch>.65&&pitchRate>0||api.pitch<-.55&&pitchRate<0)local.x=api.pitch*.4;
      local.applyQuaternion(q);body.setAngvel({x:local.x,y:local.y,z:local.z},true);
      body.resetForces(true);body.addForce({x:force.x,y:force.y,z:force.z},true);
      if(p.y<-.9||Math.abs(p.x)>4000||Math.abs(p.z)>5000)api.reset({x:46,y:.1,z:100,yaw:0});
    },
  };return api;
}
