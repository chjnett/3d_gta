"""Reproducible OSM -> local metre Han River dataset. No GIS packages required.

python3 tools/gis/han_pipeline.py fetch
python3 tools/gis/han_pipeline.py build
Raw and derived databases are ODbL, separately from application code.
"""
import argparse
import hashlib
import json
import math
from pathlib import Path
import urllib.parse
import urllib.request
from datetime import datetime, timezone

ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / 'data/gis/han-osm.json'
OUT = ROOT / 'src/public/gis/han.json'
BBOX = [37.500, 126.925, 37.550, 127.020]  # south, west, north, east
ORIGIN = [126.972, 37.525]
R = 6378137
CHUNK = 512

def project(lon, lat):
    """Local equirectangular x east / z south; approximate metres, not EPSG:5179."""
    return [round(math.radians(lon - ORIGIN[0]) * R * math.cos(math.radians(ORIGIN[1])), 3),
            round(-math.radians(lat - ORIGIN[1]) * R, 3)]

def number(value, default):
    try:
        return float(str(value).split(';')[0].replace(' m', '').strip())
    except (ValueError, TypeError):
        return default

def fetch(endpoint):
    bbox = ','.join(map(str, BBOX))
    query = f'''[out:json][timeout:180];(
      way["highway"~"^(motorway|trunk|primary|secondary|tertiary|residential|unclassified|service|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link)$"]({bbox});
      way["building"]({bbox});
      way["natural"="water"]({bbox});
      relation["natural"="water"]({bbox});
      way["leisure"="park"]({bbox});
      way["man_made"="bridge"]({bbox});
    );out body;>;out skel qt;'''
    req = urllib.request.Request(endpoint, urllib.parse.urlencode({'data': query}).encode(),
                                 headers={'User-Agent': 'ProjectHanRiver/0.1 (offline game preprocessing)'})
    with urllib.request.urlopen(req, timeout=240) as response:
        payload = response.read()
    doc = json.loads(payload)
    if doc.get('remark') or not doc.get('elements'):
        raise RuntimeError(f'Incomplete Overpass response: {doc.get("remark")}')
    RAW.parent.mkdir(parents=True, exist_ok=True)
    RAW.write_bytes(payload)
    (RAW.parent / 'source.json').write_text(json.dumps({
        'source': endpoint, 'bbox': BBOX, 'query': query,
        'fetchedAt': datetime.now(timezone.utc).isoformat(),
        'sha256': hashlib.sha256(payload).hexdigest(), 'license': 'ODbL-1.0',
        'attribution': '© OpenStreetMap contributors',
        'copyright': 'https://www.openstreetmap.org/copyright',
    }, ensure_ascii=False, indent=2))
    print(f'Fetched {len(doc["elements"])} elements, {len(payload)} bytes')

def stitch(parts):
    """Join relation-member ways by endpoint node identity, never by proximity."""
    remaining = [list(p) for p in parts if len(p) > 1]
    rings, open_count = [], 0
    while remaining:
        line = remaining.pop()
        while line[0] != line[-1]:
            found = False
            for i, p in enumerate(remaining):
                if line[-1] == p[0]: line.extend(p[1:])
                elif line[-1] == p[-1]: line.extend(p[-2::-1])
                elif line[0] == p[-1]: line = p[:-1] + line
                elif line[0] == p[0]: line = p[:0:-1] + line
                else: continue
                remaining.pop(i); found = True; break
            if not found: break
        if line[0] == line[-1]: rings.append(line)
        else: open_count += 1
    return rings, open_count

