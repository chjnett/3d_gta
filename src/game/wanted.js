// The wanted level: crimes add heat, heat maps to 0–5 stars. While any officer can see the player the heat
// holds (and the last-seen spot follows the player); once out of sight for long enough it bleeds away and the
// stars go with it. Star thresholds are in heat points.
export const STAR_HEAT = [0, 20, 90, 200, 360, 560];
export const CRIME = {
  pedKnocked: 28,      // ran someone over
  pedShot: 40,         // shot a passer-by
  wreck: 16,           // wrecked a car in traffic
  shotsFired: 7,       // a shot with people around
  copHit: 70,          // shot or hit an officer
  copDown: 140,        // an officer down
  cruiserHit: 22,      // rammed or shot a police car
};

export function createWanted() {
  const st = { heat: 0, stars: 0, seen: false, unseen: 0, lastSeen: null, flash: 0 };
  const starsFor = (h) => { let s = 0; while (s < 5 && h >= STAR_HEAT[s + 1]) s++; return s; };
  /** How long out of sight before the heat starts to fall, by stars. */
  const COOL = [0, 16, 20, 24, 28, 32];
  return {
    state: st,
    get stars() { return st.stars; },
    /** Add heat for a crime (at `at`, where the police will look). */
    crime(amount, at) {
      const before = st.stars;
      st.heat = Math.min(STAR_HEAT[5] + 200, st.heat + amount);
      st.stars = Math.max(st.stars, starsFor(st.heat));
      if (at) st.lastSeen = { x: at.x, z: at.z };
      st.unseen = Math.min(st.unseen, 2);   // a crime gives you away
      return st.stars > before;
    },
    /** Per frame: `seen` = some officer sees the player now, `near` = police are in the area. True when the stars changed. */
    update(dt, { seen, at, near = true }) {
      const before = st.stars;
      st.seen = seen;
      if (st.stars === 0) { st.heat = Math.max(0, st.heat - dt * 4); st.unseen = 0; return false; }
      if (seen) { st.unseen = 0; st.lastSeen = { x: at.x, z: at.z }; }
      else st.unseen += dt * (near ? 1 : 0.35);   // the search only really counts once they are in the area
      if (st.unseen > COOL[st.stars]) {
        // evading: heat drains; a star goes once the heat is under its threshold
        st.heat = Math.max(0, st.heat - dt * (10 + st.stars * 5));
        st.stars = Math.min(st.stars, starsFor(st.heat + 0.001));
        if (st.heat < STAR_HEAT[1]) { st.heat = 0; st.stars = 0; }
      }
      return st.stars !== before;
    },
    /** 0..1 for the HUD: stars flash while the police have lost sight of you. */
    get searching() { return st.stars > 0 && !st.seen && st.unseen > 1.2; },
    clear() { st.heat = 0; st.stars = 0; st.unseen = 0; st.lastSeen = null; },
    set(stars) { st.heat = STAR_HEAT[stars] + 1; st.stars = stars; st.unseen = 0; },
  };
}
