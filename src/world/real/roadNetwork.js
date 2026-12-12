// Derived driving geometry. Source OSM x/z coordinates are never snapped or moved.
// Deck heights remain estimates; shared-node approach profiles remove vertical steps.
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
class MaxHeap {
  items=[];
  push(item){const a=this.items;a.push(item);let i=a.length-1;while(i){const p=(i-1)>>1;if(a[p][0]>=item[0])break;a[i]=a[p];i=p;}a[i]=item;}
  pop(){const a=this.items,top=a[0],last=a.pop();if(a.length){let i=0;while(i*2+1<a.length){let c=i*2+1;if(c+1<a.length&&a[c+1][0]>a[c][0])c++;if(a[c][0]<=last[0])break;a[i]=a[c];i=c;}a[i]=last;}return top;}
}
export function isOneWay(road){return ['yes','1','true','-1'].includes(String(road.oneway));}
export function laneOffset(road,lane=0){
  const lanes=Math.max(1,Math.round(road.lanes||2)),usable=Math.max(2.5,road.width-.8),laneWidth=usable/lanes;
  if(road.width<5)return 0;
  // Positive normal is geographic right (x east, z south). lane 0 is the rightmost travel lane.
  return usable/2-laneWidth*(Math.min(lane,Math.max(0,Math.ceil(lanes/(isOneWay(road)?1:2))-1))+.5);
}
export function buildDrivingNetwork(data,{maxGrade=.045}={}){
  const nodes=new Map(),roads=new Map();
  for(const road of data.roads){
    if(road.tunnel)continue;
    road.nodes.forEach((id,i)=>{
      if(!nodes.has(id))nodes.set(id,{id,point:road.points[i],height:.12,edges:[],roads:new Set()});
      nodes.get(id).roads.add(road.id);
    });
    for(let i=0;i<road.nodes.length-1;i++){
      const a=nodes.get(road.nodes[i]),b=nodes.get(road.nodes[i+1]),len=Math.hypot(b.point[0]-a.point[0],b.point[1]-a.point[1]);
      if(len<.001)continue;
      a.edges.push({node:b.id,len});b.edges.push({node:a.id,len});
    }
  }
  const heap=new MaxHeap();
  for(const road of data.roads)if(road.bridge&&!road.tunnel)for(const id of road.nodes){
    const node=nodes.get(id);if(road.height>node.height){node.height=road.height;heap.push([node.height,id]);}
  }
  while(heap.items.length){
    const [height,id]=heap.pop(),node=nodes.get(id);if(height<node.height-1e-8)continue;
    for(const edge of node.edges){const other=nodes.get(edge.node),h=height-maxGrade*edge.len;
      if(h>other.height+1e-7){other.height=h;heap.push([h,other.id]);}
    }
  }
  for(const source of data.roads){
    if(source.tunnel)continue;
    const lengths=[0];for(let i=1;i<source.points.length;i++)lengths.push(lengths.at(-1)+Math.hypot(source.points[i][0]-source.points[i-1][0],source.points[i][1]-source.points[i-1][1]));
    roads.set(source.id,{...source,heights:source.nodes.map(id=>nodes.get(id).height),lengths,length:lengths.at(-1)});
  }
  function pose(roadOrId,distance,{direction=1,lane=0,offset=null}={}){
    const road=typeof roadOrId==='object'?roadOrId:roads.get(roadOrId);
    const s=clamp(distance,0,road.length);let i=0;
    while(i<road.lengths.length-2&&road.lengths[i+1]<s)i++;
    const a=road.points[i],b=road.points[i+1],len=road.lengths[i+1]-road.lengths[i]||1,t=(s-road.lengths[i])/len;
    const dx=(b[0]-a[0])/len*direction,dz=(b[1]-a[1])/len*direction;
    const shift=offset??laneOffset(road,lane);
    return {x:a[0]+(b[0]-a[0])*t-dz*shift,z:a[1]+(b[1]-a[1])*t+dx*shift,
      y:road.heights[i]+(road.heights[i+1]-road.heights[i])*t,yaw:Math.atan2(dx,dz),dx,dz,s,road};
  }
  function nearest(position,indices=null){
    let best=null;
    const candidates=indices?[...indices].map(i=>roads.get(data.roads[i].id)).filter(Boolean):roads.values();
    for(const road of candidates)for(let i=0;i<road.points.length-1;i++){
      const a=road.points[i],b=road.points[i+1],dx=b[0]-a[0],dz=b[1]-a[1],l2=dx*dx+dz*dz;
      const t=clamp(((position.x-a[0])*dx+(position.z-a[1])*dz)/(l2||1),0,1);
      const y=road.heights[i]+(road.heights[i+1]-road.heights[i])*t;
      const d=Math.hypot(position.x-a[0]-t*dx,position.z-a[1]-t*dz),score=d+Math.abs((position.y??y)-y)*3;
      if(!best||score<best.score)best={road,s:road.lengths[i]+Math.sqrt(l2)*t,distance:d,score,y};
    }return best;
  }
  function spawn(name){
    const candidates=[...roads.values()].filter(r=>r.bridge&&r.bridgeName?.includes(name)&&!r.kind.endsWith('_link'));
    const exact=candidates.filter(r=>r.bridgeName===name);
    const road=(exact.length?exact:candidates).sort((a,b)=>b.length-a.length)[0];
    if(!road)throw new Error(`주행 가능한 ${name} 도로가 없습니다.`);
    const direction=road.oneway==='-1'?-1:1,s=direction>0?Math.min(120,road.length*.12):road.length-Math.min(120,road.length*.12);
    return {...pose(road,s,{direction}),direction,road,y:pose(road,s,{direction}).y+.3};
  }
  const connected=new Map([...roads.values()].map(r=>[r.id,new Set(r.nodes.flatMap(id=>[...nodes.get(id).roads]).filter(id=>id!==r.id))]));
  function barrierAllowed(road,s,side){
    const p=pose(road,s,{offset:side*road.width/2});
    for(const id of connected.get(road.id)){
      const other=roads.get(id);
      for(let i=0;i<other.points.length-1;i++){
        const a=other.points[i],b=other.points[i+1],dx=b[0]-a[0],dz=b[1]-a[1];
        const t=clamp(((p.x-a[0])*dx+(p.z-a[1])*dz)/(dx*dx+dz*dz||1),0,1);
        const distance=Math.hypot(p.x-a[0]-t*dx,p.z-a[1]-t*dz),height=other.heights[i]+t*(other.heights[i+1]-other.heights[i]);
        if(distance<other.width/2+.5&&Math.abs(p.y-height)<1.5)return false;
      }
    }return true;
  }
  return {nodes,roads,pose,nearest,spawn,maxGrade,barrierAllowed};
}
