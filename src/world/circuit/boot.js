import * as THREE from 'three/webgpu';
import {createRenderer,createPost,fitToWindow} from '../../lib/renderer.js';
import {createLoader} from '../../lib/loader.js';
import {createPhysics} from '../../physics/physics.js';
import {createInput} from '../../core/input.js';
import {createCameraRig} from '../../game/camera.js';
import {createAudio} from '../../audio/audio.js';
import {createCircuitTrack} from './track.js';
import {createCircuitScene} from './scene.js';
import {loadRaceCars} from './car.js';
import {createRaceSession,raceControl,findClearRacePose} from './raceLogic.js';
import {createRaceHud} from './hud.js';
import {ao} from 'three/addons/tsl/display/GTAONode.js';
import {denoise} from 'three/addons/tsl/display/DenoiseNode.js';
import {vec4} from 'three/tsl';
import {vehicleById,readSettings} from '../garage/catalog.js';

export async function bootCircuit({params}){
  const began=performance.now(),loader=createLoader({stages:{light:['자연광과 반사 환경',400],land:['서킷과 피트 구성',1200],life:['GT 차량과 레이스 준비',700],shaders:['광원과 재질 준비',2500]},done:'BAEGUN CIRCUIT'});
  let readyResolve,readyReject;const ready=new Promise((resolve,reject)=>{readyResolve=resolve;readyReject=reject;});window.__worldTaste={ready,cameras:[]};
  try{
    document.getElementById('hud-root')?.remove();document.title='백운 서킷 · GT SPRINT';
    await loader.stage('light');const renderer=await createRenderer({exposure:.88});document.body.append(renderer.domElement);
    const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(58,1,.12,3200);fitToWindow(renderer,camera);
    const track=createCircuitTrack(),physics=await createPhysics();
    await loader.stage('land');const environment=await createCircuitScene({scene,physics,track,renderer,skipKit:params.get('kit')==='0'});
    await loader.stage('life');const spawn=await loadRaceCars();
    const owned=vehicleById(params.get('garageCar')),garageCar=owned?.kind==='car'?owned:null;
    const playerSpawn=garageCar?await loadRaceCars({url:`./models/garage/${garageCar.id}.glb`,spec:garageCar.spec}):spawn;
    const drivers=[['ai-1','J. PARK',0xe6e8df,.95],['ai-2','M. KIM',0x235c85,.92],['ai-3','S. LEE',0xe5ad2a,.89],['ai-4','Y. CHOI',0x446048,.87],['ai-5','A. HAN',0x55535f,.85],['player','PLAYER',0xb91e14,1]];
    const cars=drivers.map(([id,name,color,skill],i)=>{
      const chosen=id==='player'&&garageCar;
      const car=(chosen?playerSpawn:spawn)({physics,scene,color:chosen?readSettings().colors[garageCar.id]:color,track,id,name,s:track.length-18-Math.floor(i/2)*10,offset:(i%2?1:-1)*3.1});car.skill=skill;car.driverState={};car.grid={s:car.s,offset:car.offset};return car;
    }),player=cars.find(c=>c.id==='player');
    const race=createRaceSession({length:track.length,laps:3,contestants:cars.map(c=>({id:c.id,name:c.name}))});
    const input=createInput(renderer.domElement),audio=createAudio(),rig=createCameraRig({camera,physics});rig.state.yaw=player.yaw+Math.PI;rig.state.mode=params.get('view')==='first'?'first':'third';rig.state.carDist=7.2;rig.state.pitch=-.16;
    player.phys.onImpact=hit=>{audio.crash?.(Math.min(30,hit*2.5),{mass:player.phys.spec.mass,glass:player.phys.hp<45});rig.shake(Math.min(.45,hit*.035));};
    const post=createPost({renderer,scene,camera,samples:4,bloom:{strength:.10,threshold:2.2},grade:{saturation:.94,contrast:1.025,gain:[1.015,1,.985]}});
    const occlusion=ao(post.scenePass.getTextureNode('depth'),null,camera);occlusion.radius.value=1.1;occlusion.resolutionScale=.5;
    const filteredAO=denoise(occlusion.getTextureNode(),post.scenePass.getTextureNode('depth'),null,camera);filteredAO.radius.value=6;
    const baseOutput=post.pipeline.outputNode;post.pipeline.outputNode=vec4(baseOutput.rgb.mul(filteredAO.r.mul(.55).add(.45)),baseOutput.a);
    let paused=false,scripted=null,recoveryCount=0;
    const hud=createRaceHud({track,onStart:start,onPause:()=>{paused=!paused;},onReset:recover});hud.root.hidden=params.get('hud')==='0';
    function start(){
      audio.start();
      if(paused){paused=false;return;}
      if(race.phase==='finished')resetRace();
      if(race.phase==='grid')race.start();
    }
    function resetRace(){race.reset();for(const c of cars){c.reset(c.grid.s,c.grid.offset);c.driverState={};c.recoverCooldown=0;}scripted=null;paused=false;recoveryCount=0;}
    function safeRecovery(car,lane){
      const pose=findClearRacePose({track,s:car.s,preferredLane:lane,others:cars.filter(c=>c!==car).map(c=>({position:c.position,yaw:c.yaw,velocity:c.phys.body.linvel()}))});
      if(!pose)return false;
      car.reset(pose.s,pose.offset);car.driverState={};race.resync(car.id,car.s);return true;
    }
    function recover(){
      if(race.phase!=='racing')return;
      if(!safeRecovery(player,0)){hud.notice('주변 차량이 지나간 뒤 다시 복귀하세요');return;}
      recoveryCount++;hud.notice('코스로 복귀했습니다 · 현재 랩은 다시 통과해야 합니다');
    }
    addEventListener('pointerdown',()=>audio.start(),{once:true});addEventListener('keydown',()=>audio.start(),{once:true});
    physics.onBeforeStep(dt=>{
      for(const c of cars){c.sync();const near=track.nearest(c.position,c.s);c.s=near.s;c.lateral=near.lateral;}
      const samples=cars.map(c=>({id:c.id,s:c.s,lateral:c.lateral,speed:c.speed,yaw:c.yaw,position:c.position,velocity:c.phys.body.linvel()}));
      for(const c of cars){
        let controls={throttle:0,brake:0,steer:0,handbrake:1};
        if(race.phase==='racing'){
          if(c===player)controls=scripted||{throttle:input.held('KeyW')||input.held('ArrowUp')?1:0,brake:input.held('KeyS')||input.held('ArrowDown')?1:0,steer:input.axis('KeyD','KeyA')||input.axis('ArrowRight','ArrowLeft'),handbrake:input.held('Space')?1:0};
          else{
            controls=raceControl({position:c.position,yaw:c.yaw,speed:c.speed,s:c.s,track,skill:c.skill,lane:c.offset*.38,rivals:samples.filter(r=>r.id!==c.id),state:c.driverState,dt});
            const q=c.phys.body.rotation(),up=1-2*(q.x*q.x+q.z*q.z);
            c.stuck=c.speed<1&&(controls.throttle>.25||up<.4)?c.stuck+dt:0;
            c.recoverCooldown=Math.max(0,(c.recoverCooldown||0)-dt);
            if(!c.recoverCooldown&&(c.stuck>7||Math.abs(c.lateral)>22||c.position.y<track.frame(c.s).y-4)){
              safeRecovery(c,Math.sign(c.offset)*1.8);c.recoverCooldown=1;
            }
          }
        }
        Object.assign(c.phys.input,controls);c.phys.step(dt);
      }
    });
    physics.onAfterStep(dt=>{
      for(const c of cars){c.sync();const nearest=track.nearest(c.position,c.s);c.s=nearest.s;c.lateral=nearest.lateral;}
      race.update(dt,cars.map(c=>({id:c.id,s:c.s,speed:c.speed,lateral:c.lateral})));
    });
    function step(dt){
      if(input.pressed('Enter'))start();if(input.pressed('Escape'))paused=!paused;if(input.pressed('KeyR'))recover();
      rig.input(input,dt);
      if(!paused)physics.step(dt);
      const first=rig.state.mode==='first';player.cockpit(first);
      rig.update(dt,{position:player.position,quaternion:player.quaternion,yaw:player.yaw,inCar:true,speed:player.speed,vel:player.phys.body.linvel(),steer:player.phys.steer,eye:garageCar?.eye||{x:.35,y:1.05,z:-.18},roadView:true,ignore:cars.map(c=>c.phys.body.handle)});
      environment.update(player.position);
      const velocity=player.phys.body.linvel(),slip=Math.abs(velocity.x*Math.cos(player.yaw)-velocity.z*Math.sin(player.yaw));
      audio.update(paused?0:dt,{speed:player.speed,inCar:true,throttle:player.phys.input.throttle,slip,rain:0,inCity:0});
      hud.update({state:race.state,cars,player,paused});input.endFrame();
    }
    for(let i=0;i<100;i++)step(1/60);
    let last=performance.now();const frame=dt=>{step(dt);post.render();};
    const loop=()=>{const now=performance.now();frame(Math.min(.05,(now-last)/1000));last=now;};
    window.__game={world:'circuit',scene,camera,renderer,physics,track,environment,cars,player,race,rig,hud,audio,
      game:{mode:'race',vehicle:player},frame,step,start,resetRace,recover,render:()=>post.render(),
      drive:value=>{scripted=value?{throttle:0,brake:0,steer:0,handbrake:0,...value}:null;},
      pauseLoop:on=>{renderer.setAnimationLoop(on?null:loop);last=performance.now();},
      view:mode=>{rig.state.mode=mode;},get paused(){return paused;},get recoveryCount(){return recoveryCount;},
    };
    await loader.stage('shaders');await renderer.compileAsync(scene,camera);renderer.domElement.classList.add('shown');renderer.setAnimationLoop(loop);loader.reveal();
    if(params.get('autostart')==='1')start();readyResolve({world:'circuit',ms:Math.round(performance.now()-began),length:track.length,drivers:cars.length});
  }catch(error){readyReject(error);throw error;}
}
