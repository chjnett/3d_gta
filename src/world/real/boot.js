import * as THREE from 'three/webgpu';
import { createRenderer, createPost, fitToWindow } from '../../lib/renderer.js';
import { createNoiseTextures } from '../../lib/noise-textures.js';
import { createAtmosphere } from '../../lib/atmosphere.js';
import { createLighting } from '../../lib/lighting.js';
import { createDayCycle, createWeather } from '../daycycle.js';
import { createPhysics } from '../../physics/physics.js';
import { createVehicleSystem } from '../../game/vehicles.js';
import { createPlayer } from '../../game/player.js';
import { createCameraRig } from '../../game/camera.js';
import { createInput } from '../../core/input.js';
import { Interactions } from '../../core/interactions.js';
import { loadSportsCar } from '../../vehicles/sportsCar.js';
import { glassInside } from '../../vehicles/carModel.js';
import { createAudio } from '../../audio/audio.js';
import { createRain } from '../../render/rain.js';
import { createCombat } from '../../game/combat.js';
import { RealWorldProvider } from './provider.js';
import { createRealScene } from './scene.js';
import { loadKoreanKit } from './koreanEnvironment.js';
import { buildDrivingNetwork } from './roadNetwork.js';
import { loadGlbCars } from '../../vehicles/glbCars.js';
import { createRoadTraffic } from './roadTraffic.js';
import { createPoliceNavigation } from './policeNavigation.js';
import { createRoadCombatHud } from './combatHud.js';