def build():
    raw = json.loads(RAW.read_text())
    elements = {(e['type'], e['id']): e for e in raw['elements']}
    nodes = {i: project(e['lon'], e['lat']) for (kind, i), e in elements.items() if kind == 'node'}
    ways = {i: e for (kind, i), e in elements.items() if kind == 'way'}
    def coords(ids): return [nodes[i] for i in ids if i in nodes]
    def intersects(points):
        lo = project(BBOX[1], BBOX[2]); hi = project(BBOX[3], BBOX[0])
        return points and max(p[0] for p in points) >= lo[0] and min(p[0] for p in points) <= hi[0] and max(p[1] for p in points) >= lo[1] and min(p[1] for p in points) <= hi[1]
    roads, buildings, waters, parks = [], [], [], []
    relation_water_ways = set()
    open_rings = 0
    for (kind, rid), e in elements.items():
        if kind != 'relation' or e.get('tags', {}).get('natural') != 'water': continue
        members = [m for m in e.get('members', []) if m['type'] == 'way' and m['ref'] in ways]
        outer, n = stitch([ways[m['ref']]['nodes'] for m in members if m.get('role', '') != 'inner'])
        inner, n2 = stitch([ways[m['ref']]['nodes'] for m in members if m.get('role') == 'inner'])
        open_rings += n + n2
        if outer:
            waters.append({'id': f'r{rid}', 'name': e.get('tags', {}).get('name', '수면'), 'outer': [coords(r) for r in outer], 'inner': [coords(r) for r in inner]})
            relation_water_ways.update(m['ref'] for m in members)
    for wid, way in ways.items():
        tags = way.get('tags', {}); ids = way.get('nodes', []); pts = coords(ids)
        if not intersects(pts) or len(pts) < 2: continue
        if 'highway' in tags and tags['highway'] not in ('footway', 'path', 'cycleway', 'steps', 'pedestrian', 'construction', 'proposed'):
            if tags.get('area') == 'yes': continue
            lanes = max(1, min(12, number(tags.get('lanes'), 2)))
            bridge = tags.get('bridge', 'no') not in ('no', 'false', '0')
            tunnel = tags.get('tunnel', 'no') not in ('no', 'false', '0')
            layer = int(number(tags.get('layer'), 1 if bridge else -1 if tunnel else 0))
            roads.append({'id': wid, 'name': tags.get('name', ''), 'bridgeName': tags.get('bridge:name', ''), 'kind': tags['highway'],
                'nodes': ids, 'points': pts, 'lanes': lanes,
                'width': max(3, min(50, number(tags.get('width'), lanes * 3.3 + 1))),
                'widthEstimated': 'width' not in tags, 'bridge': bridge, 'tunnel': tunnel,
                'layer': layer, 'oneway': tags.get('oneway', 'no'),
                'heightEstimated': True, 'height': -5 if tunnel else 6 + max(0, layer) * 6 if bridge else 0.12})
        if len(pts) >= 4 and ids[0] == ids[-1]:
            if 'building' in tags:
                buildings.append({'id': wid, 'points': pts, 'height': max(3, min(300, number(tags.get('height'), number(tags.get('building:levels'), 4) * 3.2))), 'heightEstimated': 'height' not in tags, 'name': tags.get('name', '')})
            elif tags.get('natural') == 'water' and wid not in relation_water_ways:
                waters.append({'id': f'w{wid}', 'name': tags.get('name', '수면'), 'outer': [pts], 'inner': []})
            elif tags.get('leisure') == 'park': parks.append({'id': wid, 'points': pts, 'name': tags.get('name', '')})
    # OSM node identity plus grade: geometric crossings never create graph junctions.
    graph_nodes, edges = {}, []
    for road in roads:
        for i, (a, b) in enumerate(zip(road['nodes'], road['nodes'][1:])):
            if a not in nodes or b not in nodes: raise ValueError('Missing road node')
            ka, kb = f'{a}:{road["layer"]}', f'{b}:{road["layer"]}'
            graph_nodes[ka] = nodes[a]; graph_nodes[kb] = nodes[b]
            edges.append({'a': ka, 'b': kb, 'way': road['id'], 'segment': i, 'oneway': road['oneway']})
    chunks = {}
    for kind, features in [('roads', roads), ('buildings', buildings), ('parks', parks)]:
        for index, f in enumerate(features):
            pts = f['points']
            for cx in range(math.floor(min(p[0] for p in pts) / CHUNK), math.floor(max(p[0] for p in pts) / CHUNK) + 1):
                for cz in range(math.floor(min(p[1] for p in pts) / CHUNK), math.floor(max(p[1] for p in pts) / CHUNK) + 1):
                    chunks.setdefault(f'{cx},{cz}', {'roads': [], 'buildings': [], 'parks': []})[kind].append(index)
    # Bridge outlines provide names independently of the road name (양녕로 != 한강대교).
    def inside(p, ring):
        hit = False
        for a, b in zip(ring, ring[1:]):
            if (a[1] > p[1]) != (b[1] > p[1]) and p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]: hit = not hit
        return hit
    outlines = [{'id': w['id'], 'name': w.get('tags', {}).get('name', ''), 'points': coords(w['nodes'])}
                for w in ways.values() if w.get('tags', {}).get('man_made') == 'bridge' and w.get('nodes', [0])[0] == w.get('nodes', [1])[-1]]
    for road in roads:
        if road['bridge'] and not road['bridgeName']:
            for outline in outlines:
                if outline['name'] and any(inside(p, outline['points']) for p in road['points']):
                    road['bridgeName'] = outline['name']; break
    bridge_names = ['마포대교', '원효대교', '한강대교', '동작대교', '반포대교']
    report = {'roads': len(roads), 'buildings': len(buildings), 'waterAreas': len(waters), 'parks': len(parks), 'chunks': len(chunks), 'openWaterRings': open_rings,
              'bridges': {name: sum(name in r['bridgeName'] and r['bridge'] for r in roads) for name in bridge_names},
              'limitations': ['No DEM: flat terrain and estimated deck heights.', 'Grade-separated graph deliberately disconnects layer changes until ramp reconciliation.', 'Road widths and missing building heights estimated from tags.']}
    if not roads or not waters: raise ValueError('Missing roads or water: refusing synthetic replacement')
    doc = {'version': 1, 'origin': ORIGIN, 'projection': 'local-equirectangular', 'axes': 'x=east,y=up,z=south', 'bbox': BBOX, 'chunkSize': CHUNK,
           'source': json.loads((RAW.parent / 'source.json').read_text()), 'roads': roads, 'buildings': buildings, 'water': waters, 'parks': parks,
           'bridgeOutlines': outlines, 'graph': {'nodes': graph_nodes, 'edges': edges}, 'chunks': chunks, 'report': report}
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(doc, ensure_ascii=False, separators=(',', ':')))
    (ROOT / 'data/gis/validation.json').write_text(json.dumps(report, ensure_ascii=False, indent=2))
    print(json.dumps(report, ensure_ascii=False, indent=2))

if __name__ == '__main__':
    p = argparse.ArgumentParser(); p.add_argument('command', choices=['fetch', 'build'])
    p.add_argument('--endpoint', default='https://overpass-api.de/api/interpreter')
    args = p.parse_args()
    fetch(args.endpoint) if args.command == 'fetch' else build()
