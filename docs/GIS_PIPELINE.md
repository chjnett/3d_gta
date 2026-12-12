# GIS pipeline

```bash
python3 tools/gis/han_pipeline.py fetch
python3 tools/gis/han_pipeline.py build
python3 -m unittest discover -s tools/gis -p 'test_*.py'
node --test tools/gis/geometry.test.mjs
```

Only the fetch step requires network. An endpoint can be selected with
`--endpoint https://overpass.kumi.systems/api/interpreter`; public service
availability is not guaranteed. No API is used by the game at runtime.

## Input and provenance

- Bounds: south 37.500, west 126.925, north 37.550, east 127.020.
- OSM Overpass QL includes drivable highway ways, building ways, water
  multipolygons, park ways and man_made=bridge outlines.
- `data/gis/han-osm.json`: cached raw snapshot, body/skel metadata only.
- `data/gis/source.json`: exact query, source endpoint, UTC retrieval time, SHA-256.
- `data/gis/validation.json`: output counts and limitations.

## Transformation

Equirectangular local tangent approximation (spherical radius 6378137 m):
`x = R × cos(lat0) × (lon-lon0)`; `z = -R × (lat-lat0)`, angles in radians.
This is a documented local approximation, **not EPSG:5179 or survey-grade output**.
All geometry and collision use this one origin. No arbitrary bridge relocation.

Road width uses explicit width when numeric, otherwise lanes × 3.3 + 1 m.
Height uses numeric height, otherwise building:levels × 3.2 m (4 floors default).
Flags identify estimates. Complex units, multipart buildings, building:part
and detailed roof forms remain unsupported.

Water member ways are joined by **node ID**, rejecting open rings and retaining
inner holes. Whole relation rings may extend outside the requested rectangle;
they are intentionally not clipped into invalid disconnected polygons.

Graph keys are `nodeID:layer`; screen-space line crossings never create a junction.
Direction metadata retains yes/no/-1 one-way values. Layer transitions are
deliberately disconnected until validated approach profiles are implemented.

The 512 m spatial index covers each feature's entire bounding rectangle.
`src/public/gis/han.json` includes geometry, directed-road metadata, index and source.
The browser loads this snapshot once; byte-streaming individual tiles is future work.

## Data suppliers checked

- [OSM licence](https://www.openstreetmap.org/copyright): ODbL attribution and
  share-alike database obligations; chosen source, attribution visible in game.
- [Overpass](https://overpass-api.de/): actual snapshot downloaded, no key needed.
- [Geofabrik Korea](https://download.geofabrik.de/asia/south-korea/index.html):
  country PBF available; larger offline alternative, not downloaded in this pass.
- [Copernicus DEM](https://dataspace.copernicus.eu/explore-data/data-collections/copernicus-contributing-missions/collections-description/COP-DEM):
  DSM includes structures/vegetation, not bare-earth bridge road heights. Portal
  describes registered access to GLO-30/90. No DEM incorporated or licence assumed.
- VWorld and NGII pages could not be reliably retrieved in this environment;
  no data downloaded and no rights/availability claimed.
- [data.go.kr](https://www.data.go.kr/): portal reachable; individual data terms
  and keys must be checked per product before use.
