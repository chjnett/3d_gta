import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync} from 'node:fs';
import {MAPS,mapHref} from '../src/ui/mapCatalog.js';
const base=process.argv[2]||'http://127.0.0.1:5175';
const menuOnly=process.argv.includes('--menu-only');
const previews=process.env.MAP_PREVIEW_OUT||'/private/tmp/seoul-map-previews';
mkdirSync(previews,{recursive:true});mkdirSync('docs/qa',{recursive:true});
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-webgpu','--ignore-gpu-blocklist','--use-angle=metal']});
try{
  const page=await browser.newPage({viewport:{width:1440,height:900}}),errors=[],requests=[],report={};
  await page.emulateMedia({reducedMotion:'reduce'});
  page.on('pageerror',e=>{errors.push(e.message);console.log('PAGE ERROR',e.message);});
  page.on('request',r=>requests.push(r.url()));
  await page.goto(base+'/');await page.locator('#map-menu').waitFor();
  assert.equal(await page.locator('.map-option').count(),MAPS.length);
  report.entry=await page.evaluate(()=>({hasGame:!!window.__game,hasReadyHook:!!window.__worldTaste,selected:document.querySelector('#map-menu').dataset.selectedMap}));
  assert.ok(!report.entry.hasGame&&!report.entry.hasReadyHook);
  assert.ok(!requests.some(url=>url.includes('/gameBoot.js')||url.endsWith('.glb')||url.includes('rapier_wasm')),'Engine/models must wait for a map choice');
  await page.keyboard.press('Tab');assert.equal(await page.locator('.menu-skip').evaluate(e=>e===document.activeElement),true);
  await page.locator('[data-map="classic"]').focus();await page.keyboard.press('End');
  assert.equal(await page.locator('#map-menu').getAttribute('data-selected-map'),'waterfront');
  await page.keyboard.press('Home');assert.equal(await page.locator('#map-menu').getAttribute('data-selected-map'),MAPS[0].id);
  report.viewports=[];
  for(const [width,height] of [[1440,900],[1024,768],[768,1024],[390,844],[320,720]]){
    await page.setViewportSize({width,height});await page.locator('[data-map="wonhyo"]').click();
    await page.waitForFunction(()=>{const i=document.querySelector('.preview-image');return i.complete&&i.naturalWidth>0;});
    const layout=await page.evaluate(()=>{
      const root=document.querySelector('#map-menu'),rows=[...document.querySelectorAll('.map-option')];
      return {width:innerWidth,overflow:root.scrollWidth-root.clientWidth,rows:rows.length,minTarget:Math.min(...rows.map(e=>e.getBoundingClientRect().height)),image:document.querySelector('.preview-image').naturalWidth};
    });report.viewports.push(layout);
    assert.ok(layout.overflow<=1&&layout.minTarget>=44&&layout.image>0);
    await page.locator('#map-menu').evaluate(e=>{e.scrollTop=0;});
    await page.screenshot({path:`docs/qa/map-menu-${width}.png`,fullPage:false});
  }
  await page.setViewportSize({width:1440,height:900});report.destinations=[];
  for(const map of MAPS){
    await page.locator(`[data-map="${map.id}"]`).click();
    assert.equal(await page.locator('.map-option[aria-pressed="true"]').count(),1);
    if(menuOnly){
      await page.waitForFunction(()=>{const i=document.querySelector('.preview-image');return i.complete&&i.naturalWidth>0;});
      assert.equal(await page.locator('.map-start').getAttribute('href'),mapHref(map));
      report.destinations.push({id:map.id,preview:true,href:mapHref(map),runtimeStarted:false});continue;
    }
    await page.locator('.map-start').click();
    await page.waitForFunction(()=>window.__worldTaste?.ready,null,{timeout:150000});await page.evaluate(()=>window.__worldTaste.ready);
    await page.waitForFunction(()=>[...document.querySelectorAll('body>canvas.shown')].some(canvas=>Number(getComputedStyle(canvas).opacity)>.99),null,{timeout:30000});
    const state=await page.evaluate(()=>{
      const g=window.__game;g.pauseLoop(true);g.drive({handbrake:1});
      const v=g.game.vehicle;g.view('third');g.rig.state.carDist=12;g.rig.state.pitch=-.26;g.rig.state.yaw=v.yaw+Math.PI-.5;
      for(let i=0;i<30;i++)g.frame(1/60);
      return {world:g.world==='circuit'?'circuit':g.provider?'han':'classic',road:g.spawn?.road.name,bridge:g.spawn?.road.bridgeName,position:v.position.toArray(),hasCombat:!!g.combat,hasVehicle:!!v};
    });
    assert.equal(state.world,map.world);if(map.bridge)assert.equal(state.bridge,map.bridge);
    assert.ok(state.hasVehicle&&(map.world==='circuit'||state.hasCombat)&&state.position.every(Number.isFinite));
    const hidden=await page.addStyleTag({content:'#hud-root,.map-return,#wt-loader,body>div[style*="position: fixed"],body>div[style*="position:fixed"]{visibility:hidden!important}'});
    // Real-mode HUD has no ID. Keep the game canvas and hide other body children for the clean preview.
    const clean=await page.addStyleTag({content:'body>div,body>a{visibility:hidden!important}'});
    await page.screenshot({path:`${previews}/${map.image}.jpg`,type:'jpeg',quality:80});
    await hidden.evaluate(e=>e.remove());await clean.evaluate(e=>e.remove());
    await page.locator('.map-return').click();await page.locator('#map-menu').waitFor();
    assert.equal(await page.locator('#map-menu').getAttribute('data-selected-map'),map.id);
    report.destinations.push({id:map.id,...state,returned:true});console.log('PASS map',map.id,state.bridge||state.road||state.world);
  }
  const blocked=await browser.newPage({viewport:{width:390,height:844}});
  await blocked.addInitScript(()=>{Object.defineProperty(window,'localStorage',{get(){throw new Error('Storage blocked');}});});
  await blocked.goto(base+'/?menu=1');await blocked.locator('[data-map="classic"]').click();
  assert.match(await blocked.locator('.map-start').getAttribute('href'),/world=classic/);await blocked.close();
  assert.deepEqual(errors,[]);report.errors=errors;
  writeFileSync(`docs/qa/map-menu-${menuOnly?'ui-':''}check.json`,JSON.stringify(report,null,2));
  console.log(menuOnly?'PASS final menu previews, destinations, keyboard, responsive layout and disabled storage':`PASS menu, all ${MAPS.length} game starts, return links, keyboard, responsive layout and disabled storage`);
}finally{await browser.close();}
