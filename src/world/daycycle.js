// A whole day for Seoul on the kit's time-of-day machinery: night → blue hour → sunrise → morning → noon →
// afternoon → golden hour → sunset → dusk → night. The sun rises in the east (+x), stands over the ocean (south,
// +z) at noon and sets in the west. Then the weather is laid on top of the hour (overcast, rain, fog).
import { createTimeOfDay, GOLDEN_TO_NIGHT } from '../lib/timeofday.js';
import { clamp, lerp, smoothstep } from '../lib/core.js';
import * as THREE from 'three/webgpu';

const K = Object.fromEntries(GOLDEN_TO_NIGHT.map((k) => [k.t, k]));
const at = (hour, key, over = {}) => ({ ...key, ...over, t: hour / 24 });

const NOON = {
  sunElevation: 62, sunIntensity: 6.2, hemiIntensity: 1.15, groundFill: 0.55, fogDensity: 0.00016, valleyDensity: 0.0004,
  exposure: 0.74, lamps: 0, cloudAmount: 0.4, glow: 0.35, stars: 0,
  sunColor: 0xfff3e0, skyZenith: 0x3a72c0, skyMid: 0x86acd6, skyHorizonSun: 0xd5e2ec, skyHorizonAway: 0xc5d5e3, skyGlow: 0xfff0d6,
  fogSun: 0xc4d2df, fogAway: 0xb3c5d6, hemiSky: 0x9dbde6, hemiGround: 0x8c7c5c, cloudLit: 0xffffff, cloudShade: 0xa7b0bf,
};
const AFTERNOON = {
  ...NOON, sunElevation: 34, sunIntensity: 6.0, exposure: 0.8, groundFill: 0.58, glow: 0.55, cloudAmount: 0.44,
  sunColor: 0xffe8c4, skyZenith: 0x3f6fb2, skyMid: 0x92aed0, skyHorizonSun: 0xe8dcc6, skyHorizonAway: 0xc9d1d9, skyGlow: 0xffdcaa,
  fogSun: 0xd6cdbf, fogAway: 0xb4c0cc, hemiSky: 0xa2bce0, hemiGround: 0x8f7854, cloudLit: 0xfff4e2, cloudShade: 0x9ea4b2,
};
const MORNING = {
  ...AFTERNOON, sunElevation: 20, sunIntensity: 5.6, exposure: 0.86, glow: 0.75,
  sunColor: 0xffe2b6, skyHorizonSun: 0xf2d6b4, skyGlow: 0xffd09a, fogSun: 0xe0c9ae, hemiGround: 0x86704e,
};

// A city night is not the wilderness blue hour: the sky fill is greyer and dimmer, and the streets throw warm
// sodium light back up the walls.
const CITY_DUSK = { hemiIntensity: 1.5, hemiSky: 0x404866, hemiGround: 0x4a3626 };
const CITY_NIGHT = { hemiIntensity: 1.05, hemiSky: 0x343a52, hemiGround: 0x3e2c20 };

export const PORT_SOLANA_DAY = [
  at(0, K[1.0], CITY_NIGHT),
  at(4.6, K[1.0], CITY_NIGHT),
  at(5.4, K[0.78], CITY_DUSK),
  at(6.0, K[0.6], { sunElevation: -1.0 }),
  at(6.6, K[0.46], { sunElevation: 2.0, sunColor: 0xff9a5a, skyHorizonSun: 0xffa772, fogSun: 0xd29a80 }),
  at(7.4, K[0.24], { sunElevation: 7 }),
  at(8.4, K[0.0], { sunElevation: 13 }),
  at(9.6, MORNING),
  at(12.5, NOON),
  at(15.6, AFTERNOON),
  at(17.2, MORNING, { sunElevation: 17, sunColor: 0xffd8a0, glow: 0.85 }),
  at(18.0, K[0.0]),
  at(18.6, K[0.24]),
  at(19.2, K[0.46]),
  at(19.7, K[0.6]),
  at(20.4, K[0.78], CITY_DUSK),
  at(21.6, K[1.0], CITY_NIGHT),
  at(24, K[1.0], CITY_NIGHT),
];

/** Sun bearing (radians from +z toward +x) for an hour: east at 6, south at 12, west at 18. */
export const sunAzimuthAt = (hour) => Math.PI / 2 - ((hour - 6) / 12) * Math.PI * 0.92;

