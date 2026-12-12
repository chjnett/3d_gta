import {chromium}from'playwright';
import assert from'node:assert/strict';
import{mkdirSync,writeFileSync}from'node:fs';
const base=process.argv[2]||'http://127.0.0.1:5175';mkdirSync('docs/qa',{recursive:true});
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-webgpu','--ignore-gpu-blocklist','--use-angle=metal']});
try{
  const page=await browser.newPage({viewport:{width:1440,height:900}}),errors=[],report={};
  page.on('pageerror',e=>{errors.push(e.message);console.log('ERROR',e.message);});
  page.on('console',msg=>{if(msg.type()==='error')console.log('CONSOLE',msg.text().slice(0,250));});
  await page.goto(base+'/?world=circuit');
  await page.waitForFunction(()=>window.__worldTaste?.ready,null,{timeout:180000});report.load=await page.evaluate(()=>window.__worldTaste.ready);
  await page.waitForFunction(()=>Number(getComputedStyle(document.querySelector('body>canvas.shown')).opacity)>.99);
  await page.evaluate(async()=>{const g=window.__game;g.pauseLoop(true);window.__raceControl=(await import('/world/circuit/raceLogic.js')).raceControl;});
  report.initial=await page.evaluate(()=>{const g=window.__game;let invalid=0;g.scene.traverse(o=>{if(!o.position.toArray().every(Number.isFinite))invalid++;});return {invalidTransforms:invalid,kits:g.scene.children.filter(o=>['pit_building','grandstand','timing_gantry'].includes(o.name)).length,cars:g.cars.length,track:g.track.length,phase:g.race.phase,shadow:g.environment.sun.shadow.mapSize.x,trees:g.environment.trees,environment:!!g.scene.environment,carTriangles:g.scene.getObjectByName('race-car-player').children.filter(o=>o.isMesh).reduce((s,o)=>s+(o.geometry.index?.count||o.geometry.attributes.position.count)/3,0),textures:Object.fromEntries(['asphalt','grass','gravel','concrete'].map(n=>[n,g.environment.materials[n].map.image.width]))};});
  assert.equal(report.initial.cars,6);assert.ok(report.initial.environment&&report.initial.trees>1000);assert.equal(report.initial.phase,'grid');assert.ok(Object.values(report.initial.textures).every(n=>n===2048));
  assert.equal(report.initial.invalidTransforms,0);assert.equal(report.initial.kits,12);
  await page.screenshot({path:'docs/qa/circuit-grid.png'});
  await page.locator('.start-race').click();await page.evaluate(()=>{const g=window.__game;for(let i=0;i<185;i++)g.step(1/60);});
  await page.keyboard.down('KeyW');report.keyboard=await page.evaluate(()=>{const g=window.__game,p=g.player.position.clone();for(let i=0;i<120;i++)g.step(1/60);return {moved:g.player.position.distanceTo(p),speed:g.player.speed,phase:g.race.phase};});await page.keyboard.up('KeyW');
  assert.ok(report.keyboard.moved>5&&report.keyboard.speed>5&&report.keyboard.phase==='racing');
  await page.keyboard.press('KeyV');await page.evaluate(()=>{const g=window.__game;g.frame(1/60);});
  assert.equal(await page.evaluate(()=>window.__game.rig.state.mode),'first');
  await page.evaluate(()=>{const g=window.__game;g.pauseLoop(false);});await page.waitForTimeout(500);await page.evaluate(()=>window.__game.pauseLoop(true));await page.screenshot({path:'docs/qa/circuit-cockpit.png'});
  await page.evaluate(()=>{const g=window.__game;g.resetRace();g.view('third');g.start();});
  report.race=[];
  for(let batch=0;batch<65;batch++){
    const state=await page.evaluate(()=>{
      const g=window.__game;let maxLateral=0;
      for(let i=0;i<600;i++){
        const p=g.player;g.drive(window.__raceControl({position:p.position,yaw:p.yaw,speed:p.speed,s:p.s,track:g.track,skill:1,lane:0,rivals:g.cars.filter(c=>c!==p).map(c=>({s:c.s,speed:c.speed,lateral:c.lateral,position:c.position,yaw:c.yaw}))}));
        g.step(1/60);maxLateral=Math.max(maxLateral,...g.cars.map(c=>Math.abs(c.lateral)));
        // The automated driver uses the same recovery offered to the human
        // after a race collision; recovering still invalidates its current lap.
        p.qaStuck=p.speed<.7?(p.qaStuck||0)+1/60:0;
        if(g.race.phase==='racing'&&p.qaStuck>6){g.recover();p.qaStuck=0;}
        if(g.race.phase==='finished')break;
      }
      return {phase:g.race.phase,elapsed:g.race.elapsed,cars:g.cars.map(c=>({id:c.id,s:c.s,speed:c.speed,hp:c.phys.hp,y:c.position.y,lateral:c.lateral})),standings:g.race.standings.map(s=>({...s})),maxLateral,recoveries:g.recoveryCount};
    });report.race.push(state);console.log('race',batch,JSON.stringify({time:state.elapsed,lap:state.standings.find(s=>s.id==='player').lap,phase:state.phase,maxLateral:state.maxLateral}));
    writeFileSync('docs/qa/circuit-check.json',JSON.stringify(report,null,2));
    assert.ok(state.cars.every(c=>Number.isFinite(c.y)&&c.y>5),'car left the world');
    if(batch===3){await page.evaluate(()=>{const g=window.__game;g.frame(1/60);g.render();});await page.screenshot({path:'docs/qa/circuit-racing.png'});}
    if(state.phase==='finished')break;
  }
  const end=report.race.at(-1),mine=end.standings.find(s=>s.id==='player');
  assert.equal(end.phase,'finished','A physical three-lap race must finish');assert.equal(mine.completedLaps,3);assert.ok(mine.bestLap>30&&mine.totalTime>90);assert.ok(end.recoveries<=3,'Automated driver needed too many collision recoveries');
  assert.ok(end.standings.filter(s=>s.id!=='player'&&s.completedLaps>=1).length>=4,'AI rivals must progress through real laps');
  await page.evaluate(()=>{const g=window.__game;g.drive(null);g.frame(1/60);});await page.screenshot({path:'docs/qa/circuit-results.png'});
  // A real game render, with HUD hidden, is the menu preview and README cover.
  await page.evaluate(()=>{const g=window.__game;g.resetRace();g.player.reset(20,-2);g.cars.filter(c=>c!==g.player).forEach((c,i)=>c.reset(45+i*13,i%2?2:-2));g.step(1/60);document.querySelector('#race-hud').hidden=true;document.querySelector('.map-return').style.visibility='hidden';g.camera.position.set(g.player.position.x-8,g.player.position.y+3.1,g.player.position.z+7);g.camera.lookAt(g.player.position.clone().add({x:1,y:.7,z:0}));g.render();});
  await page.waitForTimeout(300);await page.screenshot({path:'docs/qa/circuit-cover.png'});await page.screenshot({path:'/private/tmp/baegun-circuit-preview.jpg',type:'jpeg',quality:88});
  report.errors=errors;assert.deepEqual(errors,[]);writeFileSync('docs/qa/circuit-check.json',JSON.stringify(report,null,2));console.log('PASS playable circuit, six physical cars, 3 laps, AI racing, keyboard, cockpit and results');
}finally{await browser.close();}
