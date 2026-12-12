#!/usr/bin/env python3
"""
make_coast.py - build or refresh a coast data file from real coastline data.

Downloads Natural Earth 10m land (public domain) once, caches it, cuts out a
square of the world around a chosen centre, simplifies it, and writes
Music_Visualizer_CK/data/coasts/<id>.json for the Coast Globe scene.

If the file already exists, only the outline is replaced: your palette, life
amounts and biology notes are kept. A new file gets starter colours and empty
notes to fill in by hand.

Example (a new tour stop):
  python3 scripts/make_coast.py --id japan_honshu --name "Japan - Honshu" \
      --lat 36 --lon 138 --half 9 --globe-lat 20 --globe-lon 90

--half is half the map height in degrees of latitude (9 = an 18 degree square).
--globe-lat/--globe-lon is where the coast sits on the spinning globe; pick
spots far from the other coasts so they do not overlap.
--tolerance is how coarse the simplification is, in degrees (default 0.02).
"""
import argparse, json, math, os, sys, urllib.request

URL = ("https://raw.githubusercontent.com/nvkelso/natural-earth-vector/"
       "master/geojson/ne_10m_land.geojson")
HERE = os.path.dirname(os.path.abspath(__file__))
CACHE = os.path.join(HERE, ".cache", "ne_10m_land.geojson")
CUT_MARGIN = 1.4          # how much bigger than the visible map the cut square is
OUT_DIR = os.path.join(HERE, "..", "Music_Visualizer_CK", "data", "coasts")

STARTER = {
    "palette": {"shallow": [0.2, 0.7, 0.75], "mid": [0.05, 0.4, 0.6],
                "deep": [0.01, 0.1, 0.25], "land": [0.2, 0.4, 0.22],
                "peak": [0.92, 0.94, 0.98], "kelp": [0.5, 0.4, 0.1],
                "glow": [0.6, 0.9, 1.0]},
    "life": {"kelp": 0.5, "jellyfish": 0.4, "plankton": 0.5},
    "notes": [],
}

def load_land():
    if not os.path.exists(CACHE):
        os.makedirs(os.path.dirname(CACHE), exist_ok=True)
        print("downloading Natural Earth land (one time, ~10 MB)...")
        urllib.request.urlretrieve(URL, CACHE)
    rings = []
    for f in json.load(open(CACHE))["features"]:
        g = f["geometry"]
        polys = g["coordinates"] if g["type"] == "MultiPolygon" else [g["coordinates"]]
        for poly in polys:
            rings.append(poly[0])           # outer ring; lakes are ignored
    return rings

def clip(poly, xmin, xmax, ymin, ymax):
    """Sutherland-Hodgman: cut a polygon to a rectangle."""
    def run(pts, inside, cross):
        out = []
        for i in range(len(pts)):
            a, b = pts[i - 1], pts[i]
            if inside(b):
                if not inside(a): out.append(cross(a, b))
                out.append(b)
            elif inside(a):
                out.append(cross(a, b))
        return out
    def at_x(x): return lambda a, b: (x, a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0]))
    def at_y(y): return lambda a, b: (a[0] + (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]), y)
    pts = [tuple(p) for p in poly]
    for inside, cross in ((lambda p: p[0] >= xmin, at_x(xmin)), (lambda p: p[0] <= xmax, at_x(xmax)),
                          (lambda p: p[1] >= ymin, at_y(ymin)), (lambda p: p[1] <= ymax, at_y(ymax))):
        if not pts: return []
        pts = run(pts, inside, cross)
    return pts

def douglas_peucker(pts, tol):
    if len(pts) < 3: return pts
    a, b = pts[0], pts[-1]
    dx, dy = b[0] - a[0], b[1] - a[1]
    length = math.hypot(dx, dy) or 1e-12
    far, index = 0, 0
    for i in range(1, len(pts) - 1):
        d = abs(dy * pts[i][0] - dx * pts[i][1] + b[0] * a[1] - b[1] * a[0]) / length
        if d > far: far, index = d, i
    if far > tol:
        return douglas_peucker(pts[:index + 1], tol)[:-1] + douglas_peucker(pts[index:], tol)
    return [a, b]

def simplify_ring(ring, tol):
    if ring[0] == ring[-1]: ring = ring[:-1]
    half = len(ring) // 2
    return (douglas_peucker(ring[:half + 1], tol)[:-1]
            + douglas_peucker(ring[half:] + [ring[0]], tol)[:-1])

def ring_area(p):
    return abs(sum(p[i][0] * p[i - 1][1] - p[i - 1][0] * p[i][1] for i in range(len(p)))) / 2

def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawTextHelpFormatter)
    ap.add_argument("--id", required=True)
    ap.add_argument("--name")
    ap.add_argument("--lat", type=float, required=True)
    ap.add_argument("--lon", type=float, required=True)
    ap.add_argument("--half", type=float, default=9.0)
    ap.add_argument("--globe-lat", type=float)
    ap.add_argument("--globe-lon", type=float)
    ap.add_argument("--tolerance", type=float, default=0.02)
    ap.add_argument("--min-area", type=float, default=0.02, help="drop islands smaller than this (square degrees)")
    a = ap.parse_args()

    # Cut a larger square than the map shows. Cutting makes an artificial
    # "shoreline" along the square's edge; this keeps it out of view.
    cut_half = a.half * CUT_MARGIN
    lon_half = cut_half / math.cos(math.radians(a.lat))
    box = (a.lon - lon_half, a.lon + lon_half, a.lat - cut_half, a.lat + cut_half)
    pieces = []
    for ring in load_land():
        xs = [p[0] for p in ring]; ys = [p[1] for p in ring]
        if max(xs) < box[0] or min(xs) > box[1] or max(ys) < box[2] or min(ys) > box[3]:
            continue
        cut = clip(ring, *box)
        if len(cut) < 3: continue
        simple = simplify_ring(cut, a.tolerance)
        if len(simple) < 3 or ring_area(simple) < a.min_area: continue
        pieces.append([[round(x, 3), round(y, 3)] for x, y in simple])
    if not pieces:
        sys.exit("no land inside that square - check --lat/--lon (west and south are negative)")

    path = os.path.join(OUT_DIR, a.id + ".json")
    data = json.load(open(path)) if os.path.exists(path) else json.loads(json.dumps(STARTER))
    data["id"] = a.id
    data["name"] = a.name or data.get("name", a.id)
    data["comment"] = "Outline from Natural Earth 10m land (public domain), made by scripts/make_coast.py."
    data["centre"] = {"lat": a.lat, "lon": a.lon}
    data["halfExtentDegrees"] = a.half
    globe = data.get("globe", {"lat": 0.0, "lon": 0.0, "patchRadians": 0.8})
    if a.globe_lat is not None: globe["lat"] = a.globe_lat
    if a.globe_lon is not None: globe["lon"] = a.globe_lon
    data["globe"] = globe
    data["land"] = pieces
    os.makedirs(OUT_DIR, exist_ok=True)
    json.dump(data, open(path, "w"), separators=(",", ":"))
    print("wrote %s: %d pieces, %d points" % (os.path.normpath(path), len(pieces), sum(map(len, pieces))))

main()
