# SEOUL 서울 (port-solana)

## Private Garage — 나의 차고

Choose **나의 차고** in the launcher or [open your garage](http://127.0.0.1:5175/?world=garage).
Two Blender supercars, two superbikes and two flyable aircraft live in a private
gallery and hangar, with a test loop and runway outside. Select and drive, walk
and board with E, change view with V, and recover with R. Rename the garage and
repaint your collection; preferences save in this browser. Either supercar can
also enter the AI circuit. [Controls, models and verification](docs/PRIVATE_GARAGE.md).

![Private garage collection](docs/qa/garage-collection.jpg)

## Baegun Circuit — GT Sprint

Select **백운 서킷** in the launcher or [open the race](http://127.0.0.1:5175/?world=circuit).
Race five AI drivers over three laps of a 2.60 km mountain course. Blender-built
GT cars and track facilities, 2K scanned PBR surfaces, photographic HDR lighting,
4096² shadows and denoised contact occlusion give this destination its own graphics.
Press Enter to start, WASD to drive, V for cockpit/chase and R to recover.
AI now predicts cut-ins, holds its passing lane and recovers into clear space;
the vehicle centre-of-mass and suspension filters were corrected to reduce
collision launches. [Fix and verification](docs/RACE_COLLISIONS.md).

![Baegun Circuit gameplay](docs/qa/circuit-cover.png)

[Watch the 18-second gameplay demo](docs/circuit-demo.mp4) (chase + cockpit, silent)
· [Controls, assets, performance and verification](docs/BAEGUN_CIRCUIT.md)
· [References and licences](docs/CIRCUIT_ASSETS.md)

## Map selection

Open [the game](http://127.0.0.1:5175/) to choose a starting map before the 3D
engine loads: your private garage, Baegun Circuit, the existing city, five Han River bridges, the Korean
neighborhood, or the waterfront. Each has a game preview. Click **주행 시작** to play and
**맵 선택** in the game to return. Your last selection is remembered locally.
Existing direct game links continue to work. [Details](docs/MAP_SELECTION.md).

![Map selection screen](docs/qa/map-menu-1440.png)

## Driver-seat road experience

This branch opens in the cockpit, inside a right-hand lane, with continuous
shared-node road profiles, lane markings, road-surface shading, local traffic
and an in-dash OSM map. Run `npm run dev -- --port 5175` and open
[the driving build](http://127.0.0.1:5175/?world=han&bridge=원효대교).

W/S accelerates/brakes, A/D steers, V changes camera, F1 opens the controls.
Press E to get out, approach a traffic car and press E at the boarding prompt to
take its driver's seat. Nearby traffic brakes for you on foot. The same car,
colour and momentum carry over to player control; you can get out and re-enter
it or return to your sports car. This also works for cars and bikes in the original city.
[Changes and remaining limits](docs/DRIVING_REALISM.md).

Han River mode now includes police pursuit and player combat. Press **P** for a
three-star pursuit: cruisers intercept and contain, then officers dismount to
fight. Exit with **E**, right mouse to aim, left mouse to shoot, **R** to reload.
[Police tactics, controls and verification](docs/POLICE_COMBAT.md).

![Driver-seat road view](docs/qa/driving-traffic.png)

Expressways and elevated approaches now have collidable steel guardrails,
posts and reflectors, with openings at connected merges. The launcher, loading
screen and Han River HUD use a charcoal/white interface with a restrained red
accent. Road information, speed and combat status sit at the screen edges;
long controls are in **F1**. [Changes and checks](docs/GUARDRAILS_UI.md).

![Expressway guardrails and revised HUD](docs/qa/guardrail-highway.png)

## Korean environment reference pass

This branch adds Blender-built Korean facade and riverside props based on the
user's supplied concept sheet. Start the isolated worktree with
`npm run dev -- --port 5174` and open
[the Korean neighborhood](http://127.0.0.1:5174/?world=han&district=street) or
[the bridge](http://127.0.0.1:5174/?world=han).

![Korean neighborhood meshes](docs/qa/korean-street.png)
![Han River park props](docs/qa/korean-park.png)

See [reference-to-mesh mapping and limitations](docs/KOREAN_ENVIRONMENT.md).

## PROJECT HAN RIVER — real-map prototype

Run `npm run dev` and open [the Han River mode](http://localhost:5173/?world=han).
The default URL retains the existing procedural game. This new Phase 1 mode uses
real OpenStreetMap road, river, island, park and building geometry, with the
existing Rosso V8 and Rapier vehicle physics. Select the five target bridges
from the in-game links. WASD drives, V changes view, E enters/exits, R returns
to the starting bridge, T changes time and Y toggles rain.

**Prototype limits:** terrain/deck heights are estimated, complex junctions remain
approximate, and real-mode NPC traffic is a small local sample. This is not the
completed geographic MVP.

[Architecture](docs/ARCHITECTURE.md) · [Plan](docs/IMPLEMENTATION_PLAN.md) ·
[GIS pipeline](docs/GIS_PIPELINE.md) · [Known issues](docs/KNOWN_ISSUES.md) ·
[Licences](docs/LICENSES.md) · [Performance](docs/PERFORMANCE.md)

Map data © OpenStreetMap contributors, [ODbL](https://www.openstreetmap.org/copyright).
The cached raw/derived databases and reproducible pipeline are included.

![Actual OSM Han River prototype, bridge driving smoke test](docs/qa/han-phase1.png)

A procedural open-world Seoul (서울) that runs in the browser, in the spirit of a GTA sandbox. The Han River runs
through it, with Gangnam's apartment and tower skyline on the south bank, Yeouido's island and its towers, and
mountains around it all. The north bank has the old centre and its landmarks (see below), apartment danji with
dong numbers on their end walls, villa streets, and shopfronts hung with Hangul signs. You can walk anywhere, take any parked car, and drive through traffic that obeys signals
while pedestrians cross at the corners. The day runs through dawn, golden hour and night, and the weather changes
between clear, cloudy, rain and fog.

It is built on three.js r187 (`WebGPURenderer`, TSL node shaders, falling back to WebGL2), Rapier 0.21 physics,
Vite and Web Workers. The look comes from the world-taste kit (MIT), which lives in `src/lib`.

## Driving gameplay

<video controls preload="metadata" width="960" poster="docs/sportscar-preview.gif">
  <source src="docs/main-demo.mp4" type="video/mp4">
  [Main gameplay demo — driving, police fight, and taking another car](docs/main-demo.mp4)
</video>

[Main gameplay demo — 48 seconds](docs/main-demo.mp4) ·
[Daytime driving — 60 seconds](docs/sportscar-day.mp4) ·
[Night driving — 45 seconds](docs/sportscar-night.mp4) ·
[Original 30-second demo](docs/driving-demo.mp4)

Actual in-game footage of the red sports car cruising through Seoul traffic, with chase and cockpit views.
The extended captures run at 1280 × 720, 24 fps using fixed simulation steps and have no audio track.
Cruise control drives the actual physics vehicle through traffic, with chase and cockpit views in each video.

### Sports car detail pass

The Blender sports car now includes a three-dial instrument cluster, dashboard vents, a centre console with
rotary controls, door cards and handles, seat headrests and stitching, steering spokes, intake grille,
side sill blades and drilled-look brake rotors. Door details follow the hinges and steering spokes turn
with the wheel. The game adds a live digital speed display and speed-based gear indicator; the analog dials
are decorative. Paint uses a physical clearcoat, and the loader preserves UVs and supported material maps.

![Sports car exterior — Blender studio render](docs/sportscar-q3rear.png)
![Sports car cockpit — actual game capture](docs/sportscar-game-cockpit.jpg)

```bash
npm install
npx playwright install chromium   # only needed for the capture tools
npm run dev                        # http://localhost:5173
npm run build                      # dist/
npm run shots                      # Playwright: 6 camera stills + foot / drive / night / rain into shots/run-*/
node tools/perf.mjs                # draw calls by mesh name, frame time with systems switched off
node tools/vehicle-test.mjs        # headless car physics: 0-100 km/h, top speed, stays upright in a turn
```

## Controls

The game starts with you at the wheel of your car, in the in-car view, and you drive. **C** turns on cruise, which
drives for you (keeps its lane, turns at junctions, stops at red lights); any driving key takes control back.
`?start=foot` starts on the pavement, `?cruise=1` starts with cruise on, and `?car=N` picks your car: 0 sedan,
1 coupe (default), 2 SUV, 3 cab, 4 hatchback, 5 pickup, 6 supercar, 7 van, 8 police cruiser.

| Key | On foot | In a car |
|---|---|---|
| W A S D | move | throttle / brake-reverse / steer |
| Shift | sprint | |
| Space | jump | handbrake |
| E or F | get in the nearest car | get out |
| R | | flip the car upright |
| H | | horn |
| Mouse (click to capture), wheel | look, zoom | look (the camera swings back behind the car) |
| C | | cruise on / off |
| V | first / third person | in-car / chase view |
| T / Y / F1 | +1 hour / next weather / controls card | |

URL parameters: `?seed=7` (another city), `?time=21.5`, `?daylength=48` (real minutes per game day),
`?weather=rain|fog|cloudy|clear` (pins the weather), `?traffic=30`, `?buses=6`, `?peds=28`, `?radius=4` (chunks streamed
around you), `?reflect=0` (no ocean mirror), `?hud=0`, `?hero=classic` (the older built-in protagonist instead of the Blender model).

**Subway and buses:** Line 2 (2호선) runs on a viaduct above one east-west avenue, with stations every few
blocks. Walk to the foot of a station's stairs (green "2" totem) and press **E**. You wait on the platform, the
next train takes you, and the announcements name each stop; press **E** while the train stands at a station to
get off there. Mouse and wheel orbit and zoom the camera while you ride. City buses (blue, green, red and
yellow lines) drive in traffic and pull in at the glass shelters along the streets.

## How the world is made

Everything comes from one seed in `src/world/gen.js`. That file is pure functions shared by the main thread and the
workers, so a seed always gives the same city.

- **Land:** `heightAt` combines mountains, a coastline (`coastZ`), a river (`riverX`) and a flattened city basin
  (`cityMask`).
- **Streets:** a 64×64 grid of 96 m blocks. Road nodes come from the land, so streets stop at water and steep
  ground. `roadAt` tells asphalt, sidewalk and curb apart.
- **Blocks:** `block(i, j)` picks downtown, midtown, residential or park by distance from the centre. It places
  buildings (five facade styles), hip roofs, rooftop plant, trees, parked cars and signs.
- **Streaming:** `src/world/chunks.js` streams 192 m chunks out to a radius of 4. A worker
  (`chunk.worker.js`) builds terrain at three LODs plus the packed content arrays. Near chunks get Rapier
  colliders: a heightfield, building boxes, posts and trees. Far rings get lighter props, no lamps or
  rooftop clutter, and one palm variant. A low horizon mesh and skyline fill everything beyond.
- **Drawing:** everything is instanced. Buildings are one unit box with a facade shader that draws windows,
  frames, sills, storefronts, awnings, sky reflections in the glass and lit rooms at night, all from the box's
  size in metres (`src/render/buildings.js`). The ground shader draws lanes, zebra crossings, curbs, puddles and
  lamp light pools per pixel from a road-node texture (`src/render/ground.js`).

Districts (the HUD shows their Korean names): 광화문/종로 and 명동 towers in the centre, 홍대 and 이태원 low-rise
streets with stacked signs (west), 성수's warehouses, container yards and tanks (east), 마포/용산, apartment danji
and villa grids further out, and 한강공원 along the river bank. The district sets the buildings, the cars parked
and driving there, and what people wear.

Transit: `src/render/subway.js` picks the longest east-west avenue near downtown that no landmark touches, and
lays Line 2 over its median: a box girder on single piers, catenary, and side-platform stations with screen
doors, a concourse slung under the tracks and covered stairs to both pavements. Past the last junctions it
crosses any water on the same girder and dips into a portal, and underground the two tracks join in a loop.
Four-car trains run a simple timetable (accelerate, cruise, brake to the platform, dwell). Bus stops
(`src/render/busStops.js`) are a pure function of the grid, so buses (`src/vehicles/busModel.js`, driven by
`src/game/traffic.js`) know where to ease to the kerb and wait.

Landmarks (`src/render/landmarks.js`, placed by `gen.landmarks`): 경복궁 behind 광화문 (curved giwa roofs, walls
and cloisters), 숭례문, DDP, 남산 with N서울타워 on a forested hill, 롯데월드타워 across the river in 잠실,
the gold 63빌딩 on 여의도, and four Han River bridges, one with 반포's rainbow lights at night. Shop signs
(`src/render/signs.js`) are drawn from a Hangul atlas of generic business names, and glow at night.

Day and weather (`src/world/daycycle.js`) are keyframes on the kit's sky, fog and light. Weather layers on top:
wet roads, rain streaks, fog density and darker clouds.

## Code map

| Folder | What it holds |
|---|---|
| `src/core` | `events` (an event bus), `input` (keys, mouse, pointer lock), `interactions` (anything usable with E) |
| `src/world` | the generator, the chunk streamer and worker, day and weather |
| `src/render` | ground, buildings, props, landmarks, Hangul signs, the subway, bus stops, the river, rain, grass |
| `src/physics` | the Rapier world: fixed 60 Hz step, ray casts, collision groups |
| `src/vehicles` | city buses (`busModel.js`) and nine car models (lofted body and glasshouse, per-model trim such as a pickup bed, a rear wing or a police light bar, wheels with 5 to 10 spokes, interior; two LODs) and ray-cast vehicle physics (`CAR_SPECS`) |
| `src/characters` | the procedural rigged human (gait, jump, sit): passers-by drawn from a wardrobe by district (`createHuman(seed, { district })`), and the protagonist (`createHuman(seed, { hero: true })`, from the character sheet) |
| `src/game` | the player controller, camera rig, player-usable cars, traffic AI, cruise autopilot, pedestrians |
| `src/ui`, `src/audio` | the HUD (minimap, clock, zone names, speed), synthesised sound |
| `src/main.js` | wires all of the above together |

## The protagonist (Blender)

The hero is modelled in Blender from the character sheet by a script, `tools/blender/hero.py`. It builds the
head from stacked sections with the face sculpted on, then cuts the hair, fade and beard from the head as shells.
The jacket, tee and boots are lofts, and the limbs and fingers are tubes, all smoothed with subdivision.
It exports `src/public/models/hero.glb` in the game's bind pose and saves `tools/blender/hero.blend` for editing by hand.
Each object is named `<group>__<part>`. The game (`loadHeroModel` in `src/characters/human.js`) binds it to its own
20-bone skeleton: each vertex is weighted by its distance to the bones its group allows, so the procedural walk,
run, jump and seated poses carry over. The tee's print is drawn on a canvas at load time.

```bash
/Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup -P tools/blender/hero.py -- "$PWD/src/public/models/hero.glb" "$PWD/tools/blender/hero.blend"
/Applications/Blender.app/Contents/MacOS/Blender -b tools/blender/hero.blend -P tools/blender/render.py -- /tmp/hero   # front, side, back, face renders
```

## The sports car (Blender)

The car at the curb beside you is a red mid-engine berlinetta built by `tools/blender/car.py`. It is an original
design in the Italian style. The body is one surface lofted through cross-sections along the car, with the
wheel arches cut out by booleans. It is laid out the way GTA V vehicle mods expect:

- 4.50 × 1.96 × 1.22 m at 1:1 scale, with the front toward -Y. Pass `--front +y` to turn it round.
- About 68k triangles.
- Separate named parts: `chassis`, `door_dside_f`, `door_pside_f`, `bonnet`, `boot`, `bumper_f`, `bumper_r`,
  `wheel_lf`, `wheel_rf`, `wheel_lr`, `wheel_rr`, `windscreen`, `window_lf`, `window_rf`, lamps, mirrors and an
  interior.
- Origins on the hinges and axles, and a hidden `chassis_col` collision proxy.

`src/vehicles/sportsCar.js` loads `src/public/models/sportscar.glb`, merges the body per material and spins the
wheels. It drives on the same Rapier vehicle as the other cars. Use `?car=N` to start with a built-in model instead.

```bash
/Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup -P tools/blender/car.py -- "$PWD/src/public/models/sportscar.glb" "$PWD/tools/blender/car.blend"
/Applications/Blender.app/Contents/MacOS/Blender -b tools/blender/car.blend -P tools/blender/car_render.py -- /tmp/car   # studio renders
```

## Every other car (Blender)

Traffic, parked cars and the police all use Blender models now. Each car type has its own script, and each was
built by a separate agent working from one shared brief. The cars are original designs with no badges.

| Model | Script | Triangles |
|---|---|---|
| 0 sedan | `tools/blender/sedan.py` | 19.9k |
| 1 coupe | `tools/blender/coupe.py` | 22.7k |
| 2 SUV | `tools/blender/suv.py` | 24.4k |
| 3 taxi (roof sign glows at night) | `tools/blender/taxi.py` | 24.0k |
| 4 hatchback | `tools/blender/hatchback.py` | 21.8k |
| 5 pickup | `tools/blender/pickup.py` | 28.9k |
| 6 supercar | `tools/blender/supercar.py` | 78.7k |
| 7 van | `tools/blender/van.py` | 23.9k |
| 8 police (black and white, flashing light bar) | `tools/blender/police.py` | 28.9k |

They share the sports car's layout:
- metres, front toward -Y
- `wheel_lf/rf/lr/rr` with their origins on the axles at the physics wheel positions (`CAR_SPECS`)
- `door_dside_f` and `door_pside_f` with their origins on the hinges, and a `steeringw` steering wheel
- named materials (`paint`, `glass`, `lamp_white`, `lamp_red`, `siren_red`, and so on)

`tools/blender/car_lod.py` decimates each model to about 12% of its triangles and saves it as `<name>_lod.glb`.

`src/vehicles/glbCars.js` loads both versions of each car into `public/models/cars/`. To keep draw calls down, it
merges every opaque material into one mesh. Each vertex carries its material's colour, roughness, metalness and
kind, so one shader per paint colour draws the paint, the lamps (lit at night, brighter when braking), the sirens
and the chrome. Cars beyond 45 to 70 m switch to the low-detail model.

`?proccars` brings back the older procedural cars.

```bash
/Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup -P tools/blender/sedan.py   # see each script's header for its arguments
/Applications/Blender.app/Contents/MacOS/Blender -b tools/blender/sedan.blend -P tools/blender/car_lod.py -- "$PWD/src/public/models/cars/sedan_lod.glb" 0.12
```

## Police and crashes

**Officers**
- **Guns:** pistols at one or two stars. From three stars, one officer in each car carries a shotgun; from four,
  officers carry rifles that fire three-round bursts.
- **Ammo:** each gun has its own magazine and reload time.
- **Cover:** while reloading, or when badly hurt, an officer ducks down behind their cruiser on the side away from
  you, then leans out to fire.
- **Movement:** in a firefight the two officers of a car circle round you in opposite directions. When shot they
  stagger, and a badly hurt officer limps.
- **Arrest:** they won't arrest you while you are shooting back.

**Roadblocks:** from three stars, if you flee by car, two cruisers park across the road at a junction ahead of you
and their crews wait behind them.

**Car physics** (`src/vehicles/vehiclePhysics.js`)
- **Weight transfer:** braking moves grip to the front tyres and accelerating moves it to the rear.
- **Power oversteer:** full throttle in a turn lets the tail slide out.
- **Crashes:** a crash is any sudden change in velocity bigger than tyres or brakes can make. It damages the car,
  and a hard one hurts the driver too.
  - A damaged car loses engine power and smokes below 35%. At 0% the engine dies.
  - Police cars are wrecked the same way, and their crews get out.

## Demo video

[docs/sportscar-day.mp4](docs/sportscar-day.mp4) shows the red Blender sports car driving itself on cruise through Seoul at golden
hour. It switches from the chase camera to the in-car view partway through. To record it again, with the dev
server running and ffmpeg installed:

```bash
FPS=24 node tools/record-main-demo.mjs docs/main-demo.mp4 48
FPS=24 node tools/record-demo.mjs docs/sportscar-day.mp4 60
FPS=24 URL='http://localhost:5173/?time=21&weather=clear' node tools/record-demo.mjs docs/sportscar-night.mp4 45
```

The demo scripts stop the game's real-time loop and advance it exactly one frame (1/FPS s) per screenshot, so the
videos are smooth even when the browser renders slowly. The main demo covers driving, exiting the sports car,
fighting a police response, and taking a second car.

## Extending it

The systems talk through `events` and `interactions`, so new gameplay can sit beside the existing code instead of
inside it.

- **Events you can listen to:** `vehicle:enter`, `vehicle:exit`, `traffic:wreck`, `traffic:honk`, `ped:knocked`
  and `weather`.
- **Interactions:** `interactions.register({ position, radius, label, action, enabled })` puts a prompt on screen
  and runs `action` when the player presses E. Parked cars use it. Shops, doors, quest givers and pickups can too.
- **NPCs:** `createHuman(seed)` returns a rigged mesh with `walk`, `jump` and `sit` poses. `src/game/peds.js` shows
  how to drive it along sidewalks, and `zoneAt(x, z)` and `blockAt` tell you where you are.
- **Quests:** use `zoneAt` for district names and `hud.toast(text)` for banners. Listen to the events above to
  advance steps, and give the minimap `blips` for markers.
- **Combat and damage:** `physics.castRay(origin, dir, max, ignore)` handles hits, and `traffic.wreck()` and the
  pedestrian knockdown show how to react.
- **Inventory:** keep it as plain state next to `game` in `main.js`, and drive it from interaction actions.

`window.__game` is there for tests and captures: `setHour`, `setWeather`, `pauseClock`, `play`, `teleport`,
`enterHeroCar`, `drive({throttle, brake, steer})` (overrides the keys until `drive(null)`), `stats()` and `step(n)`.

## Quality loop

`tools/shots.mjs` captures the six art cameras and four gameplay moments in real Chrome. Each round of work was:
capture → critique → fix → capture again. The last run measured about 60 FPS at 1920×1080 in headless Chrome on
this machine, with 2,300–2,700 draw calls and about 7M triangles.

Close-up tools (dev server running): `Q='&car=6' node tools/probe.mjs '[["name",az,dist,up,lookUp,fov]]'` orbits the
player's car, `node tools/lineup.mjs beach 40` stands eight passers-by in a row, and
`node tools/district.mjs '[["name",bi,bj,height,hour]]'` looks at a block from above its street corner.
