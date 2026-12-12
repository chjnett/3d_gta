import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
const base=process.argv[2]||'http://127.0.0.1:5175';
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-webgpu','--ignore-gpu-blocklist','--use-angle=metal']});
try{
  const page=await browser.newPage({viewport:{width:1280,height:720}}),errors=[],states=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(base+'/?start=foot&traffic=3&buses=0&peds=3&radius=2');
  await page.waitForFunction(()=>window.__worldTaste?.ready,null,{timeout:150000});await page.evaluate(()=>window.__worldTaste.ready);
  await page.evaluate(()=>{const g=window.__game;g.pauseLoop(true);const p=g.player.position;g.teleport(Math.round(p.x/96)*96+2,Math.round(p.z/96)*96+2);g.combat.setWanted(3);g.combat.aim(true);});
  for(let batch=0;batch<18;batch++){
    const state=await page.evaluate(()=>{const g=window.__game;g.step(120);return {phase:g.combat.state.phase,player:g.player.position.toArray(),cars:g.combat.police.cars.map(c=>({role:c.role,dist:c.position.distanceTo(g.player.position),speed:c.speed,pos:c.position.toArray(),target:c.target.toArray(),direct:c.direct,stuck:c.stuckT,crew:c.crew})),officers:g.combat.police.officers.length};});
    states.push(state);console.log('original city',batch,JSON.stringify(state));
    if(state.officers>=2||state.phase!=='play')break;
  }
  await page.evaluate(()=>window.__game.frame(1/60));await page.screenshot({path:'docs/qa/police-original-city.png'});
  writeFileSync('docs/qa/police-city-check.json',JSON.stringify({states,errors},null,2));
  assert.ok(states.some(s=>s.officers>=2&&s.phase==='play'),'Original city police must reach and engage the player');assert.deepEqual(errors,[]);
  console.log('PASS original city police');
}finally{await browser.close();}
