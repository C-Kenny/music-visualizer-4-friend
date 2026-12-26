import { app } from '../core/app';
import { Controller } from '../core/controller';
import { ControllerLayout } from '../core/controller-layout';
import { animationFrames, beatOnce, ease, millis, newTick, stepAt60 } from '../core/frame-clock';
import { IScene } from '../core/i-scene';
import { TriggerEngine } from '../core/trigger-engine';
import {
  CLOSE,
  CORNER,
  DISABLE_DEPTH_TEST,
  ENABLE_DEPTH_TEST,
  HSB,
  LINES,
  P2D,
  PGraphics,
  RADIUS,
  RGB,
  ROUND,
  TWO_PI,
  abs,
  atan2,
  constrain,
  cos,
  degrees,
  int,
  lerp,
  map,
  max,
  min,
  nf,
  radians,
  sin,
} from '../processing/index';
import { Plasma } from './plasma';
import { PolarPlasma } from './polar-plasma';
import { Tunnel } from './tunnel';

// Vector Halo emblem: the Original scene (scene 1) redrawn on the 70-unit
// trace from core/Emblem.pde, so it reads as the emblem (grey field, four
// white tips, red rotor) while keeping scene 1's motion and controls.
// Scene 1 itself is unchanged. Started by the Codex agent "emblem"
// (branch codex/emblem), moved into its own scene at the user's request.
export class HaloEmblemScene extends IScene {
  dashDistance = 0;
  s1Size = 0;
  s1OffsetX = 0;

  // Background effects now encapsulated within the scene
  tunnel!: Tunnel;
  plasma!: Plasma;
  polarPlasma!: PolarPlasma;

  // ── Audio triggers ────────────────────────────────────────────────────────
  // Bass sustain → accelerate tunnel zoom.  Beat onset → twist burst.
  bassTrigger = new TriggerEngine(0.7, 0.06, 0.03);
  twistValue = 0; // 0..1, fired on beat, decays at 0.10/frame
  tunnelTwistOff = 0; // passed to Tunnel.draw() (0..32)

  // Background cycling (D-pad L/R)
  backgroundMode = 4; // 0=None(Stacking), 1=Clear, 2=Tunnel, 3=Plasma, 4=Polar, 5=All

  // Square scratch buffer for Tunnel - Tunnel's lookup table is keyed to the
  // PGraphics it's handed, so a square buffer makes the radial pattern fit the
  // square pillarbox region instead of being compressed into a center slice.
  tunnelBuf!: PGraphics;

  // ── White points: inner tip position, in emblem units ────────────────────
  // The scene is drawn on the 70-unit trace of core/Emblem.pde. In the source
  // image (media/h3_emblem.jpg) each white point's inner tip sits 4.57 units
  // from the centre, so it shows as a small white triangle inside the red ring.
  // Scene 1 bounces its points between 10 % and 30 % of the screen away,
  // which hid the tips under the ring; here they rest at the source pose,
  // loud mids push them out a little and they settle back.
  readonly TIP_FROM_CORNER_AT_REST = 39.57; // 35 (centre) + 4.57
  readonly TIP_MAX_MUSIC_PUSH = 2.5; // units pushed out at full mids
  readonly TIP_SETTLE_RATE = 0.08; // share of the gap closed per 60 Hz frame
  readonly TIP_KEY_STEP = 1.0; // d / D key step
  readonly TIP_KEY_LIMIT = 10.0; // keys never move it further than this
  tipMusicPush = 0; // follows analyzer.mid
  tipKeyPush = 0; // set with d (in) and D (out)

  constructor() {
    super();
    this.tunnel = new Tunnel();
    this.plasma = new Plasma();
    this.polarPlasma = new PolarPlasma();
    this.dashDistance = 0;
    this.s1Size = min(app.width, app.height);
    this.s1OffsetX = (app.width - this.s1Size) / 2.0;

    // Initialize diamond variables formerly in Config.pde
    app.config.DIAMOND_RIGHT_EDGE_X = this.s1Size * (65.0 / 70);
    app.config.DIAMOND_LEFT_EDGE_X = this.s1Size * (50.8 / 70);
    app.config.DIAMOND_RIGHT_EDGE_Y = this.s1Size * (50.8 / 70);
    app.config.DIAMOND_LEFT_EDGE_Y = this.s1Size * (65.0 / 70);
  }

