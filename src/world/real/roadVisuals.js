import * as THREE from 'three/webgpu';
import { roadRibbon } from './provider.js';
import { isOneWay } from './roadNetwork.js';
export function ribbonGeometry(road,width=road.width,offset=0,raise=0){
  const h=road.heights?road.heights.map(y=>y+raise):road.height+raise;
  const data=roadRibbon(road.points,width,h,offset),g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.BufferAttribute(data.positions,3));g.setIndex(new THREE.BufferAttribute(data.indices,1));g.computeVertexNormals();return g;
}
// OSM does not tag every elevated approach as a bridge. Trunk roads in this
// snapshot are Seoul's expressways; local streets only need barriers aloft.
export function needsGuardrail(road,height){
  return !road.tunnel&&(road.bridge||/^(motorway|trunk)(_link)?$/.test(road.kind)||height>2);
}
export function guardrailSpans(road,network){
  const spans=[];
  for(let j=0;j<road.points.length-1;j++){
    for(let s=road.lengths[j];s<road.lengths[j+1]-.05;s+=4){
      const end=Math.min(s+4,road.lengths[j+1]);
      if(![s,(s+end)/2,end].every(at=>needsGuardrail(road,network.pose(road,at).y)))continue;
      for(const side of [-1,1]){
        if(![s,(s+end)/2,end].every(at=>network.barrierAllowed(road,at,side)))continue;
        spans.push({s,end,side});
      }
    }
  }
  return spans;
}
function railBeam(a,b,side){
  // Folded steel W section, closed at both ends. Visual and collider share it.
  const profile=[[-.025,.50],[-.11,.59],[-.025,.69],[-.11,.79],[-.025,.89],[.025,.89],[.025,.50]].map(p=>new THREE.Vector2(...p));
  if(THREE.ShapeUtils.isClockWise(profile))profile.reverse();
  const dx=b.x-a.x,dz=b.z-a.z,len=Math.hypot(dx,dz),nx=-dz/len*side,nz=dx/len*side;
  const positions=[],indices=[],n=profile.length;
  for(const p of [a,b])for(const {x,y} of profile)positions.push(p.x+nx*x,p.y+y,p.z+nz*x);
  for(let i=0;i<n;i++){const k=(i+1)%n;indices.push(i,k,n+i,k,n+k,n+i);}
  for(const [i,j,k] of THREE.ShapeUtils.triangulateShape(profile,[]))indices.push(k,j,i,n+i,n+j,n+k);
  if(side>0)for(let i=0;i<indices.length;i+=3)[indices[i+1],indices[i+2]]=[indices[i+2],indices[i+1]];
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));g.setIndex(indices);g.computeVertexNormals();return g;
}
export function roadDecorations(road,network){
  const white=[],yellow=[],curb=[],rail=[];
  const line=(offset,width,collection)=>collection.push(ribbonGeometry(road,width,offset,.018));
  const dash=(s,len,offset,width,collection)=>{
    const a=network.pose(road,s,{offset}),b=network.pose(road,Math.min(road.length,s+len),{offset});
    const piece={points:[[a.x,a.z],[b.x,b.z]],heights:[a.y+.02,b.y+.02]};collection.push(ribbonGeometry(piece,width));
  };
  const lanes=Math.max(1,Math.round(road.lanes||2)),usable=road.width-.8;
  if(road.width>=5.5){
    line(-road.width/2+.3,.12,white);line(road.width/2-.3,.12,white);
    for(let k=1;k<lanes;k++){
      const offset=-usable/2+usable*k/lanes;
      if(!isOneWay(road)&&Math.abs(offset)<.1){line(-.13,.1,yellow);line(.13,.1,yellow);}
      else for(let s=6;s<road.length-8;s+=8)dash(s,3,offset,.13,white);
    }
  }
  if(!road.bridge&&['primary','secondary','tertiary','residential'].includes(road.kind)){
    // Small raised kerbs give the road an actual edge in the driver's view.
    for(const side of [-1,1])curb.push(ribbonGeometry(road,.22,side*(road.width/2+.12),.1));
  }
  if(!needsGuardrail(road,Math.max(...road.heights))&&road.width>=6)for(const [id,s] of [[road.nodes[0],8],[road.nodes.at(-1),road.length-8]]){
    const node=network.nodes.get(id);if(node.edges.length<3||road.length<30||node.height>1)continue;
    for(let offset=-road.width/2+.7;offset<road.width/2-.5;offset+=.9)dash(Math.max(0,s-1.5),3,offset,.45,white);
  }
  for(const {s,end,side} of guardrailSpans(road,network)){
    const offset=side*(road.width/2+.08),a=network.pose(road,s,{offset}),b=network.pose(road,end,{offset});
    rail.push(railBeam(a,b,side));
    const p=network.pose(road,(s+end)/2,{offset}),post=new THREE.BoxGeometry(.09,.86,.09);
    post.translate(p.x,p.y+.43,p.z);rail.push(post);
    const delta=new THREE.Vector3(b.x-a.x,b.y-a.y,b.z-a.z),base=new THREE.BoxGeometry(.24,road.bridge ? .36 : .16,delta.length());
    base.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,0,1),delta.normalize()));
    base.translate((a.x+b.x)/2,(a.y+b.y)/2+(road.bridge ? .18 : .08),(a.z+b.z)/2);rail.push(base);
    if(Math.floor(s/20)!==Math.floor(end/20)){
      const marker=new THREE.BoxGeometry(.14,.10,.12);marker.translate(p.x,p.y+.91,p.z);white.push(marker);
    }
  }
  if(road.bridge){
    for(let s=40;s<road.length;s+=45){const a=network.pose(road,s,{offset:-road.width/2}),b=network.pose(road,s,{offset:road.width/2});
      white.push(ribbonGeometry({points:[[a.x,a.z],[b.x,b.z]],heights:[a.y+.023,b.y+.023]},.055));
    }
  }
  return {white,yellow,curb,rail};
}
