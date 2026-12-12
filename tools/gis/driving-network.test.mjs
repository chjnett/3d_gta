import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {buildDrivingNetwork,laneOffset} from '../../src/world/real/roadNetwork.js';
import {roadRibbon} from '../../src/world/real/provider.js';
import {roadDecorations} from '../../src/world/real/roadVisuals.js';

test('shared-node bridge approach is continuous, unconnected XY crossing stays at ground',()=>{
 const roads=[
  {id:1,nodes:[1,2],points:[[0,0],[100,0]],height:18,bridge:true,width:8,lanes:2},
  {id:2,nodes:[0,1],points:[[-500,0],[0,0]],height:.12,width:8,lanes:2},
  {id:3,nodes:[10,11],points:[[-20,-20],[-20,20]],height:.12,width:8,lanes:2},
 ];
 const n=buildDrivingNetwork({roads});
 assert.equal(n.roads.get(1).heights[0],n.roads.get(2).heights[1]);
 assert.equal(n.roads.get(3).heights[0],.12);
 assert.equal(n.roads.get(3).heights[1],.12);
 assert.ok(Math.abs(n.roads.get(2).heights[1]-n.roads.get(2).heights[0])/500<=n.maxGrade);
});
test('lane zero is inside the right-hand lane, never on the centre divider',()=>{
 assert.ok(laneOffset({width:14.2,lanes:4,oneway:'yes'})>4);
 assert.ok(laneOffset({width:7.6,lanes:2,oneway:'no'})>1);
 assert.equal(laneOffset({width:4.3,lanes:1}),0);
 const m=roadRibbon([[0,0],[100,0]],8,[18,12]);
 assert.equal(m.positions[1],18);assert.equal(m.positions[7],12);
});
test('snapshot profiles meet at shared nodes and stay within the configured grade',()=>{
 const data=JSON.parse(readFileSync(new URL('../../src/public/gis/han.json',import.meta.url))),n=buildDrivingNetwork(data);
 for(const road of n.roads.values())for(let i=0;i<road.nodes.length;i++){
  assert.equal(road.heights[i],n.nodes.get(road.nodes[i]).height);
  if(i){const length=road.lengths[i]-road.lengths[i-1];if(length>.001)assert.ok(Math.abs(road.heights[i]-road.heights[i-1])/length<=n.maxGrade+1e-6);}
 }
 for(const name of Object.keys(data.report.bridges)){
  const s=n.spawn(name);assert.ok(s.road.length>300);assert.ok(Number.isFinite(s.x)&&Number.isFinite(s.z));
 }
});
test('Wonhyo merge posts do not obstruct the through carriageway',()=>{
 const data=JSON.parse(readFileSync(new URL('../../src/public/gis/han.json',import.meta.url))),n=buildDrivingNetwork(data);
 const ramp=n.roads.get(480981825),mainIndex=data.roads.findIndex(r=>r.id===204683967);
 const rails=roadDecorations(ramp,n).rail;
 let obstructing=0;
 for(const geo of rails){
  if(geo.type!=='BoxGeometry')continue;
  geo.computeBoundingSphere();const p=geo.boundingSphere.center;
  if(Math.hypot(p.x+2873.17,p.z-138.88)>45)continue;
  const nearest=n.nearest(p,[mainIndex]);
  if(nearest.distance<3.8&&Math.abs(p.y-nearest.y)<1.5)obstructing++;
 }
 rails.forEach(g=>g.dispose());
 assert.equal(obstructing,0,'ramp railings cut across the through travel lane');
});
