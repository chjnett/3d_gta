#!/usr/bin/env python3
"""Turn an OpenStreetMap extract into a map the game can build: buildings, roads and ground areas in metres.

    python3 tools/maps/osm_to_game.py fetch <lat> <lon> <half-size m> raw.json   # download with Overpass
    python3 tools/maps/osm_to_game.py convert raw.json <lat> <lon> out.json "<place name>" [poi.json]
    python3 tools/maps/osm_to_game.py furniture map.json <half-size m>    # add the street furniture to a built map

raw.json also gets a sibling raw.poi.json with the named shops and services, which become the map's signs.

The game's frame: x east, z south, y up, metres from (lat, lon). Map data © OpenStreetMap contributors (ODbL):
whatever shows a map built from it must credit them.
"""
import json, math, re, sys, time, urllib.parse, urllib.request

R_LAT = 110574.0          # metres per degree of latitude
R_LON = 111320.0          # metres per degree of longitude at the equator


def fetch(lat, lon, half, out):
    dlat = half / R_LAT
    dlon = half / (R_LON * math.cos(math.radians(lat)))
    bb = f'{lat - dlat},{lon - dlon},{lat + dlat},{lon + dlon}'
    keys = ['building', 'highway', 'landuse', 'leisure', 'natural', 'waterway', 'amenity"="parking', 'place"="square', 'railway']
    overpass('[out:json][timeout:90];(' + ''.join(f'way["{k}"]({bb});' for k in keys) + ');out body;>;out skel qt;', out)
    kinds = ['shop', 'amenity', 'office', 'healthcare', 'leisure', 'craft', 'tourism']
    overpass('[out:json][timeout:60];(' + ''.join(f'node["name"]["{k}"]({bb});way["name"]["{k}"]({bb});' for k in kinds) + ');out center tags;',
             out.replace('.json', '.poi.json'))


def overpass(q, out):
    data = urllib.parse.urlencode({'data': q}).encode()
    for wait in (0, 15, 30, 60, 120):                  # the public servers are often full: back off and retry
        time.sleep(wait)
        req = urllib.request.Request('https://overpass-api.de/api/interpreter', data, {'User-Agent': 'osm-to-game/1.0'})
        try:
            body = urllib.request.urlopen(req, timeout=180).read()
            json.loads(body)
            open(out, 'wb').write(body)
            print('fetched', len(body), 'bytes ->', out)
            return
        except Exception as e:
            print('retrying:', str(e)[:80])
    sys.exit('Overpass did not answer')


# road widths (kerb to kerb, m) and lanes by OSM class; Korean new-town arterials run wide
ROAD = {
    'motorway': (24, 6), 'trunk': (24, 6), 'primary': (26, 8), 'secondary': (20, 6), 'tertiary': (14, 4),
    'primary_link': (8, 2), 'secondary_link': (8, 2), 'tertiary_link': (7, 2), 'motorway_link': (8, 2), 'trunk_link': (8, 2),
    'unclassified': (9, 2), 'residential': (9, 2), 'living_street': (7, 2), 'service': (5.5, 2), 'busway': (7, 2),
    'pedestrian': (8, 0), 'footway': (2.6, 0), 'cycleway': (2.2, 0), 'path': (1.8, 0), 'steps': (2.4, 0), 'track': (3, 0),
}
AREA = {
    ('leisure', 'park'): 'park', ('leisure', 'garden'): 'park', ('leisure', 'playground'): 'play', ('leisure', 'pitch'): 'pitch',
    ('leisure', 'sports_centre'): 'pitch', ('landuse', 'grass'): 'park', ('landuse', 'recreation_ground'): 'park',
    ('natural', 'wood'): 'wood', ('landuse', 'forest'): 'wood', ('natural', 'scrub'): 'wood', ('natural', 'water'): 'water',
    ('amenity', 'parking'): 'parking', ('place', 'square'): 'square', ('highway', 'pedestrian'): 'square',
    ('landuse', 'residential'): 'estate', ('landuse', 'commercial'): 'plaza', ('landuse', 'retail'): 'plaza',
    ('landuse', 'construction'): 'dirt', ('landuse', 'industrial'): 'plaza',
}


