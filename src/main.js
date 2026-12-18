// Seoul: wires renderer, sky, streamed world, physics, player, cars, traffic, people, HUD and sound.
//
//   WORLD:      a sun-baked Pacific coast city: downtown glass towers, palm-lined grid streets, pastel stucco,
//               lawns and pools, a beach, a river, dry golden hills rising to pine mountains
//   TIME:       a full day (24 min), starting at golden hour, clear; weather drifts clear → overcast → rain → fog
//   HERO SHOT:  street level on a palm boulevard, low sun behind, downtown towers lit gold at the end of the street
//   DIRECTION:  Golden hour coast (world-taste #1), with a day cycle; each hour keyed to its own look
//   CAMERA:     third-person at street level; first-person on V
//   DIALS:      REALISM 6 · DENSITY 7 · LIFE 6
import * as THREE from 'three/webgpu';
import { createRenderer, createPost, fitToWindow } from './lib/renderer.js';
import { createNoiseTextures } from './lib/noise-textures.js';
import { createAtmosphere } from './lib/atmosphere.js';
import { createLighting } from './lib/lighting.js';
import { createWind } from './lib/shading.js';
import { createLoader } from './lib/loader.js';
import { g, LAYER } from './lib/globals.js';
import { createWorldGen, BLOCK, ROAD, PARK_LANE, CHUNK, signalState } from './world/gen.js';
import { WorkerPool, ChunkManager, terrainGeometry } from './world/chunks.js';
import { createDayCycle, createWeather } from './world/daycycle.js';
import { createGroundMaterial, createNodeTexture, city } from './render/ground.js';
import { createBuildingMaterial, createBuildingMesh } from './render/buildings.js';
import { createPropKit, signals } from './render/props.js';
import { createOcean } from './render/ocean.js';
import { loadHeroModel, loadPeopleModels } from './characters/human.js';
import { loadSportsCar } from './vehicles/sportsCar.js';
import { loadGlbCars } from './vehicles/glbCars.js';
import { loadTank } from './game/tank.js';
import { createLandmarks } from './render/landmarks.js';
import { createSubway, loadTrainModel } from './render/subway.js';
import { createBusStops } from './render/busStops.js';
import { createRain } from './render/rain.js';
import { createGrassField } from './render/grassField.js';
import { createPhysics } from './physics/physics.js';
import { createPlayer } from './game/player.js';
import { createCameraRig } from './game/camera.js';
import { createVehicleSystem } from './game/vehicles.js';
import { createTraffic } from './game/traffic.js';
import { createCruise } from './game/cruise.js';
import { createPeds } from './game/peds.js';
import { createCombat } from './game/combat.js';
import { createInput } from './core/input.js';
import { Interactions } from './core/interactions.js';
import { events } from './core/events.js';
import { createHUD } from './ui/hud.js';
import { createAudio } from './audio/audio.js';
import { installWorldTaste } from './world-taste-hook.js';
import { glassInside } from './vehicles/carModel.js';
import { motoModelsReady } from './vehicles/motoModel.js';

const params = new URLSearchParams(location.search);
const SEED = Number(params.get('seed') || 1);
const HUD_ON = params.get('hud') !== '0';
const START_IN_CAR = params.get('start') !== 'foot';   // ?start=foot begins on the pavement
const STAGES = {
  light: ['Finding the sun', 400],
  land: ['Laying out the city', 900],
  streets: ['Paving the streets', 1600],
  life: ['Starting the traffic', 500],
  shaders: ['Waiting for the light', 3500],
};
const loader = createLoader({ stages: STAGES, done: 'SEOUL 서울' });
let readyResolve, readyReject;
const ready = new Promise((resolve, reject) => { readyResolve = resolve; readyReject = reject; });
window.__worldTaste = { ready, cameras: [] };

