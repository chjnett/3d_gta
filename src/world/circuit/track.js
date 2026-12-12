import * as THREE from 'three/webgpu';

export function createCircuitTrack(){
  const points=[[-300,0,220],[-100,0,220],[110,0,220],[300,0,220],[445,3,190],[480,7,95],[420,14,15],[290,20,-20],[240,24,-130],[320,29,-240],[250,26,-350],[70,21,-390],[-85,15,-325],[-110,13,-210],[-245,9,-190],[-355,7,-285],[-490,3,-240],[-525,0,-100],[-445,0,20],[-480,0,145],[-425,0,220]].map(p=>new THREE.Vector3(p[0]*.85,p[1]+12,p[2]*.85));
  const curve=new THREE.CatmullRomCurve3(points,true,'centripetal');curve.arcLengthDivisions=5000;curve.updateArcLengths();
  const length=curve.getLength(),width=14.5,step=2,count=Math.ceil(length/step),samples=[];
  const wrap=s=>((s%length)+length)%length;
  function frame(distance,offset=0){
    const s=wrap(distance),u=s/length,p=curve.getPointAt(u),t=curve.getTangentAt(u).normalize();
    const h=Math.hypot(t.x,t.z),dx=t.x/h,dz=t.z/h;
    const a=curve.getTangentAt(wrap(s-3)/length),b=curve.getTangentAt(wrap(s+3)/length);
    const angle=Math.atan2(a.x*b.z-a.z*b.x,a.x*b.x+a.z*b.z);
    return {x:p.x-dz*offset,y:p.y,z:p.z+dx*offset,dx,dz,dy:t.y/h,yaw:Math.atan2(dx,dz),curvature:angle/6,s};
  }
  for(let i=0;i<count;i++)samples.push(frame(i/count*length));
  function nearest(position,hint=null){
    let best={distance:Infinity};
    const ids=hint===null?null:Math.round(wrap(hint)/length*count);
    for(let j=ids===null?0:-55;j<(ids===null?count:56);j++){
      const i=ids===null?j:(ids+j+count)%count,a=samples[i],b=samples[(i+1)%count];
      const dx=b.x-a.x,dz=b.z-a.z,l2=dx*dx+dz*dz,t=THREE.MathUtils.clamp(((position.x-a.x)*dx+(position.z-a.z)*dz)/(l2||1),0,1);
      const x=a.x+dx*t,z=a.z+dz*t,y=a.y+(b.y-a.y)*t,d=Math.hypot(position.x-x,position.z-z);
      if(d<best.distance){const s=wrap((i+t)/count*length),p=frame(s);best={...p,distance:d,lateral:(position.x-x)*-p.dz+(position.z-z)*p.dx};}
    }
    if(ids!==null&&best.distance>45)return nearest(position);
    return best;
  }
  // Ribbon UVs are measured in world meters, including longitudinal repeats.
  function ribbon({offset=0,width:stripWidth=width,raise=0,start=0,end=length,spacing=2}={}){
    const n=Math.ceil((end-start)/spacing),positions=[],uv=[],indices=[];
    for(let i=0;i<=n;i++){
      const s=start+(end-start)*i/n;
      for(const side of [-1,1]){const p=frame(s,offset+side*stripWidth/2);positions.push(p.x,p.y+raise,p.z);uv.push((offset+side*stripWidth/2)/5,s/5);}
      if(i<n){const k=i*2;indices.push(k,k+1,k+2,k+1,k+3,k+2);}
    }
    const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));geometry.setIndex(indices);geometry.computeVertexNormals();return geometry;
  }
  return {curve,length,width,samples,frame,nearest,ribbon};
}
