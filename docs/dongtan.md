# 동탄 북광장 실제 지도 시험 (real map test)

The real 동탄 북광장 area (화성시 동탄구 반송동), about 2.3 km square, built from open map data as a standalone
page next to the game. Open it with `npm run dev` → <http://localhost:5173/dongtan.html>.

Status as of 2026-12-15: 60 fps in the dev preview (WebGPU), build passes, in PR #10. A Korean summary of the
polish work: [dongtan-polish.md](dongtan-polish.md).

## Controls

| Key | Action |
|---|---|
| WASD / Shift | walk, drive / run |
| E | get in or out of a car |
| V | camera view |
| T | one hour later (day and night) |
| M, or click the corner map | the large map: click sets a destination, right-click clears it, M / Esc closes |

You start on the pavement of **동탄중심상가2길**, the 상가 street right beside the plaza, with your car at the kerb.
`?street=<road name>` starts on another named street; `?time=21` starts at night.

## Where the data comes from

| Data | Source | Tool |
|---|---|---|
| Roads, parks, water, car parks, squares | OpenStreetMap (Overpass) | `tools/maps/osm_to_game.py fetch` + `convert` |
| Shop and place names (signs) | OpenStreetMap shops and amenities | the same, `raw.poi.json` |
| Buildings: outlines, heights, floors, use, names, 동 numbers | V-World 건축물정보 `LT_C_BLDGINFO` | `tools/maps/vworld_buildings.py fetch` + `merge` |
| Aerial photo (ground, low roofs) | V-World WMTS Satellite, zoom 17 | fetched in the page |
| Bus stops (with names), crossings, signals | OpenStreetMap nodes | `tools/maps/osm_to_game.py furniture` |
| Real shops: name, trade, floor, position | 소상공인시장진흥공단 상가(상권)정보 (data.go.kr, file of 2026-09-30) | `tools/maps/shops_to_game.py filter` + `merge` (no login needed) |
| Look of the streets | Kakao road view (2026-09), looked at by eye only | none: everything is modelled in code |

Map file: `src/public/maps/dongtan.json` (1.3 MB). It holds 2,449 buildings, 958 roads, 120 areas, 81 named
places, 500 furniture points and 4,812 registered shops.

### Credits (must stay on screen)

- 지도 데이터 © OpenStreetMap contributors (ODbL)
- 건물정보·항공사진 © 브이월드(V-World), 국토교통부
- 상가정보 © 소상공인시장진흥공단

### Rebuilding the map

```bash
python3 tools/maps/osm_to_game.py fetch 37.2061408 127.0731665 1300 raw.json
python3 tools/maps/osm_to_game.py convert raw.json 37.2061408 127.0731665 src/public/maps/dongtan.json "동탄 북광장" raw.poi.json
python3 tools/maps/vworld_buildings.py fetch 37.2061408 127.0731665 1300 bldg.json
python3 tools/maps/vworld_buildings.py merge src/public/maps/dongtan.json bldg.json
python3 tools/maps/osm_to_game.py furniture src/public/maps/dongtan.json 1300
# shops, without a key: stream the nationwide file (about 350 MB) and keep the rows inside the map
curl -sL 'https://www.data.go.kr/cmm/cmm/fileDownload.do?atchFileId=FILE_000000007751774&fileDetailSn=1' \
  | bsdtar -xOf - '*.csv' | python3 -I tools/maps/shops_to_game.py filter src/public/maps/dongtan.json 1300 shops.raw.json
python3 tools/maps/shops_to_game.py merge src/public/maps/dongtan.json shops.raw.json
```

The file id changes every quarter: take the current one from data.go.kr/data/15083033. With a data.go.kr key,
`shops_to_game.py fetch` asks the API instead.

The shops tool's `fetch` reads `DATA_GO_KR_KEY` (environment or `.env.local`). Each shop goes onto a sign of the building
that contains it, on its own floor, nearest the plaza first. Franchises, banks and big brands show their trade
instead of their name. Floors missing in the register (about 2,000 of 4,812) go to the street front first.
In the current build 2,412 real shops have a sign; the rest have no free sign on their building and floor.

The V-World key is read from `VWORLD_KEY`, or from `VITE_VWORLD_KEY` in `.env.local` (git-ignored). Vite embeds
`VITE_` variables in the page bundle, so the key is visible to anyone who loads a deployed build. Move the tile
requests behind a small server before deploying anywhere public. Also reissue the key: it was once pasted into a
chat.

## What is in the scene

**Frame.** x points east, z points south, in metres from 37.2061408, 127.0731665 (the plaza). REACH is 1,150 m.

**Buildings** (`buildMap` in `src/real/dongtan.js`, shader in `src/render/buildings.js`)
- One instanced facade strip per wall (16,104), styled from the V-World use code and height: apartment, villa,
  shop, office, glass tower, hotel, school/civic, warehouse.
- 상가 and offices: silver or pale stone panels with blue-green reflective glass (flag 4 in `aBox.w`), matched to road view.
- Apartment end walls carry the real 동 number (seven-segment digits); complex names run along the top.
- Rooftop names on named buildings; low roofs (under 22 m) show the aerial photo.
- Rooftop plant: AC units, water tanks, stair and lift rooms.

**Signs** (`shopSigns`, `drawShopSign`, `drawVerticalSign` in `src/real/dongtan.js`)
- Every shop sign (11,132) is drawn the way a real 상가 sign looks: a full shop name (생각하는수학, 365피부과,
  PRIME FITNESS), a sub-line (초·중·고 내신 전문, 진료과목…), and the floor (3F) on upper storeys.
