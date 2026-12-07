// Captures the world in a real browser: every preset camera (no HUD), plus gameplay frames with the HUD
// (on foot, driving, night, rain). Writes PNGs and a console log to shots/run-<time>/.
//   node tools/shots.mjs [--url http://localhost:5173] [--headed] [--only hero,wide]
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > -1 ? process.argv[i + 1] : d; };
const url = arg('--url', 'http://localhost:5173/');
const only = arg('--only', '')?.split(',').filter(Boolean);
const out = path.join('shots', `run-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}`);
fs.mkdirSync(out, { recursive: true });
const log = [];

const browser = await chromium.launch({
  channel: 'chrome', headless: !process.argv.includes('--headed'),
  args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan,WebGPU', '--ignore-gpu-blocklist', '--use-angle=metal'],
});
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
page.on('console', (m) => log.push(`[${m.type()}] ${m.text()}`));
page.on('pageerror', (e) => log.push(`[pageerror] ${e.message}`));
const flush = () => fs.writeFileSync(path.join(out, 'console.log'), log.join('\n'));

async function open(q) {
  await page.goto(url + q, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__worldTaste?.ready, null, { timeout: 60000 });
  await page.evaluate(() => window.__worldTaste.ready);
  await page.waitForTimeout(1500);
}
const settle = async (ms = 1200) => page.waitForTimeout(ms);
const snap = async (name) => { await page.screenshot({ path: path.join(out, `${name}.png`) }); console.log('shot', name); };
const want = (n) => !only.length || only.includes(n);

try {
  await open('?hud=0&weather=clear');
  const stats0 = await page.evaluate(() => window.__game.stats());
  log.push('[stats] ' + JSON.stringify(stats0));
  await page.evaluate(() => window.__game.pauseClock(true));
  const cams = await page.evaluate(() => window.__worldTaste.cameras);
  for (const c of cams) {
    if (!want(c)) continue;
    await page.evaluate((c) => window.__worldTaste.setCamera(c), c);
    await settle(2500);
    await snap(`cam-${c}`);
  }
  if (want('play')) {
    await open('?weather=clear&start=foot');
    await page.evaluate(() => { window.__game.pauseClock(true); window.__game.play(); });
    await settle(1500);
    await snap('play-foot');
    await page.evaluate(() => window.__game.enterHeroCar());
    await page.evaluate(() => window.__game.drive({ throttle: 1, steer: 0 }));
    await settle(3500);
    await page.evaluate(() => window.__game.drive({ throttle: 0.6, steer: 0 }));
    await snap('play-drive');
    log.push('[stats-drive] ' + JSON.stringify(await page.evaluate(() => window.__game.stats())));
    await page.evaluate(() => { window.__game.drive({ throttle: 0, brake: 1 }); window.__game.setHour(21.2); });
    await settle(3000);
    await snap('play-night');
    await page.evaluate(() => { window.__game.setHour(15); window.__game.setWeather('rain'); });
    await settle(3000);
    await snap('play-rain');
    log.push('[stats-end] ' + JSON.stringify(await page.evaluate(() => window.__game.stats())));
  }
  if (want('ride')) {
    // the default start: in the car, in-car view, cruise driving
    await open('?weather=clear&cruise=1');
    await page.evaluate(() => window.__game.pauseClock(true));
    await settle(9000);
    await snap('ride-cockpit');
    log.push('[stats-ride] ' + JSON.stringify(await page.evaluate(() => window.__game.stats())));
    await page.evaluate(() => window.__game.view('third'));
    await settle(6000);
    await snap('ride-chase');
    log.push('[stats-ride2] ' + JSON.stringify(await page.evaluate(() => window.__game.stats())));
    // close-ups of the car and the protagonist, with a free camera
    const orbit = (az, dist, up, lookUp, fov) => page.evaluate(([az, dist, up, lookUp, fov]) => {
      const g = window.__game, c = g.camera;
      const t = g.game.vehicle ? g.game.vehicle.position : g.player.human.mesh.position;
      const yaw = g.game.vehicle ? g.game.vehicle.yaw : g.player.state.yaw;
      g.game.freeCam = {};
      const a = yaw + az;
      c.position.set(t.x + Math.sin(a) * dist, t.y + up, t.z + Math.cos(a) * dist);
      c.lookAt(t.x, t.y + lookUp, t.z);
      c.fov = fov; c.updateProjectionMatrix();
    }, [az, dist, up, lookUp, fov]);
    await page.evaluate(() => { window.__game.cruise(false); window.__game.drive({ brake: 1 }); });
    await settle(3500);
    await page.evaluate(() => { window.__game.game.timeScale = 0; });   // freeze the world for the close-ups
    await orbit(0.75, 5.6, 1.4, 0.6, 40); await settle(1500); await snap('car-front');
    await orbit(Math.PI - 0.7, 5.6, 1.6, 0.6, 40); await settle(1500); await snap('car-rear');
    await orbit(1.57, 3.2, 1.5, 0.75, 45); await settle(1500); await snap('car-side');
    await page.evaluate(() => { window.__game.game.timeScale = 1; window.__game.drive(null); window.__game.play(); window.__game.exitCar(); });
    await settle(2500);
    await page.evaluate(() => { window.__game.game.timeScale = 0; });
    await orbit(0, 3.0, 1.3, 1.05, 40); await settle(1500); await snap('hero-front');
    await orbit(1.57, 3.0, 1.3, 1.05, 40); await settle(800); await snap('hero-side');
    await orbit(Math.PI, 3.0, 1.3, 1.05, 40); await settle(800); await snap('hero-back');
    await orbit(0.2, 1.1, 1.62, 1.6, 35); await settle(800); await snap('hero-face');
  }
} catch (e) {
  log.push('[tool-error] ' + e.message);
  console.error(e);
  await page.screenshot({ path: path.join(out, 'error.png') }).catch(() => {});
}
flush();
await browser.close();
console.log('out', out);
