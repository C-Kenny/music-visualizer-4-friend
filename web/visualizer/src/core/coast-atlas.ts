import { assets } from '../processing/assets';
import { app } from './app';
import {
  ARGB,
  JSONObject,
  PImage,
  PShader,
  abs,
  constrain,
  cos,
  loadImage,
  loadJSONObject,
  min,
  println,
  radians,
  round,
  sin,
  sqrt,
  str,
} from '../processing/index';
import { arraycopy } from '../processing/java';

/**
 * CoastAtlas - stores shorelines as data and prepares them for the globe shader.
 *
 * A coast is one small JSON file in data/coasts/. It holds:
 *   - an outline: lists of [longitude, latitude] points, one list per piece of land
 *   - where the coast sits on the globe, and how large it is drawn
 *   - colours, how much kelp / jellyfish / plankton, and short biology notes
 *
 * The shader cannot read polygons, so each outline is turned into a picture
 * once, when the scene is first entered: for every pixel of a small square
 * map around the coast, how far is the nearest shoreline, and is this pixel
 * land or sea? That is a "signed distance" picture: positive in the sea,
 * negative on land, zero on the shoreline. Both coasts sit side by side in one
 * image (the "atlas"), so the shader needs just one texture.
 *
 * A broken or missing file is skipped with a log line. The show must never
 * stop because of a data file: with no valid coasts the globe is plain ocean.
 */

// Size of one coast's square map, in pixels.
export const COAST_MAP_PIXELS = 1024;
// The shader has slots for this many coasts (add more by extending the shader).
export const COAST_SLOTS = 2;
// Distances beyond this many map units are stored as "far from shore".
// A map spans -1 to 1, so 0.5 is a quarter of its width.
export const COAST_MAX_DISTANCE = 0.5;

export class Coast {
  id = '';
  countryPixels!: Int32Array;
  reefScene!: string;
  diveX = 0; // offshore point in normalized country map coordinates
  diveY = 0;
  name = '';

  // Real-world centre of the outline, and half the width of the map in degrees.
  centreLat = 0;
  centreLon = 0;
  halfExtentDegrees = 8;

  // Where the coast sits on the globe (degrees) and how big it is drawn
  // (angular radius in radians; 0.8 is about 46 degrees of arc).
  globeLat = 0;
  globeLon = 0;
  patchRadians = 0.8;

  // Each piece of land is a list of {longitude, latitude} points.
  land: Float32Array[][] = [];

  // Colours as {red, green, blue}, each 0 to 1.
  shallow: Float32Array = Float32Array.of(0.2, 0.7, 0.7);
  mid: Float32Array = Float32Array.of(0.05, 0.4, 0.6);
  deep: Float32Array = Float32Array.of(0.01, 0.1, 0.25);
  landColour: Float32Array = Float32Array.of(0.2, 0.4, 0.2);
  peak: Float32Array = Float32Array.of(0.9, 0.9, 0.95);
  kelp: Float32Array = Float32Array.of(0.5, 0.4, 0.1);
  glow: Float32Array = Float32Array.of(0.5, 0.9, 1.0);

  // How much of each kind of life, 0 (none) to about 1 (plenty).
  kelpAmount = 0.6;
  jellyfishAmount = 0.4;
  planktonAmount = 0.5;

  notes: string[] = [];

  // Direction vectors on the globe, worked out from globeLat / globeLon:
  // the coast's centre, and the "east" and "north" directions at that spot.
  centreDir: Float32Array = new Float32Array(3);
  eastDir: Float32Array = new Float32Array(3);
  northDir: Float32Array = new Float32Array(3);

  computeDirections(): void {
    const lat = radians(this.globeLat);
    const lon = radians(this.globeLon);
    this.centreDir = Float32Array.of(cos(lat) * sin(lon), sin(lat), cos(lat) * cos(lon));
    this.eastDir = Float32Array.of(cos(lon), 0, -sin(lon));
    this.northDir = Float32Array.of(-sin(lat) * sin(lon), cos(lat), -sin(lat) * cos(lon));
  }
}

export class CoastAtlas {
  coasts: Coast[] = [];
  atlas!: PImage;
  built = false;

  // Read every .json file in the folder. Returns how many coasts loaded.
  loadFolder(folder: string): number {
    this.coasts.length = 0;
    const files = assets.list(folder + '/').filter((path) => path.endsWith('.json'));
    if (files.length > COAST_SLOTS)
      println('[CoastAtlas] only ' + COAST_SLOTS + ' coast slots, skipping ' + files.slice(COAST_SLOTS).join(', '));
    for (const file of files.slice(0, COAST_SLOTS)) {
      try {
        this.coasts.push(this.readCoast(loadJSONObject(file)));
      } catch (problem) {
        println('[CoastAtlas] skipped ' + file + ': ' + problem);
      }
    }
    return this.coasts.length;
  }