  applyController(c: Controller): void {
    // Map full stick range → configured parameter bounds so any screen resolution
    // gives the same feel. Old formula (ly - height/2) overflowed ±540 on 1080p,
    // making the fins fly off screen with any movement.
    app.config.BEZIER_Y_OFFSET = map(c.ly, 0, app.height, app.config.MIN_BEZIER_Y_OFFSET, app.config.MAX_BEZIER_Y_OFFSET);
    app.config.WAVE_MULTIPLIER = map(c.ry, 0, app.height, 10, 300);
    app.config.DIAMOND_WIDTH_OFFSET = map(c.rx, 0, app.width, -120, 120);
    app.config.DIAMOND_HEIGHT_OFFSET = map(c.ry, 0, app.height, -120, 120);

    // LT = zoom IN. Baseline -2 keeps tunnel drifting; pressing LT
    // adds *negative* increment so depth grows toward camera.
    app.config.TUNNEL_ZOOM_INCREMENT += int(-2 - c.lt * 8);

    if (c.aJustPressed) app.config.RAINBOW_FINS = !app.config.RAINBOW_FINS;
    if (c.bJustPressed) app.changeBlendMode();
    if (c.xJustPressed || c.leftStickClickJustPressed) app.config.BACKGROUND_ENABLED = !app.config.BACKGROUND_ENABLED;
    if (c.yJustPressed) app.config.finRotationClockWise = !app.config.finRotationClockWise;
    if (c.rightStickClickJustPressed) app.config.DRAW_INNER_DIAMONDS = !app.config.DRAW_INNER_DIAMONDS;

    if (c.dpadRightJustPressed) this.cycleBackgroundMode(1);
    if (c.dpadLeftJustPressed) this.cycleBackgroundMode(-1);
  }

  cycleBackgroundMode(dir: number): void {
    // Skip mode 0 (Stacking) in dpad cycle - landing on it disables bg overlay
    // entirely, which reads as a "flash off" mid-cycle. Reachable via keyboard.
    this.backgroundMode = ((this.backgroundMode - 1 + dir + 5) % 5) + 1;
    app.config.BACKGROUND_ENABLED = this.backgroundMode !== 0;
    app.config.DRAW_TUNNEL = this.backgroundMode === 2 || this.backgroundMode === 5;
    app.config.DRAW_PLASMA = this.backgroundMode === 3 || this.backgroundMode === 5;
    app.config.DRAW_POLAR_PLASMA = this.backgroundMode === 4 || this.backgroundMode === 5;
  }

  // Lower right point of the 70-unit Emblem.pde trace, mirrored by the caller.
  // pushOut moves only the inner tip along the diagonal, in emblem units.
  drawDiamond(pg: PGraphics, pushOut: number): void {
    const unit = this.s1Size / 70.0;
    const tip = (this.TIP_FROM_CORNER_AT_REST + pushOut) * unit;
    const dx = app.config.DIAMOND_WIDTH_OFFSET;
    const dy = app.config.DIAMOND_HEIGHT_OFFSET;
    pg.noStroke();
    pg.quad(
      tip,
      tip,
      app.config.DIAMOND_RIGHT_EDGE_X + dx,
      app.config.DIAMOND_RIGHT_EDGE_Y + dy,
      69.38 * unit,
      69.38 * unit,
      app.config.DIAMOND_LEFT_EDGE_X - dx,
      app.config.DIAMOND_LEFT_EDGE_Y - dy,
    );
  }

