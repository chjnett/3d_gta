# Known issues and MVP gaps

## Driving branch update

`codex/driving-realism` adds shared-node estimated approach profiles and same-level
junction fills, separate from the original cached graph below. It also adds a
small directed local traffic sample. Height discontinuities at those shared nodes
and the reproduced Wonhyo merge railing obstruction are addressed; a full actual
elevation map and complete route network are still pending. See DRIVING_REALISM.md.

1. **No real DEM.** Land is a flat visual reference plane. Road/deck elevations
   are estimated from layer/bridge tags, not measured real gradients.
2. **Approach discontinuities.** Adjacent OSM ways with different bridge/layer tags
   may have height steps. Only short on-deck driving is verified, not full crossing.
3. **Graph layer transitions.** Deliberately disconnected until explicit approach
   reconciliation; NPC pathfinding must not use the current graph as complete.
4. **Simple road ribbons.** No miter-limit joins, intersection fill, proper solid
   slabs, detailed lane splits, access restrictions or validated guardrail openings.
5. **No off-road ground collision.** The flat visual plane is not a fabricated
   solid platform through the river. Road/building/rail colliders are active;
   R returns the player to the bridge if they leave supported geometry.
6. **Generic buildings and bridges.** Footprints are real; missing building height
   and all bridge piers/railings are approximations. No authentic facade/detail pass.
7. **Water reflection is sky-only.** No true reflected bridge/building image yet;
   water is an opaque first-pass material with subtle animated colour ripples.
8. **Real-mode systems still pending.** Existing NPC traffic, police, subway and
   cruise were initially procedural-only. The driving branch now connects local
   traffic, police pursuit and pistol combat to real mode; subway and cruise
   integration are still pending. See POLICE_COMBAT.md for tested behavior.
9. **Streaming limits.** Whole dataset loads initially. Active meshes rebuild on
   main thread on 512 m cell changes; far background city is incomplete.
10. **Data coverage.** Building relations, complex roof forms, terrain, tunnels,
    access/turn restrictions and detailed Korean road signs are not fully processed.
11. **Projection approximation.** Local equirectangular metres; no survey accuracy
    claim. Source rings can extend beyond the bbox to preserve valid topology.

MVP acceptance remains open until continuous bridge/riverside drives, ramp
connectivity, elevation, collisions and chunk transitions pass geographic QA.
