// Records the main gameplay demo: drive, get out, fight the police, and take another car.
//   node tools/record-main-demo.mjs [out.mp4] [seconds]
// Needs the dev server running and ffmpeg on PATH.
import { chromium } from 'playwright';
import { mkdirSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const OUT = process.argv[2] ?? 'docs/main-demo.mp4';
const SECONDS = Number(process.argv[3] ?? 48);
const FPS = Number(process.env.FPS ?? 24), W = 1280, H = 720;
const URL = process.env.URL ?? 'http://localhost:5173/?time=18&weather=clear&car=6';
const frames = join(tmpdir(), `seoul-main-demo-${process.pid}`);
mkdirSync(frames, { recursive: true });

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--use-angle=metal'] });
const page = await browser.newPage({ viewport: { width: W, height: H } });
page.on('pageerror', (e) => console.log('page error:', e.message));
await page.goto(URL, { waitUntil: 'load' });
await page.waitForFunction(() => window.__worldTaste?.ready, null, { timeout: 120000 });
await page.evaluate(() => window.__worldTaste.ready);
await page.evaluate(() => {
  const g = window.__game;
  g.pauseClock(true);
  g.hud.toggleHelp(false);
  g.play();
  g.view('third');
  g.pauseLoop(true);
});

const step = async (seconds, action) => {
  const count = Math.round(seconds * FPS);
  for (let i = 0; i < count; i++) {
    await action?.(i / FPS);
    await page.evaluate((dt) => window.__game.frame(dt), 1 / FPS);
    await page.screenshot({ path: join(frames, `f${String(frame++).padStart(5, '0')}.jpg`), type: 'jpeg', quality: 92 });
  }
};

let frame = 0;
const warmup = 120;
for (let i = 0; i < warmup; i++) await page.evaluate((dt) => window.__game.frame(dt), 1 / FPS);
await page.waitForTimeout(1200);

// 0–10s: establish the car and the city.
await step(10, (t) => page.evaluate(({ t }) => {
  const g = window.__game;
  g.view(t < 6 ? 'third' : 'first');
  g.drive({ throttle: 0.72, steer: t > 6 ? 0.12 : 0 });
}, { t }));

// 10s: stop and get out of the sports car.
await page.evaluate(() => { const g = window.__game; g.drive({ brake: 1 }); g.exitCar(); g.combat.setWanted(3); g.view('third'); });

// 10–19s: police arrive while the player is on foot.
await step(9, async () => {});

// 19–25s: aim at the nearest officer and exchange fire.
const aimAtOfficer = async () => page.evaluate(() => {
  const g = window.__game, p = g.player.position;
  const o = g.combat.police.officers.filter((x) => x.state !== 'down').sort((a, b) => a.feet.distanceTo(p) - b.feet.distanceTo(p))[0];
  if (!o) return false;
  const to = o.feet.clone().add({ x: 0, y: 1.2, z: 0 });
  const back = g.player.position.clone().sub(to).setY(0).normalize();
  g.game.freeCam = {};
  g.camera.position.set(g.player.position.x + back.x * 2.6, g.player.position.y + 1.7, g.player.position.z + back.z * 2.6);
  g.camera.lookAt(to); g.camera.updateMatrixWorld();
  return true;
});
await step(6, async (t) => {
  await aimAtOfficer();
  if (Math.floor(t * 2) !== Math.floor((t - 1 / FPS) * 2)) await page.evaluate(() => { window.__game.combat.aim(true); window.__game.combat.fire(1); });
});

// 25s: put a second car in the scene and make the player take it.
await page.evaluate(() => {
  const g = window.__game;
  g.play();
  const p = g.player.position;
  const x = p.x + 8, z = p.z + 4, y = g.gen.heightAt(x, z) + 1;
  const other = g.vehicles.spawnDynamic({ model: 0, color: 4, x, y, z, yaw: g.player.state.yaw + Math.PI / 2 });
  g.player.teleport(x - 2.4, y, z);
  g._demoOtherCar = other;
  g.combat.aim(false);
  g.view('third');
});
await step(3, async () => {});
await page.evaluate(() => {
  const g = window.__game, v = g._demoOtherCar;
  g.game.mode = 'car'; g.game.vehicle = v; g.player.setActive(false); g.vehicles.enter(v);
  g.rig.state.yaw = v.yaw + Math.PI; g.rig.state.pitch = -0.16;
});

// 28–48s: drive away in the second car, alternating chase and cockpit shots.
await step(Math.max(0, SECONDS - 28), (t) => page.evaluate(({ t }) => {
  const g = window.__game;
  g.view(t < 8 || t > 15 ? 'third' : 'first');
  g.drive({ throttle: 0.8, steer: t > 10 && t < 16 ? -0.16 : 0.08 });
}, { t }));

await browser.close();
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(FPS), '-i', join(frames, 'f%05d.jpg'),
  '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '24', '-preset', 'fast', '-movflags', '+faststart', OUT]);
rmSync(frames, { recursive: true, force: true });
console.log('wrote', OUT);
