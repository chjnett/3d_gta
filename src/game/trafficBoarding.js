// A traffic vehicle leaves the AI exactly once and becomes a persistent, drivable vehicle.
export function registerTrafficBoarding({ agent, interactions, vehicles, pose, remove }) {
  let available = true, vehicle = null;
  const unregister = interactions.register({
    position: pose, radius: agent.moto ? 2.2 : 3.5,
    label: `E  운전석 넘겨받기 · ${agent.spec.name}`,
    enabled: () => available,
    action() {
      if (vehicle) return vehicle;
      if (!available) return null;
      const at = pose();
      vehicle = vehicles.spawnDynamic({ model: agent.model, color: agent.color, ...at });
      // Preserve momentum; after this handoff only the vehicle controller can move the car.
      vehicle.phys.body.setLinvel({ x: Math.sin(at.yaw) * agent.speed, y: 0, z: Math.cos(at.yaw) * agent.speed }, true);
      remove(agent);
      return vehicle;
    },
  });
  return () => { available = false; unregister(); };
}