export async function bootHanRiver({ params, loader, readyResolve }) {
  const started = performance.now();
  await loader.stage('land');
  const provider = await RealWorldProvider.load();
  const network=buildDrivingNetwork(provider.data);
  let spawn = params.get('district')==='street' ? provider.streetSpawn() : params.get('district')==='waterfront' ? provider.waterfrontSpawn() : network.spawn(params.get('bridge') || '원효대교');
  if(!spawn.s){const near=network.nearest({x:spawn.x,z:spawn.z});spawn={...spawn,...network.pose(near.road,near.s),direction:near.road.oneway==='-1'?-1:1};spawn.y+=.3;}
  const renderer = await createRenderer(); document.body.appendChild(renderer.domElement);
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(65, 1, 0.12, 18000);
  camera.layers.enable(1);
  const textures = createNoiseTextures();
  const day = createDayCycle({ hour: Number(params.get('time') || 17), minutesPerDay: 24 });
  const weather = createWeather({ start: params.get('weather') || 'clear', auto: false });
  const atmosphere = createAtmosphere({ renderer, scene, textures, sunAzimuth: -1.2, haze: 35 });
  scene.userData.atmosphere=atmosphere;
  const lighting = createLighting({ scene, camera, renderer, atmosphere, splits: [20, 70, 220, 600], mapSize: 1024, margin: 300 });
  const post = createPost({ renderer, scene, camera, bloom: { strength: 0.16, threshold: 1.5 } });
  fitToWindow(renderer, camera, () => lighting.cameraChanged());
  let env = weather.apply(day.update(0)); atmosphere.apply(env); lighting.apply(env);
  const physics = await createPhysics();
  const koreanKit=await loadKoreanKit();
  const world = createRealScene({ scene, physics, provider, atmosphere, koreanKit, network, textures });
  const focus = new THREE.Vector3(spawn.x, spawn.y, spawn.z); world.update(focus);
  await loader.stage('life');
  const interactions = new Interactions();
  const vehicles = createVehicleSystem({ scene, physics, atmosphere, interactions });
  const sports = await loadSportsCar('./models/sportscar.glb');
  if (!sports) throw new Error('스포츠카 모델을 불러오지 못했습니다.');
  let car = vehicles.spawnDynamic({ model: 'sports', x: spawn.x, y: spawn.y, z: spawn.z, yaw: spawn.yaw });
  const player = createPlayer({ physics, scene, spawn }); player.setActive(false);
  vehicles.enter(car);
  const game = { mode: 'car', vehicle: car, scripted: null, time: 0,timeScale:1 };
  const rig = createCameraRig({ camera, physics }); rig.state.yaw = spawn.yaw + Math.PI;
  rig.state.mode=params.get('view')==='third'?'third':'first';rig.state.pitch=-.035;rig.state.fov=58;camera.fov=58;camera.updateProjectionMatrix();
  await loadGlbCars();
  const traffic=params.get('traffic')==='0'?null:createRoadTraffic({scene,physics,network,spawn,vehicles,interactions});
  const input = createInput(renderer.domElement), audio = createAudio();
  addEventListener('pointerdown', () => audio.start(), { once: true });
  addEventListener('keydown', () => audio.start(), { once: true });
  const rain = createRain(); scene.add(rain.mesh);
  document.getElementById('hud-root')?.remove();
  const hud = document.createElement('div');
  hud.style.cssText = 'position:fixed;inset:0;pointer-events:none;color:#fff;font:14px system-ui;text-shadow:0 1px 3px #000;z-index:20';
  const top = document.createElement('div'); top.style.cssText = 'position:absolute;top:20px;left:24px;background:#122126de;padding:14px 20px;border-radius:10px;max-width:650px;border-left:4px solid #c7e0ce';
  const title = document.createElement('strong'); title.style.cssText='font-size:22px;letter-spacing:.02em';title.textContent=spawn.road.bridgeName||spawn.road.name||'서울 도로';
  top.append(title, document.createElement('br'));
  const roadInfo=document.createElement('div');roadInfo.style.cssText='margin-top:5px;color:#c7d4d2;font-size:13px';top.append(roadInfo);
  const note = document.createElement('small'); note.textContent = 'OSM 도로망 · 교량·접속부 높이는 연결용 근사값';
  const controls = document.createElement('div'); controls.textContent = 'WASD 이동/주행 · E 타기/내리기 · V 시점 · 차에서 R 복귀 / 도보 R 재장전 · 우클릭 조준 · 좌클릭 발사 · P 경찰 추격 · T 시간 · Y 날씨';controls.style.marginTop='6px';
  const nav = document.createElement('div'); nav.style.cssText = 'margin-top:6px;pointer-events:auto;display:flex;gap:12px';
  const street=document.createElement('a');street.textContent='한국형 골목';street.href='?world=han&district=street';street.style.color='#f6d69a';nav.append(street);
  const waterfront=document.createElement('a');waterfront.textContent='한강 수변';waterfront.href='?world=han&district=waterfront';waterfront.style.color='#f6d69a';nav.append(waterfront);
  for (const [name, count] of Object.entries(provider.data.report.bridges)) {
    if (!count) continue;
    const link = document.createElement('a'); link.textContent = name; link.style.color = '#c5dfb8';
    link.href = `?world=han&bridge=${encodeURIComponent(name)}`; nav.append(link);
  }
  const original = document.createElement('a'); original.textContent = '기존 도시'; original.href = '?world=classic'; original.style.color = '#c5dfb8'; nav.append(original);
  const help=document.createElement('div');help.style.display='none';help.append(controls,nav,note);top.append(help);hud.append(top);
  const hint=document.createElement('div');hint.textContent='W/S 가감속  ·  A/D 조향  ·  V 시점  ·  F1 도움말';hint.style.cssText='position:absolute;bottom:12px;left:50%;transform:translateX(-50%);font-size:12px;color:#e0e6df;background:#122126a0;padding:6px 12px;border-radius:6px';hud.append(hint);
  const prompt=document.createElement('div');prompt.dataset.vehiclePrompt='';prompt.style.cssText='position:absolute;bottom:100px;left:50%;transform:translateX(-50%);padding:10px 18px;border-radius:8px;background:#122126e8;font-size:17px;display:none';hud.append(prompt);
  const speed = document.createElement('div'); speed.style.cssText = 'position:absolute;right:28px;bottom:36px;font-size:34px;font-weight:700'; hud.append(speed);
  const attribution = document.createElement('a'); attribution.textContent = '© OpenStreetMap contributors · ODbL'; attribution.href = 'https://www.openstreetmap.org/copyright';
  attribution.style.cssText = 'position:absolute;left:18px;bottom:10px;color:white;pointer-events:auto'; hud.append(attribution);
  const map = document.createElement('canvas'); map.width = 240; map.height = 180;
  map.style.cssText = 'position:absolute;inset:auto;left:18px;bottom:36px;width:240px;height:180px;opacity:1;border:1px solid #8ca4a7;border-radius:8px'; hud.append(map); document.body.append(hud);
  const combatHud=createRoadCombatHud(hud),navigation=createPoliceNavigation({network,provider});
  const combat=createCombat({scene,physics,gen:{heightAt:navigation.heightAt},camera,rig,player,input,hud:combatHud,audio,atmosphere,game,navigation,reportGunfire:true,
    onRespawn(){if(game.mode==='car')exitVehicle();player.teleport(spawn.x,spawn.y+.1,spawn.z);focus.copy(player.position);}
  });
  function startPursuit(){if(combat.state.phase==='play'&&combat.wanted.stars===0){combat.setWanted(3);combatHud.toast('경찰 출동 · E로 내려 우클릭 조준 / 좌클릭 발사');}}
  combatHud.start.addEventListener('click',startPursuit);
  const ctx = map.getContext('2d');
  function minimap() {
    ctx.fillStyle = '#727d6c'; ctx.fillRect(0, 0, 240, 180);
    const s = 0.14, X = x => 120 + (x - focus.x) * s, Z = z => 90 + (z - focus.z) * s;
    for (const w of provider.data.water) {
      ctx.beginPath();
      for (const ring of [...w.outer, ...w.inner]) { ring.forEach((p, i) => i ? ctx.lineTo(X(p[0]), Z(p[1])) : ctx.moveTo(X(p[0]), Z(p[1]))); ctx.closePath(); }
      ctx.fillStyle = '#356b85'; ctx.fill('evenodd');
    }
    ctx.strokeStyle = '#d4d5c8'; ctx.lineWidth = 1.5;
    for (const i of provider.indicesNear(focus.x, focus.z, 3).roads) {
      const r = provider.data.roads[i]; if (r.tunnel) continue;
      ctx.beginPath(); r.points.forEach((p, k) => k ? ctx.lineTo(X(p[0]), Z(p[1])) : ctx.moveTo(X(p[0]), Z(p[1]))); ctx.stroke();
    }
    const here=network.nearest({x:focus.x,y:focus.y,z:focus.z},provider.indicesNear(focus.x,focus.z,1).roads);
    ctx.strokeStyle='#66c3d3';ctx.lineWidth=4;
    if(here){ctx.beginPath();here.road.points.forEach((p,i)=>i?ctx.lineTo(X(p[0]),Z(p[1])):ctx.moveTo(X(p[0]),Z(p[1])));ctx.stroke();}
    ctx.save();ctx.translate(120,90);ctx.rotate(Math.PI-car.yaw);ctx.fillStyle='#fff';ctx.strokeStyle='#163d4d';ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(0,-8);ctx.lineTo(-5,6);ctx.lineTo(5,6);ctx.closePath();ctx.fill();ctx.stroke();ctx.restore();
    ctx.fillStyle = 'white'; ctx.fillText('N ↑', 216, 15);
    for(const b of combat.blips()){ctx.fillStyle=b.color;ctx.fillRect(X(b.x)-3,Z(b.z)-3,6,6);}
    car.visual.setNavigationMap?.(map);
  }
  function reset() {
    if (game.mode === 'foot') { game.mode = 'car'; game.vehicle = car; player.setActive(false); vehicles.enter(car); }
    car.phys.body.setTranslation({ x: spawn.x, y: spawn.y + 0.3, z: spawn.z }, true);
    car.phys.body.setRotation({ x: 0, y: Math.sin(spawn.yaw / 2), z: 0, w: Math.cos(spawn.yaw / 2) }, true);
    car.phys.body.setLinvel({ x: 0, y: 0, z: 0 }, true); car.phys.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
  }
  physics.onBeforeStep(dt => { player.step(dt); vehicles.step(dt);traffic?.step(dt,game.mode==='car'?car:{position:player.position,onFoot:true}); });
  let miniTime = 0, environmentDirty = true, trip=0,lastPosition=car.position.clone(),currentRoad=spawn.road;
  const pedals={throttle:0,brake:0,steer:0,handbrake:0};
  function clearControls(){
    game.scripted=null;
    for(const k of Object.keys(pedals))pedals[k]=0;
    Object.assign(car.phys.input,pedals);
  }
  function enterVehicle(v){
    car=v;vehicles.enter(car);player.setActive(false);game.mode='car';game.vehicle=car;
    clearControls();lastPosition.copy(car.position);miniTime=1;
    rig.state.yaw=car.yaw+Math.PI;rig.state.pitch=-.035;
    prompt.style.display='none';
  }
  function exitVehicle(){
    clearControls();vehicles.exit(car);game.mode='foot';game.vehicle=null;
    const at=car.position.clone().add(new THREE.Vector3(2.4*Math.cos(car.yaw),.5,-2.4*Math.sin(car.yaw)));
    player.setActive(true,at);player.state.yaw=car.yaw;
  }
  function step(dt) {
    dt*=game.timeScale;
    game.time += dt; rig.input(input, dt);
    if (input.pressed('KeyR')&&game.mode==='car') reset();
    if(input.pressed('KeyP'))startPursuit();
    if(input.pressed('F1'))help.style.display=help.style.display==='none'?'block':'none';
    if (input.pressed('KeyT')) { day.hour = (day.hour + 3) % 24; environmentDirty = true; }
    if (input.pressed('KeyY')) { weather.set(weather.name === 'rain' ? 'clear' : 'rain', true); environmentDirty = true; }
    if (input.pressed('KeyH')) audio.horn();
    if (input.pressed('KeyE')) {
      if (game.mode === 'car') exitVehicle();
      else { const target=interactions.update(player.position)?.action();if(target?.phys)enterVehicle(target); }
    }
    if (game.mode === 'car') {
      const desired=game.scripted||{throttle:input.held('KeyW')||input.held('ArrowUp')?1:0,brake:input.held('KeyS')||input.held('ArrowDown')?1:0,steer:input.axis('KeyD','KeyA')||input.axis('ArrowRight','ArrowLeft'),handbrake:input.held('Space')?1:0};
      for(const k of ['throttle','brake','steer'])pedals[k]+=(desired[k]-pedals[k])*(1-Math.exp(-dt*(k==='brake'?12:k==='steer'?6:4)));
      pedals.handbrake=desired.handbrake;Object.assign(car.phys.input,pedals);
    }
    else player.input(input, rig.moveYaw);
    focus.copy(game.mode === 'car' ? car.position : player.position); world.update(focus);
    combat.update(dt,focus);
    physics.step(dt); vehicles.update(focus); player.update(dt);traffic?.update({position:focus});
    const moved=car.position.distanceTo(lastPosition);if(game.mode==='car'&&moved<30)trip+=moved;lastPosition.copy(car.position);
    const driving = game.mode === 'car';
    const nearby=driving?null:interactions.update(player.position);
    prompt.textContent=nearby?.label||'';
    prompt.style.display=nearby?'block':'none';
    hint.textContent=driving?'W/S 가감속 · A/D 조향 · E 내리기 · P 경찰 추격 · F1 도움말':'WASD 이동 · 우클릭 조준 · 좌클릭 발사 · R 재장전 · E 탑승';
    if (car.position.y < -12 || player.position.y < -12) reset();
    car.brake.value = car.phys.input.brake && car.speed > 0.5 ? 1 : 0;
    rig.update(dt, driving ? { position: car.position, quaternion: car.quaternion, yaw: car.yaw, inCar: true, speed: car.speed,
      eye: car.visual.eye, vel: car.phys.body.linvel(), steer: car.phys.steer, ignore: [car.phys.body.handle],roadView:true }
      : { position: player.position, yaw: player.state.yaw, inCar: false, speed: player.state.speed, ignore: [player.body.handle] });
    const human = player.human;
    human.mesh.visible=rig.state.mode!=='first';
    if (driving) { human.mesh.visible = rig.state.mode !== 'first'; human.mesh.position.set(car.visual.eye.x, car.visual.eye.y - 1.2, car.visual.eye.z - 0.08).applyQuaternion(car.quaternion).add(car.position); human.mesh.quaternion.copy(car.quaternion); human.animate(dt, { sit: 1 }); }
    glassInside.value = driving && rig.state.mode === 'first' ? 1 : 0;
    combat.animate(dt);
    env = weather.apply(day.update(dt)); atmosphere.apply(env); lighting.apply(env); atmosphere.update(dt, env, environmentDirty); environmentDirty = false;
    world.tick(dt);world.setWet(weather.current.rain); rain.amount.value = weather.current.rain; rain.update();
    audio.update(dt, { speed: car.speed, inCar: driving, throttle: car.phys.input.throttle, rain: weather.current.rain, inCity: 0.5 });
    miniTime += dt; if (miniTime > 0.2) { minimap(); miniTime = 0;
      const here=network.nearest(focus,provider.indicesNear(focus.x,focus.z,1).roads);
      if(here)currentRoad=here.road;
      title.textContent=currentRoad.bridgeName||currentRoad.name||'서울 도로';
      const heading=['북','북동','동','남동','남','남서','서','북서'][Math.round(((Math.PI-car.yaw+Math.PI*2)%(Math.PI*2))/(Math.PI/4))%8];
      roadInfo.textContent=`${currentRoad.name||'연결 도로'} · ${heading}쪽 진행 · 주행 ${(trip/1000).toFixed(2)} km`;
    }
    speed.textContent = `${Math.round(Math.abs(driving ? car.speed : player.state.speed) * 3.6)} km/h`;
    input.endFrame();
  }
  let last = performance.now();
  const frame = dt => { step(dt); lighting.beforeRender(); post.render(); };
  const loop = () => { const now = performance.now(); frame(Math.min(0.05, (now - last) / 1000)); last = now; };
  window.__game = { scene, camera, renderer, physics, vehicles, player, game, provider, spawn, rig, world,network,traffic,combat, get trip(){return trip;},
    drive: value => { game.scripted = value ? { throttle: 0, brake: 0, steer: 0, handbrake: 0, ...value } : null; },
    pauseLoop: on => { renderer.setAnimationLoop(on ? null : loop); last = performance.now(); }, frame,step,
    view: mode => { rig.state.mode = mode; }, reset };
  await loader.stage('shaders');
  step(1 / 60); await renderer.compileAsync(scene, camera);
  renderer.domElement.classList.add('shown');
  renderer.setAnimationLoop(loop); loader.reveal();
  readyResolve({ ms: Math.round(performance.now() - started), world: 'han', report: provider.data.report });
}
