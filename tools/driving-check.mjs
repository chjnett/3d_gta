import {chromium} from 'playwright';
import {mkdirSync,writeFileSync} from 'node:fs';
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-webgpu','--ignore-gpu-blocklist','--use-angle=metal']});
mkdirSync('docs/qa',{recursive:true});
try{
 const page=await browser.newPage({viewport:{width:1440,height:900}}),errors=[];
 page.on('pageerror',e=>{errors.push(e.message);console.log('PAGE ERROR',e.message);});
 await page.goto('http://localhost:5175/?world=han&bridge=원효대교&traffic=0');
 await page.waitForFunction(()=>window.__worldTaste?.ready,null,{timeout:150000});await page.evaluate(()=>window.__worldTaste.ready);
 await page.waitForTimeout(1500);await page.screenshot({path:'docs/qa/driving-cockpit.png'});
 const state=await page.evaluate(()=>{const g=window.__game;g.pauseLoop(true);return {road:g.spawn.road.id,initialS:g.spawn.s,view:g.rig.state.mode,fov:g.camera.fov,length:g.spawn.road.length};});
 if(state.view!=='first'||state.fov>64)throw new Error('Cockpit view/field of view not applied');
 let log=[];
 for(let batch=0;batch<40;batch++){
  const result=await page.evaluate(()=>{
   const g=window.__game,v=g.game.vehicle,road=g.network.roads.get(g.spawn.road.id),direction=g.spawn.direction;
   let maxLateral=0,minHeight=Infinity,maxHeightError=0;
   for(let i=0;i<120;i++){
    const closest=g.network.nearest(v.position,[...g.provider.indicesNear(v.position.x,v.position.z,1).roads]);
    const n=closest.road.id===road.id?closest:g.network.nearest(v.position,[g.provider.data.roads.findIndex(r=>r.id===road.id)]);
    const target=g.network.pose(road,Math.min(road.length-8,n.s+direction*(9+Math.max(0,v.speed)*.65)),{direction});
    const dx=target.x-v.position.x,dz=target.z-v.position.z,lat=dx*Math.cos(v.yaw)-dz*Math.sin(v.yaw),d2=dx*dx+dz*dz;
    const angle=Math.atan(2*v.spec.wheelZ*2*lat/Math.max(9,d2)),max=v.spec.steer/(1+Math.abs(v.speed)/14),error=18-v.speed;
    g.drive({throttle:Math.max(0,Math.min(.65,error*.25)),brake:Math.max(0,Math.min(1,-error*.3)),steer:Math.max(-1,Math.min(1,angle/max))});
    g.step(1/60);
    maxLateral=Math.max(maxLateral,n.distance);minHeight=Math.min(minHeight,v.position.y);maxHeightError=Math.max(maxHeightError,Math.abs(v.position.y-n.y));
   }
   const contacts=[];g.physics.world.contactPairsWith(v.phys.collider,other=>contacts.push({type:other.parent()?.userData}));
   return {trip:g.trip,pos:v.position.toArray(),speed:v.speed,hp:v.phys.hp,maxLateral,minHeight,maxHeightError,roadS:g.network.nearest(v.position).s,contacts};
  });log.push(result);
  if(batch%5===0)console.log('drive',batch,result.trip.toFixed(1),'m',result.hp.toFixed(0),'hp');
  if(result.hp<70||result.maxHeightError>2){await page.screenshot({path:'docs/qa/driving-blocked.png'});throw new Error('Bridge drive collision or drop: '+JSON.stringify(result));}
  if(result.trip>=1100)break;
 }
 const end=await page.evaluate(()=>{const g=window.__game;g.drive(null);g.frame(1/60);return {trip:g.trip,fov:g.camera.fov};});
 await page.screenshot({path:'docs/qa/driving-distance.png'});
 if(end.trip<1000||errors.length)throw new Error('Distance/error acceptance failed');
 await page.goto('http://localhost:5175/?world=han&bridge=원효대교');
 await page.waitForFunction(()=>window.__worldTaste?.ready,null,{timeout:150000});await page.evaluate(()=>window.__worldTaste.ready);
 await page.waitForTimeout(1500);
 const traffic=await page.evaluate(()=>{
   const g=window.__game;g.pauseLoop(true);g.drive({handbrake:1});
   const start=g.traffic.agents.map(a=>[a.p.x,a.p.z]);
   for(let i=0;i<300;i++)g.step(1/60);g.frame(1/60);
   return {count:g.traffic.agents.length,moved:g.traffic.agents.map((a,i)=>Math.hypot(a.p.x-start[i][0],a.p.z-start[i][1])),view:g.rig.state.mode};
 });
 await page.evaluate(()=>window.__game.pauseLoop(false));
 await page.waitForTimeout(250);
 await page.screenshot({path:'docs/qa/driving-traffic.png'});
 writeFileSync('docs/qa/driving-check.json',JSON.stringify({state,end,log,traffic,errors},null,2));
 if(traffic.count<3||traffic.moved.filter(d=>d>10).length<3||errors.length)throw new Error('Real-road traffic did not advance');
 console.log('PASS',JSON.stringify(end));
}finally{await browser.close();}
