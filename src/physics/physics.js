// Rapier world with a fixed 60 Hz step. Collision groups keep the camera ray off the player and its car.
import RAPIER from '@dimforge/rapier3d-compat';

export const GROUP = {
  STATIC: 0x0001,
  PLAYER: 0x0002,
  VEHICLE: 0x0004,
  TRAFFIC: 0x0008,
};
/** Rapier interaction groups: 16 bits membership, 16 bits filter. */
export const groups = (member, filter = 0xffff) => (member << 16) | filter;

export async function createPhysics() {
  await RAPIER.init();
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  const STEP = 1 / 60;
  world.timestep = STEP;
  let acc = 0;
  const before = new Set();
  const after = new Set();
  return {
    RAPIER,
    world,
    STEP,
    /** Fixed steps for the elapsed time; callbacks run before/after each step with the step length. */
    step(dt) {
      acc = Math.min(acc + dt, STEP * 5);
      let n = 0;
      while (acc >= STEP) {
        for (const f of before) f(STEP);
        world.step();
        for (const f of after) f(STEP);
        acc -= STEP;
        n++;
      }
      return { steps: n, alpha: acc / STEP };
    },
    onBeforeStep(f) { before.add(f); return () => before.delete(f); },
    onAfterStep(f) { after.add(f); return () => after.delete(f); },
    /** First hit along a ray, ignoring the given rigid bodies. */
    castRay(origin, dir, maxToi, ignore = []) {
      const ray = new RAPIER.Ray(origin, dir);
      const hit = world.castRay(ray, maxToi, true, undefined, undefined, undefined, undefined, (c) => !ignore.includes(c.parent()?.handle));
      return hit ? { toi: hit.timeOfImpact, collider: hit.collider } : null;
    },
  };
}
