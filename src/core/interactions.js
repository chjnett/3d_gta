// Things the player can act on with E: cars today; doors, shops, quest givers and pickups tomorrow.
// register({ position(): Vector3, radius, label, action(), enabled?() }) → unregister()
export class Interactions {
  constructor() { this.items = new Set(); this.current = null; }
  register(item) { this.items.add(item); return () => this.items.delete(item); }
  /** The nearest enabled item in reach of `pos`, or null. */
  update(pos) {
    let best = null, bestD = Infinity;
    for (const it of this.items) {
      if (it.enabled && !it.enabled()) continue;
      const p = it.position();
      const d = Math.hypot(p.x - pos.x, p.z - pos.z) - (it.radius ?? 2);
      if (d < 0 && d < bestD && Math.abs(p.y - pos.y) < 3) { best = it; bestD = d; }
    }
    this.current = best;
    return best;
  }
}
