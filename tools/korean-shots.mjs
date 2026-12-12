import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-webgpu','--ignore-gpu-blocklist','--use-angle=metal']});
mkdirSync('docs/qa',{recursive:true});
try {
 const page=await browser.newPage({viewport:{width:1280,height:720}});const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto('http://localhost:5174/?world=han');
 await page.waitForFunction(()=>window.__worldTaste?.ready,null,{timeout:150000});await page.evaluate(()=>window.__worldTaste.ready);
 await page.waitForTimeout(1500);
 const info=await page.evaluate(async()=>{
  const g=window.__game;g.pauseLoop(true);
  const kiosk=g.scene.getObjectByName('kr-kiosk');
  if(!kiosk)throw new Error('Park kiosk was not instantiated');
  // Inspect the actual placed park mesh with a close camera, not a separate showcase model.
  const matrix=kiosk.instanceMatrix.array, x=matrix[12],y=matrix[13],z=matrix[14];
  g.camera.position.set(x+10,y+7,z+14);g.camera.lookAt(x+3,y+1,z);
  g.camera.updateMatrixWorld();await g.renderer.renderAsync(g.scene,g.camera);
  return {kiosk:[x,y,z],korean:g.world.koreanStats};
 });
 await page.screenshot({path:'docs/qa/korean-park.png'});
 writeFileSync('docs/qa/korean-kit.json',JSON.stringify({...info,errors},null,2));console.log(JSON.stringify(info,null,2));
 if(errors.length)throw new Error(errors.join('\n'));
}finally{await browser.close();}
