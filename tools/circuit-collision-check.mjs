import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';

const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-webgpu','--ignore-gpu-blocklist','--use-angle=metal']});
const report={};
try{
  const page=await browser.newPage({viewport:{width:1440,height:900}}),errors=[];
  page.on('pageerror',e=>{errors.push(e.message);console.log('ERROR',e.message);});
  await page.goto('http://127.0.0.1:5175/?world=circuit');
  await page.waitForFunction(()=>window.__worldTaste?.ready,null,{timeout:120000});await page.evaluate(()=>window.__worldTaste.ready);
  await page.locator('#wt-loader').waitFor({state:'detached',timeout:30000});
  await page.evaluate(async()=>{window.__game.pauseLoop(true);window.__qaRaceControl=(await import('/world/circuit/raceLogic.js')).raceControl;});

  report.impacts=[];
  for(const kind of ['rear','offset','head-on']){
    const result=await page.evaluate(kind=>{
      const g=window.__game;g.resetRace();const a=g.player,b=g.cars[0];
      g.cars.filter(c=>c!==a&&c!==b).forEach((c,i)=>c.reset(350+i*25,4));
      a.reset(40,kind==='offset'?1.5:0);b.reset(52,0);
      if(kind==='head-on'){const q=b.phys.body.rotation();b.phys.body.setRotation({x:-q.z,y:q.w,z:q.x,w:-q.y},true);}
      const settle=()=>{for(const c of g.cars){Object.assign(c.phys.input,{throttle:0,brake:0,steer:0,handbrake:0});c.phys.step(1/60);}g.physics.world.step();for(const c of g.cars)c.sync();};
      for(let i=0;i<120;i++)settle();
      for(const [c,speed]of [[a,kind==='head-on'?22:28],[b,kind==='head-on'?22:8]]){
        const q=c.phys.body.rotation(),f={x:2*(q.x*q.z+q.w*q.y),z:1-2*(q.x*q.x+q.y*q.y)};c.phys.body.setLinvel({x:f.x*speed,y:0,z:f.z*speed},true);
      }
      let height=0,vertical=0,up=1;
      for(let i=0;i<360;i++){settle();for(const c of [a,b]){const p=c.position,q=c.phys.body.rotation();height=Math.max(height,p.y-.08-g.track.nearest(p,c.s).y);vertical=Math.max(vertical,c.phys.body.linvel().y);up=Math.min(up,1-2*(q.x*q.x+q.z*q.z));}}
      return{kind,height,vertical,up,hp:[a.phys.hp,b.phys.hp]};
    },kind);
    report.impacts.push(result);console.log('impact',result);assert(result.height<1.2&&result.vertical<5&&result.up>.4);assert(result.hp.some(h=>h<99));
  }

  await page.evaluate(()=>{const g=window.__game;g.resetRace();g.start();g.player.qaDriver={};});report.race=[];
  for(let batch=0;batch<55;batch++){
    const sample=await page.evaluate(()=>{
      const g=window.__game;let maxHeight=0,minUp=1;
      for(let i=0;i<600;i++){
        const p=g.player;g.drive(window.__qaRaceControl({position:p.position,yaw:p.yaw,speed:p.speed,s:p.s,track:g.track,skill:1,lane:p.offset*.38,state:p.qaDriver,dt:1/60,rivals:g.cars.filter(c=>c!==p).map(c=>({s:c.s,speed:c.speed,lateral:c.lateral,position:c.position,yaw:c.yaw,velocity:c.phys.body.linvel()}))}));
        g.step(1/60);
        for(const c of g.cars){const q=c.phys.body.rotation();maxHeight=Math.max(maxHeight,c.position.y-.08-g.track.frame(c.s).y);minUp=Math.min(minUp,1-2*(q.x*q.x+q.z*q.z));}
        if(g.race.phase==='finished')break;
      }
      return{time:g.race.elapsed,phase:g.race.phase,maxHeight,minUp,recoveries:g.recoveryCount,standings:g.race.standings.map(r=>({id:r.id,laps:r.completedLaps,progress:r.progress,finished:r.finished})),cars:g.cars.map(c=>({id:c.id,hp:c.phys.hp,lateral:c.lateral,speed:c.speed}))};
    });
    report.race.push(sample);console.log('race',batch,sample.time,sample.phase,sample.maxHeight,sample.minUp);
    assert(sample.maxHeight<1.2&&sample.minUp>.4,'a collision launched or flipped a racer');
    if(sample.phase==='finished')break;
  }
  const last=report.race.at(-1);assert.equal(last.phase,'finished');assert.equal(last.recoveries,0);assert.equal(last.standings.find(r=>r.id==='player').laps,3);assert(last.standings.filter(r=>r.id!=='player').every(r=>r.laps>=2));
  await page.evaluate(async()=>{const g=window.__game;g.drive(null);for(let i=0;i<8;i++){g.frame(1/60);await new Promise(requestAnimationFrame);}});await page.screenshot({path:'docs/qa/circuit-collision-results.jpg',quality:87});
  report.errors=errors;assert.deepEqual(errors,[]);console.log('PASS browser impacts and three-lap race without recoveries');
}finally{writeFileSync('docs/qa/circuit-collision-check.json',JSON.stringify(report,null,2));await browser.close();}
