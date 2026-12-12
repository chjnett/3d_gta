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
import { onVehicleImpact } from '../../vehicles/vehiclePhysics.js';
import { RealWorldProvider } from './provider.js';
import { createRealScene } from './scene.js';
import { loadKoreanKit } from './koreanEnvironment.js';

export async function bootHanRiver({ params, loader, readyResolve }) {
  const started = performance.now();
  await loader.stage('land');
  const provider = await RealWorldProvider.load();
  const spawn = params.get('district')==='street' ? provider.streetSpawn() : params.get('district')==='waterfront' ? provider.waterfrontSpawn() : provider.spawn(params.get('bridge') || '한강대교');
  const renderer = await createRenderer(); document.body.appendChild(renderer.domElement);
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(65, 1, 0.12, 18000);
  camera.layers.enable(1);
  const textures = createNoiseTextures();
  const day = createDayCycle({ hour: Number(params.get('time') || 17), minutesPerDay: 24 });
  const weather = createWeather({ start: params.get('weather') || 'clear', auto: false });
  const atmosphere = createAtmosphere({ renderer, scene, textures, sunAzimuth: -1.2, haze: 35 });
  const lighting = createLighting({ scene, camera, renderer, atmosphere, splits: [20, 70, 220, 600], mapSize: 1024, margin: 300 });
  const post = createPost({ renderer, scene, camera, bloom: { strength: 0.16, threshold: 1.5 } });
  fitToWindow(renderer, camera, () => lighting.cameraChanged());
  let env = weather.apply(day.update(0)); atmosphere.apply(env); lighting.apply(env);
  const physics = await createPhysics();
  const koreanKit=await loadKoreanKit();
  const world = createRealScene({ scene, physics, provider, atmosphere, koreanKit });
  const focus = new THREE.Vector3(spawn.x, spawn.y, spawn.z); world.update(focus);
  await loader.stage('life');
  const interactions = new Interactions();
  const vehicles = createVehicleSystem({ scene, physics, atmosphere, interactions });
  const sports = await loadSportsCar('./models/sportscar.glb');
  if (!sports) throw new Error('스포츠카 모델을 불러오지 못했습니다.');
  const car = vehicles.spawnDynamic({ model: 'sports', x: spawn.x, y: spawn.y, z: spawn.z, yaw: spawn.yaw });
  const player = createPlayer({ physics, scene, spawn }); player.setActive(false);
  vehicles.enter(car);
  const game = { mode: 'car', vehicle: car, scripted: null, time: 0 };
  const rig = createCameraRig({ camera, physics }); rig.state.yaw = spawn.yaw + Math.PI;
  const input = createInput(renderer.domElement), audio = createAudio();
  addEventListener('pointerdown', () => audio.start(), { once: true });
  addEventListener('keydown', () => audio.start(), { once: true });
  onVehicleImpact((phys, hit) => {
    if (game.vehicle?.phys !== phys) return;
    audio.crash(Math.min(30, hit * 2.5), { mass: car.spec.mass, glass: phys.hp < 45 });
    rig.shake(Math.min(0.5, hit * 0.04));
  });
  const rain = createRain(); scene.add(rain.mesh);
  document.getElementById('hud-root')?.remove();
  const hud = document.createElement('div');
  hud.style.cssText = 'position:fixed;inset:0;pointer-events:none;color:#fff;font:14px system-ui;text-shadow:0 1px 3px #000;z-index:20';
  const top = document.createElement('div'); top.style.cssText = 'position:absolute;top:18px;left:22px;background:#102028c9;padding:12px 16px;border-radius:8px';
  const title = document.createElement('strong'); title.textContent = 'PROJECT HAN RIVER · ' + (spawn.road.bridgeName || spawn.road.name || '용산 골목');
  top.append(title, document.createElement('br'));
  const note = document.createElement('small'); note.textContent = '실제 OSM 지도 · Phase 1 / 지형·교량 높이는 근사'; top.append(note);
  const controls = document.createElement('div'); controls.textContent = 'WASD 주행 · Space 브레이크 · V 시점 · E 타기/내리기 · R 복귀 · T 시간 · Y 날씨'; controls.style.marginTop = '6px'; top.append(controls);
  const nav = document.createElement('div'); nav.style.cssText = 'margin-top:6px;pointer-events:auto;display:flex;gap:12px';
  const street=document.createElement('a');street.textContent='한국형 골목';street.href='?world=han&district=street';street.style.color='#f6d69a';nav.append(street);
  const waterfront=document.createElement('a');waterfront.textContent='한강 수변';waterfront.href='?world=han&district=waterfront';waterfront.style.color='#f6d69a';nav.append(waterfront);
  for (const [name, count] of Object.entries(provider.data.report.bridges)) {
    if (!count) continue;
    const link = document.createElement('a'); link.textContent = name; link.style.color = '#c5dfb8';
    link.href = `?world=han&bridge=${encodeURIComponent(name)}`; nav.append(link);
  }
  const original = document.createElement('a'); original.textContent = '기존 도시'; original.href = '?'; original.style.color = '#c5dfb8'; nav.append(original); top.append(nav); hud.append(top);
  const speed = document.createElement('div'); speed.style.cssText = 'position:absolute;right:28px;bottom:36px;font-size:34px;font-weight:700'; hud.append(speed);
  const attribution = document.createElement('a'); attribution.textContent = '© OpenStreetMap contributors · ODbL'; attribution.href = 'https://www.openstreetmap.org/copyright';
  attribution.style.cssText = 'position:absolute;left:18px;bottom:10px;color:white;pointer-events:auto'; hud.append(attribution);
  const map = document.createElement('canvas'); map.width = 240; map.height = 180;
  map.style.cssText = 'position:absolute;inset:auto;left:18px;bottom:36px;width:240px;height:180px;opacity:1;border:1px solid #8ca4a7;border-radius:8px'; hud.append(map); document.body.append(hud);
  const ctx = map.getContext('2d');
  function minimap() {
    ctx.fillStyle = '#727d6c'; ctx.fillRect(0, 0, 240, 180);
    const s = 0.07, X = x => 120 + (x - focus.x) * s, Z = z => 90 + (z - focus.z) * s;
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
    ctx.fillStyle = '#e74931'; ctx.beginPath(); ctx.arc(120, 90, 4, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'white'; ctx.fillText('N ↑', 216, 15);
  }
  function reset() {
    if (game.mode === 'foot') { game.mode = 'car'; game.vehicle = car; player.setActive(false); vehicles.enter(car); }
    car.phys.body.setTranslation({ x: spawn.x, y: spawn.y + 0.3, z: spawn.z }, true);
    car.phys.body.setRotation({ x: 0, y: Math.sin(spawn.yaw / 2), z: 0, w: Math.cos(spawn.yaw / 2) }, true);
    car.phys.body.setLinvel({ x: 0, y: 0, z: 0 }, true); car.phys.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
  }
  physics.onBeforeStep(dt => { player.step(dt); vehicles.step(dt); });
  let miniTime = 0, environmentDirty = true;
  function step(dt) {
    game.time += dt; rig.input(input, dt);
    if (input.pressed('KeyR')) reset();
    if (input.pressed('KeyT')) { day.hour = (day.hour + 3) % 24; environmentDirty = true; }
    if (input.pressed('KeyY')) { weather.set(weather.name === 'rain' ? 'clear' : 'rain', true); environmentDirty = true; }
    if (input.pressed('KeyH')) audio.horn();
    if (input.pressed('KeyE')) {
      if (game.mode === 'car') {
        vehicles.exit(car); game.mode = 'foot'; game.vehicle = null;
        const at = car.position.clone().add(new THREE.Vector3(2.4 * Math.cos(car.yaw), 0.5, -2.4 * Math.sin(car.yaw))); player.setActive(true, at);
      } else if (player.position.distanceTo(car.position) < 5) { vehicles.enter(car); player.setActive(false); game.mode = 'car'; game.vehicle = car; }
    }
    if (game.mode === 'car') Object.assign(car.phys.input, game.scripted || { throttle: input.held('KeyW') ? 1 : 0, brake: input.held('KeyS') ? 1 : 0, steer: input.axis('KeyD', 'KeyA'), handbrake: input.held('Space') ? 1 : 0 });
    else player.input(input, rig.yaw);
    focus.copy(game.mode === 'car' ? car.position : player.position); world.update(focus);
    physics.step(dt); vehicles.update(focus); player.update(dt);
    const driving = game.mode === 'car';
    if (car.position.y < -12 || player.position.y < -12) reset();
    car.brake.value = car.phys.input.brake && car.speed > 0.5 ? 1 : 0;
    rig.update(dt, driving ? { position: car.position, quaternion: car.quaternion, yaw: car.yaw, inCar: true, speed: car.speed,
      eye: car.visual.eye, vel: car.phys.body.linvel(), steer: car.phys.steer, ignore: [car.phys.body.handle] }
      : { position: player.position, yaw: player.state.yaw, inCar: false, speed: player.state.speed, ignore: [player.body.handle] });
    const human = player.human;
    if (driving) { human.mesh.visible = rig.state.mode !== 'first'; human.mesh.position.set(car.visual.eye.x, car.visual.eye.y - 1.2, car.visual.eye.z - 0.08).applyQuaternion(car.quaternion).add(car.position); human.mesh.quaternion.copy(car.quaternion); human.animate(dt, { sit: 1 }); }
    glassInside.value = driving && rig.state.mode === 'first' ? 1 : 0;
    env = weather.apply(day.update(dt)); atmosphere.apply(env); lighting.apply(env); atmosphere.update(dt, env, environmentDirty); environmentDirty = false;
    world.tick(dt); rain.amount.value = weather.current.rain; rain.update();
    audio.update(dt, { speed: car.speed, inCar: driving, throttle: car.phys.input.throttle, rain: weather.current.rain, inCity: 0.5 });
    miniTime += dt; if (miniTime > 0.2) { minimap(); miniTime = 0; }
    speed.textContent = `${Math.round(Math.abs(driving ? car.speed : player.state.speed) * 3.6)} km/h`;
    input.endFrame();
  }
  let last = performance.now();
  const frame = dt => { step(dt); lighting.beforeRender(); post.render(); };
  const loop = () => { const now = performance.now(); frame(Math.min(0.05, (now - last) / 1000)); last = now; };
  window.__game = { scene, camera, renderer, physics, vehicles, player, game, provider, spawn, rig, world,
    drive: value => { game.scripted = value ? { throttle: 0, brake: 0, steer: 0, handbrake: 0, ...value } : null; },
    pauseLoop: on => { renderer.setAnimationLoop(on ? null : loop); last = performance.now(); }, frame,
    view: mode => { rig.state.mode = mode; }, reset };
  await loader.stage('shaders');
  step(1 / 60); await renderer.compileAsync(scene, camera);
  renderer.domElement.classList.add('shown');
  renderer.setAnimationLoop(loop); loader.reveal();
  readyResolve({ ms: Math.round(performance.now() - started), world: 'han', report: provider.data.report });
}