  readCoast(json: JSONObject): Coast {
    const c = new Coast();
    c.id = json.getString('id', 'coast');
    c.name = json.getString('name', c.id);

    const centre = json.getJSONObject('centre');
    c.centreLat = centre.getFloat('lat');
    c.centreLon = centre.getFloat('lon');
    c.halfExtentDegrees = json.getFloat('halfExtentDegrees', 8);

    const globe = json.getJSONObject('globe');
    // Optional country-scale map baked by scripts/bake_country_maps.py.
    // Decode on the sketch thread, never invoke Processing from the builder.
    if (globe.hasKey('countryMap')) {
      const country = loadImage('coasts/' + globe.getString('countryMap'));
      if (country != null && country.width === COAST_MAP_PIXELS && country.height === COAST_MAP_PIXELS) {
        country.loadPixels();
        c.countryPixels = country.pixels;
      }
    }
    c.reefScene = globe.getString('reef', '');
    c.diveX = globe.getFloat('diveX', 0);
    c.diveY = globe.getFloat('diveY', 0);
    c.globeLat = globe.getFloat('lat');
    c.globeLon = globe.getFloat('lon');
    c.patchRadians = globe.getFloat('patchRadians', 0.8);

    const pieces = json.getJSONArray('land');
    for (let i = 0; i < pieces.size(); i++) {
      const points = pieces.getJSONArray(i);
      if (points.size() < 3) continue; // not a shape
      const outline: Float32Array[] = Array.from({ length: points.size() }, () => new Float32Array(2));
      for (let p = 0; p < points.size(); p++) {
        const pair = points.getJSONArray(p);
        outline[p][0] = pair.getFloat(0);
        outline[p][1] = pair.getFloat(1);
      }
      c.land.push(outline);
    }
    if (c.land.length === 0) throw new Error('no land outlines');

    const palette = json.getJSONObject('palette');
    c.shallow = this.readColour(palette, 'shallow', c.shallow);
    c.mid = this.readColour(palette, 'mid', c.mid);
    c.deep = this.readColour(palette, 'deep', c.deep);
    c.landColour = this.readColour(palette, 'land', c.landColour);
    c.peak = this.readColour(palette, 'peak', c.peak);
    c.kelp = this.readColour(palette, 'kelp', c.kelp);
    c.glow = this.readColour(palette, 'glow', c.glow);

    const life = json.getJSONObject('life');
    if (life != null) {
      c.kelpAmount = life.getFloat('kelp', c.kelpAmount);
      c.jellyfishAmount = life.getFloat('jellyfish', c.jellyfishAmount);
      c.planktonAmount = life.getFloat('plankton', c.planktonAmount);
    }

    const notes = json.getJSONArray('notes');
    if (notes != null) for (let i = 0; i < notes.size(); i++) c.notes.push(notes.getString(i));

    c.computeDirections();
    return c;
  }

  readColour(palette: JSONObject, key: string, fallback: Float32Array): Float32Array {
    const rgb = palette == null ? null : palette.getJSONArray(key);
    if (rgb == null || rgb.size() < 3) return fallback;
    return Float32Array.of(rgb.getFloat(0), rgb.getFloat(1), rgb.getFloat(2));
  }

  // Turn every outline into its distance-to-shore map, side by side.
  // A coast with a baked country map is only copied in. One without costs a lot
  // of arithmetic (every map pixel against every shoreline segment), so bake it:
  // scripts/bake_country_maps.py.

  buildAtlas(): void {
    this.atlas = app.createImage(COAST_MAP_PIXELS * COAST_SLOTS, COAST_MAP_PIXELS, ARGB);
    this.atlas.loadPixels();
    // Start as "far out at sea" everywhere (the value 1.0 means max distance).
    this.atlas.pixels.fill(0xffffffff | 0);
    this.coasts.forEach((coast, slot) => this.paintCoastMap(coast, slot, this.atlas.pixels));
    this.atlas.updatePixels();
    this.built = true;
  }

  // Convert a coast's real longitude/latitude points into map units (-1 to 1),
  // flat-map style. Longitude degrees get narrower toward the poles, so they
  // are shrunk by the cosine of the centre latitude.
  toMapUnits(c: Coast, outline: Float32Array[]): Float32Array[] {
    const shrink = cos(radians(c.centreLat));
    const mapped: Float32Array[] = Array.from({ length: outline.length }, () => new Float32Array(2));
    for (let i = 0; i < outline.length; i++) {
      mapped[i][0] = ((outline[i][0] - c.centreLon) * shrink) / c.halfExtentDegrees;
      mapped[i][1] = (outline[i][1] - c.centreLat) / c.halfExtentDegrees;
    }
    return mapped;
  }

