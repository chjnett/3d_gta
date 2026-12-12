// The real world is a separate data contract: it never fabricates a grid edge.
export class RealWorldProvider {
  constructor(data) {
    if (data.version !== 1 || !data.roads?.length || !data.water?.length) throw new Error('한강 GIS 데이터가 없거나 지원되지 않습니다.');
    this.data = data;
    this.roads = new Map(data.roads.map(r => [r.id, r]));
    this.chunkSize = data.chunkSize;
  }
  static async load(url = './gis/han.json') {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`GIS 데이터 로드 실패 (${res.status}). python3 tools/gis/han_pipeline.py build 를 실행하세요.`);
    return new RealWorldProvider(await res.json());
  }
  spawn(name = '한강대교') {
    const choices = this.data.roads.filter(r => r.bridge && !r.tunnel && (r.bridgeName || r.name).includes(name));
    const road = choices.sort((a, b) => b.points.length - a.points.length)[0];
    if (!road) throw new Error(`실제 지도에서 ${name}의 주행 도로를 찾지 못했습니다.`);
    let best = null;
    for (let i = 0; i < road.points.length - 1; i++) {
      const a = road.points[i], b = road.points[i + 1], length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (!best || length > best.length) best = { a, b, length };
    }
    const { a, b } = best;
    const reverse = road.oneway === '-1';
    return { x: a[0] * 0.75 + b[0] * 0.25, y: road.height + 0.3,
      z: a[1] * 0.75 + b[1] * 0.25, yaw: Math.atan2(b[0] - a[0], b[1] - a[1]) + (reverse ? Math.PI : 0), road };
  }
  indicesNear(x, z, radius = 2) {
    const cx = Math.floor(x / this.chunkSize), cz = Math.floor(z / this.chunkSize);
    const result = { roads: new Set(), buildings: new Set(), parks: new Set() };
    for (let i = -radius; i <= radius; i++) for (let j = -radius; j <= radius; j++) {
      const chunk = this.data.chunks[`${cx + i},${cz + j}`];
      if (chunk) for (const k of Object.keys(result)) chunk[k].forEach(v => result[k].add(v));
    }
    return result;
  }
}

/** Render and collider share these exact vertices; layer height never changes x/z topology. */
export function roadRibbon(points, width, height) {
  const positions = [], indices = [];
  for (let i = 0; i < points.length; i++) {
    const before = points[Math.max(0, i - 1)], after = points[Math.min(points.length - 1, i + 1)];
    const dx = after[0] - before[0], dz = after[1] - before[1], len = Math.hypot(dx, dz) || 1;
    const nx = -dz / len * width / 2, nz = dx / len * width / 2;
    positions.push(points[i][0] + nx, height, points[i][1] + nz, points[i][0] - nx, height, points[i][1] - nz);
    if (i < points.length - 1) { const a = i * 2; indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
  }
  return { positions: new Float32Array(positions), indices: new Uint32Array(indices) };
}
