// Small WebAudio building blocks shared by the game's synthesized sound: noise buffers, a reverb impulse,
// a soft-clip curve, and one-shot "voices" (a routed gain node) that noise bursts and tones play into.

/** One mono buffer of noise. kind: 'white' | 'pink' | 'brown'. */
export function makeNoise(ctx, seconds, kind = 'white') {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, last = 0;
  for (let i = 0; i < len; i++) {
    const w = Math.random() * 2 - 1;
    if (kind === 'brown') { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; }
    else if (kind === 'pink') {
      // Paul Kellet's refined pink filter
      b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759; b2 = 0.969 * b2 + w * 0.153852;
      b3 = 0.8665 * b3 + w * 0.3104856; b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898;
      d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11; b6 = w * 0.115926;
    } else d[i] = w;
  }
  return buf;
}

/** A stereo exponentially-decaying noise impulse: a cheap, convincing "street between buildings" reverb. */
export function makeImpulse(ctx, seconds = 2.2, decay = 3.2) {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const x = i / len;
      lp += (Math.random() * 2 - 1 - lp) * (0.9 - x * 0.7); // darker as it decays
      d[i] = lp * Math.pow(1 - x, decay) * (i < 90 ? i / 90 : 1);
    }
  }
  return buf;
}

/** tanh soft-clip curve: drive 1 is gentle, 6+ is a growl. */
export function softClip(drive) {
  const n = 1024, c = new Float32Array(n), norm = Math.tanh(drive);
  for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; c[i] = Math.tanh(drive * x) / norm; }
  return c;
}

export function createSynth(ctx, buses, noise) {
  /** A one-shot destination: gain → (lowpass) → (pan) → bus, with optional reverb and echo sends. */
  function voice({ gain = 1, lp = 0, pan = 0, send = 0, echo = 0, dest = buses.sfx } = {}) {
    const head = ctx.createGain(); head.gain.value = gain;
    let n = head;
    if (lp) { const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = lp; n.connect(f); n = f; }
    if (pan) { const p = ctx.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, pan)); n.connect(p); n = p; }
    n.connect(dest);
    if (send > 0) { const g = ctx.createGain(); g.gain.value = send; n.connect(g).connect(buses.verb); }
    if (echo > 0) { const g = ctx.createGain(); g.gain.value = echo; n.connect(g).connect(buses.echo); }
    return head;
  }
  function envelope(g, t0, peak, attack, dur) {
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(Math.max(0.0002, peak), t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  }
  /** A filtered noise burst into `to`. */
  function burst(to, t0, dur, { kind = 'white', filter = 'lowpass', freq = 1000, freqEnd = 0, q = 0.8, gain = 0.3, attack = 0.002 } = {}) {
    const buf = noise[kind];
    const src = ctx.createBufferSource(); src.buffer = buf;
    const f = ctx.createBiquadFilter(); f.type = filter; f.Q.value = q;
    f.frequency.setValueAtTime(freq, t0);
    if (freqEnd) f.frequency.exponentialRampToValueAtTime(freqEnd, t0 + dur);
    const g = ctx.createGain(); envelope(g, t0, gain, attack, dur);
    src.connect(f).connect(g).connect(to);
    const off = Math.random() * Math.max(0, buf.duration - dur - 0.1);
    src.start(t0, off); src.stop(t0 + dur + 0.05);
    return g;
  }
  /** An oscillator note (with optional pitch sweep) into `to`. */
  function tone(to, t0, dur, { type = 'sine', freq = 440, freqEnd = 0, gain = 0.2, attack = 0.003, detune = 0 } = {}) {
    const o = ctx.createOscillator(); o.type = type; o.detune.value = detune;
    o.frequency.setValueAtTime(freq, t0);
    if (freqEnd) o.frequency.exponentialRampToValueAtTime(freqEnd, t0 + dur);
    const g = ctx.createGain(); envelope(g, t0, gain, attack, dur);
    o.connect(g).connect(to); o.start(t0); o.stop(t0 + dur + 0.05);
    return g;
  }
  /** A looping noise source through a filter into a gain (starts silent). */
  function bed(kind, filter, freq, dest, q = 0.7) {
    const src = ctx.createBufferSource(); src.buffer = noise[kind]; src.loop = true;
    const f = ctx.createBiquadFilter(); f.type = filter; f.frequency.value = freq; f.Q.value = q;
    const g = ctx.createGain(); g.gain.value = 0;
    src.connect(f).connect(g).connect(dest); src.start(0, Math.random() * noise[kind].duration);
    return { src, f, g };
  }
  return { voice, burst, tone, bed };
}