  paintCoastMap(c: Coast, slot: number, pixels: Int32Array): void {
    if (c.countryPixels != null) {
      for (let y = 0; y < COAST_MAP_PIXELS; y++) {
        arraycopy(c.countryPixels, y * COAST_MAP_PIXELS, pixels, (y * COAST_SLOTS + slot) * COAST_MAP_PIXELS, COAST_MAP_PIXELS);
      }
      return;
    }
    const outlines: Float32Array[][] = [];
    for (const piece of c.land) outlines.push(this.toMapUnits(c, piece));

    for (let row = 0; row < COAST_MAP_PIXELS; row++) {
      // Row 0 is the top of the image, which is north (map y = +1).
      const mapY = 1.0 - (2.0 * (row + 0.5)) / COAST_MAP_PIXELS;
      for (let col = 0; col < COAST_MAP_PIXELS; col++) {
        const mapX = -1.0 + (2.0 * (col + 0.5)) / COAST_MAP_PIXELS;
        const signedDistance = this.signedDistanceToCoast(outlines, mapX, mapY);
        // Stored on a square-root scale: 8 bits cannot hold the whole range
        // finely, and the shoreline (distance near zero) is where the eye is
        // most picky, so it gets the finest steps. The shader squares it back.
        const closeness = sqrt(min(abs(signedDistance), COAST_MAX_DISTANCE) / COAST_MAX_DISTANCE);
        const stored = 0.5 + 0.5 * (signedDistance < 0 ? -closeness : closeness);
        const level = round(stored * 255);
        pixels[row * COAST_MAP_PIXELS * COAST_SLOTS + slot * COAST_MAP_PIXELS + col] =
          0xff000000 | 0 | (level << 16) | (level << 8) | level;
      }
    }
  }

  // Distance from a point to the nearest shoreline: positive at sea, negative on land.
  signedDistanceToCoast(outlines: Float32Array[][], x: number, y: number): number {
    let nearestSquared = 1e9;
    let crossings = 0; // odd number of crossings = inside land
    for (const outline of outlines) {
      const n = outline.length;
      for (let i = 0; i < n; i++) {
        const ax = outline[i][0];
        const ay = outline[i][1];
        const bx = outline[(i + 1) % n][0];
        const by = outline[(i + 1) % n][1];
        const edgeX = bx - ax;
        const edgeY = by - ay;

        // Closest point on this edge to (x, y).
        let along = ((x - ax) * edgeX + (y - ay) * edgeY) / (edgeX * edgeX + edgeY * edgeY + 1e-12);
        along = constrain(along, 0, 1);
        const dx = x - (ax + along * edgeX);
        const dy = y - (ay + along * edgeY);
        nearestSquared = min(nearestSquared, dx * dx + dy * dy);

        // Does a ray going right from the point cross this edge?
        if (ay > y !== by > y) {
          const crossX = ax + ((y - ay) / (by - ay)) * edgeX;
          if (x < crossX) crossings++;
        }
      }
    }
    const distance = sqrt(nearestSquared);
    return crossings % 2 === 1 ? -distance : distance;
  }

  // Hand every coast's numbers to the shader (slot 0 and slot 1 names end in 0 / 1).
  applyTo(shader: PShader): void {
    if (this.atlas != null) {
      shader.set('u_atlas', this.atlas);
    }
    for (let slot = 0; slot < COAST_SLOTS; slot++) {
      // With fewer coasts than slots, the spare slot gets a zero-size map so it never shows.
      const c = slot < this.coasts.length ? this.coasts[slot] : null;
      const look = c != null ? c : this.coasts.length === 0 ? new Coast() : this.coasts[0];
      const s = str(slot);
      shader.set('u_centre' + s, look.centreDir[0], look.centreDir[1], look.centreDir[2]);
      shader.set('u_east' + s, look.eastDir[0], look.eastDir[1], look.eastDir[2]);
      shader.set('u_north' + s, look.northDir[0], look.northDir[1], look.northDir[2]);
      // Map units per unit of sideways distance on the globe: the map edge is
      // sin(patchRadians) away from the centre. Zero means "this slot is unused".
      shader.set('u_mapSize' + s, c != null ? sin(look.patchRadians) : 0.0);
      this.setColour(shader, 'u_cShallow' + s, look.shallow);
      this.setColour(shader, 'u_cMid' + s, look.mid);
      this.setColour(shader, 'u_cDeep' + s, look.deep);
      this.setColour(shader, 'u_cLand' + s, look.landColour);
      this.setColour(shader, 'u_cPeak' + s, look.peak);
      this.setColour(shader, 'u_cKelp' + s, look.kelp);
      this.setColour(shader, 'u_cGlow' + s, look.glow);
      shader.set('u_life' + s, look.kelpAmount, look.jellyfishAmount, look.planktonAmount);
    }
  }

  setColour(shader: PShader, name: string, rgb: Float32Array): void {
    shader.set(name, rgb[0], rgb[1], rgb[2]);
  }

  // The coast whose centre faces the camera when the globe is turned by 'spin'
  // radians about its axis (ignoring tilt). Used for focus and diving.
  facingCoast(spin: number): number {
    let best = -1;
    let bestFacing = -2;
    for (let i = 0; i < this.coasts.length; i++) {
      const facing = cos(radians(this.coasts[i].globeLon) + spin);
      if (facing > bestFacing) {
        bestFacing = facing;
        best = i;
      }
    }
    return best;
  }
}
