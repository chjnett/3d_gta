#!/usr/bin/env python3
"""Real shops for a built map: 소상공인시장진흥공단 상가(상권)정보 (data.go.kr), each registered business with its name,
trade, floor and position. They become the map's shop signs, on the building and floor they really are on.

    python3 tools/maps/shops_to_game.py fetch <map.json> <half-size m> shops.raw.json
    python3 tools/maps/shops_to_game.py merge <map.json> shops.raw.json

Without a key, the same data comes as a quarterly file (data.go.kr/data/15083033, a zip of CSVs for all of Korea,
about 350 MB). Stream it through `filter`, which keeps only the shops inside the map, so nothing big hits the disk:

    curl -sL '<file url>' | bsdtar -xOf - | python3 tools/maps/shops_to_game.py filter <map.json> <half> shops.raw.json

The key is the data.go.kr service key (Decoding form): DATA_GO_KR_KEY in the environment, or in .env.local beside
package.json. Credit: 상가정보 © 소상공인시장진흥공단 (공공데이터포털), shown with the map's other credits.
"""
import json, math, os, re, sys, time, urllib.parse, urllib.request

R_LAT = 110574.0
R_LON = 111320.0
API = 'https://apis.data.go.kr/B553077/api/open/sdsc2/storeListInRectangle'
CREDIT = '상가정보 © 소상공인시장진흥공단'
# franchises and banks: their own sign would be a trademark, so they show their trade instead (as the OSM signs do)
CHAINS = re.compile(r'(CU|GS25|세븐일레븐|이마트|스타벅스|투썸|이디야|메가|빽다방|컴포즈|파리바게뜨|뚜레쥬르|맥도날드|롯데리아|버거킹|'
                    r'BBQ|bhc|교촌|굽네|도미노|피자헛|올리브영|다이소|배스킨|던킨|설빙|공차|김밥천국|본죽|홈플러스|노브랜드|'
                    r'은행|농협|우체국|SK|KT|LG|삼성|하나|신한|국민|우리|기업|새마을금고|맘스터치|서브웨이|아웃백|롯데|현대|신세계)', re.I)


def key():
    k = os.environ.get('DATA_GO_KR_KEY')
    if not k:
        env = os.path.join(os.path.dirname(__file__), '..', '..', '.env.local')
        for line in open(env, encoding='utf-8'):
            if line.startswith('DATA_GO_KR_KEY='):
                k = line.split('=', 1)[1].strip()
    if not k:
        sys.exit('no DATA_GO_KR_KEY (environment or .env.local)')
    return k


def fetch(map_path, half, out):
    m = json.load(open(map_path))
    lat0, lon0 = m['origin']
    dlat = half / R_LAT
    dlon = half / (R_LON * math.cos(math.radians(lat0)))
    k, items, page = key(), [], 1
    while True:
        q = urllib.parse.urlencode({'serviceKey': k, 'pageNo': page, 'numOfRows': 1000, 'type': 'json',
                                    'minx': lon0 - dlon, 'miny': lat0 - dlat, 'maxx': lon0 + dlon, 'maxy': lat0 + dlat})
        req = urllib.request.Request(f'{API}?{q}', headers={'User-Agent': 'map-tools/1.0'})
        for wait in (0, 5, 15, 30):
            time.sleep(wait)
            try:
                body = json.loads(urllib.request.urlopen(req, timeout=60).read())
                break
            except Exception as e:
                print('retrying:', str(e)[:100])
        else:
            sys.exit('the API did not answer')
        b = body.get('body') or {}
        got = b.get('items') or []
        items += got
        total = int(b.get('totalCount') or 0)
        print(f'page {page}: {len(got)} ({len(items)}/{total})')
        if not got or len(items) >= total:
            break
        page += 1
    json.dump(items, open(out, 'w'), ensure_ascii=False)
    print(len(items), 'shops ->', out)


def floor_of(s):
    """The floor as a number: 1 the street, -1 a basement, 0 when the register does not say."""
    s = (s or '').strip().upper()
    if s.startswith('B') or s.startswith('지'):
        return -1
    n = re.sub(r'\D', '', s)
    return int(n) if n else 0


def merge(map_path, raw):
    m = json.load(open(map_path))
    lat0, lon0 = m['origin']
    kx = R_LON * math.cos(math.radians(lat0))
    shops = []
    for it in json.load(open(raw)):
        name = (it.get('bizesNm') or '').strip()
        trade = (it.get('indsSclsNm') or it.get('indsMclsNm') or '').strip()
        if not name or not it.get('lon'):
            continue
        chain = bool(it.get('brchNm')) or bool(CHAINS.search(name))
        name = re.sub(r'\(.*?\)', '', name).strip()
        shops.append({'x': round((float(it['lon']) - lon0) * kx, 2), 'z': round(-(float(it['lat']) - lat0) * R_LAT, 2),
                      'name': trade if chain else name, 'cat': trade, 'big': (it.get('indsLclsNm') or '').strip(),
                      'floor': floor_of(it.get('flrNo')), 'chain': chain})
    m['shops'] = shops
    if CREDIT not in m.get('credit', ''):
        m['credit'] = (m.get('credit', '') + ' · ' + CREDIT).strip(' ·')
    json.dump(m, open(map_path, 'w'), ensure_ascii=False, separators=(',', ':'))
    print(len(shops), 'shops,', sum(s['chain'] for s in shops), 'shown by trade ->', map_path)


def filter_csv(map_path, half, out):
    """Read the file's CSVs from stdin (one after another, each with its header) and keep the rows inside the map,
    in the API's field names so merge takes either."""
    import csv, io
    m = json.load(open(map_path))
    lat0, lon0 = m['origin']
    dlat = half / R_LAT
    dlon = half / (R_LON * math.cos(math.radians(lat0)))
    cols = {'상호명': 'bizesNm', '지점명': 'brchNm', '상권업종대분류명': 'indsLclsNm', '상권업종중분류명': 'indsMclsNm',
            '상권업종소분류명': 'indsSclsNm', '건물명': 'bldNm', '층정보': 'flrNo', '경도': 'lon', '위도': 'lat', '도로명주소': 'rdnmAdr'}
    head, items, rows = None, [], 0
    for line in io.TextIOWrapper(sys.stdin.buffer, encoding='utf-8-sig', errors='replace'):
        if line.startswith('\ufeff'):
            line = line[1:]
        rec = next(csv.reader([line]), None)
        if not rec:
            continue
        if '상호명' in rec and '경도' in rec:            # a new file's header
            head = {c: rec.index(c) for c in cols if c in rec}
            continue
        if not head:
            continue
        rows += 1
        try:
            lon, lat = float(rec[head['경도']]), float(rec[head['위도']])
        except (ValueError, IndexError):
            continue
        if abs(lon - lon0) < dlon and abs(lat - lat0) < dlat:
            items.append({cols[c]: rec[i] for c, i in head.items() if i < len(rec)})
    json.dump(items, open(out, 'w'), ensure_ascii=False)
    print(f'{rows} rows read, {len(items)} inside the map ->', out)


if __name__ == '__main__':
    a = sys.argv[1:]
    if a[0] == 'fetch':
        fetch(a[1], float(a[2]), a[3])
    elif a[0] == 'filter':
        filter_csv(a[1], float(a[2]), a[3])
    else:
        merge(a[1], a[2])
