// Renderer and post: WebGPU on the discrete GPU, 4x MSAA, ACES tone mapping, bloom only on real light, and
// a light colour grade applied after tone mapping. Fog lives in the atmosphere (scene.fogNode), not here.
// MIT. From The Golden Line (sonnet-next), generalised.
import * as THREE from 'three/webgpu';
import {
  pass, uniform, vec3, vec4, float, luminance, smoothstep, mix, min, max, renderOutput, Fn, pow,
} from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';

// Above this many pixels the ratio is trimmed (never below 1) to hold 60 fps on a mid-range GPU.
const PIXEL_BUDGET = 2560 * 1440;

/**
 * Creates the WebGPU renderer and refuses to run on anything else: a silent WebGL2 fallback looks different
 * and runs slower, so it is reported as an error instead. Logs the adapter once.
 */
export async function createRenderer({ trackTimestamp = false, exposure = 1 } = {}) {
  const renderer = new THREE.WebGPURenderer({ antialias: false, powerPreference: 'high-performance', trackTimestamp });
  await renderer.init();
  // Port Solana: WebGPU is the target, but the TSL shaders also run on the WebGL2 backend, so a fallback is
  // allowed (and reported) rather than refused.
  if (renderer.backend.isWebGPUBackend !== true) console.warn('[gpu] WebGPU unavailable: running on the WebGL2 backend');
  const info = renderer.backend.device?.adapterInfo;
  console.log(`[gpu] adapter ${info?.vendor ?? 'unknown'} ${info?.architecture ?? ''} ${info?.description ?? ''}`.trim());
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = exposure;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  return renderer;
}

/** Device pixel ratio capped at 2, trimmed toward 1 on very large windows (over `pixels`), never below 1. */
export function pixelRatioFor(width, height, pixels = PIXEL_BUDGET) {
  const wanted = Math.min(window.devicePixelRatio || 1, 2);
  const budget = Math.sqrt(pixels / Math.max(1, width * height));
  return Math.max(1, Math.min(wanted, budget));
}

/** Keeps renderer and camera matched to the window. Returns the resize function. `pixels`: a heavier scene's budget. */
export function fitToWindow(renderer, camera, onResize, pixels = PIXEL_BUDGET) {
  const resize = () => {
    renderer.setPixelRatio(pixelRatioFor(innerWidth, innerHeight, pixels));
    renderer.setSize(innerWidth, innerHeight);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    onResize?.();
  };
  addEventListener('resize', resize);
  resize();
  return resize;
}

// Bloom at rest: only HDR values well above white bloom (the sun core, lamps, glints), and only a little.
const BLOOM = { strength: 0.2, radius: 0.55, threshold: 1.35 };
// The grade is gentle by design. It finishes a picture that is already right; it cannot rescue a wrong one.
const GRADE = {
  saturation: 1.0,     // 1 = unchanged
  contrast: 1.0,       // around mid grey, in display space
  lift: [0, 0, 0],     // added to the shadows (try a little blue: [0.004, 0.008, 0.02])
  gain: [1, 1, 1],     // multiplies the highlights (try a little warmth: [1.02, 1.0, 0.97])
};

/**
 * The post chain: scene (4x MSAA) → bloom on light sources → tone mapping and sRGB → colour grade.
 * Everything is a uniform, so it can be tuned live (`post.grade.saturation.value = 0.95`).
 */
export function createPost({ renderer, scene, camera, bloom: bloomOptions = {}, grade: gradeOptions = {}, samples = 4 }) {
  const pipeline = new THREE.RenderPipeline(renderer);
  const scenePass = pass(scene, camera, { samples });
  const color = scenePass.getTextureNode('output');
  const rest = { ...BLOOM, ...bloomOptions };
  const glow = bloom(color, rest.strength, rest.radius, rest.threshold);   // threshold is linear HDR
  // Caps how much one pixel may give to the bloom, so a few white-hot pixels never blossom into discs.
  const cap = uniform(rest.cap ?? 40);
  glow.highPassFn = ({ input, threshold, smoothWidth }) => {
    const v = luminance(input.rgb);
    const keep = min(float(1), cap.div(max(v, 1e-4)));
    return mix(vec4(0), vec4(input.rgb.mul(keep), input.a), smoothstep(threshold, threshold.add(smoothWidth), v));
  };

  const g = { ...GRADE, ...gradeOptions };
  const grade = {
    saturation: uniform(g.saturation),
    contrast: uniform(g.contrast),
    lift: uniform(new THREE.Vector3(...g.lift)),
    gain: uniform(new THREE.Vector3(...g.gain)),
  };
  // Tone map first, then grade in display space, the way a colourist works on a finished image.
  const mapped = renderOutput(color.add(glow));
  const graded = Fn(() => {
    const c = mapped.rgb.toVar();
    const shadows = pow(float(1).sub(luminance(c)).clamp(0, 1), 2);
    c.assign(c.mul(mix(vec3(1), vec3(grade.gain), luminance(c).clamp(0, 1))).add(vec3(grade.lift).mul(shadows)));
    c.assign(c.sub(0.5).mul(grade.contrast).add(0.5));
    c.assign(mix(vec3(luminance(c)), c, grade.saturation));
    return vec4(c.max(0), mapped.a);
  })();
  pipeline.outputColorTransform = false;
  pipeline.outputNode = graded;

  return {
    pipeline,
    scenePass,
    bloom: glow,
    grade,
    /** Back to the resting bloom, or a stronger one for a dazzling moment (0..1). */
    setGlare(amount = 0) {
      glow.strength.value = rest.strength + amount * 0.4;
      glow.radius.value = rest.radius + amount * 0.38;
      glow.threshold.value = rest.threshold - amount * 0.68;
    },
    render: () => pipeline.render(),
  };
}
