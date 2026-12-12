# Korean environment mesh pass

Branch: `codex/korean-environment`, isolated worktree `port-solana-korean`.
Development server: `http://127.0.0.1:5174/?world=han&district=street`.
The original checkout and its running server on 5173 are independent.

## Applying the supplied reference

The user's 2688×1512 Han River concept sheet is the design reference for this
original Blender kit. The local original remains unchanged and is not published.

| Reference feature | Actual geometry / game placement |
|---|---|
| Korean low-rise villa facades | Deep window frames and sills, balcony rails, external AC units; OSM footprint edges |
| Old shops and corner stores | Glass storefront frames, produce crates, striped green/orange awnings, atlas-backed Korean signs; street-facing edges |
| Rooftop details | Blue ribbed water tanks, supports, pipes and small brick rooftop rooms |
| River park | Wooden benches, low-poly trees, street lamps, orange-band kiosks and orange pocha tents with stools and cooking pots |
| Hangang bridge reference | Repeated arch/truss beams following existing OSM bridge centreline and deck width |
| Modern buildings | Taller mullioned windows and neutral concrete palette |

The GLB contains **15 reusable root assets**, approximately 369 KB. Geometry is
authored by `tools/blender/korean_kit.py`, with the editable `.blend` beside it.
The stair module is modeled but not automatically placed: verified terrain and
entrance connections are needed before installing stairs in the actual map.

The new loader merges each asset by material. Windows, balcony rails, awnings,
roof details and park props are actual 3D meshes, repeated with InstancedMesh.
The Korean sign atlas is generated locally in Canvas; it is not an external image
download. Low-rise walls also receive procedural brick mortar shading.

## Placement and budget

- Buildings preserve the original OSM footprint and tagged/estimated height.
- Facade details within 360 m; floor/column spacing reduces beyond 200–250 m.
- Balconies and AC units have shorter detail distances. Most facade instances do
  not cast extra shadows; the base building still casts shadows.
- Decorative batches refresh after moving 90 m or changing the streamed area.
- Shop fronts select an outward facade facing a nearby real road.
- Park cells are inside actual OSM park polygons; road clearance is checked before
  tree/plaza placement. Kiosks/pocha are representative placements, not surveyed stalls.
- `district=street` picks a real low-rise residential road, currently 만리재옛길.
- `?world=han` retains the Hangang bridge start and now shows truss members.

## Verification

Blender export, Vite build, GIS tests and browser drive smoke tests passed.
See `docs/qa/korean-street.json`, `korean-bridge.json` and `korean-kit.json`.
The latter lists actual instantiated asset counts from the running scene.
Screenshots: `korean-street.png`, `korean-bridge.png`, `korean-park.png`.

## Remaining limitations

This is the first reference-driven mesh pass, not a photorealistic reconstruction.
Facades, truss proportions, shop names and park stalls are artistic approximations.
Decorative facade/park meshes do not yet have dedicated collision shapes; existing
road/building collision remains active. Original GIS elevation and road-approach
limitations in KNOWN_ISSUES.md still apply. Distinct luxury villas, ferry terminals,
hillside terrain and new NPC outfits are not completed by this pass.
