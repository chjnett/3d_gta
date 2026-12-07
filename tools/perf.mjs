// Frame-time probe: breaks draw calls down by mesh name and times frames with systems switched off.
import { chromium } from 'playwright';
const url = process.argv[2] || 'http://localhost:5173/';
const browser = await chromium.launch({ channel: 'chrome', headless: !process.argv.includes('--headed'), args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--use-angle=metal'] });
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
page.on('pageerror', (e) => console.log('pageerror', e.message));
await page.goto(url + '?hud=0&weather=clear', { waitUntil: 'load' });
await page.waitForFunction(() => window.__worldTaste?.ready);
await page.evaluate(() => window.__worldTaste.ready);
await page.evaluate(() => window.__worldTaste.setCamera('hero'));
await page.waitForTimeout(3000);
const breakdown = await page.evaluate(() => {
  const by = {};
  window.__game.scene.traverseVisible((o) => {
    if (!o.isMesh) return;
    const k = o.name || o.type;
    const g = o.geometry;
    const tris = (g.index ? g.index.count : g.attributes.position.count) / 3 * (o.count ?? g.instanceCount ?? 1);
    by[k] = by[k] || { meshes: 0, tris: 0, cast: 0 };
    by[k].meshes++; by[k].tris += tris; by[k].cast += o.castShadow ? 1 : 0;
  });
  return Object.entries(by).sort((a, b) => b[1].tris - a[1].tris).map(([k, v]) => `${k.padEnd(14)} meshes ${String(v.meshes).padStart(4)} cast ${String(v.cast).padStart(4)} tris ${(v.tris / 1e3).toFixed(0)}k`).join('\n');
});
console.log(breakdown);
async function time(label, setup) {
  await page.evaluate(setup);
  await page.waitForTimeout(1500);
  const r = await page.evaluate(() => new Promise((res) => {
    const t = []; let last = performance.now();
    const f = () => { const n = performance.now(); t.push(n - last); last = n; if (t.length < 40) requestAnimationFrame(f); else res(t); };
    requestAnimationFrame(f);
  }));
  r.sort((a, b) => a - b);
  const info = await page.evaluate(() => window.__worldTaste.stats());
  console.log(`${label.padEnd(26)} median ${r[20].toFixed(1)} ms  draws ${info.drawCalls}`);
}
const S = 'const s=window.__game.scene;';
await time('all on', () => {});
await time('no grass', `${S} s.getObjectByName('grass').visible=false`);
await time('no ocean mirror', `${S} s.getObjectByName('ocean').visible=false`);
await time('no shadows', `${S} window.__game.renderer.shadowMap.enabled=false; s.traverse(o=>{if(o.isLight)o.castShadow=false})`);
await time('no props', `${S} s.getObjectByName('chunks').children.forEach(c=>{if(c.isGroup)c.visible=false})`);
await time('no buildings', `${S} s.getObjectByName('chunks').children.forEach(c=>{if(c.name==='buildings')c.visible=false})`);
await browser.close();
