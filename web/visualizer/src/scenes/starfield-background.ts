import { app } from '../core/app';
import { ease, stepAt60 } from '../core/frame-clock';
import { IBackground } from '../core/i-background';
import { BLEND, PGraphics, int, lerp, map } from '../processing/index';

/**
 * StarfieldBackground - IBackground wrapping DeepSpaceScene's star warp effect.
 * Bass doubles speed, beat spikes it briefly. Very cheap (800 particles).
 */
export class StarfieldBackground extends IBackground {
  // speed is in pixels per 60 fps frame. The streak tail (pz) stays one
  // 60 fps frame behind, so streaks keep their length at any frame rate.

  stars: BgStar[] = new Array<BgStar>(800).fill(null);
  speedSmooth = 5;

  constructor() {
    super();
    for (let i = 0; i < this.stars.length; i++) this.stars[i] = new BgStar();
  }

  drawBackground(pg: PGraphics): void {
    pg.background(0);
    pg.pushMatrix();
    pg.translate(int(pg.width / 2), int(pg.height / 2));

    let targetSpeed = map(app.analyzer.master, 0, 1, 2, 30);
    // The onset stays true for its whole 60 Hz tick, so every frame of that
    // tick eases toward the boosted speed: the same total kick as at 60 fps.
    if (app.audio.beat.isOnset()) targetSpeed *= 2.5;
    this.speedSmooth = lerp(this.speedSmooth, targetSpeed, ease(0.12));

    for (const s of this.stars) {
      s.update(this.speedSmooth);
      s.show(pg);
    }

    pg.popMatrix();
    pg.blendMode(BLEND);
  }

  label(): string {
    return 'Starfield';
  }
}

export class BgStar {
  x = 0;
  y = 0;
  z = 0;
  pz = 0;
  constructor() {
    this.reset(true);
  }

  reset(randomZ: boolean): void {
    this.x = app.random(-app.width, app.width);
    this.y = app.random(-app.height, app.height);
    this.z = randomZ ? app.random(app.width) : app.width;
    this.pz = this.z;
  }
  update(speed: number): void {
    this.z -= stepAt60(speed);
    this.pz = this.z + speed;
    if (this.z < 1) {
      this.reset(false);
    }
  }

  show(pg: PGraphics): void {
    pg.noStroke();
    pg.fill(255);
    const sx = map(this.x / this.z, 0, 1, 0, int(pg.width / 2));
    const sy = map(this.y / this.z, 0, 1, 0, int(pg.height / 2));
    const r = map(this.z, 0, app.width, 6, 0);
    pg.ellipse(sx, sy, r, r);

    const px = map(this.x / this.pz, 0, 1, 0, int(pg.width / 2));
    const py = map(this.y / this.pz, 0, 1, 0, int(pg.height / 2));
    pg.stroke(255, 120);
    pg.strokeWeight(map(this.z, 0, app.width, 1.5, 0));
    pg.line(px, py, sx, sy);
  }
}
