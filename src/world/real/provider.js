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
  streetSpawn() {
    // Select an actual residential road with nearby low-rise footprints, not an invented showcase street.
    const candidates=this.data.roads.filter(r=>!r.bridge&&!r.tunnel&&['residential','unclassified'].includes(r.kind));
    let best=null;
    for(const road of candidates)for(let i=0;i<road.points.length-1;i++) {
      const a=road.points[i],b=road.points[i+1],length=Math.hypot(b[0]-a[0],b[1]-a[1]);
      if(length<35)continue;
      const x=(a[0]+b[0])/2,z=(a[1]+b[1])/2;
      let nearbyLow=0, nearest=Infinity;
      for(const index of this.indicesNear(x,z,0).buildings) {
        const building=this.data.buildings[index];if(building.height<5||building.height>23)continue;
        const points=building.points.slice(0,-1),cx=points.reduce((s,p)=>s+p[0],0)/points.length,cz=points.reduce((s,p)=>s+p[1],0)/points.length;
        const area=Math.abs(building.points.slice(0,-1).reduce((s,p,k)=>s+p[0]*building.points[k+1][1]-building.points[k+1][0]*p[1],0))/2;
        if(area<35||area>550)continue;
        const d=Math.hypot(cx-x,cz-z);if(d<75)nearbyLow++;nearest=Math.min(nearest,d);
      }
      if(nearbyLow<5||nearest>35)continue;
      const score=Math.hypot(x+1300,z+1900)*.15+nearest*6-Math.min(nearbyLow,12)*20;
      if(!best||score<best.score)best={score,x,z,road,yaw:Math.atan2(b[0]-a[0],b[1]-a[1])};
    }
    if(!best)throw new Error('한국형 골목 미리보기용 실제 도로가 없습니다.');
    return {...best,y:best.road.height+.3};
  }
  waterfrontSpawn() {
    const centroid = ring => {
      const points = ring.slice(0, -1);
      return [points.reduce((sum, p) => sum + p[0], 0) / points.length, points.reduce((sum, p) => sum + p[1], 0) / points.length];
    };
    const parkCenters = this.data.parks.map(p => centroid(p.points));
    const waterCenters = this.data.water.flatMap(w => w.outer.map(centroid));
    let best = null;
    for (const road of this.data.roads) {
      if (road.bridge || road.tunnel || !road.points?.length) continue;
      for (let i = 0; i < road.points.length - 1; i++) {
        const a = road.points[i], b = road.points[i + 1];
        const x = (a[0] + b[0]) / 2, z = (a[1] + b[1]) / 2;
        const parkDistance = Math.min(...parkCenters.map(([px, pz]) => Math.hypot(px - x, pz - z)), Infinity);
        const waterDistance = Math.min(...waterCenters.map(([wx, wz]) => Math.hypot(wx - x, wz - z)), Infinity);
        const score = parkDistance + waterDistance * 0.35 + (road.kind === 'residential' ? 0 : 20);
        if (!best || score < best.score) best = { score, x, z, road, yaw: Math.atan2(b[0] - a[0], b[1] - a[1]) };
      }
    }
    if (!best) throw new Error('한강 수변 진입용 도로를 찾지 못했습니다.');
    return { ...best, y: best.road.height + .3 };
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
export function roadRibbon(points, width, height, offset=0) {
  const positions = [], indices = [];
  for (let i = 0; i < points.length; i++) {
    const before = points[Math.max(0, i - 1)], after = points[Math.min(points.length - 1, i + 1)];
    const dx = after[0] - before[0], dz = after[1] - before[1], len = Math.hypot(dx, dz) || 1;
    const nx = -dz / len, nz = dx / len, y=Array.isArray(height)||ArrayBuffer.isView(height)?height[i]:height;
    positions.push(points[i][0]+nx*(offset+width/2),y,points[i][1]+nz*(offset+width/2),points[i][0]+nx*(offset-width/2),y,points[i][1]+nz*(offset-width/2));
    if (i < points.length - 1) { const a = i * 2; indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
  }
  return { positions: new Float32Array(positions), indices: new Uint32Array(indices) };
}
