# Cockpit driving pass

Branch `codex/driving-realism`, based on the Korean environment mesh branch.
Separate worktree/server: `http://127.0.0.1:5175/?world=han&bridge=원효대교`.

This pass prioritises the user's requested **driver-seat road experience**.

## Changes

- Starts inside the right-hand travel lane, not on the carriageway centreline.
- Chooses a long through bridge way rather than whichever ramp has most OSM points.
- Shared OSM node elevations form continuous bridge/approach profiles, capped at
  4.5% grade. Unconnected XY crossings stay unconnected. These are estimated
  road profiles, not measured Seoul elevations or a DEM.
- Road render and Rapier collider use identical height arrays.
- White dashed lane dividers, white edges, double-yellow centre dividers on
  suitable two-way roads, kerbs, basic urban crossing marks and bridge joints.
- Asphalt shading uses noise at metre scales; rain changes roughness/clearcoat.
- Railings are omitted inside real connected road merge areas. The prior ramp
  barrier crossing the Wonhyo through lane is covered by a regression test.
- Driver-seat default, restrained speed FOV, slope-aware viewing direction,
  revised eye placement and gradual pedal/steering response. V retains chase view.
- Current road name, heading and travelled distance; heading arrow and current
  road highlight on the OSM minimap. The dashboard screen shows that same map.
- Small local traffic sample uses the actual OSM ways and permitted directions,
  with nearby-vehicle headway slowing and kinematic collision bodies.

The map highlight is the **current way**, not a destination route or live Naver
navigation. No Naver map/Street View imagery or proprietary assets were extracted.

## Verification

```bash
node --test tools/gis/*.test.mjs
python3 -m unittest discover -s tools/gis -p 'test_*.py'
npm run build
node tools/driving-check.mjs
```

The browser test drives the real Rapier car with throttle/brake/steering inputs,
not coordinate snapping or teleporting. It follows over 1 km of the through way,
checks road height and vehicle condition, and separately checks traffic movement.
Evidence is stored in `docs/qa/driving-check.json` and the driving screenshots.

## Limits

This improves road usability and driving presentation, not photographic city
reconstruction. Land remains a flat proxy, buildings and bridge details are
stylised, and elevations are estimates. Current-through-way driving is tested;
not all exits, tunnels, intersection priorities or complete cross-city routes.
Traffic is a small local sample, without a full signal/turn restriction model.
Crossing/marking placement is derived and approximate, not an official lane survey.
Ongoing Korean-environment collision edits in the other worktree were not replaced.
