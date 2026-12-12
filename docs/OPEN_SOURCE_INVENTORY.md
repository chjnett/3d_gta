# Open-source investigation

Checked 2026-12-12 through GitHub repository API, recursive trees and selected
source files. No external source code was copied into this implementation.
Reported update dates are pushed_at, not a guarantee of support or quality.

| Project | Verified code / algorithm | State / licence | Decision |
|---|---|---|---|
| [StreetRove / OSMTo3D](https://github.com/nkimber/OpenStreetMapTo3D) | `apps/web/src/engine/terrainRuntime.ts`: `terrainGeometry`, `insideRing`, land/water vertex colouring, Three + Rapier integration | main; pushed 2026-10-01; MIT reported | Reference architecture; keep existing engine, do not embed duplicate runtime |
| [three-map-terrain](https://github.com/whidrubeld/three-map-terrain) | `src/layers/roads/bridges.ts`: BridgePiece/BridgeChain/DeckProfile; endpoint matching and ramp profiles | master; pushed 2026-12-08; MIT | Useful Phase 2 bridge-chain/ramp design; map-unit transforms need adaptation |
| [OSM2World](https://github.com/tordanik/OSM2World) | `core/src/main/java/org/osm2world/map_elevation/creation/BridgeTunnelEleCalculator.java`: getEleForTags differentiates bridge/tunnel elevation offsets | master; pushed 2026-12-03; MIT reported | Java engine not embedded; structural/elevation reference only |
| [OSMnx](https://github.com/gboeing/osmnx) | `osmnx/graph.py`: graph_from_bbox, drive filters, graph topology; NetworkX/Shapely/GeoPandas stack | main; pushed 2026-12-10; MIT | Good future preprocessing option; this first pipeline avoids heavy dependencies |
| [Blosm](https://github.com/vvoovv/blosm) | Public info-branch README: building height/levels, road curve profiles, terrain import; no implementation code on default info tree | pushed 2026-12-10; API licence null, README says distributed source GPL | Not installed or copied; free download is not evidence that assets have usable redistribution rights |
| [OpenWorld](https://github.com/AneeshaRama/openworld) | `src/lib/roads.ts`: RoadNetwork local metre frame, ptSegPoint, vector-tile road corridor widths | main; pushed 2026-06-16; API licence null | No reuse without licence; map corridor snapping conflicts with free Rapier driving |

The new pipeline independently uses OSM node identity, width/lane attributes,
grade metadata, relation ring assembly and a local coordinate transform.
Bridge approach chains and intersection algorithms have been identified but
are not yet ported or claimed complete.
