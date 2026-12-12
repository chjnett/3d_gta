# Implementation plan

## Phase 0 — inspected and measured

- [x] Branch `codex/han-river-gis`; existing Three r187 / Rapier 0.21 retained.
- [x] Existing procedural game runtime baseline (see PERFORMANCE.md).
- [x] Six requested repositories inspected through GitHub metadata and source.
- [x] Image reference preserved; no paid service or account required.

## Phase 1 — implemented data prototype

- [x] Cached OSM acquisition, source hash and reproducible preprocessing.
- [x] Local metre coordinates, real roads/buildings/water/parks and chunk index.
- [x] Five bridge names identified from source tags and bridge outlines.
- [x] `?world=han` loads local data with existing vehicle and camera.
- [x] Initial bridge physics drive tested; default mode remains available.
- [ ] Real DEM, terrain elevation and river-bank terrain.
- [ ] Bridge-chain elevation profiles and approach ramps.

## Phase 2 — full road usability

- Grade-aware junctions, shared deck endpoint elevations, lane widths and markings.
- Proper solid road slab sides, safe guardrail gaps at junctions, tunnel portals.
- Continuous end-to-end drive for all five bridges and both riverside highways.
- Full building collision and road overlap QA across the whole boundary.

## Phases 3–6

3. Modular Korean facades, riverside park kit, PBR roads, signage and vegetation.
4. Reflection quality tiers, bridge lighting, rain surface response, fog.
5. NPC routing on directed OSM graph, signal and lane adapters, police integration.
6. Worker streaming, background LOD, measured quality tiers and regression suite.

MVP remains incomplete until the outstanding geographic elevation, junction,
collision and continuous-driving conditions in the user's brief are verified.
