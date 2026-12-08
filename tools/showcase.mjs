// Before/after shots of traffic vehicles and street facades: node tools/showcase.mjs [shots...]
// shots: bus, busrear, moto, street, villa, apt, downtown (default: all). OUT=dir sets where PNGs go.
// Vehicles are found among the live traffic agents (the game is frozen once one is close), so this exercises
// the real traffic integration rather than a staged model.
import { chromium } from 'playwright';
const out = process.env.OUT ?? '.';
const want = new Set(process.argv.slice(2).length ? process.argv.slice(2) : ['bus', 'busrear', 'moto', 'street', 'villa', 'apt', 'downtown']);
const hour = Number(process.env.HOUR ?? 14);
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan,WebGPU', '--ignore-gpu-blocklist', '--use-angle=metal'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.on('pageerror', (e) => console.log('ERR', e.message));
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log(m.type(), m.text().slice(0, 300)); });
await page.goto(`http://localhost:5173/?hud=0&weather=clear&start=foot&buses=${process.env.BUSES ?? 10}`, { waitUntil: 'load' });
await page.waitForFunction(() => window.__worldTaste?.ready, null, { timeout: 90000 });
await page.evaluate(() => window.__worldTaste.ready);
await page.evaluate((h) => { const g = window.__game; g.pauseClock(true); g.setHour(h); }, hour);

/** Vite reloads the page when another file changes: wait for the game again and restore the clock. */
async function ensure() {
  if (await page.evaluate(() => !!window.__game?.gen)) return;
  await page.waitForFunction(() => window.__worldTaste?.ready && window.__game?.gen, null, { timeout: 90000 });
  await page.evaluate(() => window.__worldTaste.ready);
  await page.evaluate((h) => { const g = window.__game; g.pauseClock(true); g.setHour(h); }, hour);
}

/** Find a block of a type near downtown; returns the street-side camera for it. */
const streetShot = (type, pick = 0) => page.evaluate(([want, pick]) => {
  const g = window.__game, gen = g.gen, B = 96;
  const type = want === 'apt' ? 'residential' : want;
  const ci = Math.round(gen.DT.x / B), cj = Math.round(gen.DT.z / B);
  let n = 0;
  for (let r = 0; r < 14; r++) for (let bi = ci - r; bi <= ci + r; bi++) for (let bj = cj - r; bj <= cj + r; bj++) {
    if (Math.max(Math.abs(bi - ci), Math.abs(bj - cj)) !== r) continue;
    const b = gen.block(bi, bj);
    if (b.type !== type || !b.buildings.length) continue;
    if (want === 'apt' && b.buildings[0].style !== 9) continue;
    if (want === 'residential' && b.buildings[0].style === 9) continue;
    if (n++ < pick) continue;
    const x = bi * B + 4, z = bj * B + 14;
    return { x, z, look: [bi * B + 13, z + 40] };
  }
  return null;
}, [type, pick]);

