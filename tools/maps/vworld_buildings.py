#!/usr/bin/env python3
"""
Real building outlines, heights, floors, uses and names from V-World (국토교통부 공간정보 오픈플랫폼), merged into a
map file made by osm_to_game.py.

The data is GIS건물통합정보 (layer LT_C_BLDGINFO): each building's footprint with its 건축물대장 record (height,
floors above and below ground, main use, name, approval date). It replaces the OpenStreetMap buildings it covers;
OSM buildings with no V-World match (new ones, canopies) are kept.

    VWORLD_KEY=... python3 tools/maps/vworld_buildings.py fetch <lat> <lon> <half-size m> raw.json
    python3 tools/maps/vworld_buildings.py merge map.json raw.json

The key is read from VWORLD_KEY, or VITE_VWORLD_KEY in the project's .env.local; it is never written out.
Map data: 브이월드 (V-World), 국토교통부.
"""
import json, math, os, sys, time, urllib.parse, urllib.request

R_LAT = 110574.0
R_LON = 111320.0
API = 'https://api.vworld.kr/req/data'
DOMAIN = 'http://localhost:5173'          # the URL the key was issued for


def key():
    if os.environ.get('VWORLD_KEY'):
        return os.environ['VWORLD_KEY']
    env = os.path.join(os.path.dirname(__file__), '..', '..', '.env.local')
    for line in open(env):
        if line.startswith('VITE_VWORLD_KEY='):
            return line.split('=', 1)[1].strip()
    sys.exit('no V-World key: set VWORLD_KEY or put VITE_VWORLD_KEY in .env.local')


def get(params):
    url = API + '?' + urllib.parse.urlencode(params)
    for attempt in range(5):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'map-tools/1.0'}), timeout=60) as r:
                return json.loads(r.read().decode('utf-8'), strict=False)['response']
        except Exception as e:                 # network hiccup: back off and retry
            print(f'  retry {attempt + 1}: {type(e).__name__}', file=sys.stderr)
            time.sleep(2 + attempt * 3)
    sys.exit('V-World did not answer')


def fetch(lat, lon, half, out, layer='LT_C_BLDGINFO'):
    k = key()
    dlat = half / R_LAT
    dlon = half / (R_LON * math.cos(math.radians(lat)))
    step = 0.004                               # boxes of about 400 m, each paged 1000 records at a time
    feats, seen = [], set()
    y = lat - dlat
    while y < lat + dlat:
        x = lon - dlon
        while x < lon + dlon:
            page = 1
            while True:
                res = get({'service': 'data', 'request': 'GetFeature', 'data': layer, 'key': k, 'domain': DOMAIN,
                           'geomFilter': f'BOX({x},{y},{min(x + step, lon + dlon)},{min(y + step, lat + dlat)})',
                           'format': 'json', 'size': 1000, 'page': page, 'crs': 'EPSG:4326', 'geometry': 'true', 'attribute': 'true'})
                if res.get('status') == 'NOT_FOUND':
                    break
                if res.get('status') != 'OK':
                    sys.exit(f"V-World: {res.get('status')} {res.get('error', {}).get('text', '')}")
                for f in res['result']['featureCollection']['features']:
                    fid = f.get('id') or json.dumps(f['geometry']['coordinates'][0][0][:2])
                    if fid not in seen:
                        seen.add(fid); feats.append(f)
                if page >= int(res['page']['total']):
                    break
                page += 1
            x += step
        y += step
        print(f'  {len(feats)} buildings so far', file=sys.stderr)
    json.dump({'layer': layer, 'center': [lat, lon], 'half': half, 'features': feats}, open(out, 'w'), ensure_ascii=False)
    print(f'{len(feats)} buildings -> {out}')


# 건축물 주용도 (main use) → the map's building kinds (OpenStreetMap's words, which the game styles by)
USE = {
    '01': 'house', '02': 'apartments', '03': 'commercial', '04': 'commercial', '05': 'civic', '06': 'church',
    '07': 'retail', '08': 'transportation', '09': 'hospital', '10': 'school', '11': 'civic', '12': 'civic',
    '13': 'civic', '14': 'office', '15': 'hotel', '16': 'commercial', '17': 'industrial', '18': 'warehouse',
    '19': 'industrial', '20': 'garage', '21': 'farm', '22': 'industrial', '23': 'civic', '24': 'office',
    '25': 'industrial', '27': 'commercial', '28': 'civic',
}


def area(p):
    return 0.5 * sum(p[i] * p[(i + 3) % len(p)] - p[(i + 2) % len(p)] * p[i + 1] for i in range(0, len(p), 2))


def inside(x, z, p):
    c = False
    n = len(p) // 2
    j = n - 1
    for i in range(n):
        xi, zi, xj, zj = p[2 * i], p[2 * i + 1], p[2 * j], p[2 * j + 1]
        if (zi > z) != (zj > z) and x < (xj - xi) * (z - zi) / (zj - zi) + xi:
            c = not c
        j = i
    return c


def centroid(p):
    xs, zs = p[0::2], p[1::2]
    return sum(xs) / len(xs), sum(zs) / len(zs)


