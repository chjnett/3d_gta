import * as THREE from 'three/webgpu';
import { roadRibbon } from './provider.js';
import { isOneWay } from './roadNetwork.js';
export function ribbonGeometry(road,width=road.width,offset=0,raise=0){
  const h=road.heights?road.heights.map(y=>y+raise):road.height+raise;
  const data=roadRibbon(road.points,width,h,offset),g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.BufferAttribute(data.positions,3));g.setIndex(new THREE.BufferAttribute(data.indices,1));g.computeVertexNormals();return g;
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
  if(!road.bridge&&road.width>=6)for(const [id,s] of [[road.nodes[0],8],[road.nodes.at(-1),road.length-8]]){
    const node=network.nodes.get(id);if(node.edges.length<3||road.length<30||node.height>1)continue;
    for(let offset=-road.width/2+.7;offset<road.width/2-.5;offset+=.9)dash(Math.max(0,s-1.5),3,offset,.45,white);
  }
  if(road.bridge){
    for(let s=2;s<road.length-3;s+=4)for(const side of [-1,1]){
      if(!network.barrierAllowed(road,s,side))continue;
      const p=network.pose(road,s,{offset:side*(road.width/2+.05)});
      const g=new THREE.BoxGeometry(.08,.65,.08);g.translate(p.x,p.y+.55,p.z);rail.push(g);
    }
    for(let s=0;s<road.length-1;s+=4)for(const side of [-1,1]){
      const end=Math.min(road.length,s+4);
      if(![s,(s+end)/2,end].every(at=>network.barrierAllowed(road,at,side)))continue;
      const a=network.pose(road,s,{offset:side*(road.width/2+.05)}),b=network.pose(road,end,{offset:side*(road.width/2+.05)});
      const delta=new THREE.Vector3(b.x-a.x,b.y-a.y,b.z-a.z),g=new THREE.BoxGeometry(.12,.12,delta.length());
      g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,0,1),delta.normalize()));
      g.translate((a.x+b.x)/2,(a.y+b.y)/2+.85,(a.z+b.z)/2);rail.push(g);
    }
    for(let s=40;s<road.length;s+=45){const a=network.pose(road,s,{offset:-road.width/2}),b=network.pose(road,s,{offset:road.width/2});
      white.push(ribbonGeometry({points:[[a.x,a.z],[b.x,b.z]],heights:[a.y+.023,b.y+.023]},.055));
    }
  }
  return {white,yellow,curb,rail};
}
