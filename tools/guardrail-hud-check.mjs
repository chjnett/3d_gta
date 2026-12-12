import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync} from 'node:fs';
const base=process.argv[2]||'http://127.0.0.1:5175';
mkdirSync('docs/qa',{recursive:true});
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-webgpu','--ignore-gpu-blocklist','--use-angle=metal']});
try{
  const page=await browser.newPage({viewport:{width:1440,height:900}}),errors=[],report={};
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(base+'/?world=han&bridge=한강대교&traffic=0');
  await page.waitForFunction(()=>window.__worldTaste?.ready,null,{timeout:150000});await page.evaluate(()=>window.__worldTaste.ready);
  await page.waitForFunction(()=>Number(getComputedStyle(document.querySelector('body>canvas.shown')).opacity)>.99);
  await page.evaluate(()=>{window.__game.pauseLoop(true);});
  await page.screenshot({path:'docs/qa/hud-hangang-1440.png'});
  await page.keyboard.press('F1');await page.evaluate(()=>window.__game.step(1/60));
  await page.locator('.driving-help').waitFor({state:'visible'});
  await page.keyboard.press('Escape');await page.locator('.driving-help').waitFor({state:'hidden'});
  report.layouts=[];
  for(const [width,height] of [[1440,900],[1024,768],[390,844],[320,720]]){
    await page.setViewportSize({width,height});
    const layout=await page.evaluate(()=>{
      const selectors=['.road-location','.road-minimap','.road-speed','.combat-status','.map-return','.help-toggle'];
      const rects=selectors.map(selector=>{const r=document.querySelector(selector).getBoundingClientRect();return {selector,x:r.x,y:r.y,right:r.right,bottom:r.bottom};});
      return {width:innerWidth,height:innerHeight,rects};
    });
    for(const r of layout.rects)assert.ok(r.x>=0&&r.y>=0&&r.right<=width+1&&r.bottom<=height+1,JSON.stringify(r));
    for(let a=0;a<layout.rects.length;a++)for(let b=a+1;b<layout.rects.length;b++){
      const x=layout.rects[a],y=layout.rects[b];
      assert.ok(Math.min(x.right,y.right)-Math.max(x.x,y.x)<=0||Math.min(x.bottom,y.bottom)-Math.max(x.y,y.y)<=0,`HUD overlap: ${x.selector} / ${y.selector} at ${width}`);
    }
    report.layouts.push(layout);
    if(width===390){
      await page.evaluate(()=>window.__game.pauseLoop(false));await page.waitForTimeout(500);
      await page.evaluate(()=>window.__game.pauseLoop(true));await page.screenshot({path:'docs/qa/hud-hangang-390.png'});
    }
  }
  await page.setViewportSize({width:1440,height:900});
  report.impacts=[];
  // Use uninterrupted spans, not merge openings (Gangbyeon's s=1656 is a merge).
  for(const [id,s] of [[65370729,180],[474954574,1400],[46676451,3800]])for(const side of [-1,1]){
    const result=await page.evaluate(({id,s,side})=>{
      const g=window.__game,v=g.game.vehicle,r=g.network.roads.get(id),p=g.network.pose(r,s,{offset:0});
      g.world.update(p);const nx=-p.dz*side,nz=p.dx*side,yaw=Math.atan2(nx,nz);
      g.drive({});v.phys.repair();v.phys.body.setTranslation({x:p.x,y:p.y+.35,z:p.z},true);
      v.phys.body.setRotation({x:0,y:Math.sin(yaw/2),z:0,w:Math.cos(yaw/2)},true);
      v.phys.body.setLinvel({x:0,y:0,z:0},true);v.phys.body.setAngvel({x:0,y:0,z:0},true);
      for(let i=0;i<60;i++)g.step(1/60);
      v.phys.body.setLinvel({x:nx*8,y:0,z:nz*8},true);
      let maxLateral=0,minHeight=Infinity,railContact=false;
      for(let i=0;i<180;i++){
        g.step(1/60);maxLateral=Math.max(maxLateral,(v.position.x-p.x)*nx+(v.position.z-p.z)*nz);minHeight=Math.min(minHeight,v.position.y);
        g.physics.world.contactPairsWith(v.phys.collider,c=>{if(c.parent()?.userData?.type==='rail')railContact=true;});
      }
      return {id,name:r.name,bridge:r.bridge,side,width:r.width,maxLateral,minHeight,surface:p.y,hp:v.phys.hp,railContact};
    },{id,s,side});report.impacts.push(result);console.log('impact',JSON.stringify(result));
    assert.ok(result.railContact,`${result.name}: no physical rail contact`);
    assert.ok(result.maxLateral<result.width/2+.5,`${result.name}: escaped the road`);
    assert.ok(result.minHeight>result.surface-.4,`${result.name}: fell off the road`);
  }
  // A clean highway view also confirms the new rail is rendered, not just collidable.
  await page.evaluate(()=>{
    const g=window.__game,v=g.game.vehicle,r=g.network.roads.get(474954574),p=g.network.pose(r,1400);
    g.world.update(p);v.phys.repair();v.phys.body.setTranslation({x:p.x,y:p.y+.35,z:p.z},true);
    v.phys.body.setRotation({x:0,y:Math.sin(p.yaw/2),z:0,w:Math.cos(p.yaw/2)},true);v.phys.body.setLinvel({x:0,y:0,z:0},true);v.phys.body.setAngvel({x:0,y:0,z:0},true);
    g.rig.state.yaw=p.yaw+Math.PI;g.rig.state.pitch=-.035;g.drive({handbrake:1});g.pauseLoop(false);
  });
  await page.waitForTimeout(1000);await page.screenshot({path:'docs/qa/guardrail-highway.png'});
  await page.evaluate(()=>window.__game.pauseLoop(true));
  await page.locator('.help-toggle').click();await page.locator('.pursuit-start').click();await page.evaluate(()=>window.__game.step(1/60));
  assert.equal(await page.locator('.wanted-stars').textContent(),'★★★');await page.locator('.driving-help').waitFor({state:'hidden'});
  await page.keyboard.press('KeyE');await page.evaluate(()=>{const g=window.__game;g.step(1/60);g.combat.aim(true);for(let i=0;i<10;i++)g.step(1/60);});
  assert.ok(await page.locator('.ammo-readout').isVisible());assert.ok(await page.locator('.combat-crosshair').isVisible());
  assert.ok(!await page.locator('.road-speed').isVisible());
  assert.deepEqual(errors,[]);report.errors=errors;report.helpAndCombat=true;
  writeFileSync('docs/qa/guardrail-hud-check.json',JSON.stringify(report,null,2));
  console.log('PASS six sports-car rail impacts, responsive HUD, help, pursuit and on-foot aim');
}finally{await browser.close();}
