# Data and asset licences

## OpenStreetMap

© OpenStreetMap contributors.
[Copyright and attribution](https://www.openstreetmap.org/copyright)
· [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/)

`data/gis/han-osm.json`, its metadata, `src/public/gis/han.json` and the derived
geographic database are distributed under ODbL-1.0. The derived database is
provided alongside the game. The game visibly links attribution and licence.
Application code is kept separate from geographic data. This document does not
relicense existing application code or pre-existing third-party dependencies.

## Existing dependencies and code

Three.js, Rapier, Vite and existing project assets retain their own original
licences; see their packages and `src/lib/LICENSE`. No code from the six research
repositories was vendored. In particular, no OpenWorld code with unverified
licence and no Blosm-distributed source/assets were copied.

## User image

`data/references/han-river-style-original.png` is supplied by the user as a
design reference. Its commercial/redistribution rights have not been independently
verified. It is not a runtime asset. Do not publish this reference file as a
reusable asset pack without establishing permission.

No Google map/Street View/photogrammetry content was extracted. No paid API,
paid asset or DEM data is included.

## Baegun Circuit surfaces and HDRI

The circuit adds thirteen Poly Haven [CC0 assets](https://polyhaven.com/license),
including 2K scanned surface maps and an HDR sky. Exact source URLs and pinned
hashes are in `data/circuit/assets.json`; author/reference details are in
[CIRCUIT_ASSETS.md](CIRCUIT_ASSETS.md). The circuit car, building kit and track
geometry derive from original project assets and newly authored Blender geometry.
No external Ferrari mesh, reference photograph or reference video is redistributed.
