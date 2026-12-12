// The HUD: a rotating minimap (bottom left) drawn from the baked height map and the street grid, the clock and
// weather (top right), the district name when it changes (bottom right), speed in a car, the E prompt, and a
// controls card. ?hud=0 hides all of it.
import { MAP, BLOCK, GRID } from '../world/gen.js';

const WEATHER_LABEL = { clear: 'Clear', cloudy: 'Overcast', rain: 'Rain', fog: 'Fog' };

export function createHUD({ gen, mapHeights, enabled = true }) {
  const root = document.getElementById('hud-root');
  if (!enabled) { root.remove(); return { update() {}, toast() {}, setPrompt() {}, toggleHelp() {}, setCombat() {}, banner() {}, hurt() {}, visible: false }; }
  const $ = (id) => document.getElementById(id);
  const mini = $('minimap'), ctx = mini.getContext('2d');
  const dpr = Math.min(2, devicePixelRatio || 1);
  const MW = 236, MH = 160;
  mini.width = MW * dpr; mini.height = MH * dpr;
  mini.style.width = `${MW}px`; mini.style.height = `${MH}px`;

  // bake the map once: water, beach, land by height, city blocks, streets
  const { size, extent } = MAP;
  const base = document.createElement('canvas');
  base.width = base.height = size;
  const b = base.getContext('2d');
  const img = b.createImageData(size, size);
  const step = (extent * 2) / size;
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    const h = mapHeights[j * size + i];
    const x = -extent + (i + 0.5) * step, z = -extent + (j + 0.5) * step;
    let c;
    if (h < 0) { const d = Math.min(1, -h / 25); c = [62 - d * 22, 104 - d * 30, 128 - d * 26]; }
    else if (h < 3.2 && z - gen.coastZ(x) > -170) c = [196, 184, 148];
    else if (gen.cityMask(x, z) > 0.55) c = [92, 96, 98];
    else { const t = Math.min(1, h / 420); c = [96 + t * 60, 108 + t * 40, 74 + t * 50]; }
    const o = (j * size + i) * 4;
    img.data[o] = c[0]; img.data[o + 1] = c[1]; img.data[o + 2] = c[2]; img.data[o + 3] = 255;
  }
  b.putImageData(img, 0, 0);
  const toMap = (v) => (v + extent) / step;
  b.strokeStyle = '#d9d6cc';
  b.lineWidth = 14 / step * 1.6;
  b.lineCap = 'square';
  for (let j = -GRID / 2; j < GRID / 2; j++) for (let i = -GRID / 2; i < GRID / 2; i++) {
    if (gen.edgeX(i, j)) { b.beginPath(); b.moveTo(toMap(i * BLOCK), toMap(j * BLOCK)); b.lineTo(toMap((i + 1) * BLOCK), toMap(j * BLOCK)); b.stroke(); }
    if (gen.edgeZ(i, j)) { b.beginPath(); b.moveTo(toMap(i * BLOCK), toMap(j * BLOCK)); b.lineTo(toMap(i * BLOCK), toMap((j + 1) * BLOCK)); b.stroke(); }
  }

  let zone = '', zoneTimer = 0, help = false;
  // wanted stars, health, ammo, crosshair, the arrest bar, the hurt flash and the BUSTED / WASTED banner
  const wantedEl = $('hud-wanted'), stars = [...wantedEl.children], ammoEl = $('hud-ammo'), healthEl = $('hud-health'), crossEl = $('hud-cross');
  const bustEl = $('hud-bust'), hurtEl = $('hud-hurt'), bannerEl = $('hud-banner');
  const last = {};
  const put = (key, v, fn) => { if (last[key] !== v) { last[key] = v; fn(v); } };
  const metroEl = $('hud-metro');
  const clock = $('hud-clock'), weather = $('hud-weather'), zoneEl = $('hud-zone'), speedEl = $('hud-speed'), prompt = $('hud-prompt'), helpEl = $('hud-help'), cruiseEl = $('hud-cruise');

  function drawMinimap(px, pz, camYaw, playerYaw, zoom, blips) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, MW, MH);
    ctx.save();
    roundRect(ctx, 0, 0, MW, MH, 10);
    ctx.clip();
    ctx.fillStyle = '#2d4c5e';
    ctx.fillRect(0, 0, MW, MH);
    ctx.translate(MW / 2, MH * 0.62);
    ctx.rotate(camYaw);
    const s = zoom / step;   // map pixels per screen pixel
    ctx.scale(1 / s * 1, 1 / s * 1);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(base, -toMap(px), -toMap(pz));
    // blips
    for (const bl of blips) {
      ctx.fillStyle = bl.color;
      ctx.beginPath(); ctx.arc(toMap(bl.x) - toMap(px), toMap(bl.z) - toMap(pz), 3.2 * s / 1, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
    // player arrow, pointing where the player faces relative to the camera
    ctx.save();
    ctx.translate(MW / 2, MH * 0.62);
    ctx.rotate(camYaw - playerYaw + Math.PI);
    ctx.fillStyle = '#f4f1ea'; ctx.strokeStyle = 'rgba(0,0,0,0.6)'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(0, -8); ctx.lineTo(6, 6); ctx.lineTo(0, 3); ctx.lineTo(-6, 6); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.restore();
    // north marker on the rim
    const ang = camYaw + Math.PI;
    const nx = MW / 2 + Math.sin(-ang) * 0, ny = 0;
    ctx.save();
    ctx.translate(MW / 2, MH * 0.62);
    const r = 70;
    const dx = Math.sin(camYaw) * r * -1, dy = -Math.cos(camYaw) * r;
    ctx.translate(Math.max(-MW / 2 + 10, Math.min(MW / 2 - 10, -dx)), Math.max(-MH * 0.62 + 10, Math.min(MH * 0.38 - 10, dy)));
    ctx.fillStyle = 'rgba(0,0,0,0.55)'; ctx.beginPath(); ctx.arc(0, 0, 8, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.font = 'bold 10px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('N', 0, 0.5);
    ctx.restore();
    void nx; void ny;
  }

  return {
    visible: true,
    update(dt, s) {
      drawMinimap(s.x, s.z, s.camYaw, s.playerYaw, s.inCar ? 2.4 + Math.min(2.5, Math.abs(s.speed) * 0.05) : 1.5, s.blips ?? []);
      const h = Math.floor(s.hour), m = Math.floor((s.hour % 1) * 60);
      clock.textContent = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
      weather.textContent = WEATHER_LABEL[s.weather] ?? s.weather;
      if (s.zone !== zone) { zone = s.zone; zoneTimer = 4.5; zoneEl.textContent = zone; zoneEl.classList.add('show'); }
      if (zoneTimer > 0 && (zoneTimer -= dt) <= 0) zoneEl.classList.remove('show');
      speedEl.classList.toggle('show', s.inCar);
      cruiseEl.classList.toggle('show', s.inCar);
      cruiseEl.classList.toggle('on', !!s.cruise);
      if (s.inCar) speedEl.querySelector('b').textContent = Math.round(Math.abs(s.speed) * 3.6);
    },
    setPrompt(text) {
      prompt.classList.toggle('show', !!text);
      if (text) prompt.innerHTML = `<kbd>E</kbd> ${text}`;
    },
    setCombat(c) {
      put('stars', c.stars, (n) => stars.forEach((el, i) => el.classList.toggle('on', i < n)));
      put('search', c.searching, (on) => wantedEl.classList.toggle('search', on));
      put('hp', Math.round(c.health), (hp) => { healthEl.firstElementChild.style.width = `${hp}%`; healthEl.classList.toggle('low', hp < 30); });
      put('armed', c.armed, (on) => ammoEl.classList.toggle('show', on));
      put('clip', c.clip, (n) => { ammoEl.querySelector('b').textContent = n; });
      put('reserve', c.reserve, (n) => { ammoEl.querySelector('span').textContent = n; });
      put('reload', c.reloading, (on) => ammoEl.classList.toggle('reload', on));
      put('cross', c.crosshair, (on) => crossEl.classList.toggle('show', on));
      put('bust', Math.round(c.bust * 50), (b) => { bustEl.classList.toggle('show', b > 0); bustEl.querySelector('i').style.width = `${b * 2}%`; });
    },
    /** A big BUSTED / WASTED over the screen; null clears it. */
    banner(text, kind) {
      bannerEl.textContent = text ?? '';
      bannerEl.className = text ? `show ${kind ?? ''}` : '';
    },
    /** A red flash at the edges when hurt (0..1). */
    hurt(amount = 0.6) {
      hurtEl.style.transition = 'none';
      hurtEl.style.opacity = String(Math.min(1, 0.35 + amount));
      requestAnimationFrame(() => { hurtEl.style.transition = 'opacity .7s'; hurtEl.style.opacity = '0'; });
    },
    toast(text) { zone = text; zoneTimer = 4; zoneEl.textContent = text; zoneEl.classList.add('show'); },
    toggleHelp(force) { help = force ?? !help; helpEl.classList.toggle('show', help); },
    /** The subway line strip while riding: { stations: [name], at, next, dest } (indices, -1 for none); null hides it. */
    setMetro(m) {
      const key = m ? `${m.stations.join()}|${m.at}|${m.next}|${m.dest}` : '';
      put('metro', key, () => {
        metroEl.classList.toggle('show', !!m);
        if (!m) return;
        const chips = m.stations.map((n, i) => `<span class="${[i === m.at ? 'at' : '', i === m.next && i !== m.at ? 'next' : '', i === m.dest ? 'dest' : ''].join(' ')}"><kbd>${i + 1}</kbd>${n}</span>`);
        metroEl.innerHTML = `<b class="ln">2</b>${chips.join('<i>›</i>')}<small>${m.dest >= 0 ? `${m.stations[m.dest]}역에서 내립니다` : '숫자키로 내릴 역 선택'} · <kbd>V</kbd> 시점 · <kbd>E</kbd> 역에서 내리기</small>`;
      });
    },
  };
}

function roundRect(c, x, y, w, h, r) {
  c.beginPath();
  c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r);
  c.closePath();
}
