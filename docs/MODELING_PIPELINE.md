# Modeling pipeline

Current geographic assets are generated directly from OSM polygons/polylines,
not hand-placed Blender scenes. This preserves the common projection/origin.

1. Cache data and record its ODbL provenance.
2. Assemble complete multipolygons with island holes.
3. Build road ribbons from actual centreline points and tagged/estimated widths.
4. Construct Rapier colliders from exactly those same vertices.
5. Extrude actual building footprints with tagged/estimated heights.
6. Merge active chunk features by material; dispose superseded geometry.

Bridge railings and piers are **generic procedural approximations**, not verified
reconstructions of the named bridges. Distinct truss/arch/beam silhouettes require
source-backed structure data and a dedicated second modeling pass.

Blender 5.3 is installed and was already used for the sports car and fleet.
For future modular railings, embankments, lamps and bridge kits, author in metres,
export GLB with +z forward / +y up, preserve material names and moving pivots,
and record triangle count, bounds, licence and LODs in ASSET_INVENTORY.md.
GIS placement remains engine-side; do not bake a new world origin into an asset.

The 2688×1512 reference sheet remains unchanged. No background removal, UV
projection or PBR reconstruction is appropriate for treating the entire sheet
as a factual building/road texture.
