#!/usr/bin/env python3
"""Builds the real start ports of the simulator: site/sim/data/ports/{langenargen,lindau,konstanz}.json.

Source: Overture Maps, read straight from the public bucket by HTTP range requests (only the row groups
that touch the three ports): https://overturemaps-us-west-2.s3.us-west-2.amazonaws.com/release/<RELEASE>/
  themes base (infrastructure: pier, breakwater, walls, towers; water; land; land_use), buildings, transportation.

Attribution required by the data (https://docs.overturemaps.org/attribution/), stored in every port file:
  (c) OpenStreetMap contributors, Overture Maps Foundation. Data under the Open Database License (ODbL 1.0).
  Some building outlines in Overture come from other sources (e.g. Microsoft ML Buildings, ODbL).
The port files are a derived database and stay under the ODbL.

What is NOT in the data and therefore ours: water depths, wall heights and thickness, which way in is safe,
the choice of berth, moored boats, roof shapes and most building heights, training buoys. Not for navigation.

Usage: python3 tools/ports.py [cache dir]          (needs pyarrow and shapely)
The elevation patches of the ports are made by: python3 tools/terrain.py
"""
import collections, concurrent.futures as cf, io, json, math, os, pickle, re, struct, sys, urllib.request
import numpy as np
import shapely
from shapely import wkb
from shapely.geometry import LineString, MultiPolygon, Point, Polygon, box
from shapely.ops import nearest_points, split, unary_union
from shapely import affinity

RELEASE = 'release/2026-12-16.0'
BUCKET = 'https://overturemaps-us-west-2.s3.us-west-2.amazonaws.com'
CACHE = sys.argv[1] if len(sys.argv) > 1 else '/tmp/ov'
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'site', 'sim', 'data', 'ports')
ATTR = '© OpenStreetMap contributors, Overture Maps Foundation (ODbL)'
K = 111194.9
THEMES = ['theme=base/type=infrastructure', 'theme=base/type=water', 'theme=base/type=land', 'theme=base/type=land_use',
          'theme=buildings/type=building', 'theme=transportation/type=segment']
BOXES = [(9.520, 47.582, 9.570, 47.610), (9.660, 47.533, 9.712, 47.562), (9.160, 47.648, 9.210, 47.678)]

