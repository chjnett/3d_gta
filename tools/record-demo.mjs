// Records a driving demo of the player's Blender sports car to an MP4, frame by frame (smooth whatever the
// frame rate): the real-time loop is stopped and each frame advances the game by exactly 1/FPS seconds.
//   npm run dev   (in another terminal), then
//   node tools/record-demo.mjs [out.mp4] [seconds]
// Needs ffmpeg on PATH. Shots: chase camera on cruise through traffic, then the in-car view.
import { chromium } from 'playwright';
import { mkdirSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const OUT = process.argv[2] ?? 'docs/demo.mp4';
const SECONDS = Number(process.argv[3] ?? 24);
const FPS = Number(process.env.FPS ?? 30), W = 1280, H = 720;
const URL = process.env.URL ?? 'http://localhost:5173/?time=17.2&weather=clear';
const frames = join(tmpdir(), `seoul-demo-${process.pid}`);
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
  g.cruise(true);
  g.pauseLoop(true);
});
// let the streets fill in around the car before the first frame
for (let i = 0; i < 360; i++) await page.evaluate(() => window.__game.frame(1 / 30));
await page.waitForTimeout(1500);

const total = Math.round(SECONDS * FPS);
for (let f = 0; f < total; f++) {
  const t = f / FPS;
  await page.evaluate(({ t, in1, in2, dt }) => {
    const g = window.__game;
    // the camera swings round behind the car, then a stretch from the driver's seat, then back out
    if (t >= in1 && t < in2) g.view('first'); else g.view('third');
    g.frame(dt);
  }, { t, in1: SECONDS * 0.35, in2: SECONDS * 0.75, dt: 1 / FPS });
  await page.screenshot({ path: join(frames, `f${String(f).padStart(5, '0')}.jpg`), type: 'jpeg', quality: 92 });
  if (f % 60 === 0) console.log(`frame ${f}/${total}`);
}
await browser.close();

execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(FPS), '-i', join(frames, 'f%05d.jpg'),
  '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '25', '-preset', 'fast', '-movflags', '+faststart', OUT]);
rmSync(frames, { recursive: true, force: true });
console.log('wrote', OUT);