  drawInnerDiamonds(pg: PGraphics): void {
    pg.pushMatrix();
    pg.fill(0, 0, 0);
    pg.scale(0.5, 0.5);
    this.drawDiamond(pg, this.tipPush());
    pg.popMatrix();
    pg.pushMatrix();
    pg.fill(0, 0, 0);
    pg.scale(-0.5, 0.5);
    pg.translate(-this.s1Size, 0);
    this.drawDiamond(pg, this.tipPush());
    pg.popMatrix();
    pg.pushMatrix();
    pg.fill(0, 0, 0);
    pg.scale(-0.5, -0.5);
    pg.translate(-this.s1Size, -this.s1Size);
    this.drawDiamond(pg, this.tipPush());
    pg.popMatrix();
    pg.pushMatrix();
    pg.fill(0, 0, 0);
    pg.scale(0.5, -0.5);
    pg.translate(0, -this.s1Size);
    this.drawDiamond(pg, this.tipPush());
    pg.popMatrix();
  }

  drawDiamonds(pg: PGraphics): void {
    pg.pushMatrix();
    pg.fill(0xffdddbdc | 0);
    pg.scale(-1, 1);
    pg.translate(-this.s1Size, 0);
    this.drawDiamond(pg, this.tipPush());
    pg.popMatrix();
    pg.pushMatrix();
    pg.fill(0xffdddbdc | 0);
    pg.scale(1, 1);
    this.drawDiamond(pg, this.tipPush());
    pg.popMatrix();
    pg.pushMatrix();
    pg.fill(0xffdddbdc | 0);
    pg.scale(-1, -1);
    pg.translate(-this.s1Size, -this.s1Size);
    this.drawDiamond(pg, this.tipPush());
    pg.popMatrix();
    pg.pushMatrix();
    pg.fill(0xffdddbdc | 0);
    pg.scale(1, -1);
    pg.translate(0, -this.s1Size);
    this.drawDiamond(pg, this.tipPush());
    pg.popMatrix();
  }

  // Split the startup rotor at the valleys so each fin can change colour
  // and the animated count can vary continuously from its eight-blade pose.
  //
  // Curves are sampled here instead of quadraticVertex/bezierVertex: those
  // give every generated point the fill current at the call, so a curve
  // cannot change colour along its length. With one vertex() per sample the
  // rainbow can colour each point by its angle around the rotor, and the
  // two fins meeting at a valley share that colour, so the ring has no seams.
  readonly CURVE_SAMPLES = 10; // points per blade curve
  readonly RAINBOW_SATURATION = 220; // of 255
  readonly RAINBOW_DRIFT = 0.4; // hue degrees per 60 Hz frame
  rainbowNow = false;
  finTurn = 0; // rotation of the fin being drawn, in the rotor
  rainbowOffset = 0; // hue offset this frame, degrees

  drawBezierFins(pg: PGraphics, fins: number, clockwise: boolean): void {
    pg.pushStyle();
    pg.pushMatrix();
    pg.translate(this.s1Size / 2.0, this.s1Size / 2.0);
    pg.scale(this.s1Size / 70.0);
    pg.rotate(radians(animationFrames() - 1) / 2.0);
    const pitch = TWO_PI / fins;
    const lift = (app.config.BEZIER_Y_OFFSET + 50) * 0.06;
    this.rainbowNow = app.config.RAINBOW_FINS;
    this.rainbowOffset = animationFrames() * this.RAINBOW_DRIFT + app.config.GLOBAL_REDNESS * 60;
    if (this.rainbowNow) pg.colorMode(HSB, 360, 255, 255);
    if (app.config.APPEAR_HAND_DRAWN) {
      pg.noStroke();
      if (!this.rainbowNow) pg.fill(0xff9b3232 | 0);
    } else {
      pg.noFill();
      pg.strokeWeight(0.32);
      if (!this.rainbowNow) pg.stroke(0xff9b3232 | 0);
    }
    for (let i = 0; i < fins; i++) {
      // The last blade grows into the remaining arc. Drawing a full
      // blade there would leave a second tip over the first one.
      const fraction = min(1.0, fins - i);
      const halfPitch = (pitch * fraction) / 2;
      const valleyX = 20 * sin(halfPitch);
      const valleyY = -20 * cos(halfPitch);
      const rimX = 14.08 * sin(halfPitch);
      const rimY = -14.08 * cos(halfPitch);
      const stretch = valleyX / 7.654;
      const angle = i * pitch - ((1 - fraction) * pitch) / 2;
      this.finTurn = clockwise ? -angle : angle;
      pg.pushMatrix();
      pg.rotate(this.finTurn);
      pg.beginShape();
      this.rotorVertex(pg, -valleyX, valleyY);
      this.quadraticSamples(
        pg,
        -valleyX,
        valleyY,
        -6.12 * stretch,
        lerp(valleyY, -27.2 + lift, fraction),
        -11.46 * stretch,
        lerp(valleyY, -29.96 + lift, fraction),
      );
      this.cubicSamples(
        pg,
        -11.46 * stretch,
        lerp(valleyY, -29.96 + lift, fraction),
        -4.87 * stretch,
        lerp(valleyY, -29.72 + lift, fraction),
        3.43 * stretch,
        lerp(valleyY, -22.42 + lift, fraction),
        valleyX,
        valleyY,
      );
      this.rotorVertex(pg, rimX, rimY);
      // Tangents at the rim endpoints intersect on the vertical axis.
      this.quadraticSamples(pg, rimX, rimY, 0, -14.08 / cos(halfPitch), -rimX, rimY);
      pg.endShape(CLOSE);
      pg.popMatrix();
    }
    pg.popMatrix();
    pg.popStyle();
  }

