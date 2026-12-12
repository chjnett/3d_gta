# Measured performance

Local Chrome headless, WebGPU, 1280×720, one short 60-frame requestAnimationFrame
sample after boot. These figures are not a hardware-independent FPS guarantee.
Different content density makes the two modes unsuitable as a direct speedup claim.

## Baseline procedural game

`docs/qa/baseline.json`: median 43.6 ms, p95 105.4 ms; renderer counters 2,972
calls, 7,529,668 triangles, 346 geometries, 51 textures, no page errors.
Renderer info includes render/shadow/offscreen passes; it is not a unique mesh count.

## Geographic prototype

See `docs/qa/han-phase1.json` for the final measured result. The first smoke run
passed a free-physics bridge drive of 19.7 m at a settled deck height with no page
errors. An always-forced environment refresh discovered in that run was removed
before the final sample.

Final Han sample: median 16.7 ms, p95 17.5 ms; renderer counters 3,210 calls,
711,455 triangles, 71 geometries and 29 textures. The car moved 19.67 m in the
2.5-second scripted throttle check and stayed near the estimated 18 m deck.
Both samples used WebGPU. This does not validate all bridge approaches or long drives.

Implemented: active-area feature selection, per-material merging, geometry and
collider disposal on chunk changes. Not yet implemented: worker mesh generation,
far skyline LOD, texture compression, per-tile network streaming or memory budget.
Full resident memory was not measured; geometry/texture counts are only counters.

```bash
node tools/han-check.mjs 'http://localhost:5173/?weather=clear' /private/tmp/baseline
node tools/han-check.mjs 'http://localhost:5173/?world=han' /private/tmp/han-check
```
