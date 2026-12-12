// Police use the same OSM polylines/deck elevations as the road mesh and collider.
// Emergency units may approach in either direction, but never jump disconnected crossings.
export function createPoliceNavigation({network,provider}){
  const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
  const candidates=new Map(),size=provider.chunkSize||512;
  function near(p){
    const x=Math.floor(p.x/size),z=Math.floor(p.z/size),key=`${x},${z}`;
    if(!candidates.has(key)){
      const roads=new Set();
      if(provider.data.chunks){for(let i=-1;i<=1;i++)for(let j=-1;j<=1;j++)for(const id of provider.data.chunks[`${x+i},${z+j}`]?.roads||[])roads.add(id);}
      else for(const id of provider.indicesNear(p.x,p.z,1).roads)roads.add(id);
      candidates.set(key,roads);
    }
    return network.nearest(p,candidates.get(key));
  }
  const roadIndices=new Map(provider.data.roads.map((r,i)=>[r.id,i]));
  const graph=new Map();
  for(const road of network.roads.values())if(road.width>=4.8){
    for(let i=1;i<road.nodes.length;i++){
      const a=road.nodes[i-1],b=road.nodes[i],cost=road.lengths[i]-road.lengths[i-1];
      if(!graph.has(a))graph.set(a,[]);if(!graph.has(b))graph.set(b,[]);
      graph.get(a).push({id:b,cost});graph.get(b).push({id:a,cost});
    }
  }
  function path(start,end){
    const open=[start],cost=new Map([[start,0]]),prev=new Map(),closed=new Set(),endNode=network.nodes.get(end);
    const score=id=>cost.get(id)+Math.hypot(network.nodes.get(id).point[0]-endNode.point[0],network.nodes.get(id).point[1]-endNode.point[1]);
    for(let n=0;open.length&&n<4000;n++){
      let best=0;for(let i=1;i<open.length;i++)if(score(open[i])<score(open[best]))best=i;
      const id=open.splice(best,1)[0];if(closed.has(id))continue;
      if(id===end){const route=[id];while(prev.has(route[0]))route.unshift(prev.get(route[0]));return route;}
      closed.add(id);
      for(const edge of graph.get(id)||[]){const next=cost.get(id)+edge.cost;if(next>=(cost.get(edge.id)??Infinity))continue;cost.set(edge.id,next);prev.set(edge.id,id);open.push(edge.id);}
    }
    return null;
  }
  function project(point){
    const anchor=near(point.anchor||point);if(!anchor)return {...point};
    const n=network.nearest(point,[roadIndices.get(anchor.road.id)]);
    const centre=network.pose(n.road,n.s,{offset:0}),limit=Math.max(0,n.road.width/2-(point.margin??1.4));
    const offset=clamp((point.x-centre.x)*-centre.dz+(point.z-centre.z)*centre.dx,-limit,limit);
    return network.pose(n.road,n.s,{offset});
  }
  function plan(c,goal){
    const final=project(goal),at=near(c.position),to=near(final);if(!at||!to)return null;
    const distance=Math.hypot(final.x-c.position.x,final.z-c.position.z);
    if(at.road.id===to.road.id){
      const direction=to.s>=at.s?1:-1,look=Math.min(Math.abs(to.s-at.s),8+Math.abs(c.speed)*.65);
      const centre=network.pose(to.road,to.s,{offset:0}),limit=Math.max(0,to.road.width/2-1.4);
      const offset=clamp((final.x-centre.x)*-centre.dz+(final.z-centre.z)*centre.dx,-limit,limit);
      return {point:network.pose(at.road,at.s+direction*look,{offset}),distance,goal:final};
    }
    // Reuse a graph route until the suspect changes way or the unit leaves its current way.
    const key=`${at.road.id}:${to.road.id}`;
    if(c.routeKey!==key){
      c.routeKey=key;
      const closestNode=(r,s)=>r.nodes[r.lengths.reduce((best,len,i)=>Math.abs(len-s)<Math.abs(r.lengths[best]-s)?i:best,0)];
      c.route=path(closestNode(at.road,at.s),closestNode(to.road,to.s));
    }
    if(!c.route)return null;
    while(c.route.length>1){const p=network.nodes.get(c.route[0]).point;if(Math.hypot(p[0]-c.position.x,p[1]-c.position.z)>9)break;c.route.shift();}
    const node=network.nodes.get(c.route[0]);
    return {point:{x:node.point[0],y:node.height,z:node.point[1]},distance:Math.max(30,distance),goal:final};
  }
  function spawn(player,role,cars,P){
    const n=near(player);if(!n||n.road.width<5)return null;
    const forward=network.pose(n.road,n.s,{offset:0});
    const direction=Math.hypot(P?.vel.x||0,P?.vel.z||0)>2?((P.vel.x*forward.dx+P.vel.z*forward.dz)>=0?1:-1):1;
    const ahead=role==='intercept'||role==='left';
    for(const gap of [65,90,120]){
      const s=n.s+direction*(ahead?gap:-gap);if(s<8||s>n.road.length-8)continue;
      const p=network.pose(n.road,s,{direction,lane:role==='left'||role==='right'?1:0});
      if(cars.some(c=>Math.hypot(c.position.x-p.x,c.position.z-p.z)<12))continue;
      const yaw=P?.inCar&&Math.abs(P.speed)>1?p.yaw:Math.atan2(player.x-p.x,player.z-p.z);
      return {...p,yaw};
    }return null;
  }
  function roadblock(player,vel,cars){
    const n=near(player);if(!n||n.road.width<6.5)return null;
    const forward=network.pose(n.road,n.s,{offset:0}),direction=vel.x*forward.dx+vel.z*forward.dz>=0?1:-1;
    const s=n.s+direction*120;if(s<12||s>n.road.length-12)return null;
    const centre=network.pose(n.road,s,{offset:0});
    if(cars.some(c=>Math.hypot(c.position.x-centre.x,c.position.z-centre.z)<30))return null;
    const wide=n.road.width>=11,offset=wide?2.6:Math.max(.6,n.road.width/2-2.5);
    return [-1,1].map((side,i)=>({...network.pose(n.road,s+(wide?0:i*6),{offset:side*offset}),yaw:centre.yaw+(wide?Math.PI/2:Math.PI/3)}));
  }
  return {project,plan,spawn,roadblock,heightAt:(x,z,y)=>near({x,z,y})?.y??.12};
}
