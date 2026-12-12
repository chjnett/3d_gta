# Private Garage

Open `?world=garage`, or choose **나의 차고** in the map launcher. This is a new,
separate destination on branch `codex/private-garage`. Existing maps stay available.

The collection contains original Blender designs: **Astra V12** and **Vela E**
supercars, **Strada R** and **Tempest RR** superbikes, **Aero S1** personal jet and
**Sora T6** turboprop. Cars have independent wheels, brake hardware, cabin seats,
steering wheels, glass, aero and lamp geometry; bikes have articulated forks,
two wheels, fairings, drivetrains and seated riders. Their chassis stays upright
with keyboard balance assistance while the model banks through turns. Aircraft have separate landing
wheels, cabin/cockpit furnishing, wings, control surfaces, lights and a spinning
five-blade propeller on Sora.

The gallery has four display bays, a furnished mezzanine and workshop. A connected
hangar houses the aircraft. Doors open onto a forecourt, a paved test loop and
a 1,360 m runway. Linear fixtures, photographic HDR lighting, scanned PBR concrete,
asphalt and grass, 4096² sun shadows and denoised contact occlusion share the
existing graphics pipeline. Static architecture is batched by material and vehicle
geometry by material and moving part.

## Playing

- Select a vehicle in the collection and press **운전하기 / 바이크 타기 / 비행기에 탑승**.
- Cars and bikes: **W/S** accelerate/brake, **A/D** steer, **Space** handbrake.
- Planes: hold **W/S** to increase/decrease retained throttle, **↑/↓** pitch,
  **←/→** bank, **A/D** ground steering/yaw, **Space** wheel brake. Use **활주로로 이동**
  for an aligned start; build at least 120 km/h before pulling up. Reduce throttle
  and lower the nose to descend; flare gently and brake after landing.
- **V** changes chase/cockpit view; **R** recovers to the test-road/runway start.
- **E** exits only when stopped; an aircraft must also be grounded. Walk near any
  owned vehicle and press E to board it. WASD walks, Shift runs, Space jumps.
- **G** opens the collection; **O** toggles doors. A nearby vehicle or pedestrian
  keeps the affected door raised. **차고로 복귀** parks the entire collection.
- Set the garage name and selected paint in the collection. They and the last
  selected vehicle persist in this browser. Blocked storage uses working defaults.
- **이 차로 서킷 주행** takes either supercar into the three-lap race against the
  existing five AI drivers. These road cars have different performance; no race
  balance is claimed. Aircraft/bikes stay in the garage destination.

This is an accessible keyboard flight model using lift, drag, thrust, gravity,
physical landing-wheel contacts and stabilised attitude control. It is not a
training simulator. Aircraft do not yet have retractable gear, damage deformation
or city-wide travel. Collection ownership is local; there is no purchase economy.

## Source and references

Editable source lives in `tools/blender/garage_vehicles.py`, `garage_aircraft.py`,
`private_garage.py` and their compressed `.blend` files. Rebuild each with Blender
5.3 in background mode. Exported runtime GLBs are in `src/public/models/garage`.
Every asset is original geometry; no manufacturer meshes, logos or sounds are
redistributed. Observational references:

- [Lamborghini Revuelto](https://www.lamborghini.com/en-en/models/revuelto): wedge proportions and aero construction.
- [Ducati Panigale V4](https://www.ducati.com/ww/en/bikes/panigale/panigale-v4): fairing, fork, brake and rider proportions.
- [Cirrus Vision Jet](https://cirrusaircraft.com/aircraft/vision-jet/): personal-jet cabin, dorsal engine and landing gear.
- [Pilatus PC-12](https://www.pilatus-aircraft.com/en/pc-12): high wing, turboprop and cabin layout.

Existing CC0 scans/HDRI and their hashes/licences are listed in
`CIRCUIT_ASSETS.md` and `data/circuit/assets.json`; the garage reuses those files.

## Verification

`node --test tools/garage.test.mjs` checks persistence/sanitisation, storage
failures and real Rapier taxi, takeoff, banking, descent, landing, braking and
reset for both aircraft. `node tools/garage-check.mjs` exercises all six models
in Chrome, four physical road vehicles, keyboard boarding, cockpit, closed and
blocked doors, actual airborne exit protection, save/reload, responsive layouts
and both supercars in the AI circuit. Reports and actual game captures are under
`docs/qa/garage-*`. The model reports include geometry budgets, moving-part and
Three.js import validation. The existing map/circuit/police/traffic/GIS regression
suite is retained.

For machines with little disk space, compile without duplicating public assets:
`node --input-type=module -e "import('vite').then(v=>v.build({build:{outDir:'/private/tmp/garage-build',copyPublicDir:false}}))"`.
This checks the production bundle; a deployable build still needs the unchanged
public assets copied alongside it, as normal `npm run build` does.
