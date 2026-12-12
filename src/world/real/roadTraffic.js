import * as THREE from 'three/webgpu';
import { createGlbCarVisual } from '../../vehicles/glbCars.js';
import { CAR_SPECS } from '../../vehicles/vehiclePhysics.js';
import { registerTrafficBoarding } from '../../game/trafficBoarding.js';
import { isOneWay } from './roadNetwork.js';

// Small local traffic sample on actual directed OSM ways; no invisible grid or lane teleporting.
export function createRoadTraffic({scene,physics,network,spawn,vehicles,interactions}){
  const group=new THREE.Group();group.name='osm-driving-traffic';scene.add(group);
  const agents=[];
  const candidates=[spawn.road,...[...network.roads.values()].filter(r=>r.id!==spawn.road.id&&r.bridgeName===spawn.road.bridgeName&&r.length>300&&r.width>5)].slice(0,3);
  for(const road of candidates)for(let k=0;k<4;k++){
    const direction=road.oneway==='-1'?-1:road.id===spawn.road.id?spawn.direction||1:1;
    const initial=road.id===spawn.road.id?spawn.s:road.length*.15;
    const s=initial+direction*(65+k*75);if(s<12||s>road.length-12)continue;
    const model=k%3,color=[2,0,4,1][k];
    const visual=createGlbCarVisual(model,color,scene.userData.atmosphere);
    group.add(visual.group);const p=network.pose(road,s,{direction,lane:k%2});
    const body=physics.world.createRigidBody(physics.RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(p.x,p.y+.75,p.z));
    physics.world.createCollider(physics.RAPIER.ColliderDesc.cuboid(.85,.48,2.1),body);
    const agent={road,s,direction,lane:k%2,model,color,spec:CAR_SPECS[model],visual,body,speed:0,target:11+k*.7,p,ended:false};
    agent.unregister=registerTrafficBoarding({agent,interactions,vehicles,pose:()=>agent.p,remove});
    agents.push(agent);
  }
  function remove(agent){
    agent.unregister();
    physics.world.removeRigidBody(agent.body);
    group.remove(agent.visual.group);
    agents.splice(agents.indexOf(agent),1);
  }
  function continuation(a){
    const id=a.direction>0?a.road.nodes.at(-1):a.road.nodes[0],n=network.nodes.get(id);
    const choices=[];
    for(const rid of n.roads){
      const r=network.roads.get(rid);if(!r||r===a.road||r.width<5)continue;
      const direction=r.nodes[0]===id?1:r.nodes.at(-1)===id?-1:0;
      if(!direction||(isOneWay(r)&&direction!==(r.oneway==='-1'?-1:1)))continue;
      const p=network.pose(r,direction>0?1:r.length-1,{direction});
      const score=p.dx*a.p.dx+p.dz*a.p.dz;if(score>.3)choices.push({road:r,direction,score});
    }
    return choices.sort((a,b)=>b.score-a.score)[0];
  }
  function step(dt,player){
    for(const a of agents){
      if(a.ended)continue;
      let target=a.target;
      if(player?.onFoot&&Math.hypot(player.position.x-a.p.x,player.position.z-a.p.z)<12&&Math.abs(player.position.y-a.p.y)<3)target=0;
      for(const p of [player?.position,...agents.filter(b=>b!==a).map(b=>b.p)].filter(Boolean)){
        const dx=p.x-a.p.x,dz=p.z-a.p.z,forward=dx*a.p.dx+dz*a.p.dz,lateral=Math.abs(-dx*a.p.dz+dz*a.p.dx);
        if(forward>0&&forward<35&&lateral<2.1&&Math.abs(p.y-a.p.y)<3)target=Math.min(target,Math.max(0,(forward-9)*.65));
      }
      a.speed+=(target-a.speed)*Math.min(1,dt*(target<a.speed?3:1));a.s+=a.direction*a.speed*dt;
      if(a.s<0||a.s>a.road.length){
        const next=continuation(a);if(!next){a.ended=true;a.speed=0;continue;}
        a.road=next.road;a.direction=next.direction;a.s=a.direction>0?0:a.road.length;
      }
      a.p=network.pose(a.road,a.s,{direction:a.direction,lane:a.lane});
      a.body.setNextKinematicTranslation({x:a.p.x,y:a.p.y+.75,z:a.p.z});
      a.body.setNextKinematicRotation({x:0,y:Math.sin(a.p.yaw/2),z:0,w:Math.cos(a.p.yaw/2)});
    }
  }
  function update(player){
    for(const a of agents){
      const p=a.p;a.visual.group.position.set(p.x,p.y+.06,p.z);a.visual.group.rotation.y=p.yaw;
      a.visual.setLod(player.position.distanceToSquared(a.visual.group.position)>90*90?1:0);
      for(const w of a.visual.wheels)w.spin.rotation.x=-a.s/.34;
    }
  }
  return {agents,step,update};
}
