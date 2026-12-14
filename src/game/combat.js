// Crime and punishment: the player's pistol (right mouse aims, left mouse fires, R reloads), health, the
// wanted level fed by crimes, the police (game/police.js), and the two ways it ends — BUSTED or WASTED — then a
// respawn. One call before the physics step (input, police AI) and one after the player is posed (the aiming
// arms, the gun, the HUD). Raises 'wanted:change' {stars}, 'player:busted', 'player:wasted', 'weapon:fire'.
import * as THREE from 'three/webgpu';
import { events } from '../core/events.js';
import { createWanted, CRIME } from './wanted.js';
import { createPolice } from './police.js';
import { createTank } from './tank.js';
import { onVehicleImpact } from '../vehicles/vehiclePhysics.js';
import { createGunFx, createPistolMesh, muzzleOf, aimPose, rayVsPerson } from './gunfx.js';

const CLIP = 12, RESERVE = 84, DAMAGE = 34, RANGE = 220;

export function createCombat({ scene, physics, gen, camera, rig, player, peds, input, hud, audio, atmosphere, game, onRespawn }) {
  const fx = createGunFx(scene);
  const wanted = createWanted();
  const police = createPolice({ scene, physics, gen, atmosphere, fx, onShot: (from, d) => audio.gunshot?.(d) });
  const army = createTank({ scene, physics, gen, fx, audio });
  const gun = createPistolMesh();
  player.human.bones.handR.add(gun);
  gun.visible = false;

  const st = {
    health: 100, clip: CLIP, reserve: RESERVE, reload: 0, fireCd: 0, drawn: 0, aim: 0, hurtT: 99,
    phase: 'play', phaseT: 0, bust: 0, kills: 0, lastStars: 0, crimeCd: {}, recoil: 0, recoilT: 0,
  };
  const test = { aim: false, fire: 0 };
  const fallQ = new THREE.Quaternion(), xAxis = new THREE.Vector3(1, 0, 0);
  const dir = new THREE.Vector3(), origin = new THREE.Vector3(), end = new THREE.Vector3(), from = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);

  function crime(type, at) {
    // the same kind of crime counts again only after a beat (a burst of fire is one crime per half second)
    const now = performance.now();
    if (type === 'shotsFired' && now - (st.crimeCd[type] ?? 0) < 500) return;
    st.crimeCd[type] = now;
    wanted.crime(CRIME[type], at ?? player.position);
  }
  events.on('ped:knocked', (e) => { if (e?.byPlayer) crime('pedKnocked'); });
  events.on('traffic:wreck', () => crime('wreck'));
  // crashes: a hard hit in the player's car hurts the driver and shakes the camera
  let lastCar = null, smokeT = 0;
  onVehicleImpact((phys, hit) => {
    const v = game.mode === 'car' ? game.vehicle : null;
    if (!v || v.phys !== phys) return;
    rig.shake(Math.min(0.6, 0.05 + hit * 0.04));
    audio.crash?.(Math.min(30, hit * 2.5), { mass: v.spec?.mass ?? 1400, glass: phys.hp < 45 });
    if (hit > 7) damage((hit - 7) * 2.2);
    if (phys.hp <= 0 && !st.engineDead) { st.engineDead = true; hud.toast('엔진이 멈췄습니다 — 내려서 다른 차를 구하세요'); }
    else if (phys.hp < 35 && !st.smokeWarned) { st.smokeWarned = true; hud.toast('차가 심하게 부서졌습니다'); }
  });

  function damage(dmg) {
    if (st.phase !== 'play') return;
    if (game.mode === 'tank') dmg *= 0.12;        // inside the armour
    st.health = Math.max(0, st.health - dmg);
    st.hurtT = 0;
    hud.hurt?.(Math.min(1, dmg / 20));
    audio.hurt?.();
    rig.shake(0.05);
    if (st.health <= 0) finish('wasted');
  }

  function finish(kind) {
    st.phase = kind; st.phaseT = 0; st.fall = 0;
    hud.banner?.(kind === 'busted' ? 'BUSTED' : 'WASTED', kind);
    audio.sting?.(kind);
    input.enabled = false;
    game.timeScale = kind === 'wasted' ? 0.4 : 0.7;
    events.emit(kind === 'busted' ? 'player:busted' : 'player:wasted', {});
  }

  function respawn() {
    const kind = st.phase;
    police.clear();
    army.clear();
    wanted.clear();
    st.health = 100; st.reload = 0; st.drawn = 0; st.aim = 0; st.bust = 0;
    if (kind === 'busted') { st.clip = CLIP; st.reserve = Math.min(st.reserve, 36); }   // they kept most of your ammo
    else { st.clip = CLIP; st.reserve = RESERVE; }
    st.phase = 'play';
    lastCar?.phys.repair?.(); st.engineDead = false; st.smokeWarned = false;   // the garage fixed it
    game.timeScale = 1;
    input.enabled = true;
    hud.banner?.(null);
    onRespawn?.(kind);
    hud.toast(kind === 'busted' ? '경찰서에서 풀려났습니다' : '병원에서 퇴원했습니다');
  }

  /** Fire one round along the camera's aim. */
  function fire() {
    if (st.reload > 0 || st.fireCd > 0) return;
    if (st.clip <= 0) { audio.click?.(); if (st.reserve > 0) startReload(); return; }
    st.clip--; st.fireCd = 0.16; st.drawn = 4;
    camera.getWorldDirection(dir);
    // start the ray at the player's depth along it, so nothing between the camera and the player is hit
    const chest = from.copy(player.position).add(up).setY(player.position.y + 1.4);
    const t0 = Math.max(0.3, chest.clone().sub(camera.position).dot(dir) - 0.2);
    origin.copy(camera.position).addScaledVector(dir, t0);
    let best = RANGE, hitKind = null, hitObj = null;
    const hit = physics.castRay(origin, dir, RANGE, [player.body.handle]);
    if (hit) {
      best = hit.toi;
      hitObj = police.ownerOf(hit.collider);
      if (!hitObj && army.owns(hit.collider)) hitObj = army.owns(hit.collider);
      hitKind = hitObj ? hitObj.kind : 'world';
    }
    for (const p of peds.peds) {
      if (p.state !== 'walk') continue;
      const t = rayVsPerson(origin, dir, p.pos, best);
      if (t !== null && t < best) { best = t; hitKind = 'ped'; hitObj = p; }
    }
    end.copy(origin).addScaledVector(dir, best);
    const muzzle = rig.state.mode === 'first'
      ? from.copy(camera.position).addScaledVector(dir, 0.5).addScaledVector(up, -0.18)
      : muzzleOf(gun, from);
    fx.flash(muzzle);
    fx.tracer(muzzle, end);
    audio.gunshot?.(0);
    rig.state.pitch += 0.012;   // the muzzle climbs, then settles back (see update)
    st.recoil += 0.012; st.recoilT = 0;
    rig.shake(0.02);
    events.emit('weapon:fire', { from: muzzle.clone(), to: end.clone(), hit: hitKind });
    if (hitKind === 'officer') {
      fx.impact(end, true);
      const r = police.shootOfficer(hitObj, DAMAGE, dir);
      if (r === 'down') { crime('copDown', hitObj.feet); st.kills++; } else if (r) crime('copHit', hitObj.feet);
    } else if (hitKind === 'cruiser') {
      fx.impact(end);
      if (police.shootCruiser(hitObj, 6)) crime('cruiserHit');
    } else if (hitKind === 'tank') {
      fx.impact(end); fx.flash(end);              // sparks off the armour
      const r = army.shoot(hitObj, 1.5);
      if (r === 'down') hud.toast('탱크를 파괴했습니다!');
      crime('cruiserHit');
    } else if (hitKind === 'ped') {
      fx.impact(end, true);
      peds.hit(hitObj, dir);
      crime('pedShot', hitObj.pos);
    } else if (hitKind === 'world') fx.impact(end);
    // shots with people around are a crime, and send them running
    const near = peds.peds.some((p) => p.state === 'walk' && p.pos.distanceToSquared(player.position) < 35 * 35)
      || police.officers.some((o) => o.state !== 'down' && o.feet.distanceToSquared(player.position) < 50 * 50);
    if (near) crime('shotsFired');
    peds.panic(player.position, 35);
    if (st.clip === 0 && st.reserve > 0) startReload();
  }

  /** A shell lands: damage falls off with distance; cars are thrown (their crash damage does the rest). */
  function blast(b, car, me) {
    const d = me.distanceTo(b.at);
    rig.shake(Math.min(0.9, (b.byPlayer ? 3 : 6) / Math.max(2, d)));
    if (d < b.radius && !(b.byPlayer && game.mode === 'tank')) damage(b.dmg * Math.pow(1 - d / b.radius, 1.2) * (car ? 0.65 : 1));
    // your own shells: a crime, and the street around them is wrecked (main.js throws the traffic)
    if (b.byPlayer) { crime('shotsFired', b.at); events.emit('tank:blast', b); }
    const push = (body, mass) => {
      const p = body.translation();
      const dx = p.x - b.at.x, dz = p.z - b.at.z, dd = Math.hypot(dx, p.y - b.at.y, dz);
      if (dd > b.radius * 1.4) return;
      const k = (1 - dd / (b.radius * 1.4)) * mass * 9;
      body.applyImpulse({ x: (dx / (dd || 1)) * k, y: k * 0.8, z: (dz / (dd || 1)) * k }, true);
      body.applyTorqueImpulse({ x: (Math.random() - 0.5) * k * 0.6, y: 0, z: (Math.random() - 0.5) * k * 0.6 }, true);
    };
    if (car) push(car.phys.body, car.phys.body.mass());
    for (const c of police.cars) push(c.phys.body, c.phys.body.mass());
    if (st.tankWarned && wanted.stars === 0) st.tankWarned = false;
    for (const o of police.officers) {
      if (o.state === 'down') continue;
      const od = o.feet.distanceTo(b.at);
      if (od < b.radius && police.shootOfficer(o, 120 * (1 - od / b.radius), tmpDir.copy(o.feet).sub(b.at).setY(0).normalize()) === 'down' && b.byPlayer) { crime('copDown', o.feet); st.kills++; }
    }
    for (const c of police.cars) {
      if (!b.byPlayer) continue;
      const p = c.phys.body.translation();
      if (Math.hypot(p.x - b.at.x, p.y - b.at.y, p.z - b.at.z) < b.radius * 0.8 && police.shootCruiser(c, 80)) crime('cruiserHit');
    }
    for (const p of peds.peds) if (p.state === 'walk' && p.pos.distanceTo(b.at) < b.radius) peds.hit(p, tmpDir.copy(p.pos).sub(b.at).setY(0.3).normalize());
    peds.panic?.(b.at, 60);
  }
  const tmpDir = new THREE.Vector3();

  function startReload() {
    if (st.reload > 0 || st.clip === CLIP || st.reserve <= 0) return;
    st.reload = 1.35;
    audio.reload?.();
  }

  return {
    state: st, wanted, police, army, fx, gun,
    /** Per frame, before the physics step: weapon input, crimes, police. `focus` is where the player is. */
    update(dt, focus) {
      const realDt = dt / (game.timeScale || 1);
      const onFoot = game.mode === 'foot';
      if (st.phase !== 'play') {
        st.phaseT += realDt;
        if (st.phaseT > 4.2) respawn();
      } else if (onFoot) {
        const aiming = input.held('Mouse2') || test.aim;
        if (aiming) st.drawn = Math.max(st.drawn, 0.5);
        if (input.pressed('Mouse0') || test.fire > 0) { test.fire = Math.max(0, test.fire - 1); fire(); }
        if (input.pressed('KeyR')) startReload();
        st.aim += ((aiming || st.drawn > 3.4 ? 1 : 0) - st.aim) * Math.min(1, dt * 14);
      } else st.aim = 0;
      // recoil recovery: after a beat the camera eases back down by what the shots kicked it up
      st.recoilT += dt;
      if (st.recoil > 0 && st.recoilT > 0.06) {
        const back = Math.min(st.recoil, st.recoil * dt * 9 + dt * 0.01);
        rig.state.pitch -= back; st.recoil -= back;
      }
      st.fireCd -= dt;
      st.drawn = Math.max(0, st.drawn - dt);
      if (st.reload > 0 && (st.reload -= dt) <= 0) {
        const n = Math.min(CLIP - st.clip, st.reserve);
        st.clip += n; st.reserve -= n; st.reload = 0;
      }
      // regenerate up to half health when left alone
      st.hurtT += dt;
      if (st.phase === 'play' && st.hurtT > 6 && st.health < 50) st.health = Math.min(50, st.health + dt * 2);

      // the police
      // in a tank you count as in a vehicle: where it is, how fast, its body out of the line-of-sight rays
      const tk = game.mode === 'tank' ? game.tank : null;
      const v = tk ? null : game.vehicle, inCar = tk || (game.mode === 'car' && v);
      const lv = tk ? { x: Math.sin(tk.yaw) * tk.speed, z: Math.cos(tk.yaw) * tk.speed } : inCar ? v.phys.body.linvel() : player.state.vel;
      const at = tk ? tk.pos : inCar ? v.position : focus, spd = tk ? tk.speed : inCar ? v.speed : player.state.speed;
      const ign = [player.body.handle, ...(tk ? [tk.body.handle] : inCar ? [v.phys.body.handle] : [])];
      const out = police.update(dt, {
        stars: wanted.stars, feet: at, inCar: !!inCar, carPos: inCar ? at : null,
        vel: { x: lv.x, z: lv.z }, speed: spd,
        ignore: ign,
        camDir: camera.getWorldDirection(new THREE.Vector3()), search: wanted.searching ? wanted.state.lastSeen : null, armed: game.mode === 'foot' && (st.drawn > 0 || st.aim > 0.1), firing: st.drawn > 2.5, busy: st.phase !== 'play' || game.mode === 'metro',
      });
      for (const c of out.crimes) crime(c.type, c.at);
      for (const s of out.shots) damage(s.dmg);
      // the tank: its shells blow up where they land, hurting you, throwing cars and knocking officers down
      const tankOut = army.update(dt, { stars: wanted.stars, feet: at, inCar: !!inCar, carPos: inCar ? at : null,
        vel: { x: lv.x, z: lv.z }, speed: spd, ignore: ign,
        camDir: camera.getWorldDirection(new THREE.Vector3()), armed: game.mode === 'foot' && (st.drawn > 0 || st.aim > 0.1),
        busy: st.phase !== 'play' || game.mode === 'metro', police: police.cars.length > 0 || wanted.stars > 0 });
      if (tankOut.playerFired) rig.shake(0.35);
      if (tankOut.fired && !tankOut.playerFired && !st.tankWarned) { st.tankWarned = true; hud.toast('탱크가 포격합니다 — 엄폐하세요!'); }
      for (const b of tankOut.blasts) blast(b, v && inCar ? v : null, at);
      st.bust = out.bust;
      if (st.phase === 'play' && wanted.stars > 0 && !tk && out.bust > (inCar ? 2.2 : 1.5)) finish('busted');   // nobody arrests a tank
      if (wanted.update(dt, { seen: out.seen, at: focus, near: out.sirenDist < 100 || police.officers.length > 0 }) || wanted.stars !== st.lastStars) {
        if (wanted.stars > st.lastStars && st.lastStars === 0) hud.toast('경찰이 당신을 쫓고 있습니다');
        if (wanted.stars === 0 && st.lastStars > 0 && st.phase === 'play') hud.toast('경찰을 따돌렸습니다');
        st.lastStars = wanted.stars;
        events.emit('wanted:change', { stars: wanted.stars });
      }
      audio.siren?.(wanted.stars > 0 && out.sirenDist < 200 ? Math.max(0, 1 - out.sirenDist / 200) : 0);
    },
    /** Per frame, after the player has been posed: aim arms, the gun, police visuals, effects and the HUD. */
    animate(dt) {
      police.sync(dt);
      army.sync(dt);
      fx.update(dt);
      // smoke from a badly damaged engine (the player's car and wrecked cruisers)
      if (game.mode === 'car' && game.vehicle?.phys) lastCar = game.vehicle;
      if ((smokeT -= dt) <= 0) {
        smokeT = 0.12;
        const smoke = (phys, root) => {
          if (!phys || phys.hp >= 35 || !root) return;
          const fwd = from.set(0, 0, 1).applyQuaternion(root.quaternion);
          fx.impact(origin.copy(root.position).addScaledVector(fwd, 1.5).addScaledVector(up, 0.95), false);
        };
        if (lastCar?.root) smoke(lastCar.phys, lastCar.root);
        for (const c of police.cars) smoke(c.phys, c.root);
      }
      const onFoot = game.mode === 'foot';
      gun.visible = onFoot && (st.drawn > 0 || st.aim > 0.05 || st.reload > 0);
      const h = player.human;
      if (st.phase === 'wasted' && onFoot) {
        // fall flat on your back
        st.fall = Math.min(1, (st.fall ?? 0) + dt * 2.2);
        h.mesh.quaternion.setFromAxisAngle(up, player.state.yaw).multiply(fallQ.setFromAxisAngle(xAxis, -Math.PI / 2 * st.fall * st.fall));
        h.mesh.position.y += 0.15 * st.fall;
      } else if (st.phase === 'busted' && onFoot) {
        for (const n of ['armL', 'armR']) { h.bones[n].rotation.x = -2.9; h.bones[n].rotation.z = n === 'armL' ? 0.25 : -0.25; }
        h.bones.foreL.rotation.x = h.bones.foreR.rotation.x = -0.4;
      } else if (onFoot && st.aim > 0.02) {
        player.state.yaw = rig.yaw + Math.PI;
        h.mesh.quaternion.setFromAxisAngle(up, player.state.yaw);
        aimPose(h, rig.state.pitch, st.aim);
      }
      hud.setCombat?.({
        stars: wanted.stars, searching: wanted.searching, health: st.health, clip: st.clip, reserve: st.reserve,
        reloading: st.reload > 0, crosshair: ((onFoot && st.aim > 0.5) || game.mode === 'tank') && st.phase === 'play', armed: onFoot && st.phase === 'play',
        bust: wanted.stars > 0 ? Math.min(1, st.bust / 1.5) : 0,
      });
    },
    /** Police cars on the minimap. */
    blips() { return police.cars.map((c) => ({ x: c.root.position.x, z: c.root.position.z, color: performance.now() % 500 < 250 ? '#ff3b30' : '#2f7bff' })); },
    // test and debug hooks
    crime, damage,
    setWanted(stars) { wanted.set(stars); },
    aim(on = true) { test.aim = on; },
    fire(n = 1) { test.fire += n; },
  };
}
