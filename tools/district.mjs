// Look at blocks from above a street corner. node tools/district.mjs '[["name",bi,bj,height,hour],...]'
import { chromium } from 'playwright';
const out = process.env.OUT ?? '.';
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan,WebGPU', '--ignore-gpu-blocklist', '--use-angle=metal'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.on('pageerror', (e) => console.log('ERR', e.message));
await page.goto('http://localhost:5173/?hud=0&weather=clear&start=foot', { waitUntil: 'load' });
await page.waitForFunction(() => window.__worldTaste?.ready, null, { timeout: 60000 });
await page.evaluate(() => window.__worldTaste.ready);
for (const [name, bi, bj, up, hour] of JSON.parse(process.argv[2])) {
  await page.evaluate(([bi, bj, hour]) => { const g = window.__game; g.pauseClock(true); g.setHour(hour); g.teleport(bi * 96 - 4, bj * 96 - 4); }, [bi, bj, hour]);
  await page.waitForTimeout(6000);
  await page.evaluate(([bi, bj, up]) => {
    const g = window.__game, c = g.camera;
    g.game.freeCam = {};
    const x = bi * 96 - 6, z = bj * 96 - 6, y = g.gen.heightAt(x, z);
    c.position.set(x, y + up, z);
    c.lookAt(bi * 96 + 48, y + Math.min(up, 8) * 0.5, bj * 96 + 48); c.fov = 60; c.updateProjectionMatrix();
  }, [bi, bj, up]);
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${out}/${name}.png` });
}
await browser.close();
