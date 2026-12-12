# Map selection

Kind: gaming; an in-game launcher for the existing game, not a marketing website.
Visual system: charcoal selection rail, white launch action and a small red
selection mark; local Korean type and a full-height game screenshot.
Voice: short Korean game controls, actual map names, no invented locations or claims.

The root URL opens the map selector before the WebGPU renderer, physics and game
models are loaded. Select one of nine starting destinations and click
"주행 시작". The selected map's own game screenshot is the preview.

- Existing procedural Seoul city.
- Baegun Circuit: separate physical GT race world, five AI rivals and three laps.
- Wonhyo, Hangang, Mapo, Dongjak and Banpo bridges in the real-road mode.
- Korean residential street and Han River waterfront starting areas.

Bridge/street/park entries are starting locations in the same Han River world,
not eight disconnected world datasets. These are existing routes; selection
does not create new map content. Recent selection is stored locally; blocked
storage does not prevent playing. A "맵 선택" link returns to the launcher.
It is hidden alongside the HUD when `hud=0` is used for clean video captures.

Explicit `world=classic` / `world=han` deep links and prior gameplay/test query
links remain playable. `menu=1` always opens the selector. The lightweight entry
module loads `gameBoot.js` dynamically after a game destination is requested.

The design skill is applied to this requested game UI: real game imagery, one
visual system, accessible controls, reduced motion and responsive layouts.
Marketing-only sections, pricing, promotional effects, forms and footer funnels
are outside this task's scope and are not added to the game launcher.

Verification:

```sh
node --test tools/map-menu.test.mjs
node tools/map-menu-check.mjs
node tools/map-menu-check.mjs http://127.0.0.1:5175 --menu-only
npm run build
```

The browser check selects and starts every entry, verifies the actual runtime
world/spawn, returns to the menu and checks recent selection, keyboard access,
storage failure, preview images, responsive overflow and deferred game loading.

All eight original starts and returns passed in the browser. The new circuit
passed a separate complete physical race and UI check. All nine preview URLs
and menu selections passed. The final UI check covers
1440, 1024, 768, 390 and 320 px widths, including reduced-motion rendering.
The game/route/asset unit checks now total 49 passing tests. Screenshots and the two
browser reports are under `docs/qa/map-menu-*`. See the separate design audit
for the marketing checker rules that do not fit this in-game interface.