# Everything decided by hand. Coordinates: metres from (lat, lon) of `c`, x east, z south.
PORTS = {
    'langenargen': dict(
        c=(47.5945, 9.5435), name=dict(de='Langenargen', en='Langenargen', tr='Langenargen'),
        heads=((-297, 5), (-286, -43)), out_hint=(1, .25), exact=True, depth=3.0, floors=2.0, core=(-260, -240, 210),
        basin=[(-326, -200), (-240, -212), (-198, -125), (-203, -108), (-288, -104), (-286, -43), (-297, 5), (-324, -27), (-328, -60)],
        quay=[(-340, -215, -195, -72)], walls_are_quay=True,
        home=dict(near=(-306, -112), side=(1, 0), head=180, de='Gemeindehafen, Steg an der Westmole', en='Municipal harbour, jetty on the west mole', tr='Belediye limanı, batı mendireğindeki iskele'),
        fairway=[(-303, -88), (-311, -45), (-299, -19), (-280, -6), (-225, 12)],
        skip=[(-545, -289, 32)], landmarks=[dict(type='montfort', at=(-545, -289)), dict(type='church', at=(-416, -365), h=38, roof='onion', w=6.5)]),
    'lindau': dict(
        c=(47.5440, 9.6835), name=dict(de='Lindau', en='Lindau', tr='Lindau'),
        heads=((6, 120), (32, 83)), out_hint=(37, 26), depth=3.5, floors=3.2, core=(50, -160, 520),
        basin=[(-180, 62), (-5, -38), (45, -72), (113, -64), (106, 0), (120, 74), (75, 93), (32, 84), (6, 120), (-88, 158), (-115, 147)],
        quay=[(-205, -80, 255, 205)], walls_are_quay=True,
        home=dict(near=(80, 29), side=(0, 1), head=254, de='Steg im Osten des Hafens, Südseite', en='Jetty in the east of the harbour, south side', tr='Limanın doğusundaki iskele, güney yanı'),
        fairway=[(42, 45), (6, 67), (1, 86), (19, 101.5), (64, 133)],
        skip=[(7, 120, 8), (1, -47, 8)],
        landmarks=[dict(type='lion', at=(32, 83)), dict(type='lighthouse', at=(6, 120)), dict(type='mangturm', at=(1, -47)),
                   dict(type='church', at=(290, -332), h=42, roof='onion', w=6), dict(type='church', at=(339, -370), h=50, roof='spire', w=8), dict(type='church', at=(-99, -309), h=30, roof='gable', w=5.5),
                   dict(type='church', at=(-139, -293), h=26, roof='thief', w=6.5)]),
    'konstanz': dict(
        c=(47.6605, 9.1795), name=dict(de='Konstanz', en='Konstanz', tr='Konstanz'),
        heads=((183, 0), (120, -30)), out_hint=(30, -63), depth=3.5, floors=3.6, core=(-330, -80, 420),
        basin=[(-100, -5), (12, -20), (120, -30), (183, 0), (126, 300), (70, 345), (-30, 378), (-50, 340), (50, 305), (40, 278), (-60, 306), (-98, 295), (-70, 148)],
        quay=[(-120, -310, 215, 400)], walls_are_quay=True,
        home=dict(near=(-8, 175), side=(0, 1), head=70, de='Sportboothafen, zweiter Steg, Südseite', en='Marina, second jetty, south side', tr='Yat limanı, ikinci iskele, güney yanı'),
        fairway=[(6, 177.5), (36, 176), (103, 92), (140, 14), (151.5, -15), (186, -88)],
        skip=[(-98, -51, 9), (182, 1, 4)],
        landmarks=[dict(type='imperia', at=(120.5, -29.5)), dict(type='molenhaus', at=(182, 1)), dict(type='konzil', at=(-95, -52)),
                   dict(type='church', at=(-297, -327), h=78, roof='gothic', w=7), dict(type='church', at=(-380, -212), h=65, roof='spire', w=7.5), dict(type='church', at=(-184, 191), h=35, roof='spire', w=5.5)]),
}


# ------------------------------------------------------------------ download
def get(url, a=None, b=None):
    req = urllib.request.Request(url, headers={} if a is None else {'Range': f'bytes={a}-{b}'})
    for n in range(4):
        try:
            return urllib.request.urlopen(req, timeout=120).read()
        except OSError:
            if n == 3:
                raise


class Remote(io.RawIOBase):
    def __init__(self, key, size): self.key, self.size, self.pos = key, size, 0
    def readable(self): return True
    def seekable(self): return True
    def tell(self): return self.pos
    def seek(self, o, w=0): self.pos = [o, self.pos + o, self.size + o][w]; return self.pos

    def readinto(self, buf):
        n = min(len(buf), self.size - self.pos)
        if n <= 0:
            return 0
        d = get(f'{BUCKET}/{self.key}', self.pos, self.pos + n - 1)
        buf[:len(d)] = d
        self.pos += len(d)
        return len(d)


