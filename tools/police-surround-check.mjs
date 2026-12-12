import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync} from 'node:fs';
const base=process.argv[2]||'http://127.0.0.1:5175';
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-webgpu','--ignore-gpu-blocklist','--use-angle=metal']});
mkdirSync('docs/qa',{recursive:true});
try{
  const page=await browser.newPage({viewport:{width:1440,height:900}}),errors=[],report={};
  page.on('pageerror',e=>{errors.push(e.message);console.log('PAGE ERROR',e.message);});
  await page.goto(base+'/?world=han&bridge=원효대교&traffic=0');
  await page.waitForFunction(()=>window.__worldTaste?.ready,null,{timeout:150000});await page.evaluate(()=>window.__worldTaste.ready);
  await page.evaluate(()=>{const g=window.__game;g.pauseLoop(true);g.drive({handbrake:1});});
  await page.keyboard.press('KeyP');
  report.approach=[];
  for(let batch=0;batch<7;batch++){
    const state=await page.evaluate(()=>{
      const g=window.__game;for(let i=0;i<120;i++)g.step(1/60);
      const c=g.combat,p=g.game.vehicle?.position||g.player.position;
      return {time:g.game.time,health:c.state.health,phase:c.state.phase,stars:c.wanted.stars,cars:c.police.cars.map(a=>({role:a.role,mode:a.mode,dist:a.position.distanceTo(p),crew:a.crew,speed:a.speed,pos:a.position.toArray(),hp:a.hp})),officers:c.police.officers.map(o=>({state:o.state,hp:o.hp,clip:o.clip,los:o.los,cover:o.cover,feet:o.feet.toArray()}))};
    });report.approach.push(state);console.log('approach',batch,JSON.stringify({health:state.health,cars:state.cars.length,officers:state.officers.length,phase:state.phase}));
    if(state.phase!=='play')break;
  }
  const last=report.approach.at(-1);
  assert.equal(last.phase,'play','Player needs time to react before defeat');
  assert.ok(new Set(last.cars.map(c=>c.role)).size>=3,'Police should use several distinct containment roles');
  assert.ok(last.cars.filter(c=>c.dist<35).length>=2,'At least two police cars must physically reach the player');
  assert.ok(last.officers.length>=4,'Crews must dismount for combat');
  assert.ok(last.health<100,'Police fire must affect player health');
  await page.evaluate(()=>{const g=window.__game;g.view('third');for(let i=0;i<10;i++)g.frame(1/60);});
  await page.screenshot({path:'docs/qa/police-surround.png'});

  report.occlusion=await page.evaluate(()=>{
    const g=window.__game,p=g.game.vehicle.position,{world,RAPIER:R}=g.physics;
    const walls=[];
    // Isolate cover from enemies who have already closed inside the test enclosure.
    for(const [i,o] of g.combat.police.officers.entries()){
      if(Math.abs(o.feet.x-p.x)<7&&Math.abs(o.feet.z-p.z)<7){
        const yaw=i/6*Math.PI*2,at={x:p.x+Math.cos(yaw)*12,y:p.y+.15,z:p.z+Math.sin(yaw)*12};
        o.feet.copy(at);o.body.setTranslation({x:at.x,y:at.y+.89,z:at.z},true);o.body.setNextKinematicTranslation({x:at.x,y:at.y+.89,z:at.z});o.vel.set(0,0,0);o.wish.set(0,0,0);
      }
    }
    for(const [x,z,hx,hz] of [[6,0,.3,7],[-6,0,.3,7],[0,6,7,.3],[0,-6,7,.3]])walls.push(world.createCollider(R.ColliderDesc.cuboid(hx,2.5,hz).setTranslation(p.x+x,p.y+2,p.z+z)));
    world.propagateModifiedBodyPositionsToColliders();
    g.step(1/60);
    const before=g.combat.state.health;
    for(let i=0;i<180;i++)g.step(1/60);
    const after=g.combat.state.health;for(const wall of walls)world.removeCollider(wall,true);
    return {before,after};
  });
  assert.equal(report.occlusion.after,report.occlusion.before,'Solid cover must stop police bullets');
  await page.keyboard.press('KeyE');await page.evaluate(()=>window.__game.step(1/60));
  report.counterattack=await page.evaluate(()=>{
    const g=window.__game,c=g.combat;c.aim(true);g.view('first');g.step(1/60);
    const eye=g.camera.position.clone();
    const target=c.police.officers.find(o=>{
      if(o.state==='down')return false;
      const to=o.feet.clone();to.y+=1.2;const dir=to.clone().sub(eye),hit=g.physics.castRay(eye,dir.clone().normalize(),dir.length()+.5,[g.player.body.handle]);
      return hit&&c.police.ownerOf(hit.collider)===o;
    });
    if(!target)return {found:false};
    const before=target.hp,clip=c.state.clip;
    for(let shot=0;shot<3;shot++){
      const d=target.feet.clone().add({x:0,y:1.15,z:0}).sub(g.camera.position);
      g.rig.state.yaw=Math.atan2(-d.x,-d.z);g.rig.state.pitch=Math.atan2(d.y,Math.hypot(d.x,d.z));
      g.step(1/60);c.fire();g.step(1/60);for(let i=0;i<11;i++)g.step(1/60);
    }
    return {found:true,before,after:target.hp,state:target.state,clipBefore:clip,clipAfter:c.state.clip,phase:c.state.phase,bust:c.state.bust,viewGunVisible:g.scene.getObjectByName('player-first-person-pistol').visible};
  });
  assert.ok(report.counterattack.found&&report.counterattack.after<report.counterattack.before&&report.counterattack.clipAfter<report.counterattack.clipBefore&&report.counterattack.viewGunVisible,'Player must be able to aim and shoot police');
  assert.equal(report.counterattack.phase,'play');assert.equal(report.counterattack.bust,0);
  await page.evaluate(()=>window.__game.frame(1/60));
  await page.screenshot({path:'docs/qa/police-counterattack.png'});
  await page.keyboard.press('KeyR');
  report.reload=await page.evaluate(()=>{const g=window.__game;g.step(1/60);const started=g.combat.state.reload>0;for(let i=0;i<100;i++)g.step(1/60);return {started,clip:g.combat.state.clip,mode:g.game.mode,phase:g.combat.state.phase};});
  assert.ok(report.reload.started&&report.reload.clip===12&&report.reload.mode==='foot');
  report.respawn=await page.evaluate(()=>{const g=window.__game;g.combat.damage(1000);const ended=g.combat.state.phase;for(let i=0;i<270;i++)g.step(1/60);return {ended,phase:g.combat.state.phase,health:g.combat.state.health,stars:g.combat.wanted.stars,cars:g.combat.police.cars.length,officers:g.combat.police.officers.length};});
  assert.ok(report.respawn.ended==='wasted'&&report.respawn.phase==='play'&&report.respawn.health===100&&report.respawn.stars===0&&report.respawn.cars===0&&report.respawn.officers===0);
  await page.goto(base+'/?world=han&bridge=원효대교&traffic=0');
  await page.waitForFunction(()=>window.__worldTaste?.ready,null,{timeout:150000});await page.evaluate(()=>window.__worldTaste.ready);
  await page.evaluate(()=>{const g=window.__game;g.pauseLoop(true);g.drive({throttle:.5});for(let i=0;i<150;i++)g.step(1/60);g.drive(null);});
  await page.keyboard.press('KeyP');
  report.moving=[];
  for(let batch=0;batch<10;batch++){
    const state=await page.evaluate(()=>{
      const g=window.__game,v=g.game.vehicle,road=g.spawn.road,index=g.provider.data.roads.findIndex(r=>r.id===road.id);
      const start=performance.now();
      for(let i=0;i<120;i++){
        const n=g.network.nearest(v.position,[index]),target=g.network.pose(road,n.s+g.spawn.direction*(9+Math.max(0,v.speed)*.65),{direction:g.spawn.direction});
        const dx=target.x-v.position.x,dz=target.z-v.position.z,lat=dx*Math.cos(v.yaw)-dz*Math.sin(v.yaw),angle=Math.atan(4*v.spec.wheelZ*lat/Math.max(9,dx*dx+dz*dz)),max=v.spec.steer/(1+Math.abs(v.speed)/14),error=12-v.speed;
        g.drive({throttle:Math.max(0,Math.min(.6,error*.25)),brake:Math.max(0,Math.min(1,-error*.3)),steer:Math.max(-1,Math.min(1,angle/max))});g.step(1/60);
        if(g.combat.state.phase!=='play')break;
      }
      return {time:g.game.time,trip:g.trip,speed:v.speed,health:g.combat.state.health,phase:g.combat.state.phase,stepMs:(performance.now()-start)/120,cars:g.combat.police.cars.map(c=>({mode:c.mode,role:c.role,dist:c.position.distanceTo(v.position),y:c.position.y,crew:c.crew}))};
    });report.moving.push(state);console.log('moving',batch,JSON.stringify({trip:state.trip,health:state.health,blocks:state.cars.filter(c=>c.mode==='block').length,phase:state.phase}));
    if(state.phase!=='play')break;
  }
  assert.ok(report.moving.some(s=>s.trip>50&&s.cars.some(c=>c.dist<35)),'Police must follow a physically driven fleeing car');
  assert.ok(report.moving.some(s=>s.cars.filter(c=>c.mode==='block').length===2),'A roadblock must be dispatched automatically ahead of the fleeing car');
  assert.ok(report.moving.some(s=>s.cars.filter(c=>c.mode==='block'&&c.crew===0&&c.dist>60).length===2),'Roadblock crews must remain outside waiting for the suspect');
  await page.evaluate(()=>{const g=window.__game;g.drive(null);g.view('third');for(let i=0;i<10;i++)g.frame(1/60);});
  await page.screenshot({path:'docs/qa/police-roadblock.png'});
  assert.deepEqual(errors,[]);
  writeFileSync('docs/qa/police-surround-check.json',JSON.stringify({...report,errors},null,2));
  console.log('PASS',JSON.stringify({...report,approach:undefined,moving:undefined}));
}finally{await browser.close();}
