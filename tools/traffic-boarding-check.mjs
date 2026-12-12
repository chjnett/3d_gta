import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';

const base=process.argv[2]||'http://127.0.0.1:5175';
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-webgpu','--ignore-gpu-blocklist','--use-angle=metal']});
mkdirSync('docs/qa',{recursive:true});
try {
  const page=await browser.newPage({viewport:{width:1440,height:900}}),errors=[],report={};
  page.on('pageerror',e=>errors.push(e.message));
  async function load(query){
    await page.goto(base+query);
    await page.waitForFunction(()=>window.__worldTaste?.ready,null,{timeout:150000});
    await page.evaluate(()=>window.__worldTaste.ready);
    await page.evaluate(()=>window.__game.pauseLoop(true));
  }
  async function pressE(){
    await page.keyboard.press('KeyE');
    await page.evaluate(()=>window.__game.step(1/60));
  }
  await load('/?world=han&bridge=원효대교');
  report.traffic=await page.evaluate(()=>{
    const g=window.__game;window.boardingOriginal=g.game.vehicle;
    const a=g.traffic.agents[0],start=a.s;
    for(let i=0;i<240;i++)g.step(1/60);
    return {count:g.traffic.agents.length,moved:Math.abs(a.s-start),speed:a.speed};
  });
  assert.ok(report.traffic.moved>10,'NPC should be driving before takeover');
  await pressE();
  report.yield=await page.evaluate(()=>{
    const g=window.__game,a=g.traffic.agents[0],p=a.p;window.boardingAgent=a;
    const before=a.speed;
    g.player.teleport(p.x+Math.sin(p.yaw)*10+Math.cos(p.yaw)*3,p.y+.1,p.z+Math.cos(p.yaw)*10-Math.sin(p.yaw)*3);
    for(let i=0;i<240;i++)g.step(1/60);
    const near=a.p;
    g.player.teleport(near.x+Math.cos(near.yaw)*2.4,near.y+.1,near.z-Math.sin(near.yaw)*2.4);
    g.step(1/60);
    return {before,after:a.speed,prompt:document.querySelector('[data-vehicle-prompt]').textContent,oldHandle:a.body.handle,count:g.traffic.agents.length,model:a.model,color:a.color};
  });
  assert.ok(report.yield.after<.5,'NPC should brake near the player on foot');
  assert.match(report.yield.prompt,/운전석 넘겨받기/);
  await page.evaluate(()=>window.__game.pauseLoop(false));
  await page.waitForTimeout(350);
  await page.screenshot({path:'docs/qa/traffic-boarding-prompt.png'});
  await page.evaluate(()=>window.__game.pauseLoop(true));
  await pressE();
  report.handoff=await page.evaluate(oldHandle=>{
    const g=window.__game,v=g.game.vehicle;window.boardingClaimed=v;
    return {mode:g.game.mode,model:v.model,color:v.color,dynamic:v.phys.body.isDynamic(),occupied:v.occupied,count:g.traffic.agents.length,oldBodyRemoved:!g.physics.world.getRigidBody(oldHandle),oldVisualRemoved:!window.boardingAgent.visual.group.parent,originalAvailable:!window.boardingOriginal.occupied};
  },report.yield.oldHandle);
  assert.equal(report.handoff.mode,'car');
  assert.equal(report.handoff.model,report.yield.model);
  assert.equal(report.handoff.color,report.yield.color);
  assert.equal(report.handoff.count,report.yield.count-1);
  assert.ok(report.handoff.dynamic&&report.handoff.occupied&&report.handoff.oldBodyRemoved&&report.handoff.oldVisualRemoved&&report.handoff.originalAvailable);
  await page.keyboard.down('KeyW');
  report.drive=await page.evaluate(()=>{
    const g=window.__game,v=g.game.vehicle,start=v.position.clone();
    for(let i=0;i<180;i++)g.step(1/60);
    return {distance:v.position.distanceTo(start),speed:v.speed,hp:v.phys.hp,finite:[...g.camera.position.toArray(),...v.position.toArray()].every(Number.isFinite)};
  });
  await page.keyboard.up('KeyW');
  assert.ok(report.drive.distance>3&&report.drive.speed>1&&report.drive.hp>90&&report.drive.finite,'Claimed NPC car must drive under real physics');
  await page.evaluate(()=>window.__game.pauseLoop(false));
  await page.waitForTimeout(350);
  await page.screenshot({path:'docs/qa/traffic-boarding-cockpit.png'});
  await page.evaluate(()=>{const g=window.__game;g.pauseLoop(true);g.drive({brake:1});for(let i=0;i<60;i++)g.step(1/60);g.drive(null);});
  await pressE();
  await pressE();
  report.reentry=await page.evaluate(()=>{const g=window.__game;return {mode:g.game.mode,same:g.game.vehicle===window.boardingClaimed,count:g.traffic.agents.length,driven:g.vehicles.driven.length};});
  assert.ok(report.reentry.mode==='car'&&report.reentry.same&&report.reentry.driven===2);
  await pressE();
  await page.evaluate(()=>{const g=window.__game,v=window.boardingOriginal;g.player.teleport(v.position.x+2.4*Math.cos(v.yaw),v.position.y+.1,v.position.z-2.4*Math.sin(v.yaw));});
  await pressE();
  report.original=await page.evaluate(()=>({same:window.__game.game.vehicle===window.boardingOriginal,mode:window.__game.game.mode}));
  assert.ok(report.original.same&&report.original.mode==='car');
  report.otherModels=[];
  for(const model of [1,2]){
    await pressE();
    await page.evaluate(model=>{
      const g=window.__game,a=g.traffic.agents.find(a=>a.model===model),p=a.p;
      g.player.teleport(p.x+2.4*Math.cos(p.yaw),p.y+.1,p.z-2.4*Math.sin(p.yaw));
    },model);
    await pressE();
    const result=await page.evaluate(()=>{
      const g=window.__game,v=g.game.vehicle,start=v.position.clone();
      g.drive({throttle:.5});for(let i=0;i<120;i++)g.step(1/60);g.drive(null);
      return {model:v.model,distance:v.position.distanceTo(start),hp:v.phys.hp,finite:g.camera.position.toArray().every(Number.isFinite)};
    });
    assert.ok(result.model===model&&result.distance>3&&result.hp>90&&result.finite);
    report.otherModels.push(result);
  }
  console.log('PASS Han River handoff',JSON.stringify(report));

  await load('/?start=foot&traffic=12&buses=0&peds=0&radius=2');
  // This city spawns traffic during physics ticks, rather than all at boot.
  await page.evaluate(()=>window.__game.step(240));
  await page.waitForFunction(()=>window.__game.traffic.agents.some(a=>!a.bus&&!a.moto),null,{timeout:30000});
  await page.evaluate(()=>{
    const g=window.__game,a=g.traffic.agents.find(a=>!a.bus&&!a.moto);window.boardingAgent=a;
    g.player.teleport(a.pos.x+2.4*Math.cos(a.yaw),a.pos.y+.1,a.pos.z-2.4*Math.sin(a.yaw));
    g.step(1/60);
  });
  await pressE();
  report.procedural=await page.evaluate(()=>{
    const g=window.__game,v=g.game.vehicle,a=window.boardingAgent;
    return {mode:g.game.mode,model:v?.model,expectedModel:a.model,removed:!g.traffic.agents.includes(a),dynamic:v?.phys.body.isDynamic()};
  });
  assert.ok(report.procedural.mode==='car'&&report.procedural.model===report.procedural.expectedModel&&report.procedural.removed&&report.procedural.dynamic);
  await pressE();
  await page.evaluate(()=>{
    const g=window.__game,a=g.traffic.agents.find(a=>a.moto);window.boardingAgent=a;
    g.player.teleport(a.pos.x+1.6*Math.cos(a.yaw),a.pos.y+.1,a.pos.z-1.6*Math.sin(a.yaw));
  });
  await pressE();
  report.motorbike=await page.evaluate(()=>{
    const g=window.__game,v=g.game.vehicle,a=window.boardingAgent;
    return {mode:g.game.mode,model:v?.model,expectedModel:a.model,removed:!g.traffic.agents.includes(a),dynamic:v?.phys.body.isDynamic()};
  });
  assert.ok(report.motorbike.mode==='car'&&report.motorbike.model===report.motorbike.expectedModel&&report.motorbike.removed&&report.motorbike.dynamic);
  assert.deepEqual(errors,[]);
  writeFileSync('docs/qa/traffic-boarding-check.json',JSON.stringify({...report,errors},null,2));
  console.log('PASS original city handoff',JSON.stringify(report.procedural));
} finally { await browser.close(); }