  // One rotor point. In rainbow mode its hue follows its angle around the
  // rotor (fin turn + its own angle from straight up), so it never jumps.
  rotorVertex(pg: PGraphics, x: number, y: number): void {
    if (this.rainbowNow) {
      const aroundRotor = this.finTurn + atan2(x, -y);
      const hue = (((degrees(aroundRotor) + this.rainbowOffset) % 360) + 360) % 360;
      if (app.config.APPEAR_HAND_DRAWN) pg.fill(hue, this.RAINBOW_SATURATION, 255);
      else pg.stroke(hue, this.RAINBOW_SATURATION, 255);
    }
    pg.vertex(x, y);
  }

  // Points after the start of a quadratic curve (start is already placed).
  quadraticSamples(pg: PGraphics, x0: number, y0: number, cx: number, cy: number, x1: number, y1: number): void {
    for (let k = 1; k <= this.CURVE_SAMPLES; k++) {
      const t = k / this.CURVE_SAMPLES;
      const u = 1 - t;
      this.rotorVertex(pg, u * u * x0 + 2 * u * t * cx + t * t * x1, u * u * y0 + 2 * u * t * cy + t * t * y1);
    }
  }

  // Points after the start of a cubic curve (start is already placed).
  cubicSamples(pg: PGraphics, x0: number, y0: number, c1x: number, c1y: number, c2x: number, c2y: number, x1: number, y1: number): void {
    for (let k = 1; k <= this.CURVE_SAMPLES; k++) {
      const t = k / this.CURVE_SAMPLES;
      const u = 1 - t;
      const a = u * u * u;
      const b = 3 * u * u * t;
      const c = 3 * u * t * t;
      const d = t * t * t;
      this.rotorVertex(pg, a * x0 + b * c1x + c * c2x + d * x1, a * y0 + b * c1y + c * c2y + d * y1);
    }
  }

  applyBlendModeOnDrop(intensityOutOfTen: number): void {
    app.config.FIN_REDNESS_ANGRY = true;
    const randomNumber = app.random(1, 10);
    if (intensityOutOfTen > randomNumber) {
      app.changeBlendMode();
    }
  }

  tipPush(): number {
    return this.tipMusicPush + this.tipKeyPush;
  }

  moveTipsByKey(direction: number): void {
    this.tipKeyPush = constrain(this.tipKeyPush + direction * this.TIP_KEY_STEP, -this.TIP_FROM_CORNER_AT_REST + 35, this.TIP_KEY_LIMIT);
  }

