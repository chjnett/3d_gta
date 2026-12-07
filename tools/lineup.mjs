// A row of passers-by in front of the camera, for checking the wardrobe. node tools/lineup.mjs [district] [firstSeed]
import { chromium } from 'playwright';
const district = process.argv[2] ?? 'midtown', first = Number(process.argv[3] ?? 1);
const out = process.env.OUT ?? '.';
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan,WebGPU', '--ignore-gpu-blocklist', '--use-angle=metal'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 800 } });
page.on('pageerror', (e) => console.log('ERR', e.message));
await page.goto('http://localhost:5173/?hud=0&weather=clear&start=foot&peds=0&traffic=0', { waitUntil: 'load' });
await page.waitForFunction(() => window.__worldTaste?.ready, null, { timeout: 60000 });
await page.evaluate(() => window.__worldTaste.ready);
await page.evaluate(async ([district, first]) => {
  const g = window.__game;
  g.pauseClock(true); g.setHour(15);
  const { createHuman } = await import('/characters/human.js');
  const p = g.player.position, yaw = g.player.state.yaw;
  const fx = Math.sin(yaw), fz = Math.cos(yaw), rx = Math.cos(yaw), rz = -Math.sin(yaw);
  for (let k = 0; k < 8; k++) {
    const h = createHuman(first + k, { district });
    const o = (k - 3.5) * 0.85;
    const x = p.x + fx * 4 + rx * o, z = p.z + fz * 4 + rz * o;
    h.mesh.position.set(x, g.gen.heightAt(x, z), z);
    h.mesh.rotation.y = yaw + Math.PI;
    g.scene.add(h.mesh);
  }
  g.player.human.mesh.visible = false;
  g.game.freeCam = {};
  const c = g.camera;
  const gy = g.gen.heightAt(p.x + fx * 4, p.z + fz * 4);
  c.position.set(p.x + fx * 0.6, gy + 1.4, p.z + fz * 0.6);
  c.lookAt(p.x + fx * 4, gy + 0.95, p.z + fz * 4); c.fov = 40; c.updateProjectionMatrix();
}, [district, first]);
await page.waitForTimeout(1500);
await page.screenshot({ path: `${out}/lineup-${district}-${first}.png` });
await browser.close();
