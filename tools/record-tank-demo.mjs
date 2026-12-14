// Records the tank demo to an MP4, frame by frame (smooth whatever the frame rate): you sit in your sports car
// with three stars, the camouflaged tank (src/game/tank.js) comes down the street with the police, swings its
// turret round and shells you. The camera follows the tank, cuts wide for the shots, and ends on a slow orbit.
//   npm run dev   (in another terminal), then
//   node tools/record-tank-demo.mjs [out.mp4] [seconds]
// Needs ffmpeg on PATH. DRY=1 runs the scene without saving frames and prints the tank's state instead.
import { chromium } from 'playwright';
import { mkdirSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const OUT = process.argv[2] ?? 'docs/tank-demo.mp4';
const SECONDS = Number(process.argv[3] ?? 32);
const FPS = Number(process.env.FPS ?? 30), W = 1280, H = 720;
const DRY = !!process.env.DRY;
const URL = process.env.URL ?? 'http://localhost:5173/?time=15.5&weather=clear&traffic=8';
const frames = join(tmpdir(), `seoul-tank-${process.pid}`);
mkdirSync(frames, { recursive: true });

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--use-angle=metal'] });
const page = await browser.newPage({ viewport: { width: W, height: H } });
page.on('pageerror', (e) => console.log('page error:', e.message));
await page.goto(URL, { waitUntil: 'load' });
await page.waitForFunction(() => window.__worldTaste?.ready, null, { timeout: 120000 });
await page.evaluate(() => window.__worldTaste.ready);
await page.evaluate(() => {
  const g = window.__game, c = g.combat;
  g.pauseClock(true);
  g.hud.toggleHelp(false);
  g.play();
  g.view('third');
  g.pauseLoop(true);
  if (g.game.mode !== 'car') g.enterHeroCar();
  // away from the elevated line 2 (its pillars would hide the tank): the kerb of a street two rows over
  const G = g.gen, v = g.game.vehicle, B = 96;
  const ci = Math.round(v.position.x / B), J = (G.subwayRow ? G.subwayRow.j : Math.round(v.position.z / B)) + 2;
  for (let d = 0; d < 6; d++) for (const i of [ci + d, ci - d]) {
    if (!(G.edgeX(i, J) && G.edgeX(i - 1, J) && G.edgeX(i + 1, J))) continue;
    g.teleport((i + 0.5) * B, J * B - 5.5);
    v.phys.body.setLinvel({ x: 0, y: 0, z: 0 }, true); v.phys.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    d = 99; break;
  }
  // for the film: you can't die or be arrested, so the scene plays out
  const up = c.police.update;
  c.police.update = (dt, P) => { const o = up(dt, P); o.bust = 0; return o; };
  window.__film = { cam: null, look: null, fired: 0, firstShot: -1 };
  g.events.on('weapon:fire', () => {});
});
// let the streets fill in, then call the army
for (let i = 0; i < 240; i++) await page.evaluate(() => window.__game.frame(1 / 30));
await page.evaluate(() => {
  const g = window.__game, c = g.combat, v = g.game.vehicle;
  c.setWanted(3);
  c.army.spawn(v.position, g.camera.getWorldDirection(v.position.clone()));
});
await page.waitForTimeout(800);

const total = Math.round(SECONDS * FPS);
for (let f = 0; f < total; f++) {
  const t = f / FPS;
  const info = await page.evaluate(({ t, dt, end }) => {
    const g = window.__game, c = g.combat, F = window.__film, T = c.army.tank, car = g.game.vehicle;
    c.state.health = 100;
    if (!T) { g.frame(dt); return { t, tank: null }; }
    const V = (x, y, z) => car.position.clone().set(x, y, z);
    const tp = T.pos, cp = car.position;
    const fwd = V(Math.sin(T.yaw), 0, Math.cos(T.yaw)), side = V(fwd.z, 0, -fwd.x);
    const dist = Math.hypot(tp.x - cp.x, tp.z - cp.z);
    let pos, look;
    const dir = V(cp.x - tp.x, 0, cp.z - tp.z).normalize(), perp = V(dir.z, 0, -dir.x);
    const ft = F.firstShot < 0 ? -1 : t - F.firstShot;
    // the side of the street with more road (the car is parked at a kerb: keep the camera off the pavement)
    const roadSide = (p) => (g.gen.roadAt(p.x + perp.x * 3, p.z + perp.z * 3) === 1 ? 1 : -1);
    if (t > end - 7) {
      // the end: a slow sideways move in front of the tank, looking up at the turret (stays in the street)
      const u = (t - (end - 7)) / 7;
      const rs = roadSide(tp);
      pos = tp.clone().addScaledVector(dir, 10.5 - u * 2).addScaledVector(perp, rs * (0.5 + u * 3)).setY(tp.y + 1.6 + u * 0.8);
      look = V(tp.x, tp.y + 1.9, tp.z);
    } else if (ft < 0 && dist > 45) {
      // coming: low in front of the tank as it drives, then pulling round behind it
      const k = Math.min(1, t / 9);
      pos = tp.clone().addScaledVector(fwd, 16 - k * 26).addScaledVector(side, 5 - k * 2).setY(tp.y + 2.2 + k * 2.5);
      look = tp.clone().addScaledVector(fwd, 4 + k * 10).setY(tp.y + 1.5);
    } else if (ft < 7) {
      // the fight: over the tank's shoulder down the street at your car
      pos = tp.clone().addScaledVector(dir, -11).addScaledVector(perp, 3.5).setY(tp.y + 5.2);
      look = tp.clone().lerp(cp, 0.55).setY(cp.y + 0.8);
    } else {
      // reverse angle: low in the street in front of the tank, its gun toward the lens
      pos = tp.clone().addScaledVector(dir, Math.min(14, dist * 0.6)).addScaledVector(perp, roadSide(tp) * 2.2).setY(tp.y + 1.5);
      look = V(tp.x, tp.y + 1.8, tp.z);
    }
    // never inside a building: slide toward what we look at until the camera stands over road or pavement
    for (let i = 0; i < 12 && g.gen.roadAt(pos.x, pos.z) === 0; i++) pos.lerp(look, 0.15);
    // ease the camera so cuts become quick moves, not jumps
    const k = F.cam ? Math.min(1, dt * (t > end - 7 ? 2.5 : 3)) : 1;
    F.cam = F.cam ? F.cam.lerp(pos, k) : pos;
    F.look = F.look ? F.look.lerp(look, k) : look;
    g.game.freeCam = { film: true };
    g.camera.position.copy(F.cam); g.camera.lookAt(F.look);
    if (g.camera.fov !== 50) { g.camera.fov = 50; g.camera.updateProjectionMatrix(); }
    const r0 = T.reload;
    g.frame(dt);
    if (T.reload > r0 + 1) { F.fired++; if (F.firstShot < 0) F.firstShot = t; }
    return { t: +t.toFixed(1), mode: T.mode, dist: Math.round(dist), v: +T.speed.toFixed(1), los: T.los, fired: F.fired, stars: c.wanted.stars, phase: c.state.phase };
  }, { t, dt: 1 / FPS, end: SECONDS });
  if (DRY) { if (f % 30 === 0) console.log(JSON.stringify(info)); if (f % 150 === 0) await page.screenshot({ path: join(process.env.SHOTS ?? frames, `dry${f}.jpg`), type: 'jpeg' }); continue; }
  await page.screenshot({ path: join(frames, `f${String(f).padStart(5, '0')}.jpg`), type: 'jpeg', quality: 92 });
  if (f % 60 === 0) console.log(`frame ${f}/${total}`, JSON.stringify(info));
}
await browser.close();

if (!DRY) {
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(FPS), '-i', join(frames, 'f%05d.jpg'),
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '25', '-preset', 'fast', '-movflags', '+faststart', OUT]);
  rmSync(frames, { recursive: true, force: true });
  console.log('wrote', OUT);
}
