// LED video screens: the big 전광판 on downtown walls and the ad panels on bus shelters. Clips come from
// public/videos/screens/manifest.json (short seamless loops, made offline: tools/video/), each a muted looping
// <video> shared by every screen that shows it. Until those exist, six animated canvas ads stand in.
// A clip only plays while one of its screens was drawn in the last second within PLAY_DIST of the camera; the
// rest hold their last frame. Up close the picture breaks into LED dots.
import * as THREE from 'three/webgpu';
import { texture, uv, vec2, float, fract, smoothstep, length, fwidth, mix } from 'three/tsl';

const PLAY_DIST = 260;
const FALLBACK = 6;
const FONT = "'Apple SD Gothic Neo', 'Noto Sans KR', 'Malgun Gothic', sans-serif";

// ------------------------------------------------------------------ stand-in clips (generic, no brands)
const ADS = [
  (x, t, W, H) => {   // cosmetics: pastel wash, a bottle turning, copy sliding in
    const g = x.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, `hsl(${330 + Math.sin(t * 0.5) * 20},70%,82%)`); g.addColorStop(1, `hsl(${20 + Math.sin(t * 0.4) * 20},80%,86%)`);
    x.fillStyle = g; x.fillRect(0, 0, W, H);
    const bw = 60 + Math.abs(Math.sin(t)) * 30;
    x.fillStyle = '#ffffff'; x.fillRect(W * 0.7 - bw / 2, H * 0.25, bw, H * 0.6);
    x.fillStyle = '#e48aa8'; x.fillRect(W * 0.7 - bw / 2, H * 0.25, bw, 26);
    text(x, '촉촉한 하루', W * 0.32 - Math.max(0, 1.2 - (t % 6)) * 200, H * 0.45, 52, '#5a2a3a');
    text(x, '신제품 출시', W * 0.32, H * 0.68, 30, '#8a4a5a', (t % 6) > 1.5 ? 1 : 0);
  },
  (x, t, W, H) => {   // chicken: hot red and yellow, bouncing "1+1"
    x.fillStyle = Math.floor(t * 2) % 2 ? '#d32f2f' : '#c62828'; x.fillRect(0, 0, W, H);
    x.fillStyle = '#ffd600';
    for (let k = 0; k < 10; k++) { const a = t * 0.6 + k * 0.63; x.beginPath(); x.moveTo(W / 2, H / 2); x.arc(W / 2, H / 2, W, a, a + 0.3); x.fill(); }
    text(x, '치킨 1+1', W / 2, H * 0.45 - Math.abs(Math.sin(t * 3)) * 20, 92, '#ffffff', 1, '#b71c1c');
    text(x, '오늘만 특가', W / 2, H * 0.8, 34, '#ffd600');
  },
  (x, t, W, H) => {   // the city at night: a skyline with blinking windows, "SEOUL"
    x.fillStyle = '#0b1030'; x.fillRect(0, 0, W, H);
    for (let k = 0; k < 40; k++) x.fillRect((k * 97 + t * 8) % W, (k * 53) % (H * 0.5), 2, 2);
    for (let k = 0; k < 18; k++) {
      const bx = k * W / 18, bh = H * (0.25 + ((k * 37) % 10) / 22);
      x.fillStyle = '#161d4a'; x.fillRect(bx, H - bh, W / 18 - 3, bh);
      x.fillStyle = '#ffd27a';
      for (let w = 0; w < 6; w++) if (Math.sin(k * 7 + w * 3 + Math.floor(t * 2)) > 0.3) x.fillRect(bx + 5 + (w % 2) * 9, H - bh + 8 + Math.floor(w / 2) * 14, 5, 7);
    }
    text(x, 'SEOUL', W / 2, H * 0.32, 80, `hsl(${(t * 40) % 360},90%,70%)`);
  },
  (x, t, W, H) => {   // a phone: gradient, the handset sliding across, "5G"
    const g = x.createLinearGradient(0, 0, W, 0);
    g.addColorStop(0, '#111'); g.addColorStop(1, `hsl(${200 + Math.sin(t) * 40},80%,35%)`);
    x.fillStyle = g; x.fillRect(0, 0, W, H);
    const px = W * 0.25 + Math.sin(t * 0.8) * 30;
    x.fillStyle = '#222'; x.fillRect(px - 45, H * 0.12, 90, H * 0.78);
    const s = x.createLinearGradient(0, H * 0.15, 0, H * 0.88);
    s.addColorStop(0, `hsl(${(t * 50) % 360},80%,60%)`); s.addColorStop(1, `hsl(${(t * 50 + 120) % 360},80%,50%)`);
    x.fillStyle = s; x.fillRect(px - 40, H * 0.15, 80, H * 0.72);
    text(x, '더 빠르게', W * 0.66, H * 0.4, 50, '#ffffff');
    text(x, '5G', W * 0.66, H * 0.7, 70, '#7fd3ff');
  },
  (x, t, W, H) => {   // weather and news, a ticker along the bottom
    x.fillStyle = '#0d47a1'; x.fillRect(0, 0, W, H);
    x.fillStyle = '#1565c0'; x.fillRect(0, 0, W, H * 0.2);
    text(x, '오늘의 날씨', W * 0.25, H * 0.1, 26, '#ffffff');
    x.fillStyle = '#ffca28'; x.beginPath(); x.arc(W * 0.25, H * 0.52, 44 + Math.sin(t * 2) * 4, 0, Math.PI * 2); x.fill();
    text(x, '맑음 12°C', W * 0.65, H * 0.45, 56, '#ffffff');
    text(x, '미세먼지 보통', W * 0.65, H * 0.64, 30, '#bbdefb');
    x.fillStyle = '#b71c1c'; x.fillRect(0, H * 0.84, W, H * 0.16);
    x.save(); x.beginPath(); x.rect(0, H * 0.84, W, H * 0.16); x.clip();
    text(x, '속보 · 한강 공원 야경 축제 개막 · 지하철 2호선 정상 운행 · 주말 나들이 인파 몰려', W - ((t * 90) % (W * 2.6)) + W * 0.9, H * 0.92, 26, '#ffffff', 1, null, 'left');
    x.restore();
  },
  (x, t, W, H) => {   // a concert: sweeping beams over a crowd
    x.fillStyle = '#05010d'; x.fillRect(0, 0, W, H);
    x.globalCompositeOperation = 'lighter';
    for (let k = 0; k < 6; k++) {
      const a = Math.sin(t * 1.3 + k) * 0.6 - Math.PI / 2, cx = W * (k + 0.5) / 6;
      x.fillStyle = `hsla(${(k * 60 + t * 60) % 360},100%,60%,0.35)`;
      x.beginPath(); x.moveTo(cx, H); x.lineTo(cx + Math.cos(a - 0.1) * H * 1.4, H + Math.sin(a - 0.1) * H * 1.4); x.lineTo(cx + Math.cos(a + 0.1) * H * 1.4, H + Math.sin(a + 0.1) * H * 1.4); x.fill();
    }
    x.globalCompositeOperation = 'source-over';
    x.fillStyle = '#000';
    for (let k = 0; k < 30; k++) { const hx = k * W / 30; x.beginPath(); x.arc(hx, H - 8 + Math.sin(t * 6 + k) * 3, 12, 0, Math.PI * 2); x.fill(); }
    text(x, 'LIVE CONCERT', W / 2, H * 0.3, 60, '#ffffff', Math.floor(t * 3) % 4 ? 1 : 0.6);
  },
];
function text(x, s, px, py, size, fill, alpha = 1, stroke = null, align = 'center') {
  x.globalAlpha = alpha;
  x.font = `800 ${size}px ${FONT}`; x.textAlign = align; x.textBaseline = 'middle';
  if (stroke) { x.lineWidth = 8; x.strokeStyle = stroke; x.strokeText(s, px, py); }
  x.fillStyle = fill; x.fillText(s, px, py);
  x.globalAlpha = 1;
}