  // Draws on every screen refresh except while the Plasma background is on:
  // Plasma advances its own clock by a fixed step per draw call (Plasma.pde),
  // so drawn at 144 fps it would flow 2.4 times too fast.
  rendersEveryFrame(): boolean {
    return true;
  }

  drawScene(pg: PGraphics): void {
    // Belt-and-suspenders: force CORNER modes in case a prior scene left
    // imageMode/rectMode in CENTER. resetMatrix is NOT safe here - it wipes
    // P3D's default camera and leaves scene blank.
    pg.imageMode(CORNER);
    pg.rectMode(CORNER);

    // Square-pillarbox tribute to the original 2D emblem. min() picks shortest
    // canvas axis; offsets center the square. Black bars fill any leftover.
    this.s1Size = min(pg.width, pg.height);
    this.s1OffsetX = (pg.width - this.s1Size) / 2.0;
    const s1OffsetY = (pg.height - this.s1Size) / 2.0;

    // Recompute diamond layout every frame from current s1Size. Frozen init
    // values (constructor-time) caused quad vertices to misalign whenever
    // the buffer differed from setup-time dimensions - diamonds rendered
    // as triangles because one corner shot off the square.
    app.config.DIAMOND_RIGHT_EDGE_X = this.s1Size * (65.0 / 70);
    app.config.DIAMOND_LEFT_EDGE_X = this.s1Size * (50.8 / 70);
    app.config.DIAMOND_RIGHT_EDGE_Y = this.s1Size * (50.8 / 70);
    app.config.DIAMOND_LEFT_EDGE_Y = this.s1Size * (65.0 / 70);

    // Elapsed-time easing, so the tips move the same at 60 and 144 Hz.
    this.tipMusicPush = lerp(this.tipMusicPush, app.analyzer.mid * this.TIP_MAX_MUSIC_PUSH, ease(this.TIP_SETTLE_RATE));

    pg.stroke(0);
    pg.noStroke();

    // Background fill only when not stacking. When BACKGROUND_ENABLED is false
    // the previous frame's pixels are kept inside the square (trails), while
    // the final pillarbox overlay still keeps the bars black each frame.
    if (app.config.BACKGROUND_ENABLED) {
      pg.background(0);
      pg.pushStyle();
      pg.noStroke();
      pg.fill(0xff636162 | 0);
      pg.rect(this.s1OffsetX, s1OffsetY, this.s1Size, this.s1Size);
      pg.popStyle();
    }

    // HandyRenderer usually needs to be explicitly told which buffer to draw to

    // Tunnel renders into a square scratch buffer, then we blit it into the
    // pillarbox region. Tunnel keys its radial lookup off the buffer it's
    // given - a square buffer gives a square radial pattern.
    if (app.config.DRAW_TUNNEL) {
      const sq = this.s1Size;
      if (this.tunnelBuf == null || this.tunnelBuf.width !== sq) {
        this.tunnelBuf = app.createGraphics(sq, sq, P2D);
        this.tunnelBuf.smooth(4);
      }
      this.tunnelBuf.beginDraw();
      this.tunnel.drawWithPgTunnelZoomIncrementTwistOffsetXOffsetSquareSize(
        this.tunnelBuf,
        app.config.TUNNEL_ZOOM_INCREMENT,
        this.tunnelTwistOff,
        0,
        sq,
      );
      this.tunnelBuf.endDraw();
      pg.image(this.tunnelBuf, this.s1OffsetX, s1OffsetY);
    }

    pg.pushMatrix();
    pg.translate(this.s1OffsetX, s1OffsetY);

    if (!app.config.EPILEPSY_MODE_ON) {
    }

    pg.stroke(216, 16, 246, 128);
    pg.strokeWeight(8);

    const msSinceProgStart = millis();
    if (msSinceProgStart > app.config.LAST_FIN_CHECK + 10000) {
      app.config.canChangeFinDirection = true;
      app.config.LAST_FIN_CHECK = msSinceProgStart;
    }

    if (msSinceProgStart > app.config.LAST_PLASMA_CHECK + 10000) {
      app.config.canChangePlasmaFlow = true;
      app.config.PLASMA_INCREMENTING = !app.config.PLASMA_INCREMENTING;
      app.config.LAST_PLASMA_CHECK = msSinceProgStart;
    }

    // Threshold reactions (blend changes, whole-step plasma seed and tunnel
    // zoom, random flips) run once per 60 Hz logic tick, as they were tuned.
    if (newTick()) this.splitFrequencyIntoLogBands();

    pg.strokeWeight(2);
    pg.stroke(255);

    if (beatOnce()) {
      app.config.TUNNEL_ZOOM_INCREMENT = (app.config.TUNNEL_ZOOM_INCREMENT + 3) % 10000;
    }

    pg.stroke(255);

    if (app.config.APPEAR_HAND_DRAWN) {
      pg.fill(0xffdddbdc | 0);
    } else {
      pg.fill(255);
      // NOTE: do NOT call pg.background() here - the tunnel/plasma was already
      // rendered above the translate. A second background clear would wipe it.
    }

    // Plasma fills full pg - clipped back to square by final pillarbox overlay.
    if (app.config.DRAW_PLASMA) {
      pg.pushMatrix();
      pg.translate(-this.s1OffsetX, -s1OffsetY);
      this.plasma.draw(pg, app.config.PLASMA_SEED);
      pg.popMatrix();
    }

    if (app.config.DRAW_POLAR_PLASMA) {
      pg.pushMatrix();
      pg.translate(-this.s1OffsetX, -s1OffsetY);
      this.polarPlasma.draw(pg);
      pg.popMatrix();
    }

    // Keep P3D line depth bias from lifting the waveform above the rotor.
    pg.hint(DISABLE_DEPTH_TEST);
    if (app.config.DRAW_WAVEFORM) {
      const r_line = (animationFrames() % 255) / 10.0;
      const g_line = (animationFrames() % 255) - 75;
      const b_line = animationFrames() % 255;
      const wBufSz = app.audio.bufferSize();
      pg.pushStyle();
      pg.strokeWeight(max(1, this.s1Size / 360.0));
      pg.strokeCap(ROUND);
      pg.stroke(r_line, g_line, b_line, 160);
      // Independent pairs preserve round caps and both audio reads per
      // segment. Submit one shape instead of one per sample pair.
      if (wBufSz > 1) pg.beginShape(LINES);
      for (let i = 0; i < wBufSz - 1; i++) {
        const x1 = map(i, 0, wBufSz, 0, this.s1Size);
        const x2 = map(i + 1, 0, wBufSz, 0, this.s1Size);
        pg.vertex(x1, this.s1Size / 2.0 + app.audio.rightSample(i) * app.config.WAVE_MULTIPLIER);
        pg.vertex(x2, this.s1Size / 2.0 + app.audio.rightSample(i + 1) * app.config.WAVE_MULTIPLIER);
      }
      if (wBufSz > 1) pg.endShape();
      pg.popStyle();
    }

    if (app.config.DRAW_DIAMONDS) {
      pg.pushMatrix();
      this.drawDiamonds(pg);
      if (app.config.DRAW_INNER_DIAMONDS) {
        pg.pushMatrix();
        this.drawInnerDiamonds(pg);
        pg.popMatrix();
        pg.pushMatrix();
        pg.translate(0, this.s1Size / 2.0);
        this.drawInnerDiamonds(pg);
        pg.popMatrix();
        pg.pushMatrix();
        pg.translate(this.s1Size / 2.0, 0);
        this.drawInnerDiamonds(pg);
        pg.popMatrix();
        pg.pushMatrix();
        pg.translate(this.s1Size / 2.0, this.s1Size / 2.0);
        this.drawInnerDiamonds(pg);
        pg.popMatrix();
      }
      pg.popMatrix();
    }

    if (app.config.FIN_REDNESS >= 255) {
      app.config.FIN_REDNESS_ANGRY = false;
    } else if (app.config.FIN_REDNESS <= 0) {
      app.config.FIN_REDNESS_ANGRY = true;
    }

    // FIN_REDNESS is a whole number, so it steps once per logic tick;
    // the fin count grows smoothly by elapsed time.
    if (app.config.ANIMATED) {
      if (app.config.FIN_REDNESS_ANGRY) {
        if (newTick()) app.config.FIN_REDNESS += 1;
        app.config.FINS += stepAt60(0.02);
      } else {
        if (newTick()) app.config.FIN_REDNESS -= 1;
        app.config.FINS -= stepAt60(0.02);
      }
    }

    if (app.config.DRAW_FINS) {
      this.drawBezierFins(pg, app.config.FINS, app.config.finRotationClockWise);
    }

    pg.hint(ENABLE_DEPTH_TEST);
    this.dashDistance = this.dashDistance + stepAt60(0.2 * app.config.DASH_LINE_SPEED);
    if (this.dashDistance >= 10000 || this.dashDistance <= -10000) {
      this.dashDistance = 0;
    }

    app.drawSongNameOnScreen(pg, app.config.SONG_NAME, this.s1Size / 2.0, this.s1Size - 5);

    if (app.config.SCREEN_RECORDING) {
      pg.save('/tmp/output/frames####.png');
    }

    if (app.audio.player != null && app.audio.player.length() > 0) {
      const posx = map(app.audio.player.position(), 0, app.audio.player.length(), 0, this.s1Size);
      pg.pushStyle();
      pg.stroke(252, 4, 243);
      pg.line(posx, this.s1Size, posx, this.s1Size * 0.975);
      pg.popStyle();
    }

    pg.popMatrix(); // end square canvas translate

    // Pillarbox: paint black over anything plasma/polar-plasma drew outside
    // the square. Keeps the original-emblem aspect on widescreen stages.
    // Depth test off: P3D draws strokes slightly toward the camera, so with
    // it on the fin outlines won the depth test and showed through the bars.
    pg.hint(DISABLE_DEPTH_TEST);
    pg.pushStyle();
    pg.noStroke();
    pg.rectMode(CORNER);
    pg.colorMode(RGB, 255);
    pg.fill(0);
    if (this.s1OffsetX > 0) {
      pg.rect(0, 0, this.s1OffsetX, pg.height);
      pg.rect(this.s1OffsetX + this.s1Size, 0, pg.width - this.s1OffsetX - this.s1Size, pg.height);
    }
    if (s1OffsetY > 0) {
      pg.rect(0, 0, pg.width, s1OffsetY);
      pg.rect(0, s1OffsetY + this.s1Size, pg.width, pg.height - s1OffsetY - this.s1Size);
    }
    pg.popStyle();
    pg.hint(ENABLE_DEPTH_TEST);

    // ── top-left HUD (outside the square translate so it sits at canvas coords) ──
    app.sceneHUD(pg, 'Halo Emblem', [
      'fins: ' + nf(app.config.FINS, 1, 1) + '  blend: ' + app.modeNames[app.config.CURRENT_BLEND_MODE_INDEX],
      'w waveform  x stacking  f fins  b blend  A rainbow  Y flip',
    ]);
  }

