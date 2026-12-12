import * as THREE from 'three/webgpu';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {createVehiclePhysics} from '../../vehicles/vehiclePhysics.js';
import {createAircraftPhysics} from './aircraft.js';
import {createHuman} from '../../characters/human.js';
const parts=['wheel_lf','wheel_rf','wheel_lr','wheel_rr','steeringw','wheel_f','wheel_r','steer','wheel_nose','wheel_left','wheel_right','propeller'];
export async function createGarageActor({scene,physics,entry,color}){
  const source=(await new GLTFLoader().loadAsync(`./models/garage/${entry.id}.glb`)).scene;source.updateMatrixWorld(true);
  const root=new THREE.Group(),visual=new THREE.Group();root.name=entry.id;root.add(visual);scene.add(root);
  const origins={},groups=new Map(),pivots={},paints=[],glass=[];
  source.traverse(o=>{
    if(!o.isMesh)return;let parent=o;while(parent&&!parts.includes(parent.name))parent=parent.parent;
    const part=parent?.name||'body',key=part+'|'+o.material.name,g=o.geometry.clone();
    if(parent&&!origins[part])origins[part]=new THREE.Vector3().setFromMatrixPosition(parent.matrixWorld);
    g.applyMatrix4(parent?new THREE.Matrix4().copy(parent.matrixWorld).invert().multiply(o.matrixWorld):o.matrixWorld);
    for(const a of Object.keys(g.attributes))if(!['position','normal','uv'].includes(a))g.deleteAttribute(a);
    if(!g.attributes.uv)g.setAttribute('uv',new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count*2),2));
    if(!g.index)g.setIndex(Array.from({length:g.attributes.position.count},(_,i)=>i));
    if(!groups.has(key))groups.set(key,{part,mat:o.material,geo:[]});groups.get(key).geo.push(g);
  });
  for(const [n,p]of Object.entries(origins)){const group=new THREE.Group();group.position.copy(p);visual.add(group);pivots[n]=group;}
  for(const b of groups.values()){
    let m=b.mat.clone();if(m.name==='paint'){m=new THREE.MeshPhysicalMaterial({color,metalness:.55,roughness:.21,clearcoat:1,clearcoatRoughness:.1});paints.push(m);}
    if(m.name.toLowerCase().includes('glass')){m.transparent=true;m.opacity=.42;m.depthWrite=false;m.roughness=.1;m.color.set(0x173342);m.metalness=.08;glass.push(m);}
    if(entry.kind==='plane'&&!m.transparent)m.side=THREE.FrontSide;
    const geo=mergeGeometries(b.geo);b.geo.forEach(g=>g.dispose());const mesh=new THREE.Mesh(geo,m);mesh.castShadow=!m.transparent;mesh.receiveShadow=true;(pivots[b.part]||visual).add(mesh);
  }
  const phys=entry.kind==='plane'?createAircraftPhysics(physics,entry.spec,entry.bay):createVehiclePhysics(physics,entry.spec,entry.bay);
  // These narrow arcade bikes use yaw-only chassis rotation; visual banking supplies rider lean.
  // This prevents full-throttle wheelies from overturning an otherwise balanced keyboard ride.
  if(entry.kind==='bike')phys.body.setEnabledRotations(false,true,false,true);
  const rider=entry.kind==='bike'?createHuman(7,{hero:true}):null;if(rider){visual.add(rider.mesh);rider.mesh.position.set(0,.27,-.18);rider.mesh.visible=false;}
  let lean=0;const actor={...entry,root,visual,phys,pivots,position:new THREE.Vector3(),quaternion:new THREE.Quaternion(),yaw:0,occupied:false,
    get speed(){return phys.speed();},
    paint(c){for(const m of paints)m.color.set(c);},
    cockpit(on){for(const m of glass)m.opacity=on?.08:.42;if(rider)rider.mesh.visible=actor.occupied&&!on;},
    sync(dt=1/60){
      const p=phys.body.translation(),q=phys.body.rotation();root.position.set(p.x,p.y+(entry.kind==='plane'?0:.08),p.z);root.quaternion.set(q.x,q.y,q.z,q.w);actor.position.copy(root.position);actor.quaternion.copy(root.quaternion);actor.yaw=Math.atan2(2*(q.w*q.y+q.x*q.z),1-2*(q.y*q.y+q.x*q.x));
      if(entry.kind==='car'){
        ['wheel_lf','wheel_rf','wheel_lr','wheel_rr'].forEach((n,i)=>{if(pivots[n]){pivots[n].position.y=phys.mount-(phys.ctrl.wheelSuspensionLength(i)??.3);pivots[n].rotation.set(phys.ctrl.wheelRotation(i)??0,i<2?phys.steer:0,0,'YXZ');}});if(pivots.steeringw)pivots.steeringw.rotation.z=-phys.steer*2.6;
      }else if(entry.kind==='bike'){
        for(const [n,i]of [['wheel_f',0],['wheel_r',2]])if(pivots[n]){pivots[n].position.y=phys.mount-(phys.ctrl.wheelSuspensionLength(i)??.3);pivots[n].rotation.set(phys.ctrl.wheelRotation(i)??0,i===0?phys.steer:0,0,'YXZ');}
        if(pivots.steer)pivots.steer.rotation.y=phys.steer;
        const want=actor.occupied?THREE.MathUtils.clamp(Math.atan(actor.speed*phys.body.angvel().y/9.81),-.55,.55):-.06;lean+=(want-lean)*Math.min(1,dt*6);visual.rotation.z=lean;
        rider.animate(dt,{sit:1});rider.bones.spine.rotation.x=.45;rider.bones.armL.rotation.x=rider.bones.armR.rotation.x=-1.2;
      }else{
        for(const n of ['wheel_nose','wheel_left','wheel_right'])if(pivots[n])pivots[n].rotation.x+=actor.speed*dt/.3;
        if(pivots.propeller)pivots.propeller.rotation.z+=dt*(3+phys.throttle*85);
      }
    },
    reset(at=entry.bay){if(entry.kind==='plane')phys.reset(at);else{phys.reset();phys.body.setTranslation({x:at.x,y:at.y,z:at.z},true);phys.body.setRotation({x:0,y:Math.sin((at.yaw||0)/2),z:0,w:Math.cos((at.yaw||0)/2)},true);Object.assign(phys.input,{throttle:0,brake:0,steer:0,handbrake:1});phys.repair();}actor.sync();},
  };actor.sync();return actor;
}