// ------------------------------------------------------------------ sources
function canvasSource(k) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 288;
  const x = c.getContext('2d');
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  let t = k * 1.7;
  const draw = (dt) => { t += dt; ADS[k](x, t, c.width, c.height); tex.needsUpdate = true; };
  draw(0);
  return { tex, res: [128, 72], tick: draw, play() {}, pause() {} };
}
function videoSource(url, tall = false) {
  const v = document.createElement('video');
  Object.assign(v, { src: url, loop: true, muted: true, playsInline: true, crossOrigin: 'anonymous', preload: 'auto' });
  // frames go through a small 2D canvas (one cheap 512×288 copy per tick, only while playing): the same upload
  // path as the canvas ads, and it lets a clip hold its last frame when paused
  const c = document.createElement('canvas');
  c.width = tall ? 288 : 512; c.height = tall ? 512 : 288;
  const x = c.getContext('2d');
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return {
    tex, res: tall ? [90, 160] : [160, 90], video: v,
    play() { if (v.paused) v.play().catch(() => {}); },
    pause() { if (!v.paused) v.pause(); },
    tick() { if (v.readyState >= 2) { x.drawImage(v, 0, 0, c.width, c.height); tex.needsUpdate = true; } },
  };
}

/** The shared kit (one per page): screen meshes for a chunk's packed records, bus-shelter panels, playback. */
let KIT = null;
export function getScreenKit(atmosphere) {
  if (KIT) return KIT;
  const u = atmosphere.uniforms;
  const sources = Array.from({ length: FALLBACK }, (_, k) => canvasSource(k));
  const materials = [];
  const lastSeen = [];

  const makeMaterial = (src) => {
    const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.35, metalness: 0 });
    const st = uv();
    const pic = texture(src.tex, st).rgb;
    // LED dots: one round emitter per picture pixel; once a dot is smaller than a screen pixel it fades to the
    // plain picture, so far screens don't shimmer
    const cell = fract(st.mul(vec2(...src.res)));
    const dot = smoothstep(0.5, 0.28, length(cell.sub(0.5)));
    const pitch = fwidth(st.x.mul(src.res[0]));
    const dots = mix(dot.mul(1.9).add(0.1), float(1), smoothstep(0.3, 0.7, pitch));
    m.colorNode = pic.mul(0.08);
    m.emissiveNode = pic.mul(dots).mul(u.lamps.mul(0.25).add(0.6));   // bright by day, held back at night so it doesn't bloom to white
    return m;
  };
  sources.forEach((s, k) => { materials[k] = makeMaterial(s); lastSeen[k] = -1e9; });

  // video clips replace the stand-ins once the manifest is there
  // manifest: ["a.webm", { "file": "b.webm", "tall": true }, ...]; tall (9:16) clips go to the portrait panels
  const tall = [];                // indices into sources of the portrait clips
  fetch('./videos/screens/manifest.json').then((r) => (r.ok ? r.json() : null)).then((list) => {
    if (!Array.isArray(list) || !list.length) return;
    const entries = list.map((e) => (typeof e === 'string' ? { file: e } : e)).filter((e) => e.file);
    const wide = entries.filter((e) => !e.tall).slice(0, 10), port = entries.filter((e) => e.tall).slice(0, 4);
    wide.forEach((e, k) => {
      const src = videoSource(`./videos/screens/${e.file}`);
      if (k < sources.length) { sources[k].pause?.(); sources[k] = src; materials[k].dispose(); materials[k] = makeMaterial(src); }
      else { sources.push(src); materials.push(makeMaterial(src)); lastSeen.push(-1e9); }
    });
    if (wide.length && wide.length < FALLBACK) { sources.length = wide.length; materials.length = wide.length; lastSeen.length = wide.length; }
    for (const e of port) {
      const src = videoSource(`./videos/screens/${e.file}`, true);
      tall.push(sources.length); sources.push(src); materials.push(makeMaterial(src)); lastSeen.push(-1e9);
    }
    for (const fn of rebinders) fn();
    rebinders = null;
  }).catch(() => { rebinders = null; });
  let rebinders = new Set();      // meshes built before the clips arrived: swap their material once

  const plane = new THREE.PlaneGeometry(1, 1);
  const frame = new THREE.BoxGeometry(1, 1, 1).translate(0, 0, -0.5);
  const frameMat = new THREE.MeshStandardNodeMaterial({ color: 0x15171a, roughness: 0.6, metalness: 0.4 });
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);

  /** Packed records [x, y, z, w, h, yaw, clip] → meshes (a dark frame, one picture mesh per clip). */
  function build(arr, stride = 7, { frameDepth = 1.05, bezel = 0.25 } = {}) {
    const n = arr.length / stride;
    if (!n) return [];
    const out = [];
    const byClip = new Map();
    const wideN = sources.length - tall.length;
    for (let i = 0; i < n; i++) {
      const o = i * stride, clip = arr[o + 6];
      const k = tall.length && arr[o + 4] > arr[o + 3] * 1.3 ? tall[clip % tall.length] : clip % wideN;
      if (!byClip.has(k)) byClip.set(k, []);
      byClip.get(k).push(i);
    }
    if (frameDepth > 0) {
      const fm = new THREE.InstancedMesh(frame, frameMat, n);
      for (let i = 0; i < n; i++) {
        const o = i * stride;
        q.setFromAxisAngle(up, arr[o + 5]);
        m4.compose(p.set(arr[o], arr[o + 1], arr[o + 2]), q, s.set(arr[o + 3] + bezel * 2, arr[o + 4] + bezel * 2, frameDepth));
        fm.setMatrixAt(i, m4);
      }
      fm.computeBoundingSphere();
      fm.name = 'screen-frames';
      out.push(fm);
    }
    for (const [k, list] of byClip) {
      const g = plane.clone();
      const mesh = new THREE.InstancedMesh(g, materials[k], list.length);
      list.forEach((i, j) => {
        const o = i * stride;
        q.setFromAxisAngle(up, arr[o + 5]);
        // the picture stands 6 cm proud of the frame's face, or the two z-fight into black tiles at a distance
        const lift = frameDepth > 0 ? 0.06 : 0;
        m4.compose(p.set(arr[o] + Math.sin(arr[o + 5]) * lift, arr[o + 1], arr[o + 2] + Math.cos(arr[o + 5]) * lift), q, s.set(arr[o + 3], arr[o + 4], 1));
        mesh.setMatrixAt(j, m4);
      });
      mesh.computeBoundingSphere();
      mesh.castShadow = false;
      mesh.name = 'screens';
      // seen this frame, near enough: keep its clip playing
      const centre = mesh.boundingSphere.center.clone();
      mesh.onBeforeRender = (renderer, scene, camera) => {
        if (camera.position.distanceToSquared(centre) < (PLAY_DIST + mesh.boundingSphere.radius) ** 2) lastSeen[k] = performance.now();
      };
      // when the video clips arrive, swap the stand-in material
      rebinders?.add(() => { const w = Math.max(1, sources.length - tall.length); mesh.material = materials[k < w ? k : k % w]; });
      out.push(mesh);
    }
    return out;
  }

  // playback: only clips with a screen in view nearby run (canvas ads redraw at ~20 fps)
  let last = performance.now();
  setInterval(() => {
    const now = performance.now(), dt = (now - last) / 1000;
    last = now;
    sources.forEach((src, k) => {
      const on = now - lastSeen[k] < 1000;
      if (src.video) { if (on) { src.play(); src.tick(dt); } else src.pause(); } else if (on) src.tick(dt);
    });
  }, 50);

  KIT = { build, sources };
  return KIT;
}
