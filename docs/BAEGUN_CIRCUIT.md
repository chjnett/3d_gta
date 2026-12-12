# Baegun Circuit

Open `http://127.0.0.1:5175/?world=circuit`, or select **백운 서킷** in the
launcher. Click **레이스 시작** or press Enter. This is a new isolated destination;
the existing city and Han River worlds stay available.

## Race

- Original 2,598.30 m closed mountain circuit, 29 m elevation range, 14.5 m road.
- Player plus five physical AI GT cars; three-lap sprint and real car contacts.
- Countdown, live standings, lap time, best lap and final result. Ordered timing
  sectors prevent reverse driving, bouncing over the line or shortcuts earning laps.
- AI anticipates curves, brakes, selects passing space and avoids nearby rivals.
  A stuck/off-course AI can recover; recovery invalidates its current lap.
- W/S or up/down: accelerate/brake and reverse. A/D or left/right: steer.
  Space: handbrake. V: chase/cockpit. R: recover the car, invalidating the current
  lap. Esc: pause/resume. Enter: start/continue/restart after results.

## Graphics and assets

The original berlinetta was rebuilt in Blender 5.3 as **Rosso GT**, approximately
110k triangles, with a wing/endplates, splitter, canards, diffuser, sill extensions,
roll cage, harnesses, grille and badges. Wheels and the steering wheel animate
independently; brake lamps respond to braking. It is an original fictional car
guided by real GT photography, not an officially licensed production vehicle.

Blender kit: five pit modules, six covered grandstands, start gantry, marshal
posts, tire stacks and distance boards. The editable modular kit contains 73,652
triangles. An editable `.blend` of the exact game road/runoff profile is included.

Materials use 2K scanned albedo, normal and roughness maps, a 2K photographic HDR
environment, clearcoat vehicle paint and carbon weave. Lighting uses a moving
4096² sun shadow map, four-sample scene MSAA, denoised GTAO contact occlusion,
ACES tone mapping and restrained bloom/grading. The track has raised alternating
curbs, gravel runoffs, Armco, catch fences, grid paint and rubber wear.

The landscape contains 6,000 instanced trees. World-scale grass blending reduces
tiling. Forest cells and static kit batches improve culling/draw calls while
preserving geometry and material detail. Physics uses the same road triangles;
rails, pit walls, buildings, tires and gantry supports have colliders.

This is a browser racing build, with authored assets and procedural landscape,
not a laser-scanned real circuit or an AAA photorealism claim. Unity is not needed
for this existing WebGPU runtime. Blender was already installed. No paid assets
or new packages were installed. References and redistribution terms are recorded
in [CIRCUIT_ASSETS.md](CIRCUIT_ASSETS.md).

## Validation

- Production build and 49 Node tests pass, including car/kit import bounds,
  physically driven full lap, timing enforcement, AI control and existing game
  regressions.
- Browser race: six physical cars, keyboard acceleration, cockpit switch and
  a complete three-lap player race. Earlier checks finished without recovery;
  the final driver also uses the human's R recovery if stranded after a collision.
  Recovery invalidates the current lap rather than granting progress. Exact
  finish times, recoveries and opponent laps are in `qa/circuit-check.json`.
  The test driver uses the same AI controller for deterministic QA; live gameplay
  is controlled by the user's keyboard.
- A final polish check verifies D steering, pause/continue, R recovery with no
  false impact damage, an actual rail collision and the impact-audio callback.
- A downward physics-ray check samples 6,500 positions across the entire racing
  surface to ensure coarse terrain does not cover the asphalt. Sloped grass
  verges join the road/runoff to the lowered terrain; pits and grandstands have
  separate concrete aprons/foundations.
- HUD bounds/overlap checked at 1440/1024/390/320; map menu checked at
  1440/1024/768/390/320, keyboard and unavailable local storage.
- Performance on this machine's headless Chrome, 1440×900 grid view: approximately
  39 fps in the final polish run, 977 draw calls and 2.39M submitted triangles after batching/culling, compared
  with about 28 fps / 1,817 calls before. This is a local measurement, not a
  frame-rate guarantee; the latest numbers are in `qa/circuit-polish-check.json`.

An 18-second silent gameplay capture shows chase and cockpit views:
[circuit-demo.mp4](circuit-demo.mp4). Live play includes engine, tire and impact
audio. The captured driver uses the same controller used in automated QA.

## Reproduce

```sh
npm run dev -- --port 5175
python3 tools/fetch-circuit-assets.py
node tools/circuit-layout.mjs
/Applications/Blender.app/Contents/MacOS/Blender -b -P tools/blender/circuit_car.py
/Applications/Blender.app/Contents/MacOS/Blender -b -P tools/blender/circuit_kit.py
/Applications/Blender.app/Contents/MacOS/Blender -b -P tools/blender/circuit_track.py
node tools/circuit-check.mjs
node tools/circuit-polish-check.mjs
node tools/record-circuit.mjs
npm run build
```

Saved screenshots, race logs and validation reports are under `docs/qa/circuit-*`.