async function boot() {
  const started = performance.now();
  // the Blender cars load in the background and are awaited before the first chunk brings parked cars
  const glbCars = params.has('proccars') ? Promise.resolve(0) : loadGlbCars();
  const tankModel = loadTank();
  await loader.stage('light');
  const renderer = await createRenderer();
  const canvas = renderer.domElement;
  document.body.appendChild(canvas);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 1, 0.15, 9000);
  camera.layers.enable(LAYER.NO_REFLECT);

  const textures = createNoiseTextures();
  const day = createDayCycle({ hour: params.has('time') ? Number(params.get('time')) : 17.6, minutesPerDay: Number(params.get('daylength') || 24) });
  const weather = createWeather({ start: params.get('weather') || 'clear', auto: params.get('weather') === null });
  const atmosphere = createAtmosphere({ renderer, scene, textures, sunAzimuth: -1.2, haze: 60 });
  const lighting = createLighting({ scene, camera, renderer, atmosphere, splits: [20, 70, 220, 600], mapSize: 2048, margin: 700 });
  const post = createPost({ renderer, scene, camera, grade: { saturation: 1.05, contrast: 1.06, lift: [0.004, 0.006, 0.014], gain: [1.03, 1.0, 0.96] }, bloom: { strength: 0.22, threshold: 1.2 } });
  fitToWindow(renderer, camera, () => lighting.cameraChanged());
  let p = weather.apply(day.update(0));
  atmosphere.apply(p);
  lighting.apply(p);
  const wind = createWind({ g, textures });

  await loader.stage('land');
  const gen = createWorldGen(SEED);
  const physics = await createPhysics();
  const pool = new WorkerPool(Math.min(4, Math.max(2, (navigator.hardwareConcurrency || 4) - 2)), SEED);
  await pool.ready;
  const nodeTex = createNodeTexture(gen);
  const groundMaterial = createGroundMaterial({ textures, atmosphere, nodeTex });
  const horizonMaterial = createGroundMaterial({ textures, atmosphere, nodeTex, cut: true });
  const buildingMaterial = createBuildingMaterial({ atmosphere, textures });
  const skylineMaterial = createBuildingMaterial({ atmosphere, textures, cut: true });
  const propKit = createPropKit({ atmosphere, wind, textures });
  const [mapResult, horizonResult, skylineResult] = await Promise.all([
    pool.run({ type: 'map' }),
    pool.run({ type: 'horizon', size: 15000, segments: 170, cx: 0, cz: 0 }),
    pool.run({ type: 'skyline' }),
  ]);
  const horizon = new THREE.Mesh(terrainGeometry(horizonResult), horizonMaterial);
  horizon.position.y = -0.6;
  horizon.receiveShadow = true;
  horizon.name = 'horizon';
  scene.add(horizon);
  const skyline = createBuildingMesh(skylineResult.buildings, skylineMaterial);
  if (skyline) { skyline.castShadow = false; skyline.name = 'skyline'; scene.add(skyline); }
  const ocean = createOcean({ atmosphere, textures, scene, camera, mapHeights: mapResult.heights, mirror: params.get('reflect') !== '0' });
  scene.add(ocean.mesh);
  createLandmarks({ scene, physics, gen, atmosphere });
  const subway = createSubway({ scene, physics, gen, atmosphere });
  if (!params.has('proctrain')) loadTrainModel('./models/subway_train.glb').then((geo) => geo && subway.useModel(geo));
  const busStops = createBusStops({ scene, physics, gen, atmosphere, exclude: subway ? subway.blocksStop : null });
  const rain = createRain();
  scene.add(rain.mesh);

  // ---------------------------------------------------------------- spawn: a palm street west of downtown, facing the towers
  let spawnNode = null, best = Infinity;
  for (let j = -32; j < 32; j++) for (let i = -32; i < 32; i++) {
    if (!gen.edgeX(i, j) || !gen.edgeX(i + 1, j) || j % 3 !== 0) continue;
    const d = Math.hypot(i * BLOCK - (gen.DT.x - 360), j * BLOCK - (gen.DT.z + 20));
    if (d < best) { best = d; spawnNode = [i, j]; }
  }
  if (!spawnNode) spawnNode = [0, 0];
  const spawn = { x: spawnNode[0] * BLOCK + 34, z: spawnNode[1] * BLOCK - (ROAD + 1.8), yaw: Math.PI / 2 };
  spawn.y = gen.heightAt(spawn.x, spawn.z);

  const interactions = new Interactions();
  await glbCars;
  await tankModel;
  const vehicles = createVehicleSystem({ scene, physics, atmosphere, interactions });
  const chunks = new ChunkManager({
    scene, gen, pool, physics, groundMaterial, buildingMaterial, propKit, radius: Number(params.get('radius') || 4),
    onContent: (c) => vehicles.onContent(c), onUnload: (c) => vehicles.onUnload(c), onPhysics: (c, on) => vehicles.onPhysics(c, on),
  });
  const grass = createGrassField({ gen, atmosphere, wind });
  scene.add(grass.group);

  await loader.stage('streets');
  const focus = new THREE.Vector3(spawn.x, spawn.y, spawn.z);
  const t0 = performance.now();
  while (!chunks.readyAround(2) && performance.now() - t0 < 30000) {
    chunks.update(focus);
    await new Promise((r) => setTimeout(r, 16));
  }
  for (let k = 0; k < 40; k++) grass.update(focus, 8);

  await loader.stage('life');
  await Promise.all([
    params.get('hero') !== 'classic' && loadHeroModel('./models/hero.glb'),
    // police and passers-by from tools/blender/people.py; ?people=classic keeps the built-in ones
    params.get('people') !== 'classic' && loadPeopleModels('./models/people/'),
  ]);
  const player = createPlayer({ physics, scene, spawn });
  // the hero car at the curb beside the player
  // the Blender sports car unless ?car=N picks one of the built-in models
  const sportsOk = !params.has('car') && await loadSportsCar('./models/sportscar.glb');
  const heroCar = vehicles.spawnDynamic({ model: sportsOk ? 'sports' : Number(params.get('car') ?? 1), color: Number(params.get('color') ?? (params.get('car') === '8' ? 100 : 2)), x: spawnNode[0] * BLOCK + 44, y: gen.heightAt(spawnNode[0] * BLOCK + 44, spawnNode[1] * BLOCK - PARK_LANE), z: spawnNode[1] * BLOCK - PARK_LANE, yaw: -Math.PI / 2 });
  // the muscle car from the character sheet (tools/blender/musclecar.py), parked behind it in dark cherry
  const muscleX = heroCar.position.x + 7.5;
  const muscleCar = vehicles.spawnDynamic({ model: 9, color: 11, x: muscleX, y: gen.heightAt(muscleX, heroCar.position.z), z: heroCar.position.z, yaw: -Math.PI / 2 });
  // a delivery scooter at the curb in front of it (more bikes stand in parking slots around the city)
  const heroMoto = await motoModelsReady && vehicles.spawnDynamic({ model: 'scooter', color: 3, x: heroCar.position.x - 6.5, y: gen.heightAt(heroCar.position.x - 6.5, heroCar.position.z), z: heroCar.position.z, yaw: -Math.PI / 2 });
  const traffic = createTraffic({ scene, physics, gen, atmosphere, count: Number(params.get('traffic') || 30), buses: Number(params.get('buses') ?? 6), stopExclude: subway ? subway.blocksStop : null });
  const cruise = createCruise({ traffic });
  const peds = createPeds({ scene, gen, count: Number(params.get('peds') || 28) });
  const rig = createCameraRig({ camera, physics });
  rig.state.yaw = -Math.PI / 2;
  const input = createInput(canvas);
  const hud = createHUD({ gen, mapHeights: mapResult.heights, enabled: HUD_ON });
  const audio = createAudio();

  const game = { mode: 'foot', vehicle: null, scripted: null, time: 0, timeScale: 1, freeCam: null };
  // crime, the police and the pistol; BUSTED or WASTED puts you back on foot by the spawn
  const combat = createCombat({
    scene, physics, gen, camera, rig, player, peds, input, hud, audio, atmosphere, game,
    onRespawn: () => {
      if (game.mode === 'car') exitVehicle();
      if (game.mode === 'tank') exitTank();
      if (game.mode === 'metro') leaveTrain();
      player.teleport(spawn.x, gen.heightAt(spawn.x, spawn.z), spawn.z);
      player.state.yaw = spawn.yaw;
      focus.set(spawn.x, spawn.y, spawn.z);
    },
  });
  events.on('traffic:honk', () => audio.horn());
  events.on('traffic:wreck', () => { audio.crash(20); rig.shake(0.25); });
  events.on('ped:knocked', () => audio.crash(8, { soft: true }));

  // ---------------------------------------------------------------- the tank (src/game/tank.js)
  // one parked on the hero car's street to take for a spin; the police's own can be taken too, if you reach it
  const army = combat.army;
  const parkX = heroCar.position.x - 20, parkZ = spawnNode[1] * BLOCK + PARK_LANE + 0.6;
  army.park(parkX, parkZ, Math.PI / 2);
  const FAR = new THREE.Vector3(0, -1e5, 0);
  interactions.register({
    position: () => (army.nearest(player.position) ? player.position : FAR), radius: 1,
    label: '탱크 타기', action: () => ({ tank: army.nearest(player.position) }),
  });
  let tankCarDist = null;
  function enterTank(t) {
    game.mode = 'tank'; game.tank = t;
    player.setActive(false);
    army.board(t);
    tankCarDist = rig.state.carDist;
    rig.state.carDist = Math.max(rig.state.carDist, 12);       // a big machine: sit the camera further back
    rig.state.yaw = t.yaw + Math.PI; rig.state.pitch = -0.2;
    hud.setPrompt(null);
    hud.toast('탱크 탑승 — W/S 전진·후진 · A/D 회전 · 마우스 조준 · 좌클릭 포격 · E 내리기');
  }
  function exitTank() {
    const t = game.tank;
    army.leave(t);
    // climb down on whichever side is clear
    const side = new THREE.Vector3(Math.cos(t.yaw), 0, -Math.sin(t.yaw));
    let at = null;
    for (const k of [1, -1]) {
      const p0 = t.pos.clone().add(new THREE.Vector3(0, 1, 0));
      if (!physics.castRay(p0, { x: side.x * k, y: 0, z: side.z * k }, 3.4, [t.body.handle])) { at = t.pos.clone().addScaledVector(side, k * 2.9); break; }
    }
    if (!at) at = t.pos.clone().add(new THREE.Vector3(0, 3.2, 0));
    at.y = Math.max(at.y, gen.heightAt(at.x, at.z)) + 0.1;
    game.mode = 'foot'; game.tank = null;
    if (tankCarDist != null) rig.state.carDist = tankCarDist;
    player.setActive(true, at);
    player.state.yaw = t.yaw;
  }
  // your shells wreck the traffic around where they land
  events.on('tank:blast', (b) => {
    for (const a of [...traffic.agents]) {
      const dx = a.pos.x - b.at.x, dz = a.pos.z - b.at.z, d = Math.hypot(dx, dz);
      if (d < b.radius * 1.2) traffic.wreck(a, { x: (dx / (d || 1)) * 12, z: (dz / (d || 1)) * 12 });
    }
  });
  const aimRay = new THREE.Vector3(), aimPt = new THREE.Vector3();

  function enterVehicle(v) {
    game.mode = 'car'; game.vehicle = v;
    player.setActive(false);
    vehicles.enter(v);
    v.visual.mount?.(player.human);              // a bike: helmet on
    rig.state.yaw = v.yaw + Math.PI; rig.state.pitch = -0.16;   // settle in behind the car, as you sit down
    hud.setPrompt(null);
  }
  // the subway, ridden in person: E at a station's stairs takes you up to the platform on that side of the street;
  // when a train stands there with its doors open, E by the screen doors gets you on, and you ride standing in its
  // second car (V: look on from outside). 1–9 pick the station to get off at; E gets off at any station. The
  // platform's exit sign takes you back down to the street.
  const toward = (side) => (side > 0 ? subway.stations[subway.stations.length - 1] : subway.stations[0]).name;
  const RIDE_SPOT = new THREE.Vector3(0.7, 1.1, 0.25);         // where the rider stands in the car's own frame:
  const RIDE_EYE = { x: 0.7, y: 2.72, z: 0.25 };                // in the aisle, across from the middle window
  if (subway) for (const st of subway.stations) {
    st.feet.forEach((foot, k) => {
      const side = k === 0 ? 1 : -1;
      interactions.register({ position: () => foot, radius: 2.6, label: `지하철 2호선 ${st.name}역 · ${toward(side)} 방면 타는 곳`, action: () => ({ platform: { st, side } }) });
    });
    for (const side of [1, -1]) {
      const exit = new THREE.Vector3(st.platform.x - 2, st.platform.y, subway.R.z0 + side * 5.4);
      interactions.register({ position: () => exit, radius: 1.8, label: '출구 · 계단으로 내려가기', action: () => ({ street: { st, side } }) });
      // the screen doors along the platform: live while a train stands behind them
      const edge = new THREE.Vector3();
      interactions.register({
        position: () => edge.set(THREE.MathUtils.clamp(player.position.x, st.platform.x - 36, st.platform.x + 36), st.platform.y, subway.R.z0 + side * 3.6),
        radius: 1.6,
        enabled: () => !!subway.trainAt(st, side),
        get label() { const t = subway.trainAt(st, side); return `열차 타기 · 다음 역 ${t ? subway.nextStation(t)?.name ?? '' : ''}`; },
        action: () => ({ train: subway.trainAt(st, side) }),
      });
    }
  }
  function toPlatform(st, side) {
    player.setActive(true, { x: st.platform.x + 6, y: st.platform.y + 0.1, z: subway.R.z0 + side * 4.9 });
    player.state.yaw = side > 0 ? Math.PI : 0;                 // facing the tracks
    rig.state.yaw = player.state.yaw + Math.PI + 1.1;         // looking along the platform
    hud.toast(`${st.name}역 · ${toward(side)} 방면`);
  }
  function toStreet(st, side) {
    const foot = st.feet[side > 0 ? 0 : 1];
    player.setActive(true, { x: foot.x, y: foot.y + 0.15, z: foot.z });
    hud.toast(`${st.name}역 출구`);
  }
  function boardMetro(train) {
    if (!train) return;
    game.mode = 'metro';
    game.metro = { train, dest: null, view: rig.state.mode, dist: rig.state.carDist, board: train.at };
    player.setActive(false);
    player.human.mesh.visible = true;
    rig.state.mode = 'first';
    const seat = subway.seat(train);
    rig.state.yaw = seat.yaw - Math.PI / 2 + Math.PI; rig.state.pitch = -0.04;   // looking out of the far window
    rig.state.idle = 0;
    hud.setPrompt(null);
    hud.toast(`탑승 · 다음 역은 ${subway.nextStation(train)?.name ?? ''}역입니다`);
  }
  /** Off the train: onto the platform of the station it stands at, or (respawn) back to normal. */
  function leaveTrain(stop = null) {
    const m = game.metro;
    if (!m) return;
    game.mode = 'foot'; game.metro = null;
    rig.state.mode = m.view; rig.state.carDist = m.dist;
    hud.setMetro(null);
    hud.setPrompt(null);
    if (!stop) { player.setActive(true); return; }
    const st = stop.st, side = stop.dir;
    const car = subway.seat(m.train).position;
    player.setActive(true, { x: THREE.MathUtils.clamp(car.x, st.platform.x - 34, st.platform.x + 34), y: st.platform.y + 0.1, z: subway.R.z0 + side * 4.4 });
    player.state.yaw = side > 0 ? 0 : Math.PI;                 // stepping away from the train
    rig.state.yaw = player.state.yaw + Math.PI;
    hud.toast(`${st.name}역에서 내렸습니다`);
  }
  /** Riding or looking on: an orbit camera well outside the train (mouse turns, wheel zooms). */
  function metroCamera(dt, target) {
    const st = rig.state, d = 8 + st.carDist * 1.2;
    const pivot = target.position.clone().add(new THREE.Vector3(0, 2.2, 0));
    const dir = new THREE.Vector3(Math.sin(st.yaw) * Math.cos(st.pitch), -Math.sin(st.pitch), Math.cos(st.yaw) * Math.cos(st.pitch));
    const want = pivot.clone().addScaledVector(dir, d);
    want.y = Math.max(want.y, gen.heightAt(want.x, want.z) + 1.5);
    camera.position.lerp(want, Math.min(1, dt * 4));
    camera.lookAt(pivot);
    if (Math.abs(camera.fov - 60) > 0.01) { camera.fov = 60; camera.updateProjectionMatrix(); }
  }
  function exitVehicle() {
    cruise.set(false);
    const v = game.vehicle;
    const left = new THREE.Vector3(Math.cos(v.yaw), 0, -Math.sin(v.yaw));
    let at = null;
    for (const side of [1, -1]) {
      const p0 = v.position.clone().add(new THREE.Vector3(0, 1, 0));
      const hit = physics.castRay(p0, { x: left.x * side, y: 0, z: left.z * side }, 2.6, [v.phys.body.handle]);
      if (!hit) { at = v.position.clone().addScaledVector(left, side * 2.1); break; }
    }
    if (!at) at = v.position.clone().add(new THREE.Vector3(0, 2.2, 0));
    at.y = Math.max(at.y, gen.heightAt(at.x, at.z)) + 0.1;
    vehicles.exit(v);
    v.visual.dismount?.();
    game.mode = 'foot'; game.vehicle = null;
    player.setActive(true, at);
    player.state.yaw = v.yaw;
  }

  // physics callbacks
  physics.onBeforeStep((dt) => {
    player.step(dt);
    if (game.vehicle && cruise.on && !game.scripted) {
      const inp = cruise.step(dt, game.vehicle, game.time);
      if (inp) Object.assign(game.vehicle.phys.input, inp);
    }
    vehicles.step(dt);
    const pv = game.vehicle, tk = game.mode === 'tank' ? game.tank : null;
    const obstacle = tk ? { pos: tk.pos, radius: 2.2, length: 8, isPlayer: true }
      : pv ? { pos: pv.position, radius: 1.8, length: 4.6, isPlayer: true } : { pos: player.position, radius: 1.2, length: 0.8, isPlayer: true };
    traffic.step(dt, { focus, time: game.time, player: obstacle });
    // a moving tank flattens the traffic it runs into
    if (tk && Math.abs(tk.speed) > 1.5) {
      for (const a of [...traffic.agents]) {
        const dx = a.pos.x - tk.pos.x, dz = a.pos.z - tk.pos.z;
        if (dx * dx + dz * dz < 4.6 * 4.6) traffic.wreck(a, { x: Math.sin(tk.yaw) * tk.speed * 1.2, z: Math.cos(tk.yaw) * tk.speed * 1.2 });
      }
    }
    // the player's car against traffic: hard hits make wrecks
    if (pv) {
      const lv = pv.phys.body.linvel();
      for (const a of [...traffic.agents]) {
        const dx = a.pos.x - pv.position.x, dz = a.pos.z - pv.position.z;
        if (dx * dx + dz * dz > 12) continue;
        const ax = Math.sin(a.yaw) * a.speed, az = Math.cos(a.yaw) * a.speed;
        const rel = Math.hypot(lv.x - ax, lv.z - az);
        if (rel > 7) traffic.wreck(a, { x: lv.x * 0.6, z: lv.z * 0.6 });
      }
    }
  });

  // ---------------------------------------------------------------- frame
  let envDirty = true, lastWeather = weather.name;
  const groundAt = (x, z) => gen.heightAt(x, z);
  function step(dt) {
    game.time += dt;
    wind.uniforms.time.value = game.time;
    p = weather.apply(day.update(dt));
    weather.update(dt);
    if (weather.name !== lastWeather) { lastWeather = weather.name; envDirty = true; events.emit('weather', { name: weather.name }); }
    atmosphere.apply(p);
    lighting.apply(p);
    renderer.toneMappingExposure = p.exposure;
    city.wetness.value = weather.wetness;
    rain.amount.value = weather.current.rain;
    wind.uniforms.strength.value = weather.current.wind;
    for (const [axis, u] of [[0, signals.ns], [1, signals.ew]]) {
      const s = signalState(game.time, axis);
      u.value.set(s === 'red' ? 1 : 0, s === 'yellow' ? 1 : 0, s === 'green' ? 1 : 0);
    }

    // input
    if (!game.freeCam) {
      rig.input(input, dt);
      if (game.mode === 'foot') {
        player.input(input, rig.moveYaw);
        const near = interactions.update(player.position);
        hud.setPrompt(near ? near.label : null);
        if (near && (input.pressed('KeyE') || input.pressed('KeyF'))) {
          const target = near.action();
          if (target?.phys) enterVehicle(target);
          else if (target?.tank) enterTank(target.tank);
          else if (target?.platform) toPlatform(target.platform.st, target.platform.side);
          else if (target?.street) toStreet(target.street.st, target.street.side);
          else if (target?.train) boardMetro(target.train);
        }
      } else if (game.mode === 'tank') {
        // tracks: W/S drive, A/D turn on the spot; the turret follows where the camera looks; left mouse fires
        const t = game.tank, c = t.ctl;
        c.throttle = game.scripted?.throttle ?? ((input.held('KeyW') || input.held('ArrowUp') ? 1 : 0) - (input.held('KeyS') || input.held('ArrowDown') ? 1 : 0));
        c.steer = game.scripted?.steer ?? (input.axis('KeyD', 'KeyA') || input.axis('ArrowRight', 'ArrowLeft'));
        camera.getWorldDirection(aimRay);
        const hit = physics.castRay(camera.position, aimRay, 400, [t.body.handle, player.body.handle]);
        c.aim = aimPt.copy(camera.position).addScaledVector(aimRay, hit ? hit.toi : 400);
        c.fire = input.held('Mouse0') || !!game.scripted?.fire;
        if (input.pressed('KeyE') || input.pressed('KeyF')) exitTank();
      } else if (game.mode === 'metro') {
        const m = game.metro, t = m.train;
        subway.stations.forEach((st, k) => {
          if (k < 9 && input.pressed(`Digit${k + 1}`)) { m.dest = m.dest === st ? null : st; hud.toast(m.dest ? `${st.name}역에서 내립니다` : '내릴 역 취소'); }
        });
        const here = t.dwell > 0.5 ? t.at : null;
        const fresh = here && here === m.board;                // still standing where we got on
        hud.setPrompt(here && !fresh ? `${here.st.name}역에서 내리기` : null);
        if (here && !fresh && (input.pressed('KeyE') || input.pressed('KeyF'))) leaveTrain(here);
        else if (here && m.dest === here.st && t.dwell < subway.DWELL - 1.5) leaveTrain(here);   // the chosen stop: off once the doors are open
        if (!here) m.board = null;
            } else {
        const v = game.vehicle;
        const driving = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].some((k) => input.held(k));
        if (cruise.on && driving) { cruise.set(false); hud.toast('Cruise off'); }
        if (input.pressed('KeyC')) hud.toast(cruise.set(!cruise.on, v) ? 'Cruise on' : 'Cruise off');
        if (!cruise.on) Object.assign(v.phys.input, game.scripted ?? {
          throttle: input.held('KeyW') || input.held('ArrowUp') ? 1 : 0,
          brake: input.held('KeyS') || input.held('ArrowDown') ? 1 : 0,
          steer: input.axis('KeyD', 'KeyA') || input.axis('ArrowRight', 'ArrowLeft'),
          handbrake: input.held('Space') ? 1 : 0,
        });
        v.brake.value = v.phys.input.brake && v.speed > 0.5 ? 1 : 0;
        if (input.pressed('KeyR')) v.phys.reset();
        if (input.pressed('KeyH')) audio.horn();
        if (input.pressed('KeyE') || input.pressed('KeyF')) exitVehicle();
      }
    }
    if (input.pressed('F1') || input.pressed('Slash')) hud.toggleHelp();
    if (input.pressed('KeyT')) day.hour = day.hour + 1;
    if (input.pressed('KeyY')) { weather.auto = false; weather.set({ clear: 'cloudy', cloudy: 'rain', rain: 'fog', fog: 'clear' }[weather.name]); }

    combat.update(dt, focus);
    physics.step(dt);
    subway?.update(dt);
    for (const ev of subway?.drain() ?? []) {
      if (game.mode !== 'metro' || ev.train !== game.metro.train) continue;
      if (ev.type === 'arrive') hud.toast(`이번 역은 ${ev.stop.st.name}역입니다`);
      else hud.toast(`다음 역은 ${subway.nextStation(ev.train)?.name ?? ''}역입니다`);
    }
    vehicles.update(focus);
    traffic.update(dt, focus);
    player.update(dt);

    const seat = game.mode === 'metro' ? subway.seat(game.metro.train) : null;
    if (seat) {   // the rider stands in the car, swaying with it; the line map shows where the train is
      const h = player.human;
      h.mesh.position.copy(RIDE_SPOT).applyQuaternion(seat.quaternion).add(seat.position);
      h.mesh.rotation.set(0, seat.yaw - Math.PI / 2, 0);
      h.animate(dt, { speed: 0 });
      const m = game.metro, t = m.train;
      hud.setMetro({ stations: subway.stations.map((s) => s.name), at: t.dwell > 0.5 && t.at ? subway.stations.indexOf(t.at.st) : -1,
        next: subway.stations.indexOf(subway.nextStation(t)), dest: m.dest ? subway.stations.indexOf(m.dest) : -1 });
    }
    const target = game.mode === 'metro'
      ? { position: seat.position, quaternion: seat.quaternion, yaw: seat.yaw - Math.PI / 2, inCar: true, speed: seat.speed, eye: RIDE_EYE, ignore: [] }
      : game.mode === 'tank'
      // the pivot sits over the turret roof, so a camera pushed in by a wall or tree still looks over it
      ? { position: game.tank.root.position.clone().add(new THREE.Vector3(0, 1.9, 0)), quaternion: game.tank.root.quaternion, yaw: game.tank.yaw, inCar: true,
          speed: game.tank.speed, ignore: [game.tank.body.handle], groundAt, eye: { x: -0.62, y: 0.75, z: -0.3 } }
      : game.mode === 'car'
      ? { position: game.vehicle.position, quaternion: game.vehicle.quaternion, yaw: game.vehicle.yaw, inCar: true, speed: game.vehicle.speed, ignore: [game.vehicle.phys.body.handle], groundAt,
          eye: game.vehicle.visual.eye, steer: game.vehicle.phys.steer, vel: game.vehicle.phys.body.linvel() }
      : { position: player.position, yaw: player.state.yaw, inCar: false, speed: player.state.speed, ignore: [player.body.handle], groundAt };
    focus.copy(target.position);
    if (game.freeCam) { /* scripted camera */ } else if (game.mode === 'metro' && rig.state.mode !== 'first') metroCamera(dt, target);
    else rig.update(dt, target);
    player.human.mesh.visible = (game.mode === 'foot' || game.mode === 'metro') && rig.state.mode !== 'first';
    glassInside.value = game.mode === 'car' && rig.state.mode === 'first' ? 1 : 0;
    if (game.mode === 'car') {
      // the protagonist sits at the wheel, seen through the glass
      const v = game.vehicle, e = v.visual.eye, h = player.human;
      h.mesh.visible = rig.state.mode !== 'first';
      if (v.visual.seat) {
        // on a bike: astride the seat in the leaning frame, hands on the bars
        v.visual.seat.updateWorldMatrix(true, false);
        v.visual.seat.matrixWorld.decompose(h.mesh.position, h.mesh.quaternion, new THREE.Vector3());
        h.animate(dt, { sit: 1 });
        v.visual.pose(h);
      } else {
        h.mesh.position.set(e.x, e.y - 1.28, e.z - 0.08).applyQuaternion(v.quaternion).add(v.position);
        h.mesh.position.y += 0.08;
        h.mesh.quaternion.copy(v.quaternion);
        h.animate(dt, { sit: 1 });
      }
    } else player.human.mesh.quaternion.identity().setFromAxisAngle(THREE.Object3D.DEFAULT_UP, player.state.yaw);
    combat.animate(dt);
    player.human.sync?.();                          // PLAYER_M01 follows the aimed pose too

    const carHits = game.vehicle ? [{ player: true, pos: game.vehicle.position, speed: game.vehicle.speed, vel: game.vehicle.phys.body.linvel() }] : [];
    for (const a of traffic.agents) carHits.push({ pos: a.pos, speed: a.speed, vel: { x: Math.sin(a.yaw) * a.speed, z: Math.cos(a.yaw) * a.speed } });
    peds.update(dt, { focus, hour: day.hour, carHits });
    chunks.update(focus);
    grass.update(focus);
    ocean.update(camera);
    rain.update();

    const zone = gen.zoneAt(focus.x, focus.z);
    hud.update(dt, {
      x: focus.x, z: focus.z, camYaw: rig.yaw, playerYaw: target.yaw, inCar: target.inCar, speed: target.speed, hour: day.hour,
      weather: weather.name, zone, blips: combat.blips(), cruise: cruise.on,
    });
    const nearSea = Math.max(0, 1 - Math.abs(focus.z - gen.coastZ(focus.x)) / 260);
    audio.update(dt, {
      speed: target.speed, inCar: target.inCar, throttle: game.vehicle?.phys.input.throttle ?? 0, rain: weather.current.rain, windy: weather.current.wind,
      inCity: gen.cityMask(focus.x, focus.z), nearSea, slip: game.vehicle ? Math.abs(game.vehicle.phys.ctrl.wheelSideImpulse(2) ?? 0) / 200 : 0,
      footPhase: player.human ? undefined : undefined, grounded: player.state.grounded, walkSpeed: player.state.speed,
    });
    atmosphere.update(dt, p, envDirty);
    envDirty = false;
    input.endFrame();
  }

  await loader.stage('shaders');
  step(0);
  await post.scenePass.compileAsync?.(renderer);
  await renderer.compileAsync(scene, camera);
  atmosphere.refreshEnvironment();

  const fps = { frames: 0, t: performance.now(), value: 0 };
  let last = performance.now();
  function loop() {
    const now = performance.now();
    const dt = Math.min((now - last) / 1000, 1 / 20);
    last = now;
    step(dt * game.timeScale);
    lighting.beforeRender();
    post.render();
    fps.frames++;
    if (now - fps.t > 1000) { fps.value = (fps.frames * 1000) / (now - fps.t); fps.frames = 0; fps.t = now; }
  }

  // ---------------------------------------------------------------- capture hook and debug API
  const shot = (pos, look, fov = 55) => ({ position: pos, target: look, fov });
  const sx = spawnNode[0] * BLOCK, sz = spawnNode[1] * BLOCK;
  const H = (x, z, up) => gen.heightAt(x, z) + up;
  const cameras = {
    hero: shot([sx + 12, H(sx + 12, sz - 4, 1.7), sz - 4.5], [sx + 300, H(sx + 300, sz, 30), sz + 6], 52),
    wide: shot([sx - 120, H(sx - 120, sz + 140, 75), sz + 140], [gen.DT.x, 60, gen.DT.z], 50),
    ground: shot([spawn.x - 6, H(spawn.x - 6, spawn.z, 1.1), spawn.z - 1.2], [spawn.x + 30, H(spawn.x + 30, spawn.z, 1.5), spawn.z + 4], 58),
    sunward: shot([sx + 60, H(sx + 60, sz + 4, 1.8), sz + 4], [sx - 300, H(sx - 300, sz, 25), sz - 10], 55),
    beach: shot([gen.DT.x, H(gen.DT.x, gen.coastZ(gen.DT.x) - 40, 3), gen.coastZ(gen.DT.x) - 40], [gen.DT.x + 400, 4, gen.coastZ(gen.DT.x) + 300], 55),
    motion: shot([sx + 40, H(sx + 40, sz + 12, 2.5), sz + 14], [sx + 40, H(sx + 40, sz, 0.8), sz], 60),
  };
  installWorldTaste({
    cameras, ready,
    setView: (c) => {
      game.freeCam = c;
      camera.position.set(...c.position);
      camera.lookAt(...c.target);
      camera.fov = c.fov ?? 55; camera.updateProjectionMatrix();
      lighting.cameraChanged();
      focus.copy(camera.position);
    },
    setTimeScale: (s) => { game.timeScale = s; },
  });
  Object.assign(window.__worldTaste, {
    setTime: (t) => { day.hour = t * 24; envDirty = true; },
    stats: () => ({ drawCalls: renderer.info.render.drawCalls, triangles: renderer.info.render.triangles, fps: fps.value }),
    loadTimes: loader.times, scene, camera, renderer,
  });
  window.__game = {
    gen, scene, camera, renderer, physics, chunks, player, vehicles, traffic, peds, day, weather, rig, game, hud, events, subway, busStops, combat,
    toPlatform: (k = 0, side = 1) => subway && toPlatform(subway.stations[k], side),
    boardMetro: (k = 0, side = 1) => subway && boardMetro(subway.trainAt(subway.stations[k], side)),
    setHour: (h) => { day.hour = h; envDirty = true; },
    setWeather: (w) => { weather.auto = false; weather.set(w, true); envDirty = true; },
    pauseClock: (on = true) => { day.paused = on; },
    play: () => { game.freeCam = null; },
    teleport: (x, z) => {
      const y = gen.heightAt(x, z) + 1;
      if (game.vehicle) { game.vehicle.phys.body.setTranslation({ x, y: y + 0.5, z }, true); } else player.teleport(x, y, z);
      focus.set(x, y, z);
    },
    enterHeroCar: () => enterVehicle(heroCar),
    enterHeroMoto: () => heroMoto && enterVehicle(heroMoto),
    enterMuscleCar: () => enterVehicle(muscleCar),
    /** Testing: climb into the nearest tank (or the parked one). */
    enterTank: () => { const t = army.nearest(player.position, 1e9) ?? army.tanks[0]; if (t && game.mode === 'foot') enterTank(t); return !!t; },
    exitTank: () => { if (game.mode === 'tank') exitTank(); },
    exitCar: () => { if (game.vehicle) exitVehicle(); },
    cruise: (on = true) => (game.vehicle ? cruise.set(on, game.vehicle) : false),
    view: (mode) => { rig.state.mode = mode; },
    /** Scripted driving for captures and tests: overrides the keys until drive(null). */
    drive: (inp) => { game.scripted = inp ? { throttle: 0, brake: 0, steer: 0, handbrake: 0, ...inp } : null; },
    stats: () => ({ ...window.__worldTaste.stats(), chunks: chunks.chunks.size, loadedRing: chunks.loadedRing, traffic: traffic.agents.length, peds: peds.peds.length, mode: game.mode, hour: day.hour, weather: weather.name, pos: focus.toArray().map((v) => +v.toFixed(1)) }),
    step: (n = 1, dt = 1 / 60) => { for (let k = 0; k < n; k++) step(dt); },
    /** Video capture: stop the real-time loop, then advance and draw one fixed-length frame per call. */
    pauseLoop: (on = true) => { renderer.setAnimationLoop(on ? null : loop); last = performance.now(); },
    frame: (dt = 1 / 30) => { step(dt); lighting.beforeRender(); post.render(); },
  };

  if (START_IN_CAR) {
    // begin at the wheel of your own car, in the in-car view; you drive (C hands it to cruise)
    enterVehicle(heroCar);
    rig.state.mode = 'first';
    if (params.get('cruise') === '1') cruise.set(true, heroCar);
  }
  await loader.arrive();
  renderer.setAnimationLoop(loop);
  await new Promise((r) => requestAnimationFrame(r));
  canvas.classList.add('shown');
  loader.reveal();
  if (HUD_ON) hud.toast(gen.zoneAt(spawn.x, spawn.z));
  if (HUD_ON) { hud.toggleHelp(true); setTimeout(() => hud.toggleHelp(false), 12000); }   // the controls, for the first few seconds
  console.log(`[world] ready in ${Math.round(performance.now() - started)} ms`);
  readyResolve({ ms: Math.round(performance.now() - started) });
}

function showFailure(error) {
  console.error(error);
  const box = document.createElement('div');
  box.id = 'failure';
  box.innerHTML = '<h1>Seoul could not start</h1><p></p>';
  box.querySelector('p').textContent = `${error?.message ?? error}. Use a current Chrome or Edge with hardware acceleration on.`;
  document.body.appendChild(box);
}

boot().catch((error) => { loader.remove(); readyReject(error); showFailure(error); });