- Five sign types: flat lit colour plate, white plate with a round logo mark and brand stripe, LED letters on black
  in an aluminium frame, gradient plate, channel letters straight on the wall. Plates are the most common.
- Vertical corner signs have the name stacked with the floor at the foot.
- Names are made up from tables (`SHOPS`, `PRE`, `KO`, `EN`) per category, ground floor (food, shops) or upper
  floors (academies, clinics, PC rooms, gyms, churches). No real chains.
- The map's real shops (OSM) keep their own names and get the same treatment.
- Designs (1,787) share two atlases: horizontal 64 px rows in an 8192-wide atlas (8192 × 5056 with the real shops), and a vertical one.
- At night dark plates glow strongly; white plates only softly, so they stay readable.
- Shopfronts show a lit interior behind the glass, frosted film along the bottom and a coloured lettering band.
  About 30% of shops have an X-banner stand on the pavement.
- Signs are not copied from road view: Kakao's terms forbid reusing its imagery.
- Building and complex names on the roofs, and bus stop names on the shelter fascia, still use `namedSigns`.

**Streets**
- Pavements of red and grey pavers with kerbs, patched tarmac, plaza tiles.
- At junctions: zebras, stop lines, and signals at the big ones. Zebras also at the 109 real mid-block crossings.
- Lane paint stops at junctions. Edge lines are solid yellow on streets under 12 m wide, white on the boulevards.
- Furniture: bollards at crossings and in rows round the 상가 corners, and hedge strips along the boulevards.
- Planting: ginkgo-like street trees, including the narrow 상가 alleys.
- Shopfronts: claw machines and drink machines outside.
- 59 bus shelters at the real stops, with a glass back wall, bench, an arrival screen (BIS) that lights at night,
  and the stop flag.

**Cars.** About 1,770 parked cars: the 상가 streets parked almost solid, other side streets sparser, rows in the car
parks. Grouped in 100 m lots: a lot is drawn within 220 m and has physics bodies within 170 m.

**Navigation**
- `createRouter`: Dijkstra over the road polylines. In a car, one-way streets are only driven their way.
- `routeOverlay`: a blue band with arrows moving toward the goal, and a red beacon over the destination.
- The route is re-planned when you are more than 14 m off it, or every 6 s; it clears on arrival (12 m).

**Performance.** What keeps it at 60 fps (measured in the dev preview, December 2026):
- Static colliders (about 30,000: walls, trunks, posts) live in 100 m cells and are only in the physics world
  within 170 m of you (`staticCells`). Rapier pays for every collider in the world on each step, even disabled ones:
  all of them cost about 14 ms a frame, the near ones 0.1 ms.
- Parked cars are drawn within 220 m only, since each is its own mesh.
- Far tree tiles (past 340 m) draw one variant per species; bollards have 7 sides and cast no shadow.
- Three shadow cascades (22, 85, 300 m) instead of the game's four.
- About 2.4 megapixels rendered; `?hd=1` renders at the full device resolution.
- Loading draws one frame with everything shown, so no mesh sets up on the GPU the first time it comes into view.
  `?warm=0` skips this, for comparison.
- The sign atlas uses 64 px rows (8192 × 5056). After that first frame the page drops its own canvas copies of the
  sign and name atlases.
- Measured in a 1147 × 832 window: 438–535 draw calls, about 4.2M triangles, 0.1 ms physics, about 9 ms of
  render work on the CPU.

**Debug.** `window.__real` has `look(pos, at, fov)` (`look(null)` hands the camera back), `stats()`, `built`, `map`
and `scene`.

## Files

| File | Role |
|---|---|
| `src/dongtan.html` | page, HUD, the two maps, credits |
| `src/real/dongtan.js` | map building, ground shader, signs, furniture, router, boot |
| `src/render/buildings.js` | facade shader (`strips` mode, apartment digits, tinted glass flag) |
| `src/world/gen.js` | exports `TINTS` |
| `src/public/maps/dongtan.json` | the built map |
| `tools/maps/osm_to_game.py` | OSM fetch, convert, furniture |
| `tools/maps/vworld_buildings.py` | V-World building fetch and merge |
| `tools/maps/shops_to_game.py` | real shops: filter the data.go.kr file (or fetch the API) and merge |
| `src/lib/renderer.js` | `fitToWindow` takes an optional pixel budget |
| `vite.config.js` | `dongtan` entry, `envDir` for `.env.local` |
| `src/_vwprobe.html` | temporary V-World 3D viewer probe: delete, do not commit |

## Rules kept

- Road view (Kakao/Naver) is only looked at; no imagery is copied or traced into textures.
- V-World's 3D building stream (XDServer) is not used: proprietary format, terms risk.
- No real car brands or logos; chain shops get a generic label, independent shops keep their names.

## Not done yet

- The night look of the machines, shelters and tinted glass, seen close up.
- Brand detection for real shops is a keyword list (`CHAINS` in `shops_to_game.py`), so some brands slip
  through under their own names.
- About 2,400 of the 4,812 real shops find no free sign on their building and floor.
- Pedestrians and moving traffic. This page has parked cars only.
- Exact facades of landmark buildings (메타폴리스, 롯데백화점 동탄점): they still use the generic styles.
- Real signal positions: OSM maps only 19, so signals are still placed by rule at big junctions.
- Lane lines still run through the mid-block crossings.
- Ground-floor glass still looks striped close up in places.
