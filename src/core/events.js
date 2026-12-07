// A tiny event bus: the seam where future systems (quests, NPC dialogue, combat, inventory) plug in without
// touching the systems that raise the events. Events raised today:
//   'vehicle:enter' {vehicle}  'vehicle:exit' {vehicle}  'zone:enter' {name}  'interact' {target}
//   'traffic:wreck' {agent}    'ped:knocked' {ped}       'weather' {name}     'hour' {hour}
export class EventBus {
  constructor() { this.map = new Map(); }
  on(type, fn) { if (!this.map.has(type)) this.map.set(type, new Set()); this.map.get(type).add(fn); return () => this.off(type, fn); }
  off(type, fn) { this.map.get(type)?.delete(fn); }
  emit(type, detail) { for (const fn of this.map.get(type) ?? []) fn(detail); }
}
export const events = new EventBus();
