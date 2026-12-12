# Expressway guardrails and driving UI

The missing rails came from checking only OSM's `bridge` tag. Guardrails now
cover `motorway`, `trunk`, their links, bridges and road profiles above 2 m.
Tunnels remain excluded. Ground-level neighborhood streets stay open. This uses
the existing estimated height profiles, not surveyed engineering geometry.

Each span follows the source polyline and its height. Folded steel beams, posts,
a lower base and 20 m reflectors replace the thin bridge-only bars. The rendered
rail mesh is also the Rapier collider. Shared-node merges and exits retain the
existing opening test; the duplicated bridge base generation was consolidated.
The Wonhyo regression now checks every rail geometry, including the folded beam.

The map selector now uses a full-height game image and a fixed charcoal rail.
White is the main action color; red marks the selected destination and danger.
Rounded photo cards, pale green accents, floating counters and repeated arrows
were removed. Eight destinations, recent selection, keyboard navigation,
reduced motion and deferred engine loading remain available.

The loading screen and Han River HUD follow the same colors and type. Road name
and travel information sit at the top left, health/wanted/ammunition at the top
right, a smaller muted map at the bottom left and speed at the bottom right.
Long control instructions and the chase action are in F1; Escape closes it.
P still starts a chase directly. Boarding prompts remain contextual. The
original procedural city's own gameplay HUD is outside this HUD revision.

## Verification

- `npm run build`: passed.
- 23 Node tests passed, including actual expressway coverage, open junctions,
  raised approaches, the Wonhyo merge and a Rapier impact against the rail mesh.
- Six actual sports-car impacts at 8 m/s (about 29 km/h), both sides of Hangang
  Bridge, Gangbyeon Expressway and Olympic Expressway: rail contacts occurred,
  cars stayed inside the roadway and did not fall off. Impact damage remains active.
- The first Gangbyeon test location was an intentional ramp opening. It was
  moved to an uninterrupted span; the opening was retained rather than fenced.
- Wonhyo: 1,103.65 m driven with 100 vehicle health, and moving traffic passed.
- Map menu: 1440/1024/768/390/320 px, keyboard selection, disabled storage and all
  eight preview URLs passed. Engine loading still waits for selection.
- HUD: 1440/1024/390/320 px bounds and pairwise overlap passed. F1/Escape, the
  chase action, wanted stars, exiting the car, ammunition and aiming passed.
- No browser JavaScript errors in the checks. These tests do not establish
  containment at arbitrary collision speeds or certify road realism.
- A separate real-mode boot with `hud=0` hid both the new HUD and map-return link
  for clean demo recording.

Reproduce with a development server on port 5175:

```sh
node --test tools/map-menu.test.mjs tools/police-tactics.test.mjs tools/traffic-boarding.test.mjs tools/gis/*.test.mjs
node tools/map-menu-check.mjs http://127.0.0.1:5175 --menu-only
node tools/guardrail-hud-check.mjs
node tools/driving-check.mjs
```

Screenshots and machine-readable reports live in `docs/qa`. The design skill's
earlier marketing-check findings are recorded separately in
`qa/map-menu-design-audit.md`; they are not presented as a passing game UI gate.
