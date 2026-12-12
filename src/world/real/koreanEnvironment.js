// 3D environment derived from the user's Han River reference sheet, not a flat background image.
import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const names = ['한강매점', '동네슈퍼', '서울부동산', '한강분식', '우리세탁소', '노량진식당', '골목상회', '서울약국', '한강포차', '커피', '김밥', '수리점'];
function signage() {
  const canvas=document.createElement('canvas'); canvas.width=canvas.height=1024;
  const c=canvas.getContext('2d');
  for(let i=0;i<16;i++) {
    const x=i%4*256,y=Math.floor(i/4)*256;
    c.fillStyle=['#eee6c7','#23483c','#7f3024','#dfba68'][i%4]; c.fillRect(x,y,256,256);
    c.strokeStyle='#bfb491'; c.lineWidth=6; c.strokeRect(x+7,y+70,242,116);
    c.fillStyle=i%4===1?'#f6efcf':'#382a20'; c.textAlign='center'; c.textBaseline='middle';
    c.font='bold 64px sans-serif'; c.fillText(names[i%names.length],x+128,y+128,230);
  }
  const texture=new THREE.CanvasTexture(canvas);texture.colorSpace=THREE.SRGBColorSpace;
  return new THREE.MeshBasicMaterial({map:texture,side:THREE.DoubleSide});
}
function pointInside(p,ring) {
  let hit=false;
  for(let i=0,j=ring.length-1;i<ring.length;j=i++) {
    const a=ring[i],b=ring[j];
    if((a[1]>p[1])!==(b[1]>p[1])&&p[0]<(b[0]-a[0])*(p[1]-a[1])/(b[1]-a[1])+a[0])hit=!hit;
  }return hit;
}
function centroid(ring) {const p=ring.slice(0,-1);return [p.reduce((v,p)=>v+p[0],0)/p.length,p.reduce((v,p)=>v+p[1],0)/p.length];}
export async function loadKoreanKit() {
  const gltf=await new GLTFLoader().loadAsync('./models/environment/korean-kit.glb');
  gltf.scene.updateMatrixWorld(true);const assets=new Map();
  for(const root of gltf.scene.children) {
    const materials=new Map(), inverse=root.matrixWorld.clone().invert();
    root.traverse(o=>{
      if(!o.isMesh)return;
      const geo=o.geometry.clone().applyMatrix4(inverse.clone().multiply(o.matrixWorld));
      for(const k of Object.keys(geo.attributes))if(!['position','normal'].includes(k))geo.deleteAttribute(k);
      const g=geo.index?geo.toNonIndexed():geo;
      const name=o.material.name;
      if(!materials.has(name))materials.set(name,{mat:o.material,geos:[]});
      materials.get(name).geos.push(g);
    });
    if(materials.size)assets.set(root.name,[...materials.values()].map(({mat,geos})=>{
      const geometry=mergeGeometries(geos);geos.forEach(g=>g.dispose());return {geometry,material:mat};
    }));
  }
  const signMat=signage();
  for(let i=0;i<16;i++) {
    const geo=new THREE.PlaneGeometry(3.0,.76), uv=geo.attributes.uv;
    for(let k=0;k<uv.count;k++)uv.setXY(k,(i%4+uv.getX(k))/4,1-(Math.floor(i/4)+1-uv.getY(k))/4);
    assets.set('sign_'+i,[{geometry:geo,material:signMat}]);
  }
  return assets;
}

