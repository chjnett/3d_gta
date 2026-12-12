// Synthesized sound, no files. A geared engine with load (growl on throttle, a dip on each upshift, a softer
// note and the odd overrun pop on lift-off), tyre squeal that follows the slide, wind, road rumble, rain and
// thunder, a city bed with passing traffic and far-off horns, gulls by the sea, footsteps, layered crashes
// (thud, metal crunch, glass), gunshots with crack/boom/echo that dull with distance, and a wail/yelp police
// siren. Everything runs through a street reverb, a slapback echo and a compressor + limiter so nothing clips.
// Starts on the first click/key (browsers need a gesture before audio may play).
import { makeNoise, makeImpulse, softClip, createSynth } from './synth.js';

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const rand = (a, b) => a + Math.random() * (b - a);
const num = (x, d = 0) => (Number.isFinite(x) ? x : d);

// Upper speed (m/s) of each forward gear; the last is a soft cap for top gear.
const GEARS = [0, 9, 18, 28, 39, 51, 70];
const IDLE = 850, REDLINE = 6400;

export function createAudio() {
  let ctx = null, B = null, S = null, noise = null;
  const s = {};
  const amb = { inCity: 0.5, rain: 0, nearSea: 0, nextPass: 0, nextHorn: 0, nextGull: 0, nextThunder: 0 };
  const eng = { rpm: IDLE, load: 0, gear: 1, shiftT: 0, prevSp: 0, popT: 0, lastLoad: 0 };
  let stepPhase = 0, lastStep = 0;

  function start() {
    if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
    ctx = new AudioContext();
    if (ctx.state === 'suspended') ctx.resume();

    // master chain: buses → mix → compressor → limiter → out
    B = {};
    B.out = ctx.createGain(); B.out.gain.value = 0.85; B.out.connect(ctx.destination);
    const lim = ctx.createDynamicsCompressor();
    lim.threshold.value = -3; lim.knee.value = 0; lim.ratio.value = 20; lim.attack.value = 0.001; lim.release.value = 0.12;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -20; comp.knee.value = 12; comp.ratio.value = 4; comp.attack.value = 0.004; comp.release.value = 0.25;
    B.mix = ctx.createGain(); B.mix.gain.value = 0.9;
    B.mix.connect(comp).connect(lim).connect(B.out);
    for (const k of ['sfx', 'amb', 'eng']) { B[k] = ctx.createGain(); B[k].connect(B.mix); }
    B.amb.gain.value = 0.9; B.eng.gain.value = 1;
    // street reverb
    const conv = ctx.createConvolver(); conv.buffer = makeImpulse(ctx, 2.2, 3.2);
    B.verb = ctx.createGain(); B.verbOut = ctx.createGain(); B.verbOut.gain.value = 0.55;
    B.verb.connect(conv).connect(B.verbOut).connect(B.mix);
    // slapback echo off the buildings: a darkening feedback delay
    B.echo = ctx.createGain();
    const dl = ctx.createDelay(1); dl.delayTime.value = 0.21;
    const dlf = ctx.createBiquadFilter(); dlf.type = 'lowpass'; dlf.frequency.value = 2200;
    const fb = ctx.createGain(); fb.gain.value = 0.38;
    B.echoOut = ctx.createGain(); B.echoOut.gain.value = 0.5;
    B.echo.connect(dl); dl.connect(dlf).connect(fb).connect(dl); dlf.connect(B.echoOut).connect(B.mix);

    noise = { white: makeNoise(ctx, 2), pink: makeNoise(ctx, 3, 'pink'), brown: makeNoise(ctx, 4, 'brown') };
    S = createSynth(ctx, B, noise);

    // ambience beds
    s.city = S.bed('brown', 'lowpass', 360, B.amb);
    s.traffic = S.bed('pink', 'bandpass', 520, B.amb, 0.6);
    s.wind = S.bed('white', 'bandpass', 500, B.amb);
    s.rain = S.bed('white', 'highpass', 2600, B.amb);
    s.rainLow = S.bed('pink', 'bandpass', 900, B.amb, 0.5);
    s.surf = S.bed('brown', 'lowpass', 900, B.amb);
    s.road = S.bed('brown', 'lowpass', 160, B.eng);

    // tyre squeal: two resonant noise bands that wobble
    const sq = ctx.createGain(); sq.gain.value = 0; sq.connect(B.sfx);
    const sqv = ctx.createGain(); sqv.gain.value = 0.12; sq.connect(sqv).connect(B.verb);
    const sqA = S.bed('white', 'bandpass', 1250, sq, 14), sqB = S.bed('white', 'bandpass', 2050, sq, 10);
    sqA.g.gain.value = 1.4; sqB.g.gain.value = 0.9;
    s.squeal = { g: sq, a: sqA, b: sqB };

    buildEngine();
  }
  addEventListener('pointerdown', start, { once: true });
  addEventListener('keydown', start, { once: true });

  function buildEngine() {
    // oscillators at the firing frequency, its half (sub) and double (rasp)
    const o1 = ctx.createOscillator(); o1.type = 'sawtooth';
    const o2 = ctx.createOscillator(); o2.type = 'square';
    const o3 = ctx.createOscillator(); o3.type = 'sawtooth'; o3.detune.value = 9;
    const o4 = ctx.createOscillator(); o4.type = 'triangle';
    const sum = ctx.createGain();
    const g2 = ctx.createGain(); g2.gain.value = 0.45;
    const g3 = ctx.createGain(); g3.gain.value = 0.2;
    const g4 = ctx.createGain(); g4.gain.value = 0.6;
    o1.connect(sum); o2.connect(g2).connect(sum); o3.connect(g3).connect(sum); o4.connect(g4).connect(sum);
    // clean path: resonant lowpass whose cutoff opens with load and rpm
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 2.5; lp.frequency.value = 500;
    // growl path: soft-clipped and band-limited, faded in by load
    const shp = ctx.createWaveShaper(); shp.curve = softClip(5); shp.oversample = '2x';
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 0.9; bp.frequency.value = 900;
    const growl = ctx.createGain(); growl.gain.value = 0;
    // firing pulses: amplitude modulation at half the firing rate
    const am = ctx.createGain(); am.gain.value = 0.75;
    const lfo = ctx.createOscillator(); lfo.type = 'sine';
    const lfoDepth = ctx.createGain(); lfoDepth.gain.value = 0.25;
    lfo.connect(lfoDepth).connect(am.gain);
    const out = ctx.createGain(); out.gain.value = 0;
    sum.connect(lp).connect(am);
    sum.connect(shp).connect(bp).connect(growl).connect(am);
    am.connect(out).connect(B.eng);
    // intake / exhaust hiss under load
    const intake = S.bed('white', 'bandpass', 1200, out, 1.4);
    for (const o of [o1, o2, o3, o4, lfo]) o.start();
    s.engine = { o1, o2, o3, o4, lp, bp, growl, lfo, lfoDepth, out, intake };
  }

  function updateEngine(dt, t, st, sp) {
    const E = s.engine;
    const throttle = clamp(num(st.throttle), 0, 1);
    const fwd = num(st.speed) >= -0.5;
    // gear selection with hysteresis; an upshift cuts the load for a moment
    if (fwd) {
      if (eng.gear < GEARS.length - 1 && sp > GEARS[eng.gear]) { eng.gear++; eng.shiftT = 0.2; }
      else if (eng.gear > 1 && sp < GEARS[eng.gear - 1] - 2) { eng.gear--; eng.shiftT = 0.08; }
    } else eng.gear = 1;
    const lo = GEARS[eng.gear - 1], hi = GEARS[eng.gear];
    const within = clamp((sp - lo) / (hi - lo), 0, 1);
    let target;
    if (!fwd) target = IDLE + clamp(sp / 8, 0, 1) * 3400;
    else if (eng.gear === 1) target = IDLE + within * (REDLINE - IDLE - 600);
    else target = 2300 + within * (REDLINE - 2500);
    // free-revving / wheelspin when (nearly) stopped on the throttle
    if (sp < 2) target = Math.max(target, IDLE + throttle * 3200);
    target += clamp(num(st.slip) - 1.5, 0, 4) * 250 * throttle;
    target = clamp(target + (throttle < 0.05 ? -250 : 0), IDLE, REDLINE + 200);
    const shifting = eng.shiftT > 0;
    eng.shiftT -= dt;
    const rate = shifting ? 11 : target > eng.rpm ? 5 + throttle * 4 : 3.5;
    eng.rpm += (target - eng.rpm) * Math.min(1, dt * rate);
    const loadTarget = shifting ? 0 : throttle;
    eng.load += (loadTarget - eng.load) * Math.min(1, dt * (loadTarget > eng.load ? 14 : 6));
    const rpm = eng.rpm, load = eng.load, rn = (rpm - IDLE) / (REDLINE - IDLE);

    const f = (rpm / 60) * 2; // 4-cylinder firing frequency
    E.o1.frequency.setTargetAtTime(f, t, 0.03);
    E.o2.frequency.setTargetAtTime(f * 0.5, t, 0.03);
    E.o3.frequency.setTargetAtTime(f * 2, t, 0.03);
    E.o4.frequency.setTargetAtTime(f * 0.5, t, 0.03);
    E.lfo.frequency.setTargetAtTime(f * 0.5, t, 0.03);
    E.lfoDepth.gain.setTargetAtTime(0.32 - rn * 0.22, t, 0.1);
    E.lp.frequency.setTargetAtTime(220 + load * 1500 + rpm * 0.16, t, 0.04);
    E.bp.frequency.setTargetAtTime(500 + rpm * 0.22, t, 0.05);
    E.growl.gain.setTargetAtTime(load * (0.18 + rn * 0.25), t, 0.05);
    E.intake.g.gain.setTargetAtTime(load * (0.08 + rn * 0.25), t, 0.06);
    E.intake.f.frequency.setTargetAtTime(700 + rpm * 0.35, t, 0.06);
    const vol = (0.07 + load * 0.07 + rn * 0.05) * (shifting ? 0.55 : 1);
    E.out.gain.setTargetAtTime(vol, t, shifting ? 0.03 : 0.08);

    // overrun pops: lifting off hard at high rpm
    if (eng.lastLoad > 0.6 && throttle < 0.05 && rpm > 3800) eng.popT = 0.7;
    eng.lastLoad = throttle;
    if (eng.popT > 0) {
      eng.popT -= dt;
      if (Math.random() < dt * 9) {
        const v = S.voice({ gain: 0.5, send: 0.15 });
        S.burst(v, t, 0.05, { kind: 'brown', filter: 'lowpass', freq: 1400, gain: 0.5 });
        S.tone(v, t, 0.06, { type: 'triangle', freq: 90, freqEnd: 50, gain: 0.25 });
      }
    }
  }

  function updateSqueal(dt, t, st, sp, inCar) {
    const decel = (eng.prevSp - sp) / Math.max(dt, 1e-3);
    eng.prevSp = sp;
    let amt = 0;
    if (inCar) {
      amt = smooth(0.7, 4.5, num(st.slip)) * smooth(1.5, 6, sp);
      if (decel > 9 && sp > 4) amt = Math.max(amt, smooth(9, 18, decel) * 0.8);
    }
    const Q = s.squeal;
    Q.g.gain.setTargetAtTime(amt * 0.22, t, amt > 0.05 ? 0.04 : 0.09);
    const wob = Math.sin(t * 7.3) * 50 + Math.sin(t * 17.1) * 25;
    Q.a.f.frequency.setTargetAtTime((1150 + wob) * (0.9 + amt * 0.25), t, 0.03);
    Q.b.f.frequency.setTargetAtTime((1950 - wob) * (0.9 + amt * 0.2), t, 0.03);
  }

  function updateAmbience(dt, t, st, sp) {
    const city = clamp(num(st.inCity), 0, 1), rain = clamp(num(st.rain), 0, 1), sea = clamp(num(st.nearSea), 0, 1);
    amb.inCity = city; amb.rain = rain; amb.nearSea = sea;
    s.wind.g.gain.setTargetAtTime(Math.min(0.45, sp * sp * 0.00022) + num(st.windy) * 0.04, t, 0.25);
    s.wind.f.frequency.setTargetAtTime(300 + sp * 18 + Math.sin(t * 0.7) * 60, t, 0.1);
    s.rain.g.gain.setTargetAtTime(rain * 0.2, t, 0.5);
    s.rainLow.g.gain.setTargetAtTime(rain * 0.14, t, 0.5);
    s.city.g.gain.setTargetAtTime(city * 0.26 + 0.04, t, 0.8);
    // distant traffic: a slowly breathing mid-band wash
    const breathe = 0.7 + 0.3 * Math.sin(t * 0.23) * Math.sin(t * 0.61 + 1);
    s.traffic.g.gain.setTargetAtTime(city * 0.09 * breathe, t, 0.6);
    s.traffic.f.frequency.setTargetAtTime(450 + 120 * Math.sin(t * 0.17), t, 0.6);
    s.surf.g.gain.setTargetAtTime(sea * 0.32, t, 0.8);
    s.surf.f.frequency.setTargetAtTime(520 + Math.sin(t * 0.5) * 320, t, 0.3);

    if (city > 0.2 && t > amb.nextPass) { amb.nextPass = t + rand(1.8, 7) / city; passBy(t, city); }
    if (city > 0.3 && t > amb.nextHorn) { amb.nextHorn = t + rand(7, 22); farHorn(t, city); }
    if (sea > 0.3 && t > amb.nextGull) { amb.nextGull = t + rand(4, 12); gull(t, sea); }
    if (rain > 0.6 && t > amb.nextThunder) { if (amb.nextThunder) thunder(t, rain); amb.nextThunder = t + rand(18, 50); }
    // drops drumming on the roof when sitting in the car in the rain
    if (st.inCar && rain > 0.1 && Math.random() < dt * rain * 40) {
      S.burst(S.voice({ gain: 0.6, pan: rand(-0.6, 0.6) }), t, 0.02, { filter: 'bandpass', freq: rand(2500, 5000), q: 2, gain: 0.05 * rain });
    }
  }

  // ---- ambience one-shots
  function passBy(t, city) {
    const dur = rand(2.5, 4.5), dir = Math.random() < 0.5 ? -1 : 1;
    const src = ctx.createBufferSource(); src.buffer = noise.brown; src.loop = true;
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 0.9;
    f.frequency.setValueAtTime(rand(480, 620), t); f.frequency.exponentialRampToValueAtTime(rand(260, 340), t + dur); // doppler-ish
    const g = ctx.createGain();
    const n = 32, curve = new Float32Array(n), peak = 0.12 * city * rand(0.4, 1);
    for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; curve[i] = peak * Math.exp(-x * x * 5) + 0.0001; }
    g.gain.setValueCurveAtTime(curve, t, dur);
    const p = ctx.createStereoPanner(); p.pan.setValueAtTime(-0.85 * dir, t); p.pan.linearRampToValueAtTime(0.85 * dir, t + dur);
    src.connect(f).connect(g).connect(p).connect(B.amb);
    src.start(t, Math.random() * 3); src.stop(t + dur + 0.1);
  }
  function farHorn(t, city) {
    const v = S.voice({ gain: 0.05 * city, lp: 1300, pan: rand(-0.9, 0.9), send: 0.9, dest: B.amb });
    const a = rand(370, 440), n = Math.random() < 0.35 ? 2 : 1;
    for (let i = 0; i < n; i++) {
      const t0 = t + i * 0.28, d = rand(0.18, 0.5);
      S.tone(v, t0, d, { type: 'square', freq: a, gain: 0.5, attack: 0.01 });
      S.tone(v, t0, d, { type: 'square', freq: a * 1.25, gain: 0.4, attack: 0.01 });
    }
  }
  function gull(t, sea) {
    const v = S.voice({ gain: 0.05 * sea, pan: rand(-0.8, 0.8), send: 0.4, dest: B.amb });
    const calls = 1 + Math.floor(Math.random() * 3);
    for (let i = 0; i < calls; i++) {
      const t0 = t + i * rand(0.25, 0.4);
      S.tone(v, t0, 0.22, { type: 'sawtooth', freq: rand(1700, 2100), freqEnd: rand(1100, 1300), gain: 0.25, attack: 0.02 });
    }
  }
  function thunder(t, rain) {
    const v = S.voice({ gain: 0.5 * rain, send: 0.6, dest: B.amb, pan: rand(-0.5, 0.5) });
    S.burst(v, t, 0.6, { kind: 'brown', filter: 'lowpass', freq: 900, freqEnd: 200, gain: 0.5, attack: 0.02 });
    S.burst(v, t + 0.25, 3.5, { kind: 'brown', filter: 'lowpass', freq: 300, freqEnd: 80, gain: 0.7, attack: 0.4 });
  }

  function footsteps(dt, t, st) {
    const ws = num(st.walkSpeed);
    if (!st.grounded || ws < 0.5) return;
    let stepped = false;
    if (st.footPhase !== undefined) {
      const idx = Math.floor(st.footPhase / Math.PI);
      if (idx !== lastStep) { lastStep = idx; stepped = true; }
    } else {
      stepPhase += dt * (1.3 + ws * 0.32); // ~1.8 steps/s walking, ~3.2 running
      if (stepPhase >= 1) { stepPhase -= 1; stepped = true; }
    }
    if (!stepped) return;
    const v = S.voice({ gain: 0.5 + Math.min(0.5, ws * 0.07), send: 0.08 + amb.inCity * 0.08, pan: rand(-0.1, 0.1) });
    S.burst(v, t, 0.07, { kind: 'brown', filter: 'lowpass', freq: rand(500, 800), gain: 0.4 });
    S.burst(v, t + 0.01, 0.05, { filter: 'bandpass', freq: rand(2000, 3200), q: 1.2, gain: 0.05 });
    if (amb.rain > 0.2) S.burst(v, t, 0.1, { filter: 'highpass', freq: 2200, gain: 0.08 * amb.rain });
  }

  // ---- public API
  function horn() {
    if (!ctx) return;
    const t = ctx.currentTime;
    const v = S.voice({ gain: 0.32, send: 0.15 + amb.inCity * 0.15, echo: 0.1 });
    const shp = ctx.createWaveShaper(); shp.curve = softClip(3);
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 900; bp.Q.value = 0.8;
    shp.connect(bp).connect(v);
    for (const [fr, gn] of [[405, 0.5], [510, 0.4]]) {
      const o = ctx.createOscillator(); o.type = 'square'; o.frequency.value = fr;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(gn, t + 0.015);
      g.gain.setValueAtTime(gn, t + 0.38); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.46);
      o.connect(g).connect(shp); o.start(t); o.stop(t + 0.5);
    }
  }

  /** A collision: a body thud, a metal crunch with ringing panels, and breaking glass for big hits. */
  let lastCrash = -Infinity;
  function crash(force = 10, { mass = 1400, glass = true, soft = false } = {}) {
    if (!ctx) return;
    // Coalesce the physics impact and wreck event from the same collision.
    if (ctx.currentTime - lastCrash < 0.12) return;
    lastCrash = ctx.currentTime;
    const t = ctx.currentTime, k = clamp(num(force, 10) / 25, 0.12, 1.4);
    const pitch = clamp(Math.sqrt(1400 / Math.max(150, num(mass, 1400))), 0.75, 1.6) * rand(0.9, 1.1);
    const v = S.voice({ gain: 0.6, send: 0.08 + amb.inCity * 0.12, echo: k > 0.8 ? 0.06 : 0 });
    S.tone(v, t, 0.16 + k * 0.14, { freq: 95 * pitch, freqEnd: 32 * pitch, gain: 0.8 * k });
    S.burst(v, t, 0.22 + 0.25 * k, { kind: 'brown', filter: 'lowpass', freq: 800, freqEnd: 200, gain: 0.9 * k });
    if (soft) return;
    // Plastic bumper taps stay short; only larger hits buckle and ring the panels.
    S.burst(v, t, 0.07, { filter: 'bandpass', freq: 650 * pitch, q: 1.2, gain: 0.35 * k });
    if (k < 0.32) return;
    const bits = 2 + Math.floor(k * 7);
    for (let i = 0; i < bits; i++) {
      S.burst(v, t + Math.random() * 0.14 * (0.5 + k), rand(0.04, 0.12), { filter: 'bandpass', freq: rand(700, 3400), q: 2.5, gain: rand(0.2, 0.5) * k });
    }
    if (k > 0.25) {
      for (const fr of [310, 670, 1210, 2190]) {
        S.burst(v, t + rand(0.003, 0.02), 0.12 + 0.28 * k, { filter: 'bandpass', freq: fr * pitch, q: 7, gain: 0.65 * k * k, attack: 0.002 });
      }
    }
    S.burst(v, t + 0.035, 0.18 + k * 0.18, { kind: 'pink', filter: 'bandpass', freq: 1800 * pitch, freqEnd: 450, q: 0.8, gain: 0.35 * k });
    if (glass && force > 23) {
      const shards = 6 + Math.floor(k * 18);
      for (let i = 0; i < shards; i++) {
        const t0 = t + 0.02 + Math.random() * 0.4 * Math.random();
        S.tone(v, t0, rand(0.03, 0.16), { freq: rand(2800, 7500), gain: rand(0.03, 0.09) * k });
        S.burst(v, t0, rand(0.02, 0.06), { filter: 'highpass', freq: 4500, gain: rand(0.05, 0.14) * k });
      }
    }
  }

  /** A pistol shot `dist` metres away: crack + boom + echo; farther is later, quieter, duller and wetter. */
  function gunshot(dist = 0) {
    if (!ctx) return;
    const d = Math.max(0, num(dist)), near = 1 / (1 + d / 18), far = smooth(5, 120, d);
    const t = ctx.currentTime + Math.min(0.35, d / 343);
    const v = S.voice({
      gain: near, lp: Math.max(650, 15000 / (1 + d / 18)), pan: d > 3 ? rand(-0.6, 0.6) : 0,
      send: 0.25 + far * 0.7 + amb.inCity * 0.25, echo: 0.3 + far * 0.35 + amb.inCity * 0.2,
    });
    S.burst(v, t, 0.025, { filter: 'highpass', freq: 1800, gain: 1.0 * (1 - far * 0.6), attack: 0.0005 });
    S.burst(v, t, 0.12, { filter: 'bandpass', freq: 2600, q: 0.7, gain: 0.45 });
    S.tone(v, t, 0.3, { freq: 170, freqEnd: 42, gain: 0.75, attack: 0.001 });
    S.burst(v, t, 0.4, { kind: 'brown', filter: 'lowpass', freq: 600, freqEnd: 150, gain: 0.8, attack: 0.002 });
    if (d < 1) S.tone(S.voice({ gain: 0.5 }), t + 0.07, 0.02, { type: 'square', freq: 3100, gain: 0.05 }); // slide
  }

  function click() {
    if (!ctx) return;
    const t = ctx.currentTime, v = S.voice({ gain: 0.7, send: 0.05 });
    S.burst(v, t, 0.012, { filter: 'highpass', freq: 3000, gain: 0.3, attack: 0.0005 });
    S.tone(v, t, 0.025, { type: 'square', freq: 1800, gain: 0.04 });
  }

  /** Magazine out, magazine in, slide racked — fits the 1.35 s reload. */
  function reload() {
    if (!ctx) return;
    const t = ctx.currentTime, v = S.voice({ gain: 0.7, send: 0.06 });
    S.burst(v, t + 0.05, 0.015, { filter: 'highpass', freq: 2500, gain: 0.25 });
    S.burst(v, t + 0.25, 0.14, { filter: 'bandpass', freq: 1600, q: 1.5, gain: 0.12, attack: 0.02 });
    S.burst(v, t + 0.85, 0.06, { kind: 'brown', filter: 'lowpass', freq: 1600, gain: 0.35 });
    S.tone(v, t + 0.85, 0.05, { type: 'triangle', freq: 260, freqEnd: 160, gain: 0.12 });
    S.burst(v, t + 1.12, 0.03, { filter: 'bandpass', freq: 3500, q: 2, gain: 0.25 });
    S.burst(v, t + 1.2, 0.04, { filter: 'bandpass', freq: 2400, q: 2, gain: 0.3 });
  }

  function hurt() {
    if (!ctx) return;
    const t = ctx.currentTime, v = S.voice({ gain: 0.8, send: 0.1 });
    S.burst(v, t, 0.15, { kind: 'brown', filter: 'lowpass', freq: 500, gain: 0.5 });
    S.tone(v, t, 0.18, { freq: 90, freqEnd: 45, gain: 0.4 });
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 650; f.Q.value = 3; f.connect(v);
    S.tone(f, t + 0.02, 0.2, { type: 'sawtooth', freq: 170, freqEnd: 110, gain: 0.25, attack: 0.02 });
  }

  /** The police siren, 0 (none) .. 1 (right here): wail for a few seconds, then yelp, and round again. */
  function siren(level) {
    if (!ctx) return;
    const lv = clamp(num(level), 0, 1), t = ctx.currentTime;
    if (!s.siren) {
      const o1 = ctx.createOscillator(); o1.type = 'square';
      const o2 = ctx.createOscillator(); o2.type = 'sawtooth'; o2.detune.value = 12;
      const mix = ctx.createGain(); mix.gain.value = 0.5;
      const shp = ctx.createWaveShaper(); shp.curve = softClip(2.5);
      const horn = ctx.createBiquadFilter(); horn.type = 'peaking'; horn.frequency.value = 1500; horn.Q.value = 1; horn.gain.value = 8;
      const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 350;
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2000;
      const g = ctx.createGain(); g.gain.value = 0;
      o1.connect(mix); o2.connect(mix);
      mix.connect(shp).connect(horn).connect(hp).connect(lp).connect(g).connect(B.sfx);
      const send = ctx.createGain(); send.gain.value = 0.35; g.connect(send).connect(B.verb);
      o1.start(); o2.start();
      s.siren = { o1, o2, lp, g, on: false };
    }
    const S2 = s.siren;
    S2.g.gain.setTargetAtTime(Math.pow(lv, 1.6) * 0.16, t, 0.25);
    if (lv <= 0.001) { S2.on = false; return; }
    S2.lp.frequency.setTargetAtTime(1400 + lv * 5500, t, 0.2);
    const ph = t % 11;
    let f;
    if (ph < 7) { // wail: slow rise, a held top, a slower fall
      const x = (ph % 3.5) / 3.5;
      f = 620 + 880 * (x < 0.45 ? Math.sin((x / 0.45) * Math.PI / 2) : Math.cos(((x - 0.45) / 0.55) * Math.PI / 2));
    } else { // yelp: fast rising sweeps
      const x = (ph % 0.3) / 0.3;
      f = 680 + 820 * Math.pow(x, 0.6);
    }
    const tc = ph < 7 ? 0.03 : 0.008;
    S2.o1.frequency.setTargetAtTime(f, t, tc);
    S2.o2.frequency.setTargetAtTime(f, t, tc);
    S2.on = true;
  }

  /** BUSTED / WASTED: a falling, reverberant stab. */
  function sting(kind) {
    if (!ctx) return;
    const t = ctx.currentTime, base = kind === 'busted' ? 330 : 220;
    const v = S.voice({ gain: 0.55, lp: 2400, send: 0.6 });
    S.tone(v, t, 1.6, { freq: base / 2, freqEnd: base / 3, gain: 0.25 });
    [0, 0.18, 0.36].forEach((d, i) => {
      const fr = base / (1 + i * 0.26);
      S.tone(v, t + d, 0.8, { type: 'sawtooth', freq: fr, freqEnd: fr * 0.94, gain: 0.12 });
      S.tone(v, t + d, 0.8, { type: 'sawtooth', freq: fr * 1.5, freqEnd: fr * 1.41, gain: 0.06, detune: 7 });
    });
    S.burst(v, t, 0.5, { kind: 'brown', filter: 'lowpass', freq: 300, gain: 0.4 });
  }

  return {
    start,
    update(dt, st = {}) {
      if (!ctx) return;
      if (ctx.state === 'suspended') return;
      const t = ctx.currentTime, d = clamp(num(dt, 0.016), 0, 0.1);
      const sp = Math.abs(num(st.speed));
      updateAmbience(d, t, st, sp);
      s.road.g.gain.setTargetAtTime(st.inCar ? Math.min(0.22, sp * 0.0055) : 0, t, 0.2);
      s.road.f.frequency.setTargetAtTime(120 + sp * 2.5, t, 0.2);
      if (st.inCar) updateEngine(d, t, st, sp);
      else {
        s.engine.out.gain.setTargetAtTime(0, t, 0.2);
        eng.rpm = IDLE; eng.gear = 1; eng.load = 0;
        footsteps(d, t, st);
      }
      updateSqueal(d, t, st, sp, !!st.inCar);
    },
    horn, crash, click, gunshot, reload, hurt, siren, sting,
  };
}
