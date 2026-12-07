// Free camera shots anywhere: node tools/view.mjs '[["name", camX, camY, camZ, lookX, lookY, lookZ, hour, fov?]]'
// camY / lookY are metres above the ground under each point.
import { chromium } from 'playwright';
const out = process.env.OUT ?? '.';
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan,WebGPU', '--ignore-gpu-blocklist', '--use-angle=metal'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.on('pageerror', (e) => console.log('ERR', e.message));
await page.goto('http://localhost:5173/?hud=0&weather=clear&start=foot', { waitUntil: 'load' });
await page.waitForFunction(() => window.__worldTaste?.ready, null, { timeout: 90000 });
await page.evaluate(() => window.__worldTaste.ready);
for (const [name, cx, cy, cz, lx, ly, lz, hour, fov = 55] of JSON.parse(process.argv[2])) {
  await page.evaluate(([cx, cz, hour]) => { const g = window.__game; g.pauseClock(true); g.setHour(hour); g.teleport(cx, cz); }, [cx, cz, hour]);
  await page.waitForTimeout(5000);
  await page.evaluate(([cx, cy, cz, lx, ly, lz, fov]) => {
    const g = window.__game, c = g.camera;
    g.game.freeCam = {};
    c.position.set(cx, g.gen.heightAt(cx, cz) + cy, cz);
    c.lookAt(lx, g.gen.heightAt(lx, lz) + ly, lz); c.fov = fov; c.updateProjectionMatrix();
  }, [cx, cy, cz, lx, ly, lz, fov]);
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${out}/${name}.png` });
}
await browser.close();
