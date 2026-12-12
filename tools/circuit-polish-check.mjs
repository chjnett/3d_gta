import {chromium}from'playwright';
import assert from'node:assert/strict';
import{writeFileSync}from'node:fs';
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-webgpu','--ignore-gpu-blocklist','--use-angle=metal']});
try{
  const page=await browser.newPage({viewport:{width:1440,height:900}}),errors=[],report={};page.on('pageerror',e=>errors.push(e.message));
  await page.goto('http://127.0.0.1:5175/?world=circuit');await page.waitForFunction(()=>window.__worldTaste?.ready,null,{timeout:150000});await page.evaluate(()=>window.__worldTaste.ready);
  await page.waitForFunction(()=>Number(getComputedStyle(document.querySelector('body>canvas.shown')).opacity)>.99);
  report.surface=await page.evaluate(()=>{
    const g=window.__game,ignore=g.cars.map(c=>c.phys.body.handle);let worst=-Infinity,at=null,checked=0;
    for(let s=0;s<g.track.length;s+=2)for(const lane of [-5,-2,0,2,5]){
      const p=g.track.frame(s,lane),hit=g.physics.castRay({x:p.x,y:p.y+2,z:p.z},{x:0,y:-1,z:0},4,ignore),error=hit?2-hit.toi:Infinity;
      if(error>worst){worst=error;at={s,lane,type:hit?.collider.parent()?.userData?.type};}checked++;
    }return{checked,worst,at};
  });assert.ok(report.surface.worst<.1,'Terrain covers the racing surface: '+JSON.stringify(report.surface));
  report.performance=await page.evaluate(()=>new Promise(resolve=>{const g=window.__game,times=[];let last=performance.now();function sample(now){times.push(now-last);last=now;if(times.length<100)requestAnimationFrame(sample);else resolve({fps:100000/times.reduce((a,b)=>a+b,0),p95Ms:times.sort((a,b)=>a-b)[95],drawCalls:g.renderer.info.render.drawCalls,triangles:g.renderer.info.render.triangles,viewport:[innerWidth,innerHeight],adapter:g.renderer.backend.device?.adapterInfo?.description||'WebGPU'});}requestAnimationFrame(sample);}));
  await page.evaluate(()=>window.__game.pauseLoop(true));await page.screenshot({path:'docs/qa/circuit-grid.png'});
  report.layouts=[];
  for(const [width,height]of[[1440,900],[1024,768],[390,844],[320,720]]){
    await page.setViewportSize({width,height});await page.evaluate(()=>window.__game.pauseLoop(false));await page.waitForTimeout(180);await page.evaluate(()=>window.__game.pauseLoop(true));
    const layout=await page.evaluate(()=>{const selectors=['.race-heading','.race-lap','.race-times','.race-standings','.race-map','.race-instruments','.race-controls','.map-return'];return{width:innerWidth,height:innerHeight,rects:selectors.map(selector=>{const r=document.querySelector(selector).getBoundingClientRect();return{selector,x:r.x,y:r.y,right:r.right,bottom:r.bottom};})};});
    for(const r of layout.rects)assert.ok(r.x>=-1&&r.y>=-1&&r.right<=width+1&&r.bottom<=height+1,JSON.stringify(r));
    for(let i=0;i<layout.rects.length;i++)for(let j=i+1;j<layout.rects.length;j++){const a=layout.rects[i],b=layout.rects[j];assert.ok(Math.min(a.right,b.right)-Math.max(a.x,b.x)<=1||Math.min(a.bottom,b.bottom)-Math.max(a.y,b.y)<=1,`overlap ${a.selector}/${b.selector} at ${width}`);}
    report.layouts.push(layout);if(width===390)await page.screenshot({path:'docs/qa/circuit-mobile.png'});
  }
  await page.setViewportSize({width:1440,height:900});await page.locator('.start-race').click();await page.evaluate(()=>{for(let i=0;i<185;i++)window.__game.step(1/60);});
  await page.keyboard.down('KeyW');await page.evaluate(()=>{for(let i=0;i<80;i++)window.__game.step(1/60);});
  const before=await page.evaluate(()=>window.__game.player.lateral);await page.keyboard.down('KeyD');await page.evaluate(()=>{for(let i=0;i<25;i++)window.__game.step(1/60);});await page.keyboard.up('KeyD');await page.keyboard.up('KeyW');
  report.rightSteering=await page.evaluate(()=>window.__game.player.lateral);assert.ok(report.rightSteering>before+.1,'D must steer to screen right');
  await page.keyboard.press('KeyR');await page.evaluate(()=>{for(let i=0;i<30;i++)window.__game.step(1/60);});
  report.recovery=await page.evaluate(()=>({hp:window.__game.player.phys.hp,count:window.__game.recoveryCount}));assert.equal(report.recovery.count,1);assert.equal(report.recovery.hp,100,'recovery must not generate a false impact');
  await page.keyboard.press('Escape');await page.evaluate(()=>window.__game.step(1/60));assert.ok(await page.evaluate(()=>window.__game.paused));await page.locator('.start-race').click();assert.ok(!await page.evaluate(()=>window.__game.paused));
  report.railImpact=await page.evaluate(()=>{
    const g=window.__game,p=g.player;let sounds=0;const crash=g.audio.crash;g.audio.crash=(...args)=>{sounds++;crash(...args);};p.reset(900,0);const f=g.track.frame(900),nx=-f.dz,nz=f.dx,yaw=Math.atan2(nx,nz);
    p.phys.body.setRotation({x:0,y:Math.sin(yaw/2),z:0,w:Math.cos(yaw/2)},true);g.drive({});for(let i=0;i<30;i++)g.step(1/60);
    p.phys.body.setLinvel({x:nx*14,y:0,z:nz*14},true);let rail=false,maxLateral=0;
    for(let i=0;i<180;i++){g.step(1/60);maxLateral=Math.max(maxLateral,Math.abs(p.lateral));g.physics.world.contactPairsWith(p.phys.collider,c=>{if(c.parent()?.userData?.type==='circuit-steel')rail=true;});}
    const result={hp:p.phys.hp,sounds,rail,maxLateral};g.audio.crash=crash;g.resetRace();g.drive(null);return result;
  });assert.ok(report.railImpact.rail&&report.railImpact.sounds>0&&report.railImpact.hp<100,'rail must physically collide and trigger impact sound');
  await page.keyboard.press('KeyV');await page.evaluate(()=>window.__game.pauseLoop(false));await page.waitForTimeout(400);await page.evaluate(()=>window.__game.pauseLoop(true));await page.screenshot({path:'docs/qa/circuit-cockpit.png'});
  await page.evaluate(()=>{const g=window.__game;g.view('third');g.player.reset(20,-2);g.cars.filter(c=>c!==g.player).forEach((c,i)=>c.reset(45+i*13,i%2?2:-2));g.step(1/60);document.querySelector('#race-hud').hidden=true;document.querySelector('.map-return').style.visibility='hidden';g.camera.position.set(g.player.position.x-8,g.player.position.y+3.1,g.player.position.z+7);g.camera.lookAt(g.player.position.clone().add({x:1,y:.7,z:0}));g.render();});
  await page.waitForTimeout(300);await page.screenshot({path:'docs/qa/circuit-cover.png'});await page.screenshot({path:'/private/tmp/baegun-circuit-preview.jpg',type:'jpeg',quality:88});
  report.errors=errors;assert.deepEqual(errors,[]);writeFileSync('docs/qa/circuit-polish-check.json',JSON.stringify(report,null,2));console.log('PASS',JSON.stringify({performance:report.performance,rail:report.railImpact,recovery:report.recovery}));
}finally{await browser.close();}
