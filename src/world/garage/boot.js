import * as THREE from 'three/webgpu';
import {createRenderer,createPost,fitToWindow} from '../../lib/renderer.js';
import {createLoader} from '../../lib/loader.js';
import {createPhysics} from '../../physics/physics.js';
import {createInput} from '../../core/input.js';
import {createPlayer} from '../../game/player.js';
import {createCameraRig} from '../../game/camera.js';
import {createAudio} from '../../audio/audio.js';
import {COLLECTION,readSettings,saveSettings,PARKED_ROAD_INPUT} from './catalog.js';
import {createGarageActor} from './actors.js';
import {createGarageScene} from './scene.js';
import {createGarageHud} from './hud.js';
import {ao} from 'three/addons/tsl/display/GTAONode.js';
import {denoise} from 'three/addons/tsl/display/DenoiseNode.js';
import {vec4} from 'three/tsl';
export async function bootGarage({params}){
  const loader=createLoader({stages:{light:['차고의 빛과 재질',500],land:['개인 차고와 활주로',900],life:['나의 차량 컬렉션',900],shaders:['반사와 그림자 준비',2000]},done:'PRIVATE GARAGE'});
  let resolve,reject;const ready=new Promise((a,b)=>{resolve=a;reject=b;});window.__worldTaste={ready,cameras:[]};
  try{
    document.getElementById('hud-root')?.remove();document.body.classList.add('garage-mode');document.title='나의 차고 · PRIVATE GARAGE';await loader.stage('light');
    const renderer=await createRenderer({exposure:.9});document.body.append(renderer.domElement);const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(52,1,.1,6500);fitToWindow(renderer,camera);
    const physics=await createPhysics(),settings=readSettings();await loader.stage('land');const environment=await createGarageScene({scene,physics});environment.setName(settings.name);
    await loader.stage('life');const actors=[];for(const entry of COLLECTION)actors.push(await createGarageActor({scene,physics,entry,color:settings.colors[entry.id]}));
    const player=createPlayer({physics,scene,spawn:{x:-11,y:.1,z:8,yaw:Math.PI}}),input=createInput(renderer.domElement),rig=createCameraRig({camera,physics}),audio=createAudio();
    let selected=actors.find(a=>a.id===settings.selected),active=null,mode='browse',scripted=null,throttle=0,nearby=null,lastView='third';player.setActive(false);rig.state.pitch=-.13;
    const persist=()=>{Object.assign(settings,saveSettings(settings));};
    function select(id){const next=actors.find(a=>a.id===id);if(!next)return;if(active){active.reset();active.occupied=false;active.cockpit(false);}active=null;mode='browse';player.setActive(false);selected=next;settings.selected=id;persist();hud.select(selected);}
    function board(actor=selected){if(active&&active!==actor){active.occupied=false;active.reset();active.cockpit(false);}active=actor;selected=actor;actor.occupied=true;mode='drive';player.setActive(false);settings.selected=actor.id;persist();hud.select(actor);hud.toggle(false);throttle=0;scripted=null;rig.state.yaw=actor.yaw+Math.PI;rig.state.carDist=actor.kind==='plane'?16:7.2;rig.state.armLen=rig.state.carDist;rig.state.init=false;audio.start();if(actor.kind==='plane')hud.notice('활주로 중앙에 맞춘 뒤 W로 추력을 올리고 120 km/h 이상에서 ↑로 이륙하세요');}
    function exit(){if(!active)return false;if(Math.abs(active.speed)>2||active.kind==='plane'&&!active.phys.grounded){hud.notice('안전하게 정지한 뒤 내릴 수 있습니다');return false;}
      const offset=new THREE.Vector3(active.kind==='plane'?2.5:1.6,0,0).applyQuaternion(active.quaternion).add(active.position);offset.y=.08;active.occupied=false;active.cockpit(false);active=null;mode='foot';player.setActive(true,offset);rig.state.mode='third';rig.state.init=false;camera.up.set(0,1,0);return true;
    }
    function walk(){if(active&&!exit())return;mode='foot';active=null;player.setActive(true,{x:-11,y:.1,z:8});rig.state.yaw=0;rig.state.mode='third';rig.state.init=false;camera.up.set(0,1,0);}
    function park(){for(const a of actors){a.occupied=false;a.reset();a.cockpit(false);}active=null;mode='browse';player.setActive(false);throttle=0;scripted=null;camera.up.set(0,1,0);hud.notice('컬렉션을 각자의 자리에 주차했습니다');}
    function recover(){if(!active){walk();return;}active.reset(active.kind==='plane'?{x:46,y:.1,z:100,yaw:0}:{x:-42,y:.2,z:70,yaw:0});throttle=0;scripted=null;hud.notice(active.kind==='plane'?'활주로 출발점으로 복귀했습니다':'시험 도로 입구로 복귀했습니다');}
    const hud=createGarageHud({settings,onSelect:select,onDrive:()=>board(),onWalk:walk,onPark:park,onRunway:()=>{if(selected.kind!=='plane')return;board();recover();},onDoor:()=>environment.toggle(),onName:name=>{settings.name=name;persist();environment.setName(settings.name);},onColor:color=>{settings.colors[selected.id]=color;selected.paint(color);persist();}});hud.select(selected);hud.root.hidden=params.get('hud')==='0';hud.onView=()=>{rig.state.mode=rig.state.mode==='third'?'first':'third';};
    for(const a of actors)if(a.kind!=='plane')a.phys.onImpact=hit=>{if(active===a){audio.crash?.(Math.min(30,hit*2.5),{mass:a.spec.mass,glass:a.phys.hp<45});rig.shake(Math.min(.4,hit*.03));}};
    const post=createPost({renderer,scene,camera,samples:4,bloom:{strength:.13,threshold:2},grade:{saturation:.94,contrast:1.025,gain:[1.015,1,.985]}});
    const depth=post.scenePass.getTextureNode('depth'),occ=ao(depth,null,camera);occ.radius.value=.75;occ.resolutionScale=.5;const filtered=denoise(occ.getTextureNode(),depth,null,camera);filtered.radius.value=4;const base=post.pipeline.outputNode;post.pipeline.outputNode=vec4(base.rgb.mul(filtered.r.mul(.4).add(.6)),base.a);
    physics.onBeforeStep(dt=>{
      player.step(dt);
      for(const a of actors){
        if(a.kind==='plane')Object.assign(a.phys.input,a===active?(scripted||{throttle,pitch:input.axis('ArrowDown','ArrowUp'),roll:input.axis('ArrowLeft','ArrowRight'),yaw:input.axis('KeyD','KeyA'),brake:input.held('Space')}):{throttle:0,pitch:0,roll:0,yaw:0,brake:1});
        else Object.assign(a.phys.input,a===active?(scripted||{throttle:input.held('KeyW')||input.held('ArrowUp')?1:0,brake:input.held('KeyS')||input.held('ArrowDown')?1:0,steer:input.axis('KeyD','KeyA')||input.axis('ArrowRight','ArrowLeft'),handbrake:input.held('Space')?1:0}):PARKED_ROAD_INPUT);
        a.phys.step(dt);
      }
    });physics.onAfterStep(dt=>{for(const a of actors)a.sync(dt);player.update(dt);});
    function step(dt){
      input.enabled=!hud.editing;
      if(input.pressed('KeyG'))hud.toggle();if(input.pressed('KeyO'))environment.toggle();if(input.pressed('KeyR'))recover();
      nearby=null;if(mode==='foot'){let best=5;for(const a of actors){const d=player.position.distanceTo(a.position);if(d<best){best=d;nearby=a;}}}
      if(input.pressed('KeyE')){if(active)exit();else if(nearby)board(nearby);}
      if(active?.kind==='plane')throttle=THREE.MathUtils.clamp(throttle+input.axis('KeyS','KeyW')*dt*.28,0,1);
      if(mode!=='browse')rig.input(input,dt);if(rig.state.mode!==lastView){rig.state.armLen=rig.state.carDist;rig.state.init=false;lastView=rig.state.mode;}if(mode==='foot')player.input(input,rig.moveYaw);
      environment.update(dt,active?.position||selected.position,[...actors,...(mode==='foot'?[player]:[])]);physics.step(dt);
      if(mode==='browse'){
        camera.up.set(0,1,0);const p=selected.position,plane=selected.kind==='plane';camera.position.lerp(new THREE.Vector3(p.x+(plane?8:4.7),p.y+(plane?4:2.1),p.z+(plane?10:5.8)),1-Math.exp(-dt*5));camera.lookAt(p.x,p.y+(plane?1.7:.65),p.z);camera.fov=49;camera.updateProjectionMatrix();
      }else if(active?.kind==='plane'&&rig.state.mode==='first'){
        camera.fov=68;camera.updateProjectionMatrix();const eye=new THREE.Vector3(active.eye.x,active.eye.y,active.eye.z).applyQuaternion(active.quaternion).add(active.position);camera.position.copy(eye);camera.up.set(0,1,0).applyQuaternion(active.quaternion);camera.lookAt(new THREE.Vector3(0,-.65,20).applyQuaternion(active.quaternion).add(eye));
      }else{camera.up.set(0,1,0);const a=active;rig.update(dt,{position:a?.position||player.position,quaternion:a?.quaternion,yaw:a?.yaw||player.state.yaw,inCar:!!a,speed:a?.speed||player.state.speed,vel:a?.phys.body.linvel(),steer:a?.phys.steer,eye:a?.eye,roadView:a?.kind==='car',groundAt:()=>0,ignore:[...actors.map(a=>a.phys.body.handle),player.body.handle]});}
      for(const a of actors)a.cockpit(a===active&&rig.state.mode==='first');
      audio.update(dt,{speed:active?.speed||0,inCar:!!active,throttle:active?.kind==='plane'?throttle:active?.phys.input.throttle||0,slip:0,rain:0,inCity:0});hud.update({selected,active,mode,doorsOpen:environment.open,nearby});input.endFrame();
    }
    for(let i=0;i<90;i++)step(1/60);let last=performance.now();const frame=dt=>{step(dt);post.render();},loop=()=>{const now=performance.now();frame(Math.min(.05,(now-last)/1000));last=now;};
    window.__game={world:'garage',scene,camera,renderer,physics,actors,player,environment,hud,settings,rig,frame,step,select,board,exit,walk,park,recover,render:()=>post.render(),get active(){return active;},get selected(){return selected;},get mode(){return mode;},drive:value=>{scripted=value?{throttle:0,brake:0,steer:0,handbrake:0,pitch:0,roll:0,yaw:0,...value}:null;},pauseLoop:on=>{renderer.setAnimationLoop(on?null:loop);last=performance.now();}};
    await loader.stage('shaders');await renderer.compileAsync(scene,camera);renderer.domElement.classList.add('shown');renderer.setAnimationLoop(loop);loader.reveal();resolve({world:'garage',vehicles:actors.length});
  }catch(error){reject(error);throw error;}
}