async function frame(name, cam) {
  await page.evaluate(([cx, cy, cz, lx, ly, lz, fov]) => {
    const g = window.__game, c = g.camera;
    g.game.freeCam = {};
    c.position.set(cx, g.gen.heightAt(cx, cz) + cy, cz);
    c.lookAt(lx, g.gen.heightAt(lx, lz) + ly, lz); c.fov = fov; c.updateProjectionMatrix();
  }, cam);
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${out}/${name}.png` });
  console.log('shot', name);
}

for (const [name, type, pick, up] of [['street', 'midtown', 0, 1.7], ['villa', 'residential', 1, 1.7], ['apt', 'apt', 0, 1.7], ['downtown', 'downtown', 0, 1.7]]) {
  if (!want.has(name)) continue;
  await ensure();
  const s = await streetShot(type, pick);
  if (!s) { console.log('no block for', name); continue; }
  await page.evaluate(([x, z]) => { const g = window.__game; g.game.freeCam = null; window.__worldTaste.setTimeScale?.(1); g.teleport(x, z); }, [s.x, s.z]);
  await page.waitForTimeout(6000);
  await frame(name, [s.x, up, s.z, s.look[0], name === 'downtown' ? 20 : 7, s.look[1], 60]);
}

/** style:<id>[:pick] shots: the street in front of a building of that style (gen.js STYLE ids), seen at an angle. */
for (const w of want) {
  if (!w.startsWith('style')) continue;
  const [, id, pick = 0] = w.split(':').map(Number);
  await ensure();
  const shot = await page.evaluate(([id, pick]) => {
    const g = window.__game, gen = g.gen, B = 96;
    const ci = Math.round(gen.DT.x / B), cj = Math.round(gen.DT.z / B);
    let n = 0;
    for (let r = 0; r < 16; r++) for (let bi = ci - r; bi <= ci + r; bi++) for (let bj = cj - r; bj <= cj + r; bj++) {
      if (Math.max(Math.abs(bi - ci), Math.abs(bj - cj)) !== r) continue;
      for (const b of gen.block(bi, bj).buildings) {
        if (b.style !== id || b.y0 > gen.heightAt(b.x, b.z) + 1 || b.w < 8 || b.d < 8) continue;
        // the face nearest a street centre line
        const faces = [[1, 0, (bi + 1) * B - (b.x + b.w / 2)], [-1, 0, b.x - b.w / 2 - bi * B], [0, 1, (bj + 1) * B - (b.z + b.d / 2)], [0, -1, b.z - b.d / 2 - bj * B]];
        faces.sort((a, c) => a[2] - c[2]);
        const [nx, nz, gap] = faces[0];
        if (gap > 20) continue;
        if (n++ < pick) continue;
        const fx = b.x + nx * (b.w / 2 + gap - 2), fz = b.z + nz * (b.d / 2 + gap - 2);
        const side = 14;
        return { cam: [fx + nz * side, 1.7, fz - nx * side], look: [b.x + nx * b.w / 2, Math.min(b.h * 0.45, 9), b.z + nz * b.d / 2], h: b.h };
      }
    }
    return null;
  }, [id, pick]);
  if (!shot) { console.log('no building of style', id); continue; }
  await page.evaluate(([x, z]) => { const g = window.__game; g.game.freeCam = null; window.__worldTaste.setTimeScale?.(1); g.teleport(x, z); }, [shot.cam[0], shot.cam[2]]);
  await page.waitForTimeout(6000);
  await frame(w.replace(/:/g, '-'), [...shot.cam, ...shot.look, 62]);
}

/** Walk next to the nearest agent matching `kind`, freeze the world, frame it from its own local offset. */
async function vehicleShot(name, kind, off, look, fov = 50) {
  await ensure();
  await page.evaluate(() => { const g = window.__game; g.game.freeCam = null; window.__worldTaste.setTimeScale(1); });
  let found = false;
  for (let tries = 0; tries < 12 && !found; tries++) {
    found = await page.evaluate(([kind]) => {
      const g = window.__game, p = g.player.position;
      const list = g.traffic.agents.filter((a) => (kind === 'bus' ? a.bus && !a.stopHere : kind === 'moto' ? a.moto : !a.bus && !a.moto) && !a.turn && a.speed > 2);
      if (!list.length) return false;
      list.sort((a, b) => a.pos.distanceTo(p) - b.pos.distanceTo(p));
      const a = list[0];
      g.teleport(a.pos.x + Math.cos(a.yaw) * 9, a.pos.z - Math.sin(a.yaw) * 9);
      window.__shotAgent = a;
      return true;
    }, [kind]);
    if (!found) await page.waitForTimeout(2000);
  }
  if (!found) { console.log('no agent for', name); return; }
  await page.waitForTimeout(3000);   // chunks round the new spot
  await page.evaluate(([off, look, fov]) => {
    const g = window.__game, a = window.__shotAgent, c = g.camera;
    window.__worldTaste.setTimeScale(0);
    g.game.freeCam = {};
    const s = Math.sin(a.yaw), co = Math.cos(a.yaw);
    const w = ([x, y, z]) => [a.pos.x + x * co + z * s, a.pos.y + y, a.pos.z - x * s + z * co];
    c.position.set(...w(off)); c.lookAt(...w(look)); c.fov = fov; c.updateProjectionMatrix();
  }, [off, look, fov]);
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${out}/${name}.png` });
  console.log('shot', name);
}
if (want.has('bus')) await vehicleShot('bus', 'bus', [5.5, 2.0, 11], [0, 1.5, 0.5], 50);
if (want.has('buskerb')) await vehicleShot('buskerb', 'bus', [-4.2, 1.7, 7.5], [0, 1.4, 1], 55);
if (want.has('busrear')) await vehicleShot('busrear', 'bus', [4.5, 2.2, -11], [0, 1.6, 0], 50);
if (want.has('moto')) await vehicleShot('moto', 'moto', [-2.6, 1.3, 3.2], [0, 0.9, 0], 45);
await browser.close();