def fetch(theme):
    import pyarrow.compute as pc, pyarrow.parquet as pq
    path = f"{CACHE}/{theme.split('=')[-1]}.pkl"
    if os.path.exists(path):
        return
    listing = get(f'{BUCKET}/?list-type=2&prefix={RELEASE}/{theme}/').decode()
    files = list(zip(re.findall('<Key>(.*?)</Key>', listing), map(int, re.findall('<Size>(.*?)</Size>', listing))))

    def hit(f):
        key, size = f
        t = get(f'{BUCKET}/{key}', size - 1400000, size - 1)
        n = struct.unpack('<I', t[-8:-4])[0]
        if n + 8 > len(t):
            t = get(f'{BUCKET}/{key}', size - n - 8, size - 1)
        m = pq.read_metadata(io.BytesIO(b'PAR1' + t[-(n + 8):]))
        col = {m.row_group(0).column(i).path_in_schema: i for i in range(m.num_columns)}
        out = []
        for g in range(m.num_row_groups):
            s = lambda c: m.row_group(g).column(col['bbox.' + c]).statistics
            x0, x1, y0, y1 = s('xmin').min, s('xmax').max, s('ymin').min, s('ymax').max
            if any(x0 <= b[2] and x1 >= b[0] and y0 <= b[3] and y1 >= b[1] for b in BOXES):
                out.append(g)
        return f, out

    def read(q):
        (key, size), gs = q
        f, out = pq.ParquetFile(io.BufferedReader(Remote(key, size), 1 << 20)), []
        for g in gs:
            t = f.read_row_group(g, columns=[c for c in f.schema_arrow.names if c not in ('theme', 'type')])
            bb, m = t['bbox'].combine_chunks(), None
            v = lambda c: pc.struct_field(bb, c)
            for b in BOXES:
                c = pc.and_(pc.and_(pc.less_equal(v('xmin'), b[2]), pc.greater_equal(v('xmax'), b[0])), pc.and_(pc.less_equal(v('ymin'), b[3]), pc.greater_equal(v('ymax'), b[1])))
                m = c if m is None else pc.or_(m, c)
            out += t.filter(m).to_pylist()
        return out
    with cf.ThreadPoolExecutor(24) as ex:
        hits = [h for h in ex.map(hit, files) if h[1]]
    with cf.ThreadPoolExecutor(6) as ex:
        rows = [r for part in ex.map(read, hits) for r in part]
    pickle.dump(rows, open(path, 'wb'))
    print(theme, len(rows), 'features')


# ------------------------------------------------------------------ geometry helpers
def polys(g): return [] if g.is_empty else [g] if g.geom_type == 'Polygon' else [q for p in getattr(g, 'geoms', []) for q in polys(p)]
def lines(g): return [] if g.is_empty else [g] if g.geom_type in ('LineString', 'LinearRing') else [q for p in getattr(g, 'geoms', []) for q in lines(p)]
def r1(p): return [round(p[0], 1), round(p[1], 1)]
def dm(pts):  # decimetre deltas, compact in JSON
    out, px, pz = [], 0, 0
    for x, z in pts:
        a, b = round(x * 10), round(z * 10)
        out += [a - px, b - pz]
        px, pz = a, b
    return out
def rings(p): return [dm(list(p.exterior.coords)[:-1])] + [dm(list(i.coords)[:-1]) for i in p.interiors]


def blocks(p, depth=0):
    """Footprint -> a few rotated rectangles that cover it well (each gets its own roof)."""
    m = p.minimum_rotated_rectangle
    if m.geom_type != 'Polygon' or m.area < 1:
        return []
    if p.area / m.area > .80 or depth > 3 or p.area < 45:
        return [m] if p.area / m.area > .45 or depth else [m]
    c, best = list(p.exterior.coords)[:-1], None
    n = len(c)
    ccw = p.exterior.is_ccw
    for i in range(n):
        a, b, d = c[i - 1], c[i], c[(i + 1) % n]
        cr = (b[0] - a[0]) * (d[1] - b[1]) - (b[1] - a[1]) * (d[0] - b[0])
        if (cr > 0) == ccw or abs(cr) < 1:
            continue                                            # only cut at inner corners
        for q in (a, d):
            l = math.dist(q, b)
            if l < .5:
                continue
            u = ((b[0] - q[0]) / l, (b[1] - q[1]) / l)
            cut = LineString([(b[0] - u[0] * .01, b[1] - u[1] * .01), (b[0] + u[0] * 200, b[1] + u[1] * 200)])
            first = [s for s in lines(cut.intersection(p)) if s.distance(Point(b)) < .1]
            if not first:
                continue
            s = affinity.scale(first[0], 1.001, 1.001)
            parts = polys(split(p, s))
            if len(parts) < 2:
                continue
            fill = sum(q.minimum_rotated_rectangle.area for q in parts) + (15 if min(q.area for q in parts) < 12 else 0)
            if best is None or fill < best[0]:
                best = (fill, parts)
    if not best or best[0] > m.area * .97:
        return [m]
    return [b for q in best[1] if q.area > 6 for b in blocks(q, depth + 1)]


def rect(m):
    c = list(m.exterior.coords)
    a, b = math.dist(c[0], c[1]), math.dist(c[1], c[2])
    i = 0 if a >= b else 1
    # w runs along local x; three.js rotation about y turns +x towards -z
    ang = math.atan2(-(c[i + 1][1] - c[i][1]), c[i + 1][0] - c[i][0])
    return m.centroid.x, m.centroid.y, max(a, b), min(a, b), math.degrees(ang) % 180