export function createKoreanEnvironment({scene,provider,assets}) {
  let active=null;const stats={instances:0,draws:0,buildings:0,parkProps:0,assets:{}};
  function rebuild(focus,near) {
    if(active){scene.remove(active);active.traverse(o=>{if(o.isInstancedMesh)o.dispose();else if(o.isMesh){o.geometry.dispose();o.material.dispose();}});}
    active=new THREE.Group();active.name='korean-reference-meshes';scene.add(active);
    const instances=new Map();
    const put=(name,x,y,z,yaw=0,sx=1,sy=1,sz=1)=>{
      if(!assets.has(name))return;
      if(!instances.has(name))instances.set(name,[]);
      instances.get(name).push({x,y,z,yaw,sx,sy,sz});
    };
    stats.buildings=0;stats.parkProps=0;
    const buildingBounds=[...near.buildings].map(i=>{const p=provider.data.buildings[i].points;return [Math.min(...p.map(p=>p[0])),Math.max(...p.map(p=>p[0])),Math.min(...p.map(p=>p[1])),Math.max(...p.map(p=>p[1]))];});
    const clearOfBuildings=(x,z,padding)=>!buildingBounds.some(([x0,x1,z0,z1])=>x>x0-padding&&x<x1+padding&&z>z0-padding&&z<z1+padding);
    const roadSegments=[];
    for(const i of near.roads){const r=provider.data.roads[i];if(r.bridge||r.tunnel)continue;for(let k=0;k<r.points.length-1;k++)roadSegments.push([r.points[k],r.points[k+1],r.width]);}
    const clearOfRoad=(x,z,padding)=>{
      for(const [a,b,width]of roadSegments){
        const margin=width/2+padding;
        if(x<Math.min(a[0],b[0])-margin||x>Math.max(a[0],b[0])+margin||z<Math.min(a[1],b[1])-margin||z>Math.max(a[1],b[1])+margin)continue;
        const dx=b[0]-a[0],dz=b[1]-a[1],t=Math.max(0,Math.min(1,((x-a[0])*dx+(z-a[1])*dz)/(dx*dx+dz*dz||1)));
        if(Math.hypot(x-a[0]-t*dx,z-a[1]-t*dz)<margin)return false;
      }return true;
    };
    for(const index of near.buildings) {
      const b=provider.data.buildings[index], center=centroid(b.points),distance=Math.hypot(center[0]-focus.x,center[1]-focus.z);
      if(distance>360)continue;
      stats.buildings++;
      const old=b.height<27, floors=Math.min(12,Math.floor(b.height/3.2));
      let front=null;
      for(let i=0;i<b.points.length-1;i++) {
        const a=b.points[i],q=b.points[i+1],dx=q[0]-a[0],dz=q[1]-a[1],len=Math.hypot(dx,dz);
        if(len<2.4||len>120)continue;
        const mid=[(a[0]+q[0])/2,(a[1]+q[1])/2];
        let nx=-dz/len,nz=dx/len;if(nx*(mid[0]-center[0])+nz*(mid[1]-center[1])<0){nx=-nx;nz=-nz;}
        const yaw=Math.atan2(nx,nz),slots=Math.min(20,Math.floor(len/2.8));
        if(old&&distance<280&&len>=4.5){
          let nearest=Infinity;
          for(const [ra,rb]of roadSegments){
            if(Math.min(ra[0],rb[0])>mid[0]+40||Math.max(ra[0],rb[0])<mid[0]-40||Math.min(ra[1],rb[1])>mid[1]+40||Math.max(ra[1],rb[1])<mid[1]-40)continue;
            const vx=rb[0]-ra[0],vz=rb[1]-ra[1],t=Math.max(0,Math.min(1,((mid[0]-ra[0])*vx+(mid[1]-ra[1])*vz)/(vx*vx+vz*vz||1)));
            const rx=ra[0]+t*vx-mid[0],rz=ra[1]+t*vz-mid[1];
            if(nx*rx+nz*rz>0)nearest=Math.min(nearest,Math.hypot(rx,rz));
          }
          if(nearest<30&&(!front||nearest<front.nearest))front={mid,nx,nz,yaw,len,nearest};
        }
        for(let floor=0;floor<floors;floor+=(distance>200?3:1))for(let k=0;k<slots;k+=(distance>250?2:1)) {
          const t=(k+.5)/slots,x=a[0]+dx*t+nx*.09,z=a[1]+dz*t+nz*.09,y=floor*3.2+.65;
          put(old?'window_old':'window_modern',x,y,z,yaw);
          if(old&&floor>0&&floor<5&&k%3===1&&distance<260)put('balcony',x,floor*3.2,z,yaw,.86,1,1);
          if(old&&floor<4&&(k+floor+b.id)%5===0&&distance<220)put('ac',x+nx*.1,y-.2,z+nz*.1,yaw);
        }
      }
      if(old&&distance<400) {
        if(b.id%3===0)put('tank',center[0],b.height,center[1]);
        if(b.id%4===0)put('roofhut',center[0]+1.5,b.height,center[1]+1.5);
      }
      if(old&&distance<280&&front&&front.len>=4.5) {
        const {mid,nx,nz,yaw}=front;
        put('shopfront',mid[0]+nx*.12,0,mid[1]+nz*.12,yaw);
        put(b.id%2?'awning_orange':'awning_green',mid[0]+nx*.15,0,mid[1]+nz*.15,yaw);
        put('sign_'+(b.id%16),mid[0]+nx*.24,3.2,mid[1]+nz*.24,yaw);
      }
    }
    for(const index of near.parks) {
      const park=provider.data.parks[index],ring=park.points,c=centroid(ring);
      if(Math.hypot(c[0]-focus.x,c[1]-focus.z)>1100)continue;
      const xs=ring.map(p=>p[0]),zs=ring.map(p=>p[1]);let count=0;
      const cells=[];
      for(let x=Math.min(...xs)+10;x<Math.max(...xs)&&cells.length<180;x+=22)for(let z=Math.min(...zs)+10;z<Math.max(...zs)&&cells.length<180;z+=22) {
        if(pointInside([x,z],ring)&&clearOfRoad(x,z,5)&&clearOfBuildings(x,z,2))cells.push([x,z]);
      }
      const plaza=cells.filter(([x,z])=>[[x,z],[x+8,z],[x+4,z+5],[x-4,z+5]].every(p=>pointInside(p,ring)&&clearOfRoad(p[0],p[1],5)&&clearOfBuildings(p[0],p[1],8))).sort((a,b)=>Math.hypot(a[0]-c[0],a[1]-c[1])-Math.hypot(b[0]-c[0],b[1]-c[1]))[0];
      for(const [x,z]of cells){
        if(plaza&&Math.hypot(x-plaza[0]-3,z-plaza[1])<14)continue;
        const seed=Math.abs(Math.floor(x*7+z*13));
        put('tree',x,0,z,seed%6,1,1+(seed%4)*.1,1);count++;stats.parkProps++;
        if(count%7===0){put('bench',x+4,0,z);put('streetlamp',x+6,0,z);}
      }
      if(plaza&&count>10) {
        const [px,pz]=plaza;
        put('kiosk',px,0,pz);put('sign_0',px,2.7,pz+1.57);
        put('pocha',px+8,0,pz);put('sign_8',px+8,2.3,pz+1.15,0,.7,.7,1);
        put('bench',px+4,0,pz+5);put('bench',px-4,0,pz+5);
      }
    }
    // Deck arches/truss members follow the tagged Hangang bridge centreline.
    // Artistic reference reconstruction; not an engineering survey model.
    const steelMat=new THREE.MeshStandardMaterial({color:0x6a7b7c,metalness:.6,roughness:.45});
    const bars=[];
    const beam=(a,b,r=.14)=>{
      const v=new THREE.Vector3().subVectors(b,a),g=new THREE.CylinderGeometry(r,r,v.length(),6);
      g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,1,0),v.clone().normalize()));
      g.translate((a.x+b.x)/2,(a.y+b.y)/2,(a.z+b.z)/2);bars.push(g);
    };
    for(const idx of near.roads){
      const road=provider.data.roads[idx];if(road.bridgeName!=='한강대교')continue;
      for(let k=0;k<road.points.length-1;k++) {
        const a=road.points[k],b=road.points[k+1],dx=b[0]-a[0],dz=b[1]-a[1],len=Math.hypot(dx,dz);
        if(len<60)continue;
        const spans=Math.ceil(len/90);
        for(let span=0;span<spans;span++){
          const at=(t,side,h)=>new THREE.Vector3(a[0]+dx*(span+t)/spans-dz/len*(road.width/2+.3)*side,road.height+h,a[1]+dz*(span+t)/spans+dx/len*(road.width/2+.3)*side);
          for(const side of[-1,1])for(let i=0;i<8;i++){
            const t=i/8,u=(i+1)/8,ha=2+Math.sin(Math.PI*t)*7,hb=2+Math.sin(Math.PI*u)*7;
            beam(at(t,side,ha),at(u,side,hb),.18);beam(at(t,side,.5),at(t,side,ha),.09);
            beam(at(t,side,.5),at(u,side,hb),.08);
          }
          for(const t of[.25,.5,.75])beam(at(t,-1,2+Math.sin(Math.PI*t)*7),at(t,1,2+Math.sin(Math.PI*t)*7),.1);
        }
      }
    }
    if(bars.length){const g=mergeGeometries(bars);bars.forEach(g=>g.dispose());const mesh=new THREE.Mesh(g,steelMat);mesh.name='han-reference-truss';mesh.castShadow=true;active.add(mesh);}
    const matrix=new THREE.Matrix4(),q=new THREE.Quaternion(),scale=new THREE.Vector3(),position=new THREE.Vector3();
    stats.instances=0;stats.draws=0;stats.assets=Object.fromEntries([...instances].map(([name,list])=>[name,list.length]));
    for(const [name,list]of instances)for(const part of assets.get(name)) {
      const mesh=new THREE.InstancedMesh(part.geometry,part.material,list.length);mesh.name='kr-'+name;
      list.forEach((p,i)=>{q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP,p.yaw);position.set(p.x,p.y,p.z);scale.set(p.sx,p.sy,p.sz);matrix.compose(position,q,scale);mesh.setMatrixAt(i,matrix);});
      mesh.instanceMatrix.needsUpdate=true;mesh.computeBoundingSphere();mesh.castShadow=['kiosk','pocha','streetlamp','tank'].includes(name);mesh.receiveShadow=true;
      active.add(mesh);stats.instances+=list.length;stats.draws++;
    }
  }
  return{rebuild,stats};
}
