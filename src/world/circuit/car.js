import * as THREE from 'three/webgpu';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {createVehiclePhysics} from '../../vehicles/vehiclePhysics.js';

export const RACE_SPEC={name:'Rosso GT',mass:1380,half:[.96,.29,2.2],cy:.52,com:.32,wheelZ:1.35,track:.83,radius:.34,engine:16000,brake:105,grip:4.2,top:78,steer:.48,aero:2.3,armor:1.2};
const moving=['wheel_lf','wheel_rf','wheel_lr','wheel_rr','steeringw'];
export async function loadRaceCars({url='./models/circuit/rosso-gt.glb',spec=RACE_SPEC}={}){
  const source=(await new GLTFLoader().loadAsync(url)).scene;source.updateMatrixWorld(true);
  const groups=new Map(),origins={};
  source.traverse(o=>{
    if(!o.isMesh)return;
    let parent=o;while(parent&&!moving.includes(parent.name))parent=parent.parent;
    const part=parent?.name||'body',key=part+'|'+o.material.name,g=o.geometry.clone();
    if(parent&&!origins[part])origins[part]=new THREE.Vector3().setFromMatrixPosition(parent.matrixWorld);
    const matrix=parent?new THREE.Matrix4().copy(parent.matrixWorld).invert().multiply(o.matrixWorld):o.matrixWorld;g.applyMatrix4(matrix);
    for(const attr of Object.keys(g.attributes))if(!['position','normal','uv'].includes(attr))g.deleteAttribute(attr);
    if(!g.attributes.uv)g.setAttribute('uv',new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count*2),2));
    if(!g.index)g.setIndex(Array.from({length:g.attributes.position.count},(_,i)=>i));
    if(!groups.has(key))groups.set(key,{part,source:o.material,geometries:[]});groups.get(key).geometries.push(g);
  });
  const buckets=[...groups.values()].map(b=>({...b,geometry:mergeGeometries(b.geometries)}));
  for(const b of buckets)b.geometries.forEach(g=>g.dispose());
  const carbon=document.createElement('canvas');carbon.width=carbon.height=64;const cx=carbon.getContext('2d');cx.fillStyle='#363a3d';cx.fillRect(0,0,64,64);for(let i=0;i<8;i++)for(let j=0;j<8;j++){cx.fillStyle=(i+j)%2?'#62666a':'#222629';cx.fillRect(i*8,j*8,7,7);}
  const carbonMap=new THREE.CanvasTexture(carbon);carbonMap.wrapS=carbonMap.wrapT=THREE.RepeatWrapping;carbonMap.repeat.set(35,35);
  return function spawn({physics,scene,color,s,offset=0,track,id,name}){
    const root=new THREE.Group();root.name='race-car-'+id;scene.add(root);const pivots={};
    for(const part of moving){const pivot=new THREE.Group();pivot.name=part;pivot.position.copy(origins[part]);root.add(pivot);pivots[part]=pivot;}
    const materials=[],glass=[],tails=[];
    for(const b of buckets){
      const m=b.source.clone();
      if(m.name==='paint'){const physical=new THREE.MeshPhysicalMaterial({color,metalness:.62,roughness:.19,clearcoat:1,clearcoatRoughness:.07,envMapIntensity:1.0});materials.push(physical);const mesh=new THREE.Mesh(b.geometry,physical);mesh.castShadow=true;mesh.receiveShadow=true;(pivots[b.part]||root).add(mesh);continue;}
      if(m.name.toLowerCase().includes('glass')){m.transparent=true;m.opacity=.24;m.depthWrite=false;m.roughness=.06;m.metalness=.12;glass.push(m);}
      if(m.name.includes('Carbon')){m.map=carbonMap;m.roughness=.33;m.metalness=.4;}
      if(m.emissiveIntensity>1)m.emissiveIntensity=.6;
      if(m.name==='lamp_red')tails.push(m);
      const mesh=new THREE.Mesh(b.geometry,m);mesh.castShadow=!m.transparent;mesh.receiveShadow=true;(pivots[b.part]||root).add(mesh);materials.push(m);
    }
    const p=track.frame(s,offset),phys=createVehiclePhysics(physics,spec,{x:p.x,y:p.y+.16,z:p.z,yaw:p.yaw});
    const car={id,name,root,phys,position:new THREE.Vector3(),quaternion:new THREE.Quaternion(),yaw:p.yaw,s,offset,stuck:0,materials,
      get speed(){return phys.speed();},
      sync(){
        const p=phys.body.translation(),q=phys.body.rotation();root.position.set(p.x,p.y+.08,p.z);root.quaternion.set(q.x,q.y,q.z,q.w);car.position.set(p.x,p.y,p.z);car.quaternion.copy(root.quaternion);car.yaw=Math.atan2(2*(q.w*q.y+q.x*q.z),1-2*(q.y*q.y+q.x*q.x));
        for(const [i,n]of moving.slice(0,4).entries()){
          const pivot=pivots[n];pivot.position.y=phys.mount-(phys.ctrl.wheelSuspensionLength(i)??.3);pivot.rotation.set(phys.ctrl.wheelRotation(i)??0,i<2?phys.steer:0,0,'YXZ');
        }
        pivots.steeringw.rotation.z=-phys.steer*2.6;
        for(const m of tails)m.emissiveIntensity=phys.input.brake>.1?3:.6;
      },
      reset(distance=car.s,lane=car.offset){const p=track.frame(distance,lane);phys.reset();phys.body.setTranslation({x:p.x,y:p.y+.2,z:p.z},true);phys.body.setRotation({x:0,y:Math.sin(p.yaw/2),z:0,w:Math.cos(p.yaw/2)},true);phys.body.setLinvel({x:0,y:0,z:0},true);phys.body.setAngvel({x:0,y:0,z:0},true);Object.assign(phys.input,{throttle:0,brake:0,steer:0,handbrake:0});phys.repair();car.s=distance;car.stuck=0;car.sync();},
      cockpit(on){for(const m of glass)m.opacity=on?.08:.24;},
    };car.sync();return car;
  };
}
