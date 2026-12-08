// Wanted / police / pistol smoke test against the dev server: shoot a passer-by (stars), let the police come
// (cruisers, officers, shots at the player), shoot an officer, then wait for BUSTED or WASTED and the respawn.
//   node tools/combat-test.mjs            (OUT=dir for screenshots)
import { chromium } from 'playwright';
const OUT = process.env.OUT ?? '.';
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan,WebGPU', '--ignore-gpu-blocklist', '--use-angle=metal'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('pageerror', (e) => { errors.push(e.message); console.log('ERR', e.message); });
page.on('console', (m) => { if (m.type() === 'error') console.log('console', m.text()); });
await page.goto('http://localhost:5173/?start=foot&weather=clear&time=13' + (process.env.Q ?? ''), { waitUntil: 'load' });
await page.waitForFunction(() => window.__worldTaste?.ready, null, { timeout: 90000 });
await page.evaluate(() => window.__worldTaste.ready);
await page.evaluate(() => { window.__game.pauseClock(true); window.__game.hud.toggleHelp(false); });
const log = (label, v) => console.log(label.padEnd(26), JSON.stringify(v));
const snap = () => page.evaluate(() => {
  const g = window.__game, c = g.combat;
  return { stars: c.wanted.stars, heat: Math.round(c.wanted.state.heat), hp: Math.round(c.state.health), clip: c.state.clip, reserve: c.state.reserve, phase: c.state.phase,
    cruisers: c.police.cars.map((k) => ({ mode: k.mode, crew: k.crew, d: Math.round(k.root.position.distanceTo(g.player.position)), v: +k.speed.toFixed(1) })),
    officers: c.police.officers.map((o) => ({ st: o.state, hp: o.hp, d: Math.round(o.feet.distanceTo(g.player.position)), los: o.los })), pos: g.player.position.toArray().map(Math.round) };
});

/** Point the camera from just behind the player's head at a target, the way the rig would when aiming. */
async function aimAt(expr) {
  return page.evaluate((expr) => {
    const g = window.__game, T = g.camera.position.constructor;
    const target = new Function('g', `return ${expr}`)(g);
    if (!target) return false;
    const p = g.player.position, to = new T(target.x, target.y + 1.3, target.z);
    const back = new T(p.x - to.x, 0, p.z - to.z).normalize();
    g.game.freeCam = {};
    g.camera.position.set(p.x + back.x * 2.5, p.y + 1.7, p.z + back.z * 2.5);
    g.camera.lookAt(to);
    g.camera.updateMatrixWorld();
    return true;
  }, expr);
}

// 1. stand in the middle of the nearest junction, then shoot the nearest passer-by in clear view
await page.evaluate(() => { const g = window.__game, p = g.player.position, B = 96; g.teleport(Math.round(p.x / B) * B + 2, Math.round(p.z / B) * B + 2); });
const ped = await page.waitForFunction(() => {
  const g = window.__game, p = g.player.position, T = p.constructor;
  const eye = new T(p.x, p.y + 1.5, p.z);
  for (const q of g.peds.peds) {
    if (q.state !== 'walk' || q.pos.distanceTo(p) > 40) continue;
    const to = new T(q.pos.x, q.pos.y + 1.3, q.pos.z), d = to.clone().sub(eye);
    const hit = g.physics.castRay(eye, d.clone().normalize(), d.length(), [g.player.body.handle]);
    if (!hit) return g.peds.peds.indexOf(q);
  }
  return false;
}, null, { timeout: 30000, polling: 500 }).then((h) => h.jsonValue()).catch(() => null);
log('ped index', ped);
if (ped !== null) {
  await aimAt(`g.peds.peds[${ped}].pos`);
  await page.evaluate(() => { window.__game.combat.aim(true); window.__game.combat.fire(1); });
  await page.waitForTimeout(700);
  log('ped state after shot', await page.evaluate((i) => window.__game.peds.peds[i]?.state, ped));
}
await page.evaluate(() => { window.__game.combat.aim(false); window.__game.play(); });
log('after ped shot', await snap());
await page.screenshot({ path: `${OUT}/combat-1-shot.png` });

// 2. heat up to three stars and let the police arrive
await page.evaluate(() => window.__game.combat.setWanted(3));
for (let t = 0; t < 8; t++) {
  await page.waitForTimeout(2500);
  log(`t+${(t + 1) * 2.5}s`, await snap());
  const s = await snap();
  if (s.officers.length && t >= 3) break;
}
await page.screenshot({ path: `${OUT}/combat-2-police.png` });

// 3. shoot the nearest officer (twice, they take three hits)
const off = await page.evaluate(() => {
  const g = window.__game, p = g.player.position;
  const list = g.combat.police.officers.filter((o) => o.state !== 'down').sort((a, b) => a.feet.distanceTo(p) - b.feet.distanceTo(p));
  return list.length ? g.combat.police.officers.indexOf(list[0]) : null;
});
if (off !== null) {
  for (let k = 0; k < 3; k++) {
    await aimAt(`g.combat.police.officers[${off}]?.feet`);
    await page.evaluate(() => { window.__game.combat.aim(true); window.__game.combat.fire(1); });
    await page.waitForTimeout(350);
  }
  log('officer after 3 shots', await page.evaluate((i) => { const o = window.__game.combat.police.officers[i]; return o && { st: o.state, hp: o.hp }; }, off));
  await page.screenshot({ path: `${OUT}/combat-3-officer.png` });
  await page.evaluate(() => { window.__game.combat.aim(false); window.__game.play(); });
}

// 4. stand still: the police shoot or arrest; wait for the end and the respawn
let ended = null;
for (let t = 0; t < 20; t++) {
  await page.waitForTimeout(1500);
  const s = await snap();
  if (s.phase !== 'play' && !ended) { ended = s.phase; log('ENDED', s); await page.screenshot({ path: `${OUT}/combat-4-${s.phase}.png` }); }
  if (ended && s.phase === 'play') { log('respawned', s); break; }
  if (!ended && t % 2 === 0) log(`wait ${t}`, s);
}
log('errors', errors);
await browser.close();
