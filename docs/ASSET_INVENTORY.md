# Asset inventory

## Korean reference mesh kit

`src/public/models/environment/korean-kit.glb` and `tools/blender/korean-kit.blend`:
original geometry authored with Blender Python from the user-supplied style sheet.
15 reusable root assets, merged by material and instanced in the real-map mode.
Source generator: `tools/blender/korean_kit.py`. No external models or textures
downloaded. The original reference image is preserved locally and not redistributed.
See KOREAN_ENVIRONMENT.md for placement, actual-use screenshots and limitations.

| ID | Path / source | Type / licence | Method and changes | Applied / optimisation |
|---|---|---|---|---|
| REF-HAN-001 | `data/references/han-river-style-original.png` | User-supplied Gemini reference; redistribution rights not independently verified | Original bytes preserved, 2688×1512; style sheet, not surveyed geometry | Design reference only, not loaded in game |
| GIS-HAN-RAW | `data/gis/han-osm.json` | OSM / ODbL-1.0 | Downloaded Overpass snapshot; source query and hash beside it | Offline build input |
| GIS-HAN-001 | `src/public/gis/han.json` | Derived OSM database / ODbL-1.0 | Original preprocessing; real roads, water, building footprints, parks | Runtime data; 512 m index; whole JSON initially loaded |
| CAR-ROSSO | `src/public/models/sportscar.glb` | Existing project-generated original model; no new third-party import | Blender `tools/blender/car.py` | Reused in both modes |
| WATER-HAN | `src/world/real/scene.js` | Original code + OSM geometry | Multipolygon holes, animated colour ripple, sky reflection | Runtime; no planar building reflections yet |
| ROAD-HAN | `src/world/real/provider.js`, `scene.js` | Original code + OSM geometry | Shared ribbon render/collider; widths estimated when absent | Active chunk features merged |
| BUILDING-HAN | `scene.js` | Original generation + OSM footprints | Extrusion, varied palette, estimated missing heights | Active area merged; no facade atlas yet |

Future style families from REF-HAN-001: river embankment/park, marina, bridge
structure kits, modern apartments/commercial blocks, hillside residential modules,
street shops and stalls, Korean fleet/NPC outfits. The illustration is not used
to infer exact bridge structure, location, topology or a person's identity.

No new Poly Haven, ambientCG, Kenney or other third-party assets are bundled.
Existing assets were sufficient for the data prototype; asset-specific licence
checks are required when selecting PBR textures and vegetation for Phase 3.

`data/references/` is intentionally git-ignored. The original image and its local
copy remain on the user's machine; only its classification is recorded here.
