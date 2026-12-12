# Police pursuit and combat

Implemented on `codex/driving-realism` in both the Han River and original city modes.

## Playing

In Han River mode, press **P** or click **경찰 추격 시작** to start a three-star
pursuit. Gunfire also raises heat. **E** exits/enters cars; on foot, click the
game to capture the mouse, hold **right mouse** to aim, **left mouse** to fire,
and **R** to reload. **V** changes first/chase view. R in a car still resets it.
The HUD shows health, wanted stars, ammunition and reload state. Police blink on
the map. Losing sight of police eventually clears heat; defeat returns the
player near the starting bridge and removes the dispatched units.

## Coordination

Cruisers keep distinct roles: lead interception, two staggered flanks, rear
containment, then support at higher wanted levels. Moving slots follow velocity;
stationary slots leave space for officers and the player's reaction. Target
speed follows slot error, braking distance and nearby units. Cars use the real
Rapier throttle/brake/steering controller, rather than teleporting into a ring.

The Han River adapter follows OSM polylines and searches shared nodes between
ways. Disconnected overpasses cannot become shortcuts. Formation points remain
inside the target carriageway, using the same estimated elevations as its road
collider. Emergency police can approach a connected way in either direction.

At three stars, a fleeing car can trigger two cruisers ahead with four officers.
Wide roads allow transverse barriers; two-lane decks use diagonal, staggered
cars whose bodies fit within the deck. Vehicle count and roadblock cooldowns
bound the response. Stopped crews dismount; if the suspect drives far away,
officers return to their cruiser to resume pursuit. An incapacitated crew
cannot continue driving its empty car.

Officers approach, flank, fire, reload, and seek the far side of their cruiser
for cover. Character controllers collide with cars, people and static geometry.
Every firing decision rechecks the muzzle-to-target line, so static cover
blocks damage. A shared incoming-damage budget limits simultaneous volleys.
Armed or actively firing players do not instantly accumulate arrest progress.
The player pistol ray can damage officers and cruisers; first-person aiming
has a separate visible pistol mesh, recoil, ammunition and reloads.

## Verification

```sh
node --test tools/police-tactics.test.mjs tools/traffic-boarding.test.mjs tools/gis/*.test.mjs
npm run build
node tools/police-surround-check.mjs
node tools/police-city-check.mjs
node tools/traffic-boarding-check.mjs
```

The browser check starts pursuit with P, waits for physical containment and
dismounts, verifies incoming damage, creates temporary walls to isolate bullet
occlusion, shoots an officer using the player weapon ray, reloads with R, and
checks defeat/respawn cleanup. A separate real-physics drive checks pursuit
and automatic roadblocks. Pedestrian/target placement and temporary walls are
test setup; cruiser approach and driving are simulated by their controllers.
Evidence is in `docs/qa/police-surround-check.json` and `police-*.png`.
The separate city check verifies that the same shared AI reaches the player
and dismounts in the original procedural street layout.

This is local tactical AI, not a complete Seoul emergency dispatch simulation.
Complex intersections, indoor navigation, and every bridge/exit combination
are not comprehensively validated. Geometry and deck heights retain the GIS
prototype's documented approximations.
