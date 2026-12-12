import * as THREE from 'three/webgpu';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {HDRLoader} from 'three/addons/loaders/HDRLoader.js';
import {leafTexture} from '../../lib/trees.js';
import {texture,positionWorld,vec2,mix} from 'three/tsl';

const root='./textures/circuit/';
export async function createCircuitScene({scene,physics,track,renderer,skipKit=false}){
  const loader=new THREE.TextureLoader(),mats={};
  const sky=await new HDRLoader().loadAsync(root+'sky.hdr');sky.mapping=THREE.EquirectangularReflectionMapping;
  scene.background=sky;scene.environment=sky;scene.backgroundIntensity=.85;scene.environmentIntensity=.65;
  scene.backgroundRotation.y=.6;scene.environmentRotation.y=.6;scene.fog=new THREE.FogExp2(0xbac2b6,.00036);
  for(const type of ['asphalt','grass','gravel','concrete']){
    const [map,normalMap,roughnessMap]=await Promise.all(['diff','nor_gl','rough'].map(suffix=>loader.loadAsync(root+type+'_'+suffix+'.jpg')));
    for(const texture of [map,normalMap,roughnessMap]){texture.wrapS=texture.wrapT=THREE.RepeatWrapping;texture.anisotropy=16;}
    map.colorSpace=THREE.SRGBColorSpace;
    mats[type]=new THREE.MeshStandardMaterial({map,normalMap,roughnessMap,roughness:1,normalScale:new THREE.Vector2(type==='asphalt'?.38:.65,type==='asphalt'?.38:.65),color:type==='asphalt'?0x8e9293:type==='grass'?0xb2bda2:0xffffff});
  }
  const grass=mats.grass,grassNode=new THREE.MeshStandardNodeMaterial();grassNode.copy(grass);
  const worldUv=positionWorld.xz.div(9),largeUv=vec2(positionWorld.x.mul(.043).add(positionWorld.z.mul(.031)),positionWorld.z.mul(.043).sub(positionWorld.x.mul(.031)));
  grassNode.colorNode=mix(texture(grass.map,worldUv).rgb,texture(grass.map,largeUv).rgb,.42).mul(.92);mats.grass=grassNode;
  mats.steel=new THREE.MeshStandardMaterial({color:0x9dacae,metalness:.85,roughness:.33});
  mats.dark=new THREE.MeshStandardMaterial({color:0x1b2021,roughness:.75});
  mats.white=new THREE.MeshStandardMaterial({color:0xeeeae1,roughness:.8});mats.red=new THREE.MeshStandardMaterial({color:0xad302a,roughness:.85});
  const {world,RAPIER:R}=physics,bodies=[];
  function addMesh(geometry,material,name,collision=false){
    const mesh=new THREE.Mesh(geometry,material);mesh.name=name;mesh.receiveShadow=true;scene.add(mesh);
    if(collision){const body=world.createRigidBody(R.RigidBodyDesc.fixed());body.userData={type:name};world.createCollider(R.ColliderDesc.trimesh(geometry.attributes.position.array,new Uint32Array(geometry.index.array)).setFriction(name==='circuit-asphalt'?.95:.7),body);bodies.push(body);}
    return mesh;
  }
  const asphalt=track.ribbon();addMesh(asphalt,mats.asphalt,'circuit-asphalt',true);
  for(const side of [-1,1]){
    addMesh(track.ribbon({offset:side*(track.width/2+4.3),width:8.4,raise:-.035}),mats.gravel,'circuit-gravel',true);
    addMesh(track.ribbon({offset:side*(track.width/2-.22),width:.13,raise:.012}),mats.white,'track-edge');
  }
  // Terrain follows the course around the verge, then rises into a forested valley.
  const terrain=new THREE.PlaneGeometry(2600,2200,200,170);terrain.rotateX(-Math.PI/2);
  const vertices=terrain.attributes.position;
  function groundAt(x,z){
    let d2=Infinity,near;
    for(let i=0;i<track.samples.length;i+=3){const p=track.samples[i],d=(p.x-x)**2+(p.z-z)**2;if(d<d2){d2=d;near=p;}}
    const d=Math.sqrt(d2),base=near.y-.9;
    const blend=THREE.MathUtils.smoothstep(d,20,180);
    const hill=12+22*Math.sin(x*.005)+17*Math.cos(z*.006)+12*Math.sin((x+z)*.011);
    const mountains=150*Math.exp(-((x+700)**2+(z+570)**2)/190000)+210*Math.exp(-((x-650)**2+(z+650)**2)/220000)+75*Math.exp(-((x+850)**2+(z-500)**2)/100000);
    const elevation=THREE.MathUtils.lerp(base,hill+mountains,blend);
    const padX=1-THREE.MathUtils.smoothstep(Math.abs(x+60),260,320),padZ=1-THREE.MathUtils.smoothstep(Math.abs(z-190),85,115);
    return THREE.MathUtils.lerp(elevation,Math.min(11.1,base),padX*padZ);
  }
  const uv=terrain.attributes.uv;
  for(let i=0;i<vertices.count;i++){const x=vertices.getX(i),z=vertices.getZ(i);vertices.setY(i,groundAt(x,z));uv.setXY(i,x/8,z/8);}
  terrain.computeVertexNormals();addMesh(terrain,mats.grass,'circuit-terrain',true);
  // A dense, sloped verge joins the profiled gravel to the coarse terrain.
  // The terrain stays below the road even where the spline dips before a rise.
  for(const side of [-1,1]){
    const positions=[],uvs=[],indices=[],n=Math.ceil(track.length/2);
    for(let i=0;i<=n;i++)for(let j=0;j<2;j++){
      const inner=side===1?j===0:j===1,offset=side*(track.width/2+8.4+(inner?0:8)),p=track.frame(i/n*track.length,offset);
      positions.push(p.x,inner?p.y-.045:groundAt(p.x,p.z)+.02,p.z);uvs.push(p.x/8,p.z/8);
      if(j===0&&i<n){const k=i*2;indices.push(k,k+1,k+2,k+1,k+3,k+2);}
    }
    const verge=new THREE.BufferGeometry();verge.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));verge.setAttribute('uv',new THREE.Float32BufferAttribute(uvs,2));verge.setIndex(indices);verge.computeVertexNormals();addMesh(verge,mats.grass,'circuit-verge',true);
  }
  // Raised concrete/gravel geometry, not a flat white edge texture.
  const batches={red:[],white:[],steel:[],concrete:[]},postMatrix=new THREE.Matrix4(),q=new THREE.Quaternion(),up=new THREE.Vector3(0,1,0);
  function box(batch,p,w,h,l,raise=0){const g=new THREE.BoxGeometry(w,h,l);g.applyQuaternion(q.setFromAxisAngle(up,p.yaw));g.translate(p.x,p.y+raise+h/2,p.z);batches[batch].push(g);}
  for(let s=0;s<track.length;s+=2.5)for(const side of [-1,1]){
    const p=track.frame(s,side*(track.width/2+.72));box(Math.floor(s/5)%2?'red':'white',p,1.3,.09,2.48,.005);
  }
  // Armco and catch fence follow the track profile. The pit straight keeps a service gap.
  const fencePositions=[];
  function fenceLine(a,b){fencePositions.push(a.x,a.y,a.z,b.x,b.y,b.z);}
  for(let s=0;s<track.length;s+=4)for(const side of [-1,1]){
    if(side===1&&(s<480||s>track.length-100))continue;
    const offset=side*(track.width/2+10),p=track.frame(s,offset),end=track.frame(s+4,offset);
    box('steel',p,.11,1.2,.11,-.25);for(const y of [.3,.63])box('steel',track.frame(s+2,offset),.16,.24,4.05,y);
    if(Math.floor(s/8)%2===0)box('steel',p,.07,4,.07,-.25);
    const a=track.frame(s,offset+side*.2),b=track.frame(s+4,offset+side*.2);
    for(let y=1.3;y<=3.8;y+=.4)fenceLine({x:a.x,y:a.y+y,z:a.z},{x:b.x,y:b.y+y,z:b.z});
    for(let d=0;d<4;d+=.7){const t=d/4,x=a.x+(b.x-a.x)*t,z=a.z+(b.z-a.z)*t;fenceLine({x,y:a.y+1.15,z},{x,y:a.y+3.8,z});}
  }
  // Pit wall and access apron, built to meter scale alongside the main straight.
  const pit=track.ribbon({offset:21,width:11,raise:.005,start:track.length-70,end:track.length+470});addMesh(pit,mats.asphalt,'pit-lane',true);
  addMesh(track.ribbon({offset:40,width:28,raise:-.035,start:-50,end:440}),mats.concrete,'pit-apron',true);
  addMesh(track.ribbon({offset:-42,width:24,raise:-.06,start:-30,end:415}),mats.concrete,'grandstand-foundation',true);
  for(let s=30;s<430;s+=4)box('concrete',track.frame(s,12),.5,1,4);
  for(const [name,geos]of Object.entries(batches)){
    if(!geos.length)continue;
    const g=mergeGeometries(geos);const m=addMesh(g,mats[name],`circuit-${name}`,name==='steel'||name==='concrete');m.castShadow=name==='steel';geos.forEach(g=>g.dispose());
  }
  const fence=new THREE.BufferGeometry();fence.setAttribute('position',new THREE.Float32BufferAttribute(fencePositions,3));scene.add(new THREE.LineSegments(fence,new THREE.LineBasicMaterial({color:0x657471,transparent:true,opacity:.4})));
  // Starting grid, finish tiles and a rubbered-in racing line.
  const markings=[];
  for(let row=0;row<4;row++)for(const side of [-1,1]){
    const s=track.length-18-row*10,offset=side*3.1;
    markings.push(track.ribbon({offset,width:2.6,start:s-2,end:s-1.87,raise:.02}));
    for(const edge of [-1,1])markings.push(track.ribbon({offset:offset+edge*1.3,width:.1,start:s-2,end:s+2.5,raise:.02}));
  }
  addMesh(mergeGeometries(markings),mats.white,'grid-markings');markings.forEach(g=>g.dispose());
  for(let row=0;row<2;row++)for(let i=0;i<20;i++){
    const p=track.frame(row*.38,(i+.5)/20*track.width-track.width/2);const g=new THREE.PlaneGeometry(track.width/20,.38);g.rotateX(-Math.PI/2);g.rotateY(p.yaw);g.translate(p.x,p.y+.023,p.z);addMesh(g,(row+i)%2?mats.white:mats.dark,'finish-tile');
  }
  const rubberCanvas=document.createElement('canvas');rubberCanvas.width=128;rubberCanvas.height=512;const rc=rubberCanvas.getContext('2d');
  let seed=45;const random=()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296;};
  for(let i=0;i<1700;i++){const x=64+(random()-.5)*100;rc.fillStyle=`rgba(12,15,17,${random()*.085})`;rc.fillRect(x,random()*512,1+random()*3,10+random()*100);}
  const rubber=new THREE.CanvasTexture(rubberCanvas);rubber.wrapS=rubber.wrapT=THREE.RepeatWrapping;
  const rubberGeo=track.ribbon({width:4.6,offset:-.4,raise:.026});for(let i=0;i<rubberGeo.attributes.uv.count;i++){rubberGeo.attributes.uv.setX(i,i%2);rubberGeo.attributes.uv.setY(i,Math.floor(i/2)/20);}
  addMesh(rubberGeo,new THREE.MeshStandardMaterial({map:rubber,transparent:true,roughness:.95,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-1}),'racing-rubber');
  // Leaf-card forests use instancing and volume-facing normals, avoiding flat cone trees.
  const treeLimit=6000,cards=25;
  const leafMap=leafTexture('broadleaf',81),leafMat=new THREE.MeshStandardMaterial({map:leafMap,alphaTest:.42,side:THREE.DoubleSide,color:0xb9c7a7,roughness:.94});
  const leafGeo=new THREE.PlaneGeometry(3.2,3.2),leafCount=treeLimit*cards,leaves=new THREE.InstancedMesh(leafGeo,leafMat,leafCount);
  const trunks=new THREE.InstancedMesh(new THREE.CylinderGeometry(.12,.24,7,6),new THREE.MeshStandardMaterial({color:0x635647,roughness:1}),treeLimit);
  let treeIndex=0,leafIndex=0;const dummy=new THREE.Object3D(),standClearances=[20,90,160,230,300,370].map(s=>track.frame(s,-42));
  for(let i=0;i<50000&&treeIndex<treeLimit;i++){
    const x=(random()-.5)*2200,z=(random()-.5)*1800;let min=Infinity;
    for(let j=0;j<track.samples.length;j+=6){const p=track.samples[j];min=Math.min(min,(p.x-x)**2+(p.z-z)**2);}
    if(min<35**2||z>170&&z<310&&x>-400&&x<350||standClearances.some(p=>Math.abs(x-p.x)<40&&Math.abs(z-p.z)<20))continue;
    const h=10+random()*11,y=groundAt(x,z),scale=h/11;
    dummy.position.set(x,y+3.5*scale,z);dummy.rotation.set(0,random()*6.28,0);dummy.scale.setScalar(scale);dummy.updateMatrix();trunks.setMatrixAt(treeIndex,dummy.matrix);
    for(let j=0;j<cards;j++){
      const a=j*2.4,r=2.4*Math.sqrt(random());dummy.position.set(x+Math.cos(a)*r*scale,y+h*(.58+random()*.26),z+Math.sin(a)*r*scale);
      dummy.rotation.set((random()-.5)*1.8,random()*6.28,(random()-.5)*.7);dummy.scale.setScalar(scale*(1.1+random()*.7));dummy.updateMatrix();leaves.setMatrixAt(leafIndex,dummy.matrix);
      leaves.setColorAt(leafIndex,new THREE.Color().setHSL(.21+random()*.04,.18+random()*.16,.35+random()*.14));leafIndex++;
    }treeIndex++;
  }
  trunks.count=treeIndex;leaves.count=leafIndex;
  // Preserve every tree/card, but let the camera and sun cull forest cells.
  const forestCells=new Map(),matrix=new THREE.Matrix4(),color=new THREE.Color();
  for(let i=0;i<treeIndex;i++){
    trunks.getMatrixAt(i,matrix);const e=matrix.elements,key=`${Math.floor(e[12]/160)},${Math.floor(e[14]/160)}`;
    if(!forestCells.has(key))forestCells.set(key,[]);forestCells.get(key).push(i);
  }
  for(const [key,ids]of forestCells){
    const cellTrunks=new THREE.InstancedMesh(trunks.geometry,trunks.material,ids.length),cellLeaves=new THREE.InstancedMesh(leafGeo,leafMat,ids.length*cards);
    cellTrunks.name='forest-trunks-'+key;cellLeaves.name='forest-leaves-'+key;
    ids.forEach((id,j)=>{trunks.getMatrixAt(id,matrix);cellTrunks.setMatrixAt(j,matrix);for(let k=0;k<cards;k++){leaves.getMatrixAt(id*cards+k,matrix);cellLeaves.setMatrixAt(j*cards+k,matrix);leaves.getColorAt(id*cards+k,color);cellLeaves.setColorAt(j*cards+k,color);}});
    cellTrunks.castShadow=true;cellLeaves.castShadow=true;cellLeaves.receiveShadow=true;cellTrunks.computeBoundingSphere();cellLeaves.computeBoundingSphere();scene.add(cellTrunks,cellLeaves);
  }
  // Small distant ridges keep the HDR sky grounded in a landscape.
  const sun=new THREE.DirectionalLight(0xffedd5,2.6);sun.position.set(180,160,60);sun.castShadow=true;sun.shadow.mapSize.set(4096,4096);sun.shadow.camera.near=1;sun.shadow.camera.far=550;sun.shadow.camera.left=-95;sun.shadow.camera.right=95;sun.shadow.camera.top=95;sun.shadow.camera.bottom=-95;sun.shadow.normalBias=.04;sun.shadow.bias=-.00015;scene.add(sun,sun.target);
  const ambient=new THREE.HemisphereLight(0xdce9f0,0x706549,.35);scene.add(ambient);
  if(!skipKit){
  const kit=(await new GLTFLoader().loadAsync('./models/circuit/track-kit.glb')).scene;
  kit.traverse(o=>{if(!o.position.toArray().every(Number.isFinite))throw new Error('Invalid circuit asset transform: '+o.name);});
  const concreteMaterials=new Set();kit.traverse(o=>{if(o.isMesh&&o.material.name.includes('Concrete'))concreteMaterials.add(o.material);});
  for(const material of concreteMaterials){material.map=mats.concrete.map;material.normalMap=mats.concrete.normalMap;material.normalScale.set(.35,.35);material.roughnessMap=mats.concrete.roughnessMap;material.roughness=.95;}
  const kitObjects=[];
  function place(name,s,offset,turn=0,scale=1){
    const source=kit.getObjectByName(name);if(!source)throw new Error('Missing circuit kit group: '+name);
    const object=source.clone(true),p=track.frame(s,offset);object.position.set(p.x,name==='marshal_post'?groundAt(p.x,p.z):p.y,p.z);object.rotation.y=p.yaw-Math.PI/2+turn;object.scale.setScalar(scale);
    object.traverse(o=>{if(o.isMesh){o.castShadow=true;o.receiveShadow=true;}});scene.add(object);kitObjects.push(object);
    if(name==='tire_stack'||name==='marshal_post'){
      object.updateMatrixWorld(true);const bounds=new THREE.Box3().setFromObject(object),size=bounds.getSize(new THREE.Vector3()),center=bounds.getCenter(new THREE.Vector3());
      const body=world.createRigidBody(R.RigidBodyDesc.fixed().setTranslation(center.x,center.y,center.z));body.userData={type:'circuit-'+name};world.createCollider(R.ColliderDesc.cuboid(size.x/2,size.y/2,size.z/2),body);bodies.push(body);
    }
    return object;
  }
  const buildings=[];
  for(const s of [75,138,201,264,327])buildings.push(place('pit_building',s,39));
  for(const s of [20,90,160,230,300,370])buildings.push(place('grandstand',s,-42,Math.PI));
  place('timing_gantry',0,0,Math.PI/2); // wide local X crosses the road
  for(const side of [-1,1]){const p=track.frame(0,side*11),body=world.createRigidBody(R.RigidBodyDesc.fixed().setTranslation(p.x,p.y+4,p.z));body.userData={type:'circuit-gantry'};world.createCollider(R.ColliderDesc.cuboid(.3,4,.3),body);bodies.push(body);}
  for(const building of buildings){
    building.updateMatrixWorld(true);const bounds=new THREE.Box3().setFromObject(building),size=bounds.getSize(new THREE.Vector3()),center=bounds.getCenter(new THREE.Vector3());
    const body=world.createRigidBody(R.RigidBodyDesc.fixed().setTranslation(center.x,center.y,center.z));body.userData={type:'circuit-building'};world.createCollider(R.ColliderDesc.cuboid(size.x/2,size.y/2,size.z/2),body);bodies.push(body);
  }
  for(const s of [580,1120,1470,1840])for(let i=0;i<3;i++)place('tire_stack',s+i*2.5,-15.5);
  for(let s=550;s<track.length-100;s+=380)place('marshal_post',s,25);
  for(const s of [470,525,1030,1380,1750,2080])for(const dist of [150,100,50]){
    const board=place('distance_board',s-dist,-12,Math.PI/2);attachSign(board,String(dist),1.15,.8,0,1.3,-.09);
  }
  for(const building of buildings)if(building.name==='pit_building')attachSign(building,'BAEGUN  /  MOTORSPORT',42,1.25,0,8,-7.6);
  function attachSign(parent,text,w,h,x,y,z){
    const c=document.createElement('canvas');c.width=1024;c.height=128;const cx=c.getContext('2d');cx.fillStyle='#e6e7e3';cx.fillRect(0,0,c.width,c.height);cx.fillStyle='#1f282b';cx.font='bold 64px system-ui';cx.textAlign='center';cx.textBaseline='middle';cx.fillText(text,512,64);
    const tex=new THREE.CanvasTexture(c);tex.colorSpace=THREE.SRGBColorSpace;const mesh=new THREE.Mesh(new THREE.PlaneGeometry(w,h),new THREE.MeshStandardMaterial({map:tex,roughness:.7}));mesh.position.set(x,y,z);mesh.rotation.y=Math.PI;parent.add(mesh);
  }
  // Exportable kit materials/geometry stay identical. Batching by material and
  // 128m cell removes hundreds of garage/seat draw calls without losing detail.
  const staticBatches=new Map();
  for(const object of kitObjects){
    object.updateMatrixWorld(true);
    object.traverse(o=>{
      if(!o.isMesh)return;
      const center=new THREE.Vector3().setFromMatrixPosition(o.matrixWorld),key=`${o.material.uuid}|${Math.floor(center.x/128)},${Math.floor(center.z/128)}`;
      const geometry=o.geometry.clone().applyMatrix4(o.matrixWorld),g=geometry.index?geometry.toNonIndexed():geometry;
      for(const attribute of Object.keys(g.attributes))if(!['position','normal','uv'].includes(attribute))g.deleteAttribute(attribute);
      if(!g.attributes.uv)g.setAttribute('uv',new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count*2),2));
      if(!staticBatches.has(key))staticBatches.set(key,{material:o.material,geometries:[]});staticBatches.get(key).geometries.push(g);if(g!==geometry)geometry.dispose();
    });object.visible=false;
  }
  for(const [key,batch]of staticBatches){const geometry=mergeGeometries(batch.geometries),mesh=new THREE.Mesh(geometry,batch.material);mesh.name='circuit-kit-batch-'+key;mesh.castShadow=true;mesh.receiveShadow=true;scene.add(mesh);batch.geometries.forEach(g=>g.dispose());}
  }
  return {materials:mats,groundAt,sun,trees:treeIndex,update(position){sun.target.position.copy(position);sun.position.copy(position).add(new THREE.Vector3(180,160,60));sun.target.updateMatrixWorld();},bodies};
}
