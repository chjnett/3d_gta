import * as THREE from 'three/webgpu';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {HDRLoader} from 'three/addons/loaders/HDRLoader.js';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {texture,positionWorld,vec2,mix} from 'three/tsl';
export async function createGarageScene({scene,physics}){
  const {world,RAPIER:R}=physics,tl=new THREE.TextureLoader(),materials={};
  const sky=await new HDRLoader().loadAsync('./textures/circuit/sky.hdr');sky.mapping=THREE.EquirectangularReflectionMapping;scene.environment=sky;scene.background=sky;scene.environmentIntensity=.8;scene.backgroundIntensity=.8;scene.environmentRotation.y=.7;scene.backgroundRotation.y=.7;scene.fog=new THREE.FogExp2(0xc9d1ca,.00022);
  for(const type of ['asphalt','concrete','grass']){
    const maps=await Promise.all(['diff','nor_gl','rough'].map(s=>tl.loadAsync(`./textures/circuit/${type}_${s}.jpg`)));
    for(const t of maps){t.wrapS=t.wrapT=THREE.RepeatWrapping;t.anisotropy=8;}maps[0].colorSpace=THREE.SRGBColorSpace;
    materials[type]=new THREE.MeshStandardMaterial({map:maps[0],normalMap:maps[1],roughnessMap:maps[2],roughness:1,normalScale:new THREE.Vector2(.4,.4),color:type==='asphalt'?0xbac0c2:0xffffff});
  }
  const grass=materials.grass,grassNode=new THREE.MeshStandardNodeMaterial();grassNode.copy(grass);
  const a=positionWorld.xz.div(12),b=vec2(positionWorld.x.mul(.028).add(positionWorld.z.mul(.017)),positionWorld.z.mul(.028).sub(positionWorld.x.mul(.017)));
  grassNode.colorNode=mix(texture(grass.map,a).rgb,texture(grass.map,b).rgb,.5).mul(.88);materials.grass=grassNode;
  const white=new THREE.MeshStandardMaterial({color:0xe6e5db,roughness:.65}),gold=new THREE.MeshStandardMaterial({color:0xa7894f,roughness:.3,metalness:.7});
  function plane(w,d,x,z,y,mat,scale=7){const g=new THREE.PlaneGeometry(w,d);g.rotateX(-Math.PI/2);const uv=g.attributes.uv;for(let i=0;i<uv.count;i++)uv.setXY(i,uv.getX(i)*w/scale,uv.getY(i)*d/scale);const m=new THREE.Mesh(g,mat);m.position.set(x,y,z);m.receiveShadow=true;scene.add(m);return m;}
  const ground=world.createRigidBody(R.RigidBodyDesc.fixed());world.createCollider(R.ColliderDesc.cuboid(3000,.2,3500).setTranslation(0,-.2,800).setFriction(.9),ground);
  plane(5000,6000,0,800,-.05,materials.grass,12);plane(165,110,10,31,.006,materials.concrete,6);plane(34,1360,46,770,.015,materials.asphalt,7);
  // A broad paved test loop links directly to the forecourt.
  const vertices=[],uvs=[],idx=[],N=180;
  for(let i=0;i<=N;i++){const a=i/N*Math.PI*2;for(const r of [-4.5,4.5]){vertices.push(-92+Math.cos(a)*(65+r),.018,120+Math.sin(a)*(96+r));uvs.push(r/5,i*3);}}
  for(let i=0;i<N;i++){const a=i*2;idx.push(a,a+1,a+2,a+1,a+3,a+2);}const geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));geo.setAttribute('uv',new THREE.Float32BufferAttribute(uvs,2));geo.setIndex(idx);geo.computeVertexNormals();const loop=new THREE.Mesh(geo,materials.asphalt);loop.receiveShadow=true;scene.add(loop);plane(28,45,-42,58,.02,materials.asphalt);
  for(const x of [29.5,62.5])plane(.16,1360,x,770,.023,white);
  for(let z=145;z<1415;z+=55)plane(.3,25,46,z,.024,white);
  for(const z of [114,1424])for(let x=33;x<=59;x+=3)plane(1.6,22,x,z,.025,white);
  for(const side of [-1,1])for(let z=90;z<=1450;z+=50){const lamp=new THREE.Mesh(new THREE.SphereGeometry(.10,6,4),new THREE.MeshBasicMaterial({color:0xa1d6ff}));lamp.position.set(46+side*18,.16,z);scene.add(lamp);}
  function label(text,x,z,w=8){const c=document.createElement('canvas');c.width=512;c.height=256;const cx=c.getContext('2d');cx.fillStyle='#f4f0dc';cx.font='bold 150px sans-serif';cx.textAlign='center';cx.fillText(text,256,175);const m=new THREE.MeshBasicMaterial({map:new THREE.CanvasTexture(c),transparent:true,depthWrite:false});const mesh=plane(w,w/2,x,z,.03,m);mesh.geometry.attributes.uv.setXY(0,0,1);mesh.geometry.attributes.uv.setXY(1,1,1);mesh.geometry.attributes.uv.setXY(2,0,0);mesh.geometry.attributes.uv.setXY(3,1,0);return mesh;}
  label('01',46,136,9);label('19',46,1402,9).rotation.y=Math.PI;
  const source=(await new GLTFLoader().loadAsync('./models/garage/estate.glb')).scene;source.updateMatrixWorld(true);
  const doorNames=['door_1','door_2','door_3','hangar_door'],doors=[],colliders=[],buckets=new Map();
  for(const n of doorNames){const o=source.getObjectByName(n);o.parent.remove(o);scene.add(o);const height=n==='hangar_door'?9:5;const rb=world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased().setTranslation(o.position.x,o.position.y+height/2,o.position.z));const c=world.createCollider(R.ColliderDesc.cuboid(n==='hangar_door'?16.9:4.45,height/2,.1),rb);doors.push({root:o,openY:o.position.y,body:rb,height,collider:c});o.traverse(m=>{if(m.isMesh){m.castShadow=true;m.receiveShadow=true;}});}
  source.updateMatrixWorld(true);
  source.traverse(o=>{
    if(!o.isMesh)return;
    if(o.name.startsWith('COLBOX_')){o.geometry.computeBoundingBox();const b=o.geometry.boundingBox,center=b.getCenter(new THREE.Vector3()).applyMatrix4(o.matrixWorld),scale=new THREE.Vector3(),q=new THREE.Quaternion(),p=new THREE.Vector3();o.matrixWorld.decompose(p,q,scale);const size=b.getSize(new THREE.Vector3()).multiply(scale).multiplyScalar(.5);const rb=world.createRigidBody(R.RigidBodyDesc.fixed().setTranslation(center.x,center.y,center.z).setRotation(q));colliders.push(world.createCollider(R.ColliderDesc.cuboid(size.x,size.y,size.z),rb));return;}
    const g=o.geometry.clone().applyMatrix4(o.matrixWorld);for(const a of Object.keys(g.attributes))if(!['position','normal','uv'].includes(a))g.deleteAttribute(a);if(!g.index)g.setIndex(Array.from({length:g.attributes.position.count},(_,i)=>i));const key=o.material.name;if(!buckets.has(key))buckets.set(key,{material:o.material,geo:[]});buckets.get(key).geo.push(g);
  });
  for(const [name,b]of buckets){let m=b.material;if(name==='MAT_Concrete'){m=materials.concrete;}if(name==='MAT_Glass'){m=m.clone();m.transparent=true;m.opacity=.18;m.depthWrite=false;}const g=mergeGeometries(b.geo);b.geo.forEach(g=>g.dispose());const mesh=new THREE.Mesh(g,m);mesh.castShadow=name!=='MAT_Glass';mesh.receiveShadow=true;scene.add(mesh);}
  const signCanvas=document.createElement('canvas');signCanvas.width=1024;signCanvas.height=128;const signTexture=new THREE.CanvasTexture(signCanvas);const sign=new THREE.Mesh(new THREE.PlaneGeometry(9.5,.88),new THREE.MeshBasicMaterial({map:signTexture,transparent:true}));sign.position.set(0,5.8,14.22);scene.add(sign);
  function setName(name){const cx=signCanvas.getContext('2d');cx.clearRect(0,0,1024,128);cx.fillStyle='#e9ddbd';cx.font='500 64px sans-serif';cx.textAlign='center';cx.fillText(name,512,87,990);signTexture.needsUpdate=true;}
  for(const x of [-17,-6,6,17]){const ring=new THREE.Mesh(new THREE.RingGeometry(2.3,2.33,64),gold);ring.rotation.x=-Math.PI/2;ring.position.set(x,.027,0);scene.add(ring);}
  const sun=new THREE.DirectionalLight(0xfff1d9,2.6);sun.position.set(-80,130,70);sun.castShadow=true;sun.shadow.mapSize.set(4096,4096);Object.assign(sun.shadow.camera,{left:-100,right:100,top:100,bottom:-100,near:1,far:380});sun.shadow.bias=-.00015;sun.shadow.normalBias=.035;scene.add(sun,sun.target);scene.add(new THREE.HemisphereLight(0xe0e9ed,0x686257,.8));
  for(const x of [-17,-6,6,17,38,54]){const spot=new THREE.SpotLight(0xffedda,100,22,.7,.7,2);spot.position.set(x,6,0);spot.target.position.set(x,0,0);scene.add(spot,spot.target);}
  // Spatially instanced tree rows leave the runway approaches and test road clear.
  const treeMat=new THREE.MeshStandardMaterial({color:0x2b4736,roughness:1});const trees=new THREE.InstancedMesh(new THREE.ConeGeometry(1,1,7),treeMat,180),matrix=new THREE.Matrix4(),q=new THREE.Quaternion();
  for(let i=0;i<180;i++){const side=i%2?-1:1,x=side*(210+(i*37%110)),z=-130+(i*83%1750),h=7+i%7;matrix.compose(new THREE.Vector3(x,h/2,z),q,new THREE.Vector3(3+i%3,h,3+i%3));trees.setMatrixAt(i,matrix);}trees.castShadow=true;scene.add(trees);
  let open=true,doorBlocked=false;
  return {doors,colliders,setName,get open(){return open;},get doorBlocked(){return doorBlocked;},toggle(){open=!open;},
    update(dt,focus,actors=[]){
      doorBlocked=false;
      for(const d of doors){const near=actors.some(a=>Math.abs(a.position.x-d.root.position.x)<(d.height>5?21:6)&&Math.abs(a.position.z-d.root.position.z)<8);if(!open&&near)doorBlocked=true;const target=open||near?d.openY:0;d.root.position.y=THREE.MathUtils.damp(d.root.position.y,target,3,dt);d.body.setNextKinematicTranslation({x:d.root.position.x,y:d.root.position.y+d.height/2,z:d.root.position.z});}
      sun.position.set(focus.x-80,130+Math.min(200,focus.y),focus.z+70);sun.target.position.copy(focus);sun.target.updateMatrixWorld();
    }};
}
