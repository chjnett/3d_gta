// Synthesized sound, no files: an engine that climbs through gears, tyre squeal when sliding, wind that rises
// with speed, the city's low hum and gulls by the sea, rain, footsteps and horns. Starts on the first click/key.
export function createAudio() {
  let ctx = null, master = null;
  const s = {};
  function noiseBuffer(seconds = 2, brown = false) {
    const buf = ctx.createBuffer(1, ctx.sampleRate * seconds, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < d.length; i++) {
      const w = Math.random() * 2 - 1;
      if (brown) { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; } else d[i] = w;
    }
    return buf;
  }
  function loop(buffer, filterType, freq, gain) {
    const src = ctx.createBufferSource(); src.buffer = buffer; src.loop = true;
    const f = ctx.createBiquadFilter(); f.type = filterType; f.frequency.value = freq;
    const g = ctx.createGain(); g.gain.value = gain;
    src.connect(f).connect(g).connect(master); src.start();
    return { src, f, g };
  }
  function start() {
    if (ctx) return;
    ctx = new AudioContext();
    master = ctx.createGain(); master.gain.value = 0.55; master.connect(ctx.destination);
    const white = noiseBuffer(2), brown = noiseBuffer(4, true);
    s.city = loop(brown, 'lowpass', 380, 0.25);
    s.wind = loop(white, 'bandpass', 500, 0);
    s.rain = loop(white, 'highpass', 2500, 0);
    s.surf = loop(brown, 'lowpass', 900, 0);
    s.squeal = loop(white, 'bandpass', 2400, 0); s.squeal.f.Q.value = 8;
    // engine: two detuned saws through a lowpass
    const eg = ctx.createGain(); eg.gain.value = 0;
    const ef = ctx.createBiquadFilter(); ef.type = 'lowpass'; ef.frequency.value = 600; ef.Q.value = 3;
    const o1 = ctx.createOscillator(); o1.type = 'sawtooth';
    const o2 = ctx.createOscillator(); o2.type = 'square';
    const o2g = ctx.createGain(); o2g.gain.value = 0.4;
    o1.connect(ef); o2.connect(o2g).connect(ef); ef.connect(eg).connect(master);
    o1.start(); o2.start();
    s.engine = { o1, o2, ef, eg };
  }
  addEventListener('pointerdown', start, { once: true });
  addEventListener('keydown', start, { once: true });

  function blip(freq, dur, type = 'square', gain = 0.15) {
    if (!ctx) return;
    const o = ctx.createOscillator(); o.type = type; o.frequency.value = freq;
    const g = ctx.createGain(); g.gain.setValueAtTime(gain, ctx.currentTime); g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + dur);
    o.connect(g).connect(master); o.start(); o.stop(ctx.currentTime + dur);
  }
  function thump(gain = 0.12, freq = 900) {
    if (!ctx) return;
    const src = ctx.createBufferSource(); src.buffer = noiseBuffer(0.08);
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = freq;
    const g = ctx.createGain(); g.gain.setValueAtTime(gain, ctx.currentTime); g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.08);
    src.connect(f).connect(g).connect(master); src.start();
  }

  let lastStep = 0;
  return {
    start,
    update(dt, st) {
      if (!ctx) return;
      const t = ctx.currentTime, k = 0.08;
      const sp = Math.abs(st.speed);
      s.wind.g.gain.setTargetAtTime(Math.min(0.5, sp * sp * 0.00025) + st.windy * 0.04, t, k * 3);
      s.wind.f.frequency.setTargetAtTime(300 + sp * 18, t, k);
      s.rain.g.gain.setTargetAtTime(st.rain * 0.22, t, 0.5);
      s.city.g.gain.setTargetAtTime(st.inCity * 0.3 + 0.05, t, 0.8);
      s.surf.g.gain.setTargetAtTime(st.nearSea * 0.35, t, 0.8);
      s.surf.f.frequency.setTargetAtTime(500 + Math.sin(t * 0.5) * 300, t, 0.3);
      if (st.inCar) {
        // gears: rpm rises within each band of speed
        const gears = [0, 9, 17, 26, 36, 48, 80];
        let g = 1; while (g < gears.length - 1 && sp > gears[g]) g++;
        const within = (sp - gears[g - 1]) / (gears[g] - gears[g - 1]);
        const rpm = 900 + within * 4200 * (0.6 + st.throttle * 0.4) + (g === 1 ? sp * 120 : 0);
        const f = rpm / 60 * 2;
        s.engine.o1.frequency.setTargetAtTime(f, t, 0.05);
        s.engine.o2.frequency.setTargetAtTime(f * 0.5, t, 0.05);
        s.engine.ef.frequency.setTargetAtTime(400 + st.throttle * 1600 + rpm * 0.15, t, 0.05);
        s.engine.eg.gain.setTargetAtTime(0.06 + st.throttle * 0.07, t, 0.1);
        s.squeal.g.gain.setTargetAtTime(Math.min(0.18, st.slip * 0.03), t, 0.05);
      } else {
        s.engine.eg.gain.setTargetAtTime(0, t, 0.2);
        s.squeal.g.gain.setTargetAtTime(0, t, 0.05);
        if (st.footPhase !== undefined && st.grounded && st.walkSpeed > 0.5) {
          const stepIdx = Math.floor(st.footPhase / Math.PI);
          if (stepIdx !== lastStep) { lastStep = stepIdx; thump(0.05 + st.walkSpeed * 0.006, 700 + Math.random() * 300); }
        }
      }
    },
    horn() { blip(392, 0.45, 'square', 0.1); blip(330, 0.45, 'square', 0.08); },
    crash(force) { thump(Math.min(0.6, force * 0.03), 400); thump(Math.min(0.4, force * 0.02), 1800); },
    click() { blip(1200, 0.05, 'sine', 0.05); },
  };
}