def hull(x, z, heading, L=9.1, B=3.0):
    h = math.radians(heading)
    f, s = (math.sin(h), -math.cos(h)), (math.cos(h), math.sin(h))
    return Polygon([(x + f[0] * a + s[0] * b, z + f[1] * a + s[1] * b) for a, b in ((L / 2, 0), (L * .2, B / 2), (-L / 2, B / 2), (-L / 2, -B / 2), (L * .2, -B / 2))])


def wall_poly(w): return LineString([w['a'], w['b']]).buffer(w['width'] / 2, cap_style='flat')
def natural(d): return 3 * (1 - math.exp(-d / 9)) + .012 * d + max(0, d - 95) * .055      # same as land.js


# ------------------------------------------------------------------ one port
FAILED = []


def build(pid, P, data):
    la, lo = P['c']
    kx = K * math.cos(math.radians(la))
    ox, oz = [(P['heads'][0][i] + P['heads'][1][i]) / 2 for i in (0, 1)]
    lat, lon = la - oz / K, lo + ox / kx
    kx = K * math.cos(math.radians(lat))
    T = lambda p: (p[0] - ox, p[1] - oz)

    def local(g):
        return shapely.transform(g, lambda c: np.column_stack(((c[:, 0] - lon) * kx, (lat - c[:, 1]) * K)))
    def features(t, R):
        b = box(lon - R / kx, lat - R / K, lon + R / kx, lat + R / K)
        for r in data[t]:
            g = r['_g']
            if g.intersects(b):
                yield r, local(g if g.geom_type == 'Point' else g.intersection(b))
    # water
    # harbour basins are separate features next to the lake; ponds and pools inland are left out
    parts = [q for r, g in features('water', 3150) if r['subtype'] in ('lake', 'river', 'canal', 'water') for q in polys(g.buffer(0)) if q.area > 60]
    parts.sort(key=lambda g: -g.area)
    lake, parts, more = parts[0], parts[1:], True
    while more:
        more = [g for g in parts if g.distance(lake) < 1.5]
        parts = [g for g in parts if g.distance(lake) >= 1.5]
        if more:
            lake = unary_union([lake, *more])
    lake = lake.buffer(.8, join_style='mitre').buffer(-.8, join_style='mitre')
    land_near = box(-900, -900, 900, 900).difference(lake)
    walls, piers, n = [], [], collections.Counter()

    def wall(kind, a, b, width, prefix):
        if math.dist(a, b) < .3:
            return
        n[prefix] += 1
        walls.append(dict(id=f'{prefix}-{n[prefix]}', a=r1(a), b=r1(b), width=width, kind=kind))
    # quays: shoreline inside the harbour, or wherever a wall is mapped along it
    zone = unary_union([box(x0 - ox, z0 - oz, x1 - ox, z1 - oz) for x0, z0, x1, z1 in P['quay']])
    mapped = [g for r, g in features('infrastructure', 700) if r['class'] in ('retaining_wall', 'wall', 'city_wall') and lines(g)]
    zone = zone.union(unary_union([g.buffer(5, cap_style='flat') for g in mapped]))
    shore = unary_union([LineString(r.coords) for p in polys(lake) for r in [p.exterior, *p.interiors]]).intersection(box(-620, -620, 620, 620))
    from shapely.ops import linemerge
    q = shore.intersection(zone)
    q = linemerge(q) if q.geom_type == 'MultiLineString' else q
    quay = [l.simplify(.35) for l in lines(q) if l.length > 4]
    for l in quay:
        c = list(l.coords)
        for a, b in zip(c, c[1:]):
            # collision strip lies on land, its face on the shoreline
            dx, dz = b[0] - a[0], b[1] - a[1]
            L = math.hypot(dx, dz) or 1
            nx, nz = -dz / L, dx / L
            m = Point((a[0] + b[0]) / 2 + nx * .3, (a[1] + b[1]) / 2 + nz * .3)
            s = -1 if lake.contains(m) else 1
            wall('quay', (a[0] + nx * s * .4, a[1] + nz * s * .4), (b[0] + nx * s * .4, b[1] + nz * s * .4), .8, 'quay')
    # piers and breakwaters
    for r, g in features('infrastructure', 620):
        if r['class'] not in ('pier', 'breakwater'):
            continue
        nm = (r['names'] or {}).get('primary')
        for p in polys(g):
            p = p.simplify(.3)
            if p.area < 8 or lake.intersection(p).area < p.area * .3:
                continue
            stone = p.area > 330
            piers.append(dict(kind='breakwater' if stone else 'jetty', ring=rings(p)[0], name=nm))
            c = list(p.exterior.simplify(.5).coords)
            inner = p.buffer(-.2)
            for a, b in zip(c, c[1:]):
                dx, dz = b[0] - a[0], b[1] - a[1]
                L = math.hypot(dx, dz) or 1
                nx, nz = -dz / L * .2, dx / L * .2
                s = 1 if p.contains(Point((a[0] + b[0]) / 2 + nx, (a[1] + b[1]) / 2 + nz)) else -1
                wall('breakwater' if stone else 'jetty', (a[0] + nx * s, a[1] + nz * s), (b[0] + nx * s, b[1] + nz * s), .4, 'pier')
                walls[-1]['solid'] = 1          # drawn as part of the pier outline, not on its own
        for l in lines(g):
            if l.intersection(lake.buffer(1)).length < 2:
                continue
            l = l.simplify(.4)
            if r['class'] == 'breakwater':
                w, kind, pre = 1.2, 'breakwater', 'wellenbrecher'
            else:
                w, kind, pre = (1.1 if l.length < 15 else 2.2), 'jetty', 'steg'
            c = list(l.coords)
            for a, b in zip(c, c[1:]):
                wall(kind, a, b, w, pre)
    W = [wall_poly(w) for w in walls]
    solid = unary_union(W + [Polygon(list(zip(*[iter(undm(p['ring']))] * 2))) for p in piers])
    # entrance
    A, B = [T(h) for h in P['heads']]
    head = lambda h: min((g for g in [*W, land_near]), key=lambda g: g.distance(Point(h)))
    a, b = [p.coords[0] for p in nearest_points(unary_union([w for w in W if w.distance(Point(A)) < 9] or [head(A)]), unary_union([w for w in W if w.distance(Point(B)) < 9] or [head(B)]))]
    if P.get('exact') or math.dist(a, b) < 12:
        a, b = A, B
    lit = [(p[0] + (p[0] - q[0]) / math.dist(a, b) * 1.8, p[1] + (p[1] - q[1]) / math.dist(a, b) * 1.8) for p, q in ((a, b), (b, a))]
    nx, nz = b[1] - a[1], -(b[0] - a[0])
    if nx * P['out_hint'][0] + nz * P['out_hint'][1] < 0:
        nx, nz = -nx, -nz
    out = math.degrees(math.atan2(nx, -nz)) % 360
    # home berth alongside the nearest jetty
    H = P['home']
    near = Point(T(H['near']))
    w = min((w for w in walls if w['kind'] == 'jetty' and math.dist(w['a'], w['b']) > 10), key=lambda w: wall_poly(w).distance(near))
    ux, uz = [(w['b'][i] - w['a'][i]) / math.dist(w['a'], w['b']) for i in (0, 1)]
    t = (near.x - w['a'][0]) * ux + (near.y - w['a'][1]) * uz
    sx, sz = -uz, ux
    if sx * H['side'][0] + sz * H['side'][1] < 0:
        sx, sz = -sx, -sz
    o = w['width'] / 2 + 1.7
    hx, hz = w['a'][0] + ux * t + sx * o, w['a'][1] + uz * t + sz * o
    hd = math.degrees(math.atan2(ux, -uz)) % 360
    if abs((hd - H['head'] + 180) % 360 - 180) > 90:
        hd = (hd + 180) % 360
    hr = math.radians(hd)
    side = 'port' if sx * math.cos(hr) + sz * math.sin(hr) > 0 else 'starboard'         # jetty lies opposite to the offset
    home = dict(name=H['de'], label=dict(de=H['de'], en=H['en'], tr=H['tr']), x=round(hx, 2), z=round(hz, 2), heading=round(hd, 1), side=side, wall=w['id'])
    fair = [[round(hx + sx * 1.6, 1), round(hz + sz * 1.6, 1)]] + [r1(T(p)) for p in P['fairway']]
    basin = Polygon([T(p) for p in P['basin']])
    depth = lambda p: P['depth'] if basin.buffer(3).contains(p) else natural(p.distance(land_near))
    # check: 9.1 x 3 m boat along the fairway
    solidW, least, shallow = unary_union(W), 99, 99
    for (x0, z0), (x1, z1) in zip(fair, fair[1:]):
        L = math.dist((x0, z0), (x1, z1))
        for i in range(int(L * 2) + 1):
            f = i / max(1, int(L * 2))
            h = hull(x0 + (x1 - x0) * f, z0 + (z1 - z0) * f, math.degrees(math.atan2(x1 - x0, -(z1 - z0))))
            least = min(least, h.distance(solidW), h.distance(land_near))
            shallow = min(shallow, *[depth(Point(c)) for c in h.exterior.coords])
    for i in range(1, len(fair) - 1):                                                       # and while turning at the corners
        h0, h1 = [math.degrees(math.atan2(q[0] - p[0], -(q[1] - p[1]))) for p, q in ((fair[i - 1], fair[i]), (fair[i], fair[i + 1]))]
        for k in range(21):
            least = min(least, hull(*fair[i], h0 + ((h1 - h0 + 180) % 360 - 180) * k / 20).distance(solidW))
    at_home = hull(hx, hz, hd).distance(solidW)
    ok = least > 1.0 and shallow >= 2 and at_home > .1
    # open water and training buoys
    clear = unary_union([box(-3150, -3150, 3150, 3150).difference(lake), solidW])
    best = None
    for R in range(300, 2600, 25):
        for da in range(-80, 81, 5):
            h = math.radians(out + da)
            p = Point(math.sin(h) * R, -math.cos(h) * R)
            if p.distance(clear) > 425:
                best = min(best or (1e9,), (R + abs(da) * 1.5, p.x, p.y, da))
        if best and best[0] < R:
            break
    owx, owz = round(best[1]), round(best[2])
    d = math.hypot(owx, owz)
    fx, fz = owx / d, owz / d
    buoys = [dict(id=i, at=[round(owx + fx * f - fz * s), round(owz + fz * f + fx * s)], colour='yellow') for i, f, s in (('A', 0, 0), ('B', 170, 170), ('C', 170, -170))]
    # moored boats along jetties, clear of the berth and the way out
    lane = LineString(fair).buffer(9).union(hull(hx, hz, hd).buffer(12))
    wet = lake.intersection(box(-500, -500, 500, 500)).buffer(-.6)
    boats, used = [], []
    import random
    rnd = random.Random(pid)
    def berth(x, z, h, L):
        g = hull(x, z, h, L, L * .33)
        if g.within(wet) and not g.intersects(lane) and g.distance(solidW) > .25 and all(g.distance(u) > .7 for u in used):
            used.append(g)
            boats.append([round(x, 1), round(z, 1), round(h), round(L, 1), 1 if rnd.random() < .25 else 0])
    for w in walls:
        if w['kind'] != 'jetty' or w.get('solid'):
            continue
        L = math.dist(w['a'], w['b'])
        ux, uz = [(w['b'][i] - w['a'][i]) / L for i in (0, 1)]
        if L < 15:
            for s in (-1, 1):
                l = 6.6 + rnd.random() * 1.4
                others = unary_union([g for g, v in zip(W, walls) if v is not w])       # the end that hangs on the main jetty
                root, k = (w['a'], 1) if Point(w['a']).distance(others) < Point(w['b']).distance(others) else (w['b'], -1)
                o, f = w['width'] / 2 + l * .165 + .35, k * (l / 2 + 1.7)
                berth(root[0] + ux * f - uz * s * o, root[1] + uz * f + ux * s * o, math.degrees(math.atan2(-ux * k, uz * k)), l)
            continue
        t = 5
        while t < L - 2:
            for s in (-1, 1):
                if rnd.random() < .16:
                    continue
                l = 6.8 + rnd.random() * 2.2
                off = w['width'] / 2 + .9 + l / 2
                berth(w['a'][0] + ux * t - uz * s * off, w['a'][1] + uz * t + ux * s * off, math.degrees(math.atan2(uz * s, ux * s)), l)
            t += 4.1
    boats = sorted(boats, key=lambda b: math.hypot(b[0] - hx, b[1] - hz))[:60]
    # paved ground behind the quays (drawn flat at quay height)
    core = land_near.intersection(box(-560, -560, 560, 560))
    paved = [p.simplify(.3) for p in polys(unary_union([l.buffer(13) for l in quay]).intersection(core)) if p.area > 30]
    # buildings
    cx, cz, cr = P['core']
    cx, cz = T((cx, cz))
    marks = [{**l, 'at': r1(T(l['at']))} for l in P['landmarks']]
    bl, skip = [], [(*T(s[:2]), s[2]) for s in P['skip']]
    for r, g in features('building', 900):
        for p in polys(g):
            if p.area < 16 or r['is_underground'] or not p.is_valid:
                continue
            c = p.centroid
            if any(math.hypot(c.x - x, c.y - z) < R for x, z, R in skip):
                x, z, w_, d_, rot = rect(p.minimum_rotated_rectangle)                    # drawn as a landmark: keep the outline of the biggest part
                for m in marks:
                    if m['type'] in ('konzil', 'montfort') and math.hypot(x - m['at'][0], z - m['at'][1]) < 35 and w_ * d_ > m.get('w', 0) * m.get('d', 0):
                        m.update(at=[round(x, 1), round(z, 1)], w=round(w_, 1), d=round(d_, 1), rot=round(rot, 1))
                continue
            small = r['class'] in ('garage', 'garages', 'shed', 'roof', 'service', 'carport') or p.area < 32
            dens = math.hypot(c.x - cx, c.y - cz) < cr
            fl = r['num_floors'] or (1 if small else P['floors'] if dens else 2.2 if p.area < 260 else 3)
            if not r['num_floors'] and p.area < 110 and quay and min(l.distance(p) for l in quay) < 14:
                fl = 1                               # huts on the moles
            total, flat = r['height'], r['roof_shape'] == 'flat' or (r['class'] in ('industrial', 'commercial', 'retail', 'school', 'warehouse') and p.area > 700) or p.area > 2600 or r['class'] in ('roof', 'carport')
            for m in blocks(p.simplify(.4)):
                x, z, w_, d_, rot = rect(m)
                if d_ < 2:
                    continue
                roof = 0 if flat else min(d_ * (.30 if small else .46), 7)
                eave = max(2.2, total - roof * .8) if total else 2.5 if small else fl * 2.95 + .5 + ((x * 7 + z * 3) % 9) / 8
                if r['class'] in ('church', 'cathedral'):
                    eave, roof = min(max(eave, d_ * .75), 17), min(d_ * .55, 11)
                bl.append((math.hypot(x, z), [round(x * 10), round(z * 10), round(w_ * 10), round(d_ * 10), round(rot * 2), round(eave * 10), round(roof * 10), *([1] if r['class'] in ('church', 'cathedral') and w_ > 11 else [])]))
    bl.sort(key=lambda b: b[0])
    # ground cover, trees, lamps
    cover = []
    kinds = dict(park=1, grass=1, meadow=1, orchard=1, garden=1, village_green=1, pitch=1, cemetery=1, allotments=1, playground=1, grassland=1, forest=2, wood=2, scrub=2, shrubbery=2, beach=3, sand=3, shingle=3, railway=4, wetland=1)
    for t in ('land_use', 'land'):
        for r, g in features(t, 700):
            if r['class'] in kinds:
                for p in polys(g.intersection(core.buffer(150))):
                    p = p.simplify(1.2)
                    if p.area > 120 and p.geom_type == 'Polygon':
                        cover.append([kinds[r['class']], *rings(p)])
    width = dict(motorway=9, trunk=8, primary=8, secondary=7, tertiary=6.5, residential=5.5, unclassified=5, living_street=5, pedestrian=5, service=3.2, footway=2, path=1.6, cycleway=2.4, track=2.5, steps=2)
    roads = []
    for r, g in features('segment', 700):
        rail = r['subtype'] == 'rail'
        if r.get('subclass') in ('sidewalk', 'crosswalk', 'parking_aisle', 'driveway') or not (rail or r['class'] in width):
            continue
        for l in lines(g):
            if l.length > 12:
                roads.append([3 if rail else round(width[r['class']] * 10) / 10, 1 if rail else 0, dm(l.simplify(1.0).coords)])
    trees = [dm([g.coords[0]]) for r, g in features('land', 800) if r['class'] == 'tree']
    for r, g in features('land', 800):
        if r['class'] == 'tree_row':
            for l in lines(g):
                trees += [dm([l.interpolate(t).coords[0]]) for t in range(0, int(l.length), 9)]
    lamps = [dm([g.coords[0]]) for r, g in features('infrastructure', 500) if r['class'] == 'street_lamp']
    # coast: exact near by, coarser further out
    ring = []
    for p in polys(lake):
        for c in [p.exterior, *p.interiors]:
            pts = list(Polygon(c).simplify(.35).exterior.coords)
            keep = [pts[0]]
            for v in pts[1:-1]:
                far = max(0, math.hypot(*v) - 620)
                if math.dist(v, keep[-1]) > min(40, far * .025):
                    keep.append(v)
            if len(keep) > 2:
                ring.append(dm(keep))
    port = dict(
        id=pid, name=P['name'], real=True, lat=round(lat, 6), lon=round(lon, 6), attribution=ATTR,
        note='Shore, piers, breakwaters, building outlines, trees and roads: Overture Maps / OpenStreetMap. Simplified or invented: depths, wall heights, roofs, most building heights, moored boats, buoys, light rhythm, berth. Not for navigation.',
        entrance=dict(a=r1(a), b=r1(b), out=round(out, 1)),
        basin=dict(polygon=[r1(T(p)) for p in P['basin']], depth=P['depth'], x0=round(basin.bounds[0]), z0=round(basin.bounds[1]), x1=round(basin.bounds[2]), z1=round(basin.bounds[3])),
        walls=walls, lights=[dict(id='entrance-port', at=r1(lit[0]), colour='red'), dict(id='entrance-starboard', at=r1(lit[1]), colour='green')],
        berths=dict(home=home), fairway=fair, openWater=[owx, owz], buoys=buoys,
        geo=dict(water=ring, paved=[rings(p) for p in paved], piers=piers, buildings=[], cover=cover, roads=roads, trees=[v for t in trees for v in t], lamps=[v for t in lamps for v in t], boats=boats,
                 landmarks=marks))
    os.makedirs(OUT, exist_ok=True)
    enc = lambda o: json.dumps(o, ensure_ascii=False, separators=(',', ':')).encode()
    room, k = 146000 - len(enc(port)), 0
    for _, q in bl:
        room -= len(enc(q)) + 1
        if room < 0:
            break
        k += 1
    port['geo']['buildings'] = [q for _, q in bl[:k]]
    s = enc(port)
    open(f'{OUT}/{pid}.json', 'wb').write(s)
    parts = {key: len(enc(v)) for key, v in port['geo'].items()}
    print(f"{pid}: {len(s)} bytes, walls {len(walls)}, buildings {k}/{len(bl)} out to {bl[k - 1][0]:.0f} m, boats {len(boats)}, home {home['x']},{home['z']} {home['heading']} {side} on {home['wall']}, out {out:.0f}, width {math.dist(a, b):.0f} m")
    print(f"   fairway: least gap {least:.1f} m, least depth {shallow:.1f} m, gap at berth {at_home:.2f} m; open water {owx},{owz}; {parts}")
    if not ok:
        print('   !!! the way out is NOT clear')
        FAILED.append(pid)


def undm(v):
    out, x, z = [], 0, 0
    for i in range(0, len(v), 2):
        x += v[i]
        z += v[i + 1]
        out += [x / 10, z / 10]
    return out


if __name__ == '__main__':
    os.makedirs(CACHE, exist_ok=True)
    data = {}
    for t in THEMES:
        fetch(t)
        key = t.split('=')[-1]
        data[key] = pickle.load(open(f'{CACHE}/{key}.pkl', 'rb'))
        for r in data[key]:
            r['_g'] = wkb.loads(r['geometry'])
    for pid, P in PORTS.items():
        build(pid, P, data)
    sys.exit(bool(FAILED))
