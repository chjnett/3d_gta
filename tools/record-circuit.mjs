// Deterministic gameplay capture. The video is silent; live play has engine,
// tire and impact audio. Temporary JPEGs are deleted after encoding.
import{chromium}from'playwright';
import{mkdirSync,rmSync}from'node:fs';
import{spawnSync}from'node:child_process';
const fps=24,seconds=18,frames=`/private/tmp/baegun-record-${process.pid}`;mkdirSync(frames,{recursive:true});
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-webgpu','--ignore-gpu-blocklist','--use-angle=metal']});
try{
  const page=await browser.newPage({viewport:{width:1280,height:800}});
  await page.goto('http://127.0.0.1:5175/?world=circuit');await page.waitForFunction(()=>window.__worldTaste?.ready,null,{timeout:150000});await page.evaluate(()=>window.__worldTaste.ready);
  await page.evaluate(async()=>{const g=window.__game;g.pauseLoop(true);g.start();window.__raceControl=(await import('/world/circuit/raceLogic.js')).raceControl;
    for(let i=0;i<800;i++){const p=g.player;g.drive(window.__raceControl({position:p.position,yaw:p.yaw,speed:p.speed,s:p.s,track:g.track,skill:1,rivals:g.cars.filter(c=>c!==p).map(c=>({s:c.s,speed:c.speed,lateral:c.lateral,position:c.position,yaw:c.yaw}))}));g.step(1/60);}g.view('third');
  });
  for(let frame=0;frame<fps*seconds;frame++){
    await page.evaluate(({frame,fps})=>{const g=window.__game,p=g.player;g.drive(window.__raceControl({position:p.position,yaw:p.yaw,speed:p.speed,s:p.s,track:g.track,skill:1,rivals:g.cars.filter(c=>c!==p).map(c=>({s:c.s,speed:c.speed,lateral:c.lateral,position:c.position,yaw:c.yaw}))}));if(frame===fps*9)g.view('first');g.frame(1/fps);},{frame,fps});
    await page.screenshot({path:`${frames}/${String(frame).padStart(5,'0')}.jpg`,type:'jpeg',quality:85});
    if(frame%120===0)console.log('record',frame,'/',fps*seconds);
  }
  const result=spawnSync('ffmpeg',['-hide_banner','-loglevel','error','-y','-framerate',String(fps),'-i',frames+'/%05d.jpg','-c:v','libx264','-preset','fast','-crf','20','-pix_fmt','yuv420p','-movflags','+faststart','docs/circuit-demo.mp4'],{stdio:'inherit'});if(result.status!==0)throw new Error('Video encoder failed');
  console.log('RECORDED docs/circuit-demo.mp4 18s / 1280x800 / 24fps / silent');
}finally{await browser.close();rmSync(frames,{recursive:true,force:true});}
