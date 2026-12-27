"""架空の町の背景地図（PMTiles）と、見本・正解データを作る。

  pip install pyproj==3.8.0 pmtiles==3.8.2 mapbox-vector-tile==2.3.0 pyshp==3.2.0 shapely==2.2.0
  python offline-gis/tools/make-data.py            # map/ samples/ test-data/ を作り直す
  python offline-gis/tools/make-data.py --pad 100 出力先.bin   # 測定用。ダミーのタイルで約100MBにふくらませた地図だけを作る

町は実在の陸地と重ならない太平洋上（北緯36.0度・東経141.2度付近）に置いた架空のもので、地名・施設もすべて架空。
形は平面直角座標系9系（JGD2011）のメートルで作り、PROJ で経緯度に直す。正解は Shapely が平面直角座標のまま計算するため、
画面側（proj4js と独自の判定）とは別の実装による答え合わせになる。
"""
import csv, gzip, io, json, math, os, random, sys, zipfile
from pathlib import Path
import mapbox_vector_tile
import shapefile
import shapely
from pmtiles.tile import Compression, TileType, zxy_to_tileid
from pmtiles.writer import Writer
from pyproj import CRS, Transformer
from shapely import affinity
from shapely.geometry import LineString, MultiPoint, MultiPolygon, Point, Polygon, box, mapping
from shapely.ops import transform, voronoi_diagram

ROOT = Path(__file__).resolve().parent.parent
E0, N0 = 123000.0, 2000.0  # 町の中心（9系。東方向 Y、北方向 X）
to_ll = Transformer.from_crs(6677, 6668, always_xy=True)
to_merc = Transformer.from_crs(6677, 3857, always_xy=True)
rnd = random.Random(78)


def island():
    pts = []
    for i in range(180):
        a = math.tau * i / 180
        r = 2700 + 380 * math.sin(3 * a + 1) + 220 * math.sin(5 * a) + 60 * math.sin(17 * a)
        pts.append((E0 + 1.15 * r * math.cos(a), N0 + r * math.sin(a)))
    return shapely.set_precision(Polygon(pts), 0.01)


LAND = island()
LAKE = shapely.set_precision(affinity.scale(Point(E0 - 900, N0 + 700).buffer(260, 24), 1.4, 1), 0.01)


def rot(g, a=12):
    return affinity.rotate(g, a, origin=(E0, N0))


def town():
    """地物の種類ごとの (形, 属性) の一覧。"""
    dry = LAND.difference(LAKE.buffer(15))
    roads, blocks = [], []
    for k, d in enumerate(range(-3600, 3601, 200)):
        kind = 'main' if k % 6 == 0 else 'street'
        for line in (LineString([(E0 + d, N0 - 4500), (E0 + d, N0 + 4500)]), LineString([(E0 - 4500, N0 + d), (E0 + 4500, N0 + d)])):
            g = rot(line).intersection(dry.buffer(-60))
            if not g.is_empty:
                roads.append((g, {'kind': kind}))
    parks, buildings = [], []
    inner = dry.buffer(-90)
    for i in range(-18, 18):
        for j in range(-18, 18):
            cell = rot(box(E0 + i * 200 + 12, N0 + j * 200 + 12, E0 + i * 200 + 188, N0 + j * 200 + 188))
            if not inner.contains(cell):
                continue
            if rnd.random() < 0.08:
                parks.append((cell, {'kind': 'park'}))
                continue
            for bi in range(4):
                for bj in range(4):
                    if rnd.random() < 0.25:
                        continue
                    x, y = E0 + i * 200 + 20 + bi * 42, N0 + j * 200 + 20 + bj * 42
                    w, h = rnd.uniform(9, 30), rnd.uniform(9, 30)
                    buildings.append((rot(box(x, y, x + w, y + h)), {'kind': 'house'}))
    rail = LineString([(E0 - 3600, N0 - 1500), (E0 - 1200, N0 - 900), (E0 + 900, N0 - 1100), (E0 + 3700, N0 - 300)]).intersection(LAND)
    labels = [(Point(E0, N0 + 60), {'name': '架空市', 'rank': 1}), (Point(LAKE.centroid), {'name': '見本湖', 'rank': 2}),
              (Point(E0 + 900, N0 - 1000), {'name': '架空駅', 'rank': 2}), (Point(E0 + 4300, N0 + 2600), {'name': '架空湾', 'rank': 2})]
    return {'land': [(LAND, {})], 'green': parks, 'water': [(LAKE, {})], 'road': roads, 'rail': [(rail, {})], 'building': buildings, 'label': labels}