  changeDashedLineSpeed(amountToChange: number): void {
    if (app.config.DASH_LINE_SPEED > app.config.DASH_LINE_SPEED_LIMIT) {
      app.config.DASH_LINE_SPEED_INCREASING = false;
    } else if (app.config.DASH_LINE_SPEED < -app.config.DASH_LINE_SPEED_LIMIT) {
      app.config.DASH_LINE_SPEED_INCREASING = true;
    }

    app.config.DASH_LINE_SPEED = app.config.DASH_LINE_SPEED_INCREASING
      ? app.config.DASH_LINE_SPEED + amountToChange
      : app.config.DASH_LINE_SPEED - amountToChange;
  }

  splitFrequencyIntoLogBands(): void {
    // Phase 2: Use centralized analyzer instead of redundant FFT loops
    if (app.analyzer.bass > 0.9) {
      this.applyBlendModeOnDrop(3);
      this.changeDashedLineSpeed(0.2);
    }

    if (app.config.canChangeFinDirection && app.analyzer.high > 0.1) {
      app.changeFinRotation();
    }

    if (app.analyzer.master > 0.05) {
      this.changePlasmaFlow(1);
      this.changeDashedLineSpeed(0.1);
      if (app.random(1) < 0.05) app.config.PLASMA_INCREMENTING = !app.config.PLASMA_INCREMENTING;
    }

    // ── TriggerEngine: bass sustain → accelerate tunnel zoom ──────────────
    if (app.config.DRAW_TUNNEL) {
      this.bassTrigger.update(app.analyzer.bass);
      app.config.TUNNEL_ZOOM_INCREMENT += int(this.bassTrigger.getValue() * 6);
    }

    // Beat only accelerates zoom (see isBeat branch above). Twist disabled -
    // rotating the tunnel angle on every beat looked twitchy.
    this.tunnelTwistOff = 0;
  }