export function createDayCycle({ hour = 17.6, minutesPerDay = 24 } = {}) {
  const tod = createTimeOfDay({ keys: PORT_SOLANA_DAY, start: hour / 24, duration: 0 });
  const state = { hour, minutesPerDay, paused: false };
  return {
    tod,
    params: tod.params,
    get hour() { return state.hour; },
    set hour(h) { state.hour = ((h % 24) + 24) % 24; },
    get minutesPerDay() { return state.minutesPerDay; },
    set minutesPerDay(v) { state.minutesPerDay = v; },
    get paused() { return state.paused; },
    set paused(v) { state.paused = v; },
    update(dt) {
      if (!state.paused && state.minutesPerDay > 0) state.hour = (state.hour + (dt * 24) / (state.minutesPerDay * 60)) % 24;
      tod.set(state.hour / 24);
      tod.params.sunAzimuth = sunAzimuthAt(state.hour);
      return tod.params;
    },
  };
}

// ------------------------------------------------------------------ weather
export const WEATHER = {
  clear: { overcast: 0, rain: 0, fog: 0, wind: 0.7 },
  cloudy: { overcast: 0.62, rain: 0, fog: 0.15, wind: 1.0 },
  rain: { overcast: 1, rain: 1, fog: 0.4, wind: 1.6 },
  fog: { overcast: 0.45, rain: 0, fog: 1, wind: 0.3 },
};
const ORDER = ['clear', 'clear', 'cloudy', 'rain', 'cloudy', 'clear', 'fog', 'clear'];

export function createWeather({ start = 'clear', auto = true } = {}) {
  const cur = { ...WEATHER[start] };
  const state = { name: start, target: start, timer: 140 + Math.random() * 120, auto, wetness: 0, step: ORDER.indexOf(start) };
  const grey = new THREE.Color();
  const tmp = new THREE.Color();
  const toGrey = (c, amount, lift = 1) => {
    const l = c.r * 0.2126 + c.g * 0.7152 + c.b * 0.0722;
    grey.setRGB(l * lift, l * lift * 1.02, l * lift * 1.07);
    c.lerp(grey, amount);
  };
  return {
    get name() { return state.target; },
    get current() { return cur; },
    get wetness() { return state.wetness; },
    set auto(v) { state.auto = v; },
    set(name, instant = false) {
      if (!WEATHER[name]) return;
      state.target = name;
      state.timer = 160 + Math.random() * 140;
      if (instant) { Object.assign(cur, WEATHER[name]); state.wetness = WEATHER[name].rain; }
    },
    update(dt) {
      if (state.auto) {
        state.timer -= dt;
        if (state.timer <= 0) { state.step = (state.step + 1) % ORDER.length; this.set(ORDER[state.step]); }
      }
      const goal = WEATHER[state.target];
      const k = 1 - Math.exp(-dt / 9);
      for (const key of Object.keys(goal)) cur[key] = lerp(cur[key], goal[key], k);
      // streets get wet fast in rain and dry slowly after
      state.wetness = clamp(state.wetness + (cur.rain > 0.3 ? dt / 25 : -dt / 140), 0, 1);
    },
    /** Lay the weather over the hour's values, in place. */
    apply(p) {
      const o = cur.overcast, f = cur.fog;
      p.cloudAmount = lerp(p.cloudAmount, 1.0, o * 0.9);
      p.sunIntensity *= 1 - o * 0.86;
      p.glow *= 1 - o * 0.8;
      p.hemiIntensity *= 1 + o * 0.45;
      p.groundFill = lerp(p.groundFill, 1, o * 0.7);
      p.fogDensity *= 1 + f * 14 + cur.rain * 4;
      p.valleyDensity *= 1 + f * 4;
      p.exposure *= 1 + o * 0.22;
      for (const key of ['skyZenith', 'skyMid', 'skyHorizonSun', 'skyHorizonAway', 'skyGlow', 'fogSun', 'fogAway', 'cloudLit', 'cloudShade', 'hemiSky']) {
        toGrey(p[key], Math.min(1, o * 0.78 + f * 0.4), key.startsWith('cloud') ? 0.8 : 0.95);
      }
      tmp.copy(p.sunColor); toGrey(tmp, o * 0.6); p.sunColor.copy(tmp);
      p.stars *= 1 - o;
      return p;
    },
  };
}
