"""Bake the globe's two country silhouettes offline with Pillow, numpy and scipy.

Pass ne_50m_admin_0_countries.geojson from Natural Earth (public domain):
https://github.com/nvkelso/natural-earth-vector/tree/master/geojson
The original regional JSON files still supply the marine notes and palettes.
"""
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from scipy.ndimage import distance_transform_edt

DEST = Path(__file__).resolve().parents[1] / "Music_Visualizer_CK/data/coasts"
SIZE = 1024
# Centre Canada on a polar arc. Keep the two main NZ islands and Stewart Island
# large by excluding distant offshore groups from the framing calculation.
COUNTRIES = {"Canada": ("canada_pacific", -96, 62), "New Zealand": ("new_zealand", 173, -41)}


def bake(name, polygons):
    key, lon, lat = COUNTRIES[name]
    rings = []
    for polygon in polygons:
        coords = np.array(polygon[0])
        if name == "New Zealand" and not (165 < coords[0, 0] < 180 and -48 < coords[0, 1] < -33):
            continue
        delta, phi = np.radians(coords - [lon, 0]).T
        centre = np.radians(lat)
        x = np.cos(phi) * np.sin(delta)
        y = np.sin(centre) * np.cos(phi) * np.cos(delta) - np.cos(centre) * np.sin(phi)
        rings.append(np.column_stack((x, y)))
    points = np.concatenate(rings)
    middle = (points.max(axis=0) + points.min(axis=0)) / 2
    scale = SIZE * .45 / np.linalg.norm(points - middle, axis=1).max()
    mask = Image.new("1", (SIZE, SIZE))
    draw = ImageDraw.Draw(mask)
    for ring in rings:
        draw.polygon([tuple(p) for p in (ring - middle) * scale + SIZE / 2], fill=1)
    land = np.asarray(mask, dtype=bool)
    # Match CoastAtlas' square-root distance encoding. The shore lies halfway
    # between adjacent land and sea texels.
    d = distance_transform_edt(~land) - distance_transform_edt(land)
    value = np.sqrt(np.minimum(1, (abs(d) - .5) * 4 / SIZE))
    pixels = np.rint(127.5 * (1 + np.sign(d) * value)).astype("uint8")
    Image.fromarray(pixels).convert("RGB").save(DEST / (key + ".png"))


if __name__ == "__main__":
    features = json.loads(Path(sys.argv[1]).read_text())["features"]
    for country in COUNTRIES:
        feature = next(f for f in features if f["properties"]["ADMIN"] == country)
        bake(country, feature["geometry"]["coordinates"])