  changePlasmaFlow(amountToChange: number): void {
    if (app.random(0, 10) > 6) {
      if (app.config.canChangePlasmaFlow) {
        if (app.config.PLASMA_INCREMENTING) {
          app.config.PLASMA_SEED = (app.config.PLASMA_SEED + abs(amountToChange)) % (int(app.config.PLASMA_SIZE / 2) - 1);
        } else {
          app.config.PLASMA_SEED = (app.config.PLASMA_SEED - amountToChange) % (int(app.config.PLASMA_SIZE / 2) - 1);
        }
      }
    }
  }

  onEnter(): void {
    app.g.background(0xff636162 | 0);
  }

  onExit(): void {}

  // The HUD offers w for the waveform, but the sketch's global w jumps to
  // the Math Wave scene, which plays a loud test tone; z would also toggle
  // the drop choreographer. Claim both so they only do this scene's thing.
  claimsKey(k: string): boolean {
    return k === 'w' || k === 'W' || k === 'z';
  }

  handleKey(k: string): void {
    if (k === 'd') {
      this.moveTipsByKey(-1);
    } else if (k === 'D') {
      this.moveTipsByKey(1);
    } else if (k === 'r') {
      app.config.DIAMOND_RIGHT_EDGE_X += 20;
      app.config.DIAMOND_LEFT_EDGE_X -= 20;
    } else if (k === 'R') {
      app.config.DIAMOND_RIGHT_EDGE_X -= 20;
      app.config.DIAMOND_LEFT_EDGE_X += 20;
    } else if (k === 'f') {
      app.config.DRAW_FINS = !app.config.DRAW_FINS;
    } else if (k === 'F') {
      app.config.RAINBOW_FINS = !app.config.RAINBOW_FINS;
    } else if (k === 'w' || k === 'W') {
      app.config.DRAW_WAVEFORM = !app.config.DRAW_WAVEFORM;
    } else if (k === 'x' || k === 'X') {
      app.config.BACKGROUND_ENABLED = !app.config.BACKGROUND_ENABLED; // stacking / trails mode
    } else if (k === 'z' || k === 'Z') {
      app.config.DRAW_INNER_DIAMONDS = !app.config.DRAW_INNER_DIAMONDS;
    } else if (k === 'y' || k === 'Y') {
      app.config.finRotationClockWise = !app.config.finRotationClockWise;
    } else if (k === 'b' || k === 'B') {
      app.changeBlendMode();
    }
  }

  getCodeLines(): string[] {
    return [
      '=== Halo Emblem (vector) ===',
      '// Logic: logarithmic FFT bands -> diamond depth & fin rotation',
      'dist = sin(t) * amplitude',
      'rotation = config.logicalFrameCount * speed + bass_energy',
    ];
  }

  getControllerLayout(): ControllerLayout[] {
    return [
      new ControllerLayout('LStick ↕', 'Oscillation amplitude'),
      new ControllerLayout('RStick ↔', 'Scroll speed (vertical offset)'),
      new ControllerLayout('D-Pad ↔', 'Cycle Background FX'),
      new ControllerLayout('LB/RB', 'Rotate through scenes'),
    ];
  }
}
