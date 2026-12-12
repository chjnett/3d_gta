# PROJECT HAN RIVER architecture

Status: Phase 1 playable data prototype, **not the completed geographic MVP**.

- Default `src/main.js` keeps the existing procedural game unchanged.
- `?world=han` dynamically imports `src/world/real/boot.js`.
- `RealWorldProvider` reads a local ODbL snapshot, independently of the old grid API.
- `tools/gis/han_pipeline.py` downloads and builds the dataset offline.
- One origin `[126.972, 37.525]`, local metres, x east / y up / z south.
- `scene.js` builds roads and Rapier trimeshes from the same vertex/index data.
- 512 m chunk index selects features in a 5×5 neighborhood. Active features are
  deduplicated by dataset index, merged per material and disposed on chunk changes.
- Real building footprints are extruded with tagged or estimated heights. River
  multipolygons preserve inner island rings. Parks use actual OSM polygons.
- Existing renderer, atmosphere, post, day/weather, sports car, vehicle physics,
  player controller, camera, input, audio and interactions are reused.
- Real-mode minimap draws OSM polylines, never the procedural street grid.

The current provider is **not** a drop-in implementation of the old grid generator:
traffic AI, police, subway and cruise remain in procedural mode. Their real-road
adapters must use the GIS graph instead of calling `edgeX/edgeZ`.

Next: bridge approach reconciliation, elevation sampler, intersections, worker-side
real chunk construction, background skyline LOD, real graph traffic.
