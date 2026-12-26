#!/usr/bin/env python3
"""Builds the terrain assets of the simulator: site/sim/data/terrain-far.bin, terrain-near.bin, terrain.json
for the training harbour, and site/sim/data/ports/<id>-far.bin, <id>-near.bin round the origin of each real port.

Source: Terrain Tiles on AWS (Tilezen Joerd / Mapzen, "terrarium" PNG), read from
https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png

Attribution required by the data (https://github.com/tilezen/joerd/blob/master/docs/attribution.md),
the part that applies to this area. It is also exported as ATTRIBUTION from site/sim/world.js:
  * Terrain Tiles: Mapzen / Tilezen
  * Europe terrain data produced using Copernicus data and information funded by the
    European Union - EU-DEM layers;
  * Austria terrain data (c) offene Daten Oesterreichs - Digitales Gelaendemodell (DGM) Oesterreich;
  * global GMTED2010 and SRTM terrain data courtesy of the U.S. Geological Survey.
Changes made: resampled to a polar grid (far) and a square grid (near), quantised, lake surface set to 0.

Usage: python3 tools/terrain.py [tile cache dir]      (needs numpy and pillow; run tools/ports.py first)

far:  polar grid round the origin, AZ columns (0 = north, clockwise) x RINGS rows (log spaced radius)
near: square grid round the origin, x east, z south
Heights are metres above the lake (395.4 m above sea level), 0 = water.
Coding: q = 4h below 100 m, else 400 + (h-100)/1.5; residual of the (left + up - upleft) predictor,
zigzag, low bytes then high bytes, zlib.
"""
import io, json, math, os, sys, urllib.request, zlib
from concurrent.futures import ThreadPoolExecutor
import numpy as np
from PIL import Image

ORIGIN = (47.58500, 9.56650)      # keep equal to ORIGIN in site/sim/world.js
LAKE = 395.4
AZ, RINGS, R0, R1 = 2048, 256, 2200.0, 80000.0
N, STEP = 257, 24.0
CACHE = sys.argv[1] if len(sys.argv) > 1 else '/tmp/tiles'
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'site', 'sim', 'data')
URL = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/%d/%d/%d.png'
KLAT = 111194.9                    # metres per degree on the mean sphere


def tile(z, x, y):
    p = f'{CACHE}/{z}_{x}_{y}.png'
    if not os.path.exists(p):
        data = urllib.request.urlopen(URL % (z, x, y), timeout=60).read()
        with open(p, 'wb') as f:
            f.write(data)
    a = np.asarray(Image.open(p).convert('RGB')).astype(np.float32)
    return a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768


def px(lat, lon, z):
    n = 256 * 2 ** z
    return (lon + 180) / 360 * n, (1 - np.arcsinh(np.tan(np.radians(lat))) / math.pi) / 2 * n


def to_latlon(x, z):
    lat = ORIGIN[0] - z / KLAT
    # local meridian scale at the point itself keeps far bearings honest to well under a degree
    return lat, ORIGIN[1] + x / (KLAT * np.cos(np.radians((lat + ORIGIN[0]) / 2)))


def sampler(z, radius):
    la, lo = to_latlon(np.array([-radius, radius]), np.array([-radius, radius]))
    x0, y0 = px(la[0], lo[0], z)
    x1, y1 = px(la[1], lo[1], z)
    X0, Y0, X1, Y1 = int(x0 // 256), int(y0 // 256), int(x1 // 256), int(y1 // 256)
    cells = [(x, y) for y in range(Y0, Y1 + 1) for x in range(X0, X1 + 1)]
    with ThreadPoolExecutor(16) as e:
        parts = list(e.map(lambda c: tile(z, *c), cells))
    m = np.zeros(((Y1 - Y0 + 1) * 256, (X1 - X0 + 1) * 256), np.float32)
    for (x, y), t in zip(cells, parts):
        m[(y - Y0) * 256:(y - Y0 + 1) * 256, (x - X0) * 256:(x - X0 + 1) * 256] = t

    def sample(x, zz):
        lat, lon = to_latlon(x, zz)
        u, v = px(lat, lon, z)
        u, v = u - X0 * 256 - .5, v - Y0 * 256 - .5
        i, j = np.clip(u.astype(int), 0, m.shape[1] - 2), np.clip(v.astype(int), 0, m.shape[0] - 2)
        f, g = np.clip(u - i, 0, 1), np.clip(v - j, 0, 1)
        return (m[j, i] * (1 - f) + m[j, i + 1] * f) * (1 - g) + (m[j + 1, i] * (1 - f) + m[j + 1, i + 1] * f) * g
    return sample


def above_lake(e, x, z):
    h = e - LAKE
    # the lake is flat at 395.0 in the data; the Rhine valley and ponds inland stay land
    return np.where(e <= 395.7, 0, np.maximum(h, .5))


def pack(h):
    q = np.where(h < 100, h * 4, 400 + (h - 100) / 1.5).round().astype(np.int32)
    p = np.pad(q, ((1, 0), (1, 0)))
    d = q - (p[1:, :-1] + p[:-1, 1:] - p[:-1, :-1])
    zz = np.where(d >= 0, d * 2, -d * 2 - 1).astype(np.uint16)
    return zlib.compress((zz & 255).astype(np.uint8).tobytes() + (zz >> 8).astype(np.uint8).tobytes(), 9)


def build(far_name, near_name):
    r = R0 * (R1 / R0) ** (np.arange(RINGS) / (RINGS - 1))
    a = np.arange(AZ) / AZ * 2 * math.pi
    far = np.zeros((RINGS, AZ), np.float32)
    lo, start = None, 0
    for z, rmax in ((13, 9000), (12, 24000), (11, R1 + 1)):
        rows = np.where((r >= start) & (r < rmax))[0]
        s = sampler(z, min(rmax, R1) * 1.01)
        X, Z = r[rows][:, None] * np.sin(a), -r[rows][:, None] * np.cos(a)
        far[rows] = above_lake(s(X, Z), X, Z)
        start = rmax
    c = (np.arange(N) - (N - 1) / 2) * STEP
    X, Z = np.meshgrid(c, c)
    near = above_lake(sampler(13, abs(c[0]) * 1.05)(X, Z), X, Z)
    fb, nb = pack(far), pack(near)
    open(f'{OUT}/{far_name}', 'wb').write(fb)
    open(f'{OUT}/{near_name}', 'wb').write(nb)
    print(far_name, 'far', len(fb), 'near', len(nb), 'bytes; highest', far.max() + LAKE)


def main():
    global ORIGIN
    os.makedirs(CACHE, exist_ok=True)
    os.makedirs(OUT, exist_ok=True)
    build('terrain-far.bin', 'terrain-near.bin')
    json.dump({'origin': {'lat': ORIGIN[0], 'lon': ORIGIN[1]}, 'lake': LAKE,
               'far': {'az': AZ, 'rings': RINGS, 'r0': R0, 'r1': R1},
               'near': {'n': N, 'step': STEP}}, open(f'{OUT}/terrain.json', 'w'))
    for name in ('langenargen', 'lindau', 'konstanz'):
        path = f'{OUT}/ports/{name}.json'
        if os.path.exists(path):
            port = json.load(open(path, encoding='utf-8'))
            ORIGIN = (port['lat'], port['lon'])
            build(f'ports/{name}-far.bin', f'ports/{name}-near.bin')


if __name__ == '__main__':
    main()