def write_map(path, layers, pad_mb=0):
    layers = {n: [(transform(to_merc.transform, g), p) for g, p in fs] for n, fs in layers.items()}
    trees = {n: shapely.STRtree([g for g, _ in fs]) for n, fs in layers.items()}
    span = 2 * math.pi * 6378137
    w, s, e, n = transform(to_ll.transform, LAND.buffer(2600)).bounds
    mw, ms, me, mn = transform(to_merc.transform, LAND.buffer(2600)).bounds
    tiles = {}
    minz = {'building': 14, 'green': 12, 'road': 11}
    for z in range(9, 16):
        size = span / 2 ** z
        x0, x1 = (int((v + span / 2) // size) for v in (mw, me))
        y0, y1 = (int((span / 2 - v) // size) for v in (mn, ms))
        for x in range(x0, x1 + 1):
            for y in range(y0, y1 + 1):
                l, t = x * size - span / 2, span / 2 - y * size
                area = box(l, t - size, l + size, t)
                clip = area.buffer(size / 64, join_style='mitre')
                out = []
                for name, fs in layers.items():
                    if z < minz.get(name, 0):
                        continue
                    picked = []
                    for i in sorted(trees[name].query(clip)):
                        g, p = fs[i]
                        if name == 'road' and z < 13 and p['kind'] != 'main':
                            continue
                        c = g if g.geom_type == 'Point' and area.contains(g) else None if g.geom_type == 'Point' else g.simplify(size / 4096, True).intersection(clip)
                        if c is not None and not c.is_empty:
                            picked.append({'geometry': c, 'properties': p})
                    if picked:
                        out.append({'name': name, 'features': picked})
                if out:
                    data = mapbox_vector_tile.encode(out, default_options={'quantize_bounds': area.bounds, 'extents': 4096})
                    tiles[zxy_to_tileid(z, x, y)] = gzip.compress(data, 9, mtime=0)
    count = len(tiles)
    if pad_mb:  # 町から離れた場所に、読まれることのないダミーのタイルを並べる
        for i in range(pad_mb * 32):
            tiles[zxy_to_tileid(15, i % 4096, 20000 + i // 4096)] = rnd.randbytes(32768)
    with open(path, 'wb') as f:
        wr = Writer(f)
        for tid in sorted(tiles):
            wr.write_tile(tid, tiles[tid])
        e7 = lambda v: int(v * 1e7)
        lon, lat = to_ll.transform(E0, N0)
        wr.finalize({'tile_type': TileType.MVT, 'tile_compression': Compression.GZIP, 'min_zoom': 9, 'max_zoom': 15,
                     'min_lon_e7': e7(w), 'min_lat_e7': e7(s), 'max_lon_e7': e7(e), 'max_lat_e7': e7(n),
                     'center_zoom': 12, 'center_lon_e7': e7(lon), 'center_lat_e7': e7(lat)},
                    {'name': '架空の町', 'attribution': '架空の地図（PoC用に作成）', 'version': '2026-12-27',
                     'vector_layers': [{'id': k, 'fields': {}, 'minzoom': minz.get(k, 9), 'maxzoom': 15} for k in layers]})
    print(f'{path}: {os.path.getsize(path):,} bytes, {count} tiles')


def zones():
    """自治会区域（隣どうしは境界を共有）・飛び地・湖の穴と、2つの区域にまたがる重複区域。"""
    seeds = [(-2100, 1300), (-300, 1900), (1700, 1600), (-2300, -400), (-500, 200), (900, 300), (2400, -200), (-1200, -1700), (500, -1600), (2000, -1500)]
    cells = voronoi_diagram(MultiPoint([(E0 + x, N0 + y) for x, y in seeds]), envelope=LAND.buffer(3000))
    out = []
    for i, (x, y) in enumerate(seeds):
        cell = next(c for c in cells.geoms if c.contains(Point(E0 + x, N0 + y)))
        out.append([f'見本{"一二三四五六七八九十"[i]}区自治会', shapely.set_precision(cell.intersection(LAND), 0.01)])
    exclave = shapely.set_precision(box(E0 + 1200, N0 + 100, E0 + 1500, N0 + 350), 0.01)  # 六区の中にある、一区の飛び地
    out[5][1] = out[5][1].difference(exclave)
    out[0][1] = MultiPolygon([out[0][1], exclave])
    for z in out:
        z[1] = z[1].difference(LAKE) if z[1].intersects(LAKE) else z[1]
    out.append(['合同見守り区域', box(E0 - 400, N0 - 1300, E0 + 1100, N0 - 600)])  # 複数の自治会と重なる
    return [(f'{i + 1:02}', n, g) for i, (n, g) in enumerate(out)]


def points(zs):
    """(施設番号, 名称, 種別, 東, 北, 備考) と、座標のわからない行。"""
    out = []
    for i in range(300):
        while True:
            p = Point(E0 + rnd.uniform(-3300, 3300), N0 + rnd.uniform(-2900, 2900))
            if LAND.contains(p) or rnd.random() < 0.05:
                break
        out.append((f'{i + 1:04}', f'架空施設{i + 1:03}', rnd.choice(['集会所', '掲示板', '防災倉庫', '公園']), p.x, p.y, ''))
    # 境界からの距離を決めて置く地点。五区と六区の境界の中点から、境界と直角に離す
    a, b = zs[4][2], zs[5][2]
    line = max((g for g in shapely.get_parts(shapely.line_merge(a.intersection(b)))), key=lambda g: g.length)
    (x0, y0), (x1, y1) = line.coords[0], line.coords[-1]
    ux, uy = (x1 - x0) / line.length, (y1 - y0) / line.length
    m = line.interpolate(0.3, normalized=True)
    side = 1 if b.contains(Point(m.x - uy, m.y + ux)) else -1
    for d in (0, 1, 4.9, 5.1, 20, -4.9, -5.1):
        out.append((f'{len(out) + 1:04}', f'境界から{abs(d)}m', '境界の確認', m.x - uy * d * side, m.y + ux * d * side, '五区側' if d < 0 else '六区側' if d else '境界の上'))
    for name, x, y, note in (('重複の確認', E0 + 300, N0 - 1200, '九区と合同見守り区域'), ('湖の中', LAKE.centroid.x, LAKE.centroid.y, '区域の穴'),
                             ('飛び地の中', E0 + 1350, N0 + 220, '六区に囲まれた一区'), ('海の上', E0 + 4200, N0 + 2500, 'どの区域にも入らない')):
        out.append((f'{len(out) + 1:04}', name, '状態の確認', x, y, note))
    return out


BAD = [('座標なし', '', '', '空欄'), ('文字の座標', '不明', '不明', '数値でない'), ('度分秒', '36°01\'05"', '141°11\'50"', '度分秒のまま'),
       ('緯度経度が逆', '141.1980', '36.0180', '入れ替わり'), ('ゼロ', '0', '0', '未入力のゼロ'), ('桁落ち', '3.6018', '141.198', '小数点の位置の誤り')]


def answer(zs, x, y, tol=5):
    p = Point(x, y)
    inside = [n for _, n, g in zs if g.contains(p)]
    dist = {n: g.boundary.distance(p) for _, n, g in zs}
    near = [n for n in dist if dist[n] <= tol + 0.001]
    state = '境界付近' if near else '重複' if len(inside) > 1 else '該当' if inside else '該当なし'
    d = [dist[n] for n in {*inside, *near}]
    return {'state': state, 'inside': inside, 'near': near, 'dist': round(min(d), 3) if d else None}


def main():
    if '--pad' in sys.argv:
        write_map(sys.argv[3], town(), int(sys.argv[2]))
        return
    write_map(ROOT / 'map/town.bin', town())
    zs, ps = zones(), points(zs := zones())
    ll = lambda g: transform(lambda x, y: tuple(zip(*((round(a, 9), round(b, 9)) for a, b in zip(*to_ll.transform(x, y))))), g)
    fc = {'type': 'FeatureCollection', 'name': '架空の自治会区域', 'crs': {'type': 'name', 'properties': {'name': 'urn:ogc:def:crs:EPSG::6668'}},
          'features': [{'type': 'Feature', 'properties': {'区域番号': c, '区域名': n}, 'geometry': mapping(ll(g))} for c, n, g in zs]}
    files = {'zones.geojson': json.dumps(fc, ensure_ascii=False).encode()}

    head = ['施設番号', '施設名', '種別']
    t1, t2 = io.StringIO(newline=''), io.StringIO(newline='')
    w1, w2 = csv.writer(t1), csv.writer(t2)
    w1.writerow([*head, '緯度', '経度', '備考']); w2.writerow([*head, 'X座標', 'Y座標', '備考'])
    expect = {}
    for no, n, k, x, y, note in ps:
        lon, lat = to_ll.transform(x, y)
        if no == '0001':
            note = 'カンマ,と"引用符"と\n改行を含む備考'
        w1.writerow([no, n, k, f'{lat:.8f}', f'{lon:.8f}', note])
        w2.writerow([no, n, k, f'{y:.3f}', f'{x:.3f}', note])
        expect[no] = answer(zs, x, y)
    for i, (n, a, b, note) in enumerate(BAD):
        no = f'{len(ps) + i + 1:04}'
        w1.writerow([no, n, '座標の確認', a, b, note])
        expect[no] = {'state': '座標不明', 'inside': [], 'near': [], 'dist': None}
    files['points.csv'] = t1.getvalue().encode()
    files['points-xy-cp932.csv'] = t2.getvalue().encode('cp932')

    shp, shx, dbf = io.BytesIO(), io.BytesIO(), io.BytesIO()
    w = shapefile.Writer(shp=shp, shx=shx, dbf=dbf, shapeType=shapefile.POLYGON, encoding='cp932')
    w.field('区域番号', 'C', 4); w.field('区域名', 'C', 40); w.field('世帯数', 'N', 8, 0); w.field('更新日', 'D')
    for i, (c, n, g) in enumerate(zs):
        rings = [r for part in shapely.get_parts(shapely.orient_polygons(g, exterior_cw=True)) for r in (part.exterior, *part.interiors)]
        w.poly([list(r.coords) for r in rings])
        w.record(c, n, 100 + i * 37 if i else None, '20260401' if i else None)
    w.close()
    prj = CRS.from_epsg(6677).to_wkt('WKT1_ESRI')
    z = io.BytesIO()
    fixed = lambda name: zipfile.ZipInfo(name, (2026, 12, 27, 0, 0, 0))
    with zipfile.ZipFile(z, 'w', zipfile.ZIP_DEFLATED) as f:
        for ext, b in (('shp', shp), ('shx', shx), ('dbf', dbf)):
            f.writestr(fixed(f'zones.{ext}'), b.getvalue(), zipfile.ZIP_DEFLATED)
        f.writestr(fixed('zones.prj'), prj, zipfile.ZIP_DEFLATED)
    files['zones-shapefile.zip'] = z.getvalue()
    with zipfile.ZipFile(ROOT / 'samples/samples.zip', 'w') as f:
        for name, b in files.items():
            f.writestr(fixed(name), b, zipfile.ZIP_DEFLATED)
    (ROOT / 'test-data/expected.json').write_text(json.dumps(expect, ensure_ascii=False, indent=0) + '\n')

    # 座標変換の正解：1〜19系の原点の近くと離れた所を、PROJ で経緯度に直したもの。.prj の書き方の見本も添える
    ref = []
    for zone in range(1, 20):
        for datum, base, geo in (('JGD2011', 6668, 6668), ('JGD2000', 2442, 4612)):
            t = Transformer.from_crs(base + zone, geo, always_xy=True)
            for north, east in ((0, 0), (51234.567, -87654.321)):
                lon, lat = t.transform(east, north)
                ref.append([datum, zone, north, east, round(lat, 10), round(lon, 10)])
    prjs = {str(c): CRS.from_epsg(c).to_wkt(v) for c in (*range(6669, 6688), *range(2443, 2462), 6668, 4612, 4326, 4301, 30169, 32654) for v in ('WKT1_ESRI',)}
    prjs['6677 (WKT1_GDAL)'] = CRS.from_epsg(6677).to_wkt('WKT1_GDAL')
    (ROOT / 'test-data/crs.json').write_text(json.dumps({'points': ref, 'prj': prjs}, ensure_ascii=False, indent=0) + '\n')
    for name, b in files.items():
        print(name, f'{len(b):,}')
    from collections import Counter
    print(Counter(v['state'] for v in expect.values()))


main()
