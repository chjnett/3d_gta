import { chromium } from 'playwright';
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan,WebGPU', '--ignore-gpu-blocklist', '--use-angle=metal'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.on('pageerror', (e) => console.log('ERR', e.message));
await page.goto('http://localhost:5173/?hud=0&weather=clear' + (process.env.Q ?? ''), { waitUntil: 'load' });
await page.waitForFunction(() => window.__worldTaste?.ready, null, { timeout: 60000 });
await page.evaluate(() => window.__worldTaste.ready);
await page.evaluate(() => { const g = window.__game; g.cruise(false); g.pauseClock(true); g.view('third'); });
await page.waitForTimeout(1500);
const shots = JSON.parse(process.argv[2]);
for (const [name, az, dist, up, lookUp, fov] of shots) {
  await page.evaluate(([az, dist, up, lookUp, fov]) => {
    const g = window.__game, c = g.camera, v = g.game.vehicle, t = v.position;
    g.game.timeScale = 0; g.game.freeCam = {};
    const a = v.yaw + az;
    c.position.set(t.x + Math.sin(a) * dist, t.y + up, t.z + Math.cos(a) * dist);
    c.lookAt(t.x, t.y + lookUp, t.z); c.fov = fov; c.updateProjectionMatrix();
  }, [az, dist, up, lookUp, fov]);
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${process.env.OUT ?? '/private/tmp/claude-501/s/464506202148/scratchpad'}/${name}.png` });
}
await browser.close();
