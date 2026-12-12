import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { roadRibbon, RealWorldProvider } from '../../src/world/real/provider.js';

test('road collider ribbon has finite metres, exact width and upward winding', () => {
  const mesh = roadRibbon([[0, 0], [100, 0], [150, 50]], 12, 18);
  assert.equal(mesh.positions.length, 18);
  assert.equal(mesh.indices.length, 12);
  assert.equal(Math.hypot(mesh.positions[0] - mesh.positions[3], mesh.positions[2] - mesh.positions[5]), 12);
  for (let k = 0; k < mesh.positions.length; k += 3) assert.equal(mesh.positions[k + 1], 18);
  const [a, b, c] = mesh.indices;
  const crossY = (mesh.positions[b * 3 + 2] - mesh.positions[a * 3 + 2]) * (mesh.positions[c * 3] - mesh.positions[a * 3]) - (mesh.positions[b * 3] - mesh.positions[a * 3]) * (mesh.positions[c * 3 + 2] - mesh.positions[a * 3 + 2]);
  assert.ok(crossY > 0);
});
test('all five bridge spawns are grounded in actual OSM ways and streamed near their location', () => {
  const data = JSON.parse(readFileSync(new URL('../../src/public/gis/han.json', import.meta.url)));
  const p = new RealWorldProvider(data);
  for (const name of Object.keys(data.report.bridges)) {
    const s = p.spawn(name);
    assert.equal(s.road.bridge, true);
    assert.ok(s.road.bridgeName.includes(name));
    assert.ok(p.indicesNear(s.x, s.z).roads.size > 0);
    assert.ok(Number.isFinite(s.yaw));
  }
  assert.throws(() => p.spawn('없는 교량'));
});