def simplify(p, tol=0.6):
    """Douglas-Peucker on a closed outline (flat [x, z, …]): drop corners within tol metres of the line."""
    pts = [(p[i], p[i + 1]) for i in range(0, len(p), 2)]
    if len(pts) <= 4:
        return p
    # split the ring at its two farthest-apart corners, simplify each half
    a = 0
    b = max(range(len(pts)), key=lambda i: (pts[i][0] - pts[a][0]) ** 2 + (pts[i][1] - pts[a][1]) ** 2)

    def dp(seg):
        if len(seg) < 3:
            return seg
        (x0, z0), (x1, z1) = seg[0], seg[-1]
        L = math.hypot(x1 - x0, z1 - z0) or 1e-9
        d = [abs((x1 - x0) * (z0 - z) - (x0 - x) * (z1 - z0)) / L for x, z in seg[1:-1]]
        k = max(range(len(d)), key=d.__getitem__)
        if d[k] < tol:
            return [seg[0], seg[-1]]
        return dp(seg[:k + 2])[:-1] + dp(seg[k + 1:])

    ring = pts[a:b + 1], pts[b:] + pts[:a + 1]
    out = dp(ring[0])[:-1] + dp(ring[1])[:-1]
    if len(out) < 3:
        return p
    return [c for x, z in out for c in (x, z)]


def num(v, d=0.0):
    try:
        return float(v)
    except (TypeError, ValueError):
        return d


def merge(map_path, raw_path):
    m = json.load(open(map_path))
    if 'osm_buildings' not in m:                # keep OpenStreetMap's own, so a merge can be run again
        m['osm_buildings'] = m['buildings']
    m['buildings'] = m['osm_buildings']
    lat0, lon0 = m['origin']
    kx = R_LON * math.cos(math.radians(lat0))
    raw = json.load(open(raw_path))
    vw = []
    for f in raw['features']:
        g, t = f['geometry'], f['properties']
        polys = g['coordinates'] if g['type'] == 'MultiPolygon' else [g['coordinates']]
        for poly in polys:
            ring = poly[0]
            if ring[0] == ring[-1]:
                ring = ring[:-1]
            if len(ring) < 3:
                continue
            p = [c for lon, lat in ring for c in (round((lon - lon0) * kx, 2), round(-(lat - lat0) * R_LAT, 2))]
            if abs(area(p)) < 12:                 # sheds and kiosks
                continue
            p = simplify(p)
            if area(p) > 0:                         # the same winding as osm_to_game.py
                p = [c for i in range(len(p) - 2, -1, -2) for c in p[i:i + 2]]
            floors = int(num(t.get('grnd_flr')))
            h = num(t.get('height'))
            kind = USE.get(str(t.get('usability') or '')[:2], 'yes')
            if h < 2.5:                             # no height on record: from the floors, or a low default
                h = floors * (2.9 if kind in ('apartments', 'house') else 3.6) + 1.2 if floors else 4.5
            b = {'p': p, 'h': round(h, 1), 'kind': kind, 'src': 'vworld'}
            if floors: b['lv'] = floors
            name = (t.get('bld_nm') or '').strip()
            if name: b['name'] = name
            if t.get('dong_nm'): b['dong'] = t['dong_nm'].strip()
            vw.append(b)
    # one building can carry several records (one per register entry): keep the tallest of each outline
    best = {}
    for v in vw:
        cx, cz = centroid(v['p'])
        k = (round(cx), round(cz), round(abs(area(v['p'])) / 20))
        if k not in best or v['h'] > best[k]['h']:
            best[k] = v
    vw = sorted(best.values(), key=lambda v: -v['h'])
    # and records drawn over each other with slightly different outlines: a lower one whose middle lies inside a
    # taller one of about the same size is the same building
    keep = []
    for v in vw:
        cx, cz = centroid(v['p'])
        av = abs(area(v['p']))
        if any(0.6 < av / max(1, abs(area(k['p']))) < 1.6 and inside(cx, cz, k['p']) for k in keep):
            continue
        keep.append(v)
    vw = keep
    osm = [b for b in m['buildings'] if b.get('src') != 'vworld']
    # many records carry no use: take the kind OpenStreetMap gives the same building, if it has one
    for v in vw:
        if v['kind'] == 'yes':
            cx, cz = centroid(v['p'])
            o = next((b for b in osm if b['kind'] != 'yes' and inside(cx, cz, b['p'])), None)
            if o: v['kind'] = o['kind']
    # keep the OSM buildings V-World does not cover (their middle lies in no V-World outline)
    kept = [b for b in osm if not any(inside(*centroid(b['p']), v['p']) for v in vw)]
    m['buildings'] = vw + kept
    credit = '브이월드(V-World) 건물통합정보, 국토교통부'
    if credit not in m.get('credit', ''):
        m['credit'] = (m.get('credit', '') + ' · ' + credit).strip(' ·')
    json.dump(m, open(map_path, 'w'), ensure_ascii=False, separators=(',', ':'))
    named = sum(1 for b in vw if b.get('name'))
    print(f'{len(vw)} V-World buildings ({named} named) + {len(kept)} OSM-only -> {map_path}')


if __name__ == '__main__':
    a = sys.argv[1:]
    if a and a[0] == 'fetch':
        fetch(float(a[1]), float(a[2]), float(a[3]), a[4])
    elif a and a[0] == 'merge':
        merge(a[1], a[2])
    else:
        print(__doc__)