# named places → the sign they get: (category label, sign colours background/text). Chains and banks show only
# what they are, not their brand; independent shops and public places keep their own names.
CATEGORY = {
    'restaurant': '음식점', 'fast_food': '패스트푸드', 'cafe': '카페', 'bakery': '베이커리', 'convenience': '편의점',
    'supermarket': '마트', 'mall': '쇼핑몰', 'variety_store': '생활용품', 'confectionery': '과자점', 'bank': '은행',
    'dentist': '치과', 'hospital': '병원', 'doctors': '의원', 'doctor': '의원', 'clinic': '의원', 'veterinary': '동물병원',
    'pharmacy': '약국', 'school': '학교', 'kindergarten': '유치원', 'prep_school': '학원', 'language_school': '어학원',
    'music_school': '음악학원', 'cinema': '영화관', 'theatre': '공연장', 'arts_centre': '아트홀', 'hotel': '호텔',
    'public_bath': '사우나', 'post_office': '우체국', 'police': '경찰서', 'fire_station': '소방서', 'townhall': '행정복지센터',
    'coworking': '공유오피스', 'indoor_play': '키즈카페', 'craft': '공방', 'place_of_worship': '교회', 'blood_donation': '헌혈의집',
    'health_post': '보건소', 'beauty': '미용실', 'hairdresser': '미용실', 'clothes': '의류', 'mobile_phone': '휴대폰',
}
SKIP = {'telephone', 'charging_station', 'shelter', 'logistics', 'parking', 'toilets', 'bench', 'atm', 'vending_machine', 'bicycle_parking'}
CHAINS = ('스타벅스', 'GS25', 'CU', '세븐일레븐', '이마트', '버거킹', 'KFC', '롯데리아', '맥도날드', "Domino", '도미노', '다이소', 'CGV',
          '메가', '뚜레쥬르', '파리바게뜨', '아웃백', '롯데', '홈플러스', '신라스테이', '계절밥상', 'Coffeesmith', '커피스미스', '포메인',
          '투썸', '이디야', '빽다방', '배스킨', '써브웨이', '올리브영', '농협', '수협', '은행', '스타필드', '점핑몬스터', '대게나라',
          '봉추찜닭', '호치킨', '착한고기', '박달나무', '조선화로집')


def pois_of(raw, lat0, lon0):
    kx = R_LON * math.cos(math.radians(lat0))
    out = []
    for e in json.load(open(raw))['elements']:
        t = e.get('tags', {})
        kind = next((t[k] for k in ('amenity', 'shop', 'healthcare', 'office', 'leisure', 'craft', 'tourism') if k in t), None)
        lat, lon = (e['lat'], e['lon']) if 'lat' in e else (e['center']['lat'], e['center']['lon'])
        if not kind or kind in SKIP or not t.get('name'):
            continue
        cat = CATEGORY.get(kind, '상가')
        name = re.sub(r'\(.*?\)', '', t['name']).strip()
        words = name.split(' ')
        if len(words) > 1 and words[-1].endswith('점'):             # drop the branch: '…한의원 화성동탄점'
            name = ' '.join(words[:-1])
        if len(name) > 14:
            name = name.split(' ')[0]
        chain = 'brand' in t or 'brand:wikidata' in t or kind == 'bank' or any(c in t['name'] for c in CHAINS)
        p = {'x': round((lon - lon0) * kx, 2), 'z': round(-(lat - lat0) * R_LAT, 2), 'label': cat if chain else name, 'cat': cat}
        lv = t.get('level') or t.get('addr:floor')
        try:
            p['level'] = int(float(str(lv).split(';')[0]))
        except (TypeError, ValueError):
            pass
        out.append(p)
    return out


def levels_of(t):
    for k in ('building:levels', 'levels'):
        try:
            return max(1, round(float(t[k].split(';')[0])))
        except (KeyError, ValueError):
            pass
    return None


def height_of(t, kind, lv):
    try:
        return float(t['height'].replace('m', '').strip())
    except (KeyError, ValueError):
        pass
    if lv:
        return lv * (3.0 if kind in ('apartments', 'residential', 'house') else 3.6) + (1.2 if kind in ('commercial', 'retail', 'yes') else 0.6)
    return {'apartments': 58, 'residential': 12, 'house': 7, 'commercial': 20, 'retail': 12, 'school': 16,
            'roof': 4, 'industrial': 14, 'hospital': 24, 'hotel': 40, 'church': 14}.get(kind, 10)


