import { chromium } from 'playwright';
import { writeFileSync } from 'node:fs';
const url = process.argv[2] ?? 'http://localhost:5173/?world=han';
const out = process.argv[3] ?? '/private/tmp/han-check';
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--use-angle=metal'] });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(url);
  await page.waitForFunction(() => window.__worldTaste?.ready, null, { timeout: 150000 });
  await page.evaluate(() => window.__worldTaste.ready);
  await page.waitForTimeout(2000);
  const perf = await page.evaluate(() => new Promise(resolve => {
    const samples = []; let last = performance.now();
    function sample() { const t = performance.now(); samples.push(t - last); last = t;
      if (samples.length < 60) requestAnimationFrame(sample); else resolve(samples); }
    requestAnimationFrame(sample);
  }));
  perf.sort((a, b) => a - b);
  const stats = await page.evaluate(() => {
    const g = window.__game, i = g.renderer.info;
    return { backend: g.renderer.backend.isWebGPUBackend ? 'WebGPU' : 'WebGL2', drawCalls: i.render.calls,
      triangles: i.render.triangles, geometries: i.memory.geometries, textures: i.memory.textures,
      mode: g.game.mode, car: g.game.vehicle?.name, pos: g.game.vehicle?.position.toArray(), gis: g.provider?.data.report };
  });
  await page.screenshot({ path: `${out}.png` });
  if (url.includes('world=han')) {
    const drive = await page.evaluate(() => {
      const g = window.__game, v = g.game.vehicle;
      const start = v.position.clone();
      g.pauseLoop(true); g.drive({ throttle: 0.6 });
      for (let i = 0; i < 150; i++) g.frame(1 / 60);
      g.drive(null);
      return { distance: v.position.distanceTo(start), speed: v.speed, y: v.position.y, roadHeight: g.spawn.y };
    });
    stats.drive = drive;
    if (drive.distance < 1 || drive.y < drive.roadHeight - 3) errors.push('Car failed free-physics bridge drive');
    await page.screenshot({ path: `${out}-drive.png` });
  }
  const report = { url, viewport: [1280, 720], medianFrameMs: perf[30], p95FrameMs: perf[57], ...stats, errors };
  writeFileSync(`${out}.json`, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  if (errors.length) process.exitCode = 1;
} finally { await browser.close(); }