def convert(raw, lat0, lon0, out, place, poi=None):
    d = json.load(open(raw))
    kx = R_LON * math.cos(math.radians(lat0))
    nodes = {e['id']: (round((e['lon'] - lon0) * kx, 2), round(-(e['lat'] - lat0) * R_LAT, 2)) for e in d['elements'] if e['type'] == 'node'}
    pts = lambda w: [c for n in w['nodes'] if n in nodes for c in nodes[n]]
    buildings, roads, areas = [], [], []
    for w in d['elements']:
        if w['type'] != 'way' or 'tags' not in w:
            continue
        t = w['tags']
        closed = len(w['nodes']) > 3 and w['nodes'][0] == w['nodes'][-1]
        if 'building' in t and closed:
            kind = t['building']
            lv = levels_of(t)
            p = pts(w)[:-2]                         # drop the repeated first point
            if len(p) < 6:
                continue
            area = 0.5 * sum(p[i] * p[(i + 3) % len(p)] - p[(i + 2) % len(p)] * p[i + 1] for i in range(0, len(p), 2))
            if area > 0:                            # wind every footprint the same way (clockwise seen from above, x east z south)
                p = [c for i in range(len(p) - 2, -1, -2) for c in p[i:i + 2]]
            b = {'p': p, 'h': round(height_of(t, kind, lv), 1), 'kind': kind}
            if lv: b['lv'] = lv
            if t.get('min_height'): b['y0'] = float(t['min_height'])
            if t.get('name'): b['name'] = t['name']
            buildings.append(b)
        elif 'highway' in t and t['highway'] in ROAD and not (t['highway'] == 'pedestrian' and closed and t.get('area') == 'yes'):
            wd, lanes = ROAD[t['highway']]
            try:
                lanes = int(t['lanes']); wd = max(wd * 0.6, lanes * 3.3 + 1.5) if lanes else wd
            except (KeyError, ValueError):
                pass
            r = {'pts': pts(w), 'kind': t['highway'], 'w': round(wd, 1), 'lanes': lanes}
            if t.get('oneway') == 'yes': r['oneway'] = 1
            if t.get('bridge') == 'yes': r['bridge'] = 1
            if t.get('tunnel') in ('yes', 'building_passage'): r['tunnel'] = 1
            if t.get('layer'): r['layer'] = int(t['layer']) if t['layer'].lstrip('-').isdigit() else 0
            if t.get('name'): r['name'] = t['name']
            roads.append(r)
        elif closed:
            kind = next((AREA[(k, t[k])] for k in ('leisure', 'natural', 'amenity', 'place', 'highway', 'landuse') if (k, t.get(k)) in AREA), None)
            if kind:
                areas.append({'p': pts(w)[:-2], 'kind': kind})
        elif t.get('waterway') in ('stream', 'river', 'canal', 'ditch'):
            roads.append({'pts': pts(w), 'kind': 'water', 'w': 6 if t['waterway'] == 'stream' else 20, 'lanes': 0})
    xs = [c for b in buildings for c in b['p'][0::2]] + [c for r in roads for c in r['pts'][0::2]]
    zs = [c for b in buildings for c in b['p'][1::2]] + [c for r in roads for c in r['pts'][1::2]]
    res = {'place': place, 'origin': [lat0, lon0], 'credit': '© OpenStreetMap contributors',
           'bounds': [min(xs), min(zs), max(xs), max(zs)], 'buildings': buildings, 'roads': roads, 'areas': areas,
           'pois': pois_of(poi, lat0, lon0) if poi else []}
    json.dump(res, open(out, 'w'), ensure_ascii=False, separators=(',', ':'))
    print(f'{len(buildings)} buildings, {len(roads)} roads, {len(areas)} areas, {len(res["pois"])} named places -> {out}')


# street furniture mapped as nodes: each becomes {k, x, z} (+ name for a bus stop, dir for a signal)
FURNITURE = [('highway', 'bus_stop', 'bus'), ('public_transport', 'platform', 'bus'), ('highway', 'traffic_signals', 'signal'),
             ('highway', 'crossing', 'crossing'), ('highway', 'street_lamp', 'lamp'), ('natural', 'tree', 'tree'),
             ('amenity', 'bench', 'bench'), ('amenity', 'waste_basket', 'bin'), ('emergency', 'fire_hydrant', 'hydrant'),
             ('amenity', 'bicycle_parking', 'bikes'), ('amenity', 'telephone', 'phone'), ('highway', 'stop', 'stop')]


def furniture(path, half):
    m = json.load(open(path))
    lat0, lon0 = m['origin']
    dlat = half / R_LAT
    dlon = half / (R_LON * math.cos(math.radians(lat0)))
    bb = f'{lat0 - dlat},{lon0 - dlon},{lat0 + dlat},{lon0 + dlon}'
    raw = path.replace('.json', '.furniture.raw.json')
    overpass('[out:json][timeout:90];(' + ''.join(f'node["{k}"="{v}"]({bb});' for k, v, _ in FURNITURE) + ');out body;', raw)
    kx = R_LON * math.cos(math.radians(lat0))
    out, seen = [], set()
    for el in json.load(open(raw))['elements']:
        t = el.get('tags', {})
        kind = next((n for k, v, n in FURNITURE if t.get(k) == v), None)
        if not kind or el['id'] in seen:
            continue
        seen.add(el['id'])
        f = {'k': kind, 'x': round((el['lon'] - lon0) * kx, 2), 'z': round(-(el['lat'] - lat0) * R_LAT, 2)}
        if kind == 'bus' and t.get('name'):
            f['name'] = t['name']
        out.append(f)
    m['furniture'] = out
    json.dump(m, open(path, 'w'), ensure_ascii=False, separators=(',', ':'))
    count = {}
    for f in out:
        count[f['k']] = count.get(f['k'], 0) + 1
    print('furniture:', count, '->', path)


if __name__ == '__main__':
    a = sys.argv[1:]
    if a[0] == 'fetch':
        fetch(float(a[1]), float(a[2]), float(a[3]), a[4])
    elif a[0] == 'furniture':
        furniture(a[1], float(a[2]))
    else:
        convert(a[1], float(a[2]), float(a[3]), a[4], a[5] if len(a) > 5 else '', a[6] if len(a) > 6 else None)
