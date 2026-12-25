import { app } from '../core/app';
import { Controller } from '../core/controller';
import { ControllerLayout } from '../core/controller-layout';
import { animationFrames, beatOnce, millis, newTick, stepAt60 } from '../core/frame-clock';
import { IScene } from '../core/i-scene';
import { TriggerEngine } from '../core/trigger-engine';
import {
  CORNER,
  DISABLE_DEPTH_TEST,
  ENABLE_DEPTH_TEST,
  HSB,
  LINES,
  P2D,
  PGraphics,
  PI,
  RADIUS,
  RGB,
  ROUND,
  SQUARE,
  abs,
  int,
  map,
  min,
  nf,
  radians,
} from '../processing/index';
import { Plasma } from './plasma';
import { PolarPlasma } from './polar-plasma';
import { Tunnel } from './tunnel';

export class OriginalScene extends IScene {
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

  constructor() {
    super();
    this.tunnel = new Tunnel();
    this.plasma = new Plasma();
    this.polarPlasma = new PolarPlasma();
    this.dashDistance = 0;
    this.s1Size = min(app.width, app.height);
    this.s1OffsetX = (app.width - this.s1Size) / 2.0;

    // Initialize diamond variables formerly in Config.pde
    app.config.DIAMOND_DISTANCE_FROM_CENTER = this.s1Size * 0.07;
    app.config.DIAMOND_RIGHT_EDGE_X = this.s1Size * 0.92;
    app.config.DIAMOND_LEFT_EDGE_X = this.s1Size * 0.74;
    app.config.DIAMOND_RIGHT_EDGE_Y = this.s1Size * 0.71;
    app.config.DIAMOND_LEFT_EDGE_Y = this.s1Size * 0.92;
    app.config.MAX_DIAMOND_DISTANCE = this.s1Size * 0.3;
    app.config.MIN_DIAMOND_DISTANCE = this.s1Size * 0.1;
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

  drawDiamond(pg: PGraphics, dashDistanceFromCenter: number): void {
    const innerXY = this.s1Size / 2.0 + app.config.DIAMOND_DISTANCE_FROM_CENTER;
    pg.strokeWeight(5);
    pg.strokeCap(SQUARE);
    pg.quad(
      innerXY,
      innerXY,
      app.config.DIAMOND_RIGHT_EDGE_X + app.config.DIAMOND_WIDTH_OFFSET,
      app.config.DIAMOND_RIGHT_EDGE_Y + app.config.DIAMOND_HEIGHT_OFFSET,
      this.s1Size,
      this.s1Size,
      app.config.DIAMOND_LEFT_EDGE_X - app.config.DIAMOND_WIDTH_OFFSET,
      app.config.DIAMOND_LEFT_EDGE_Y - app.config.DIAMOND_HEIGHT_OFFSET,
    );
  }

  drawInnerDiamonds(pg: PGraphics): void {
    pg.pushMatrix();
    pg.fill(0, 0, 0);
    pg.scale(0.5, 0.5);
    this.drawDiamond(pg, app.config.DIAMOND_DISTANCE_FROM_CENTER);
    pg.popMatrix();
    pg.pushMatrix();
    pg.fill(0, 0, 0);
    pg.scale(-0.5, 0.5);
    pg.translate(-this.s1Size, 0);
    this.drawDiamond(pg, app.config.DIAMOND_DISTANCE_FROM_CENTER);
    pg.popMatrix();
    pg.pushMatrix();
    pg.fill(0, 0, 0);
    pg.scale(-0.5, -0.5);
    pg.translate(-this.s1Size, -this.s1Size);
    this.drawDiamond(pg, app.config.DIAMOND_DISTANCE_FROM_CENTER);
    pg.popMatrix();
    pg.pushMatrix();
    pg.fill(0, 0, 0);
    pg.scale(0.5, -0.5);
    pg.translate(0, -this.s1Size);
    this.drawDiamond(pg, app.config.DIAMOND_DISTANCE_FROM_CENTER);
    pg.popMatrix();
  }

  drawDiamonds(pg: PGraphics): void {
    pg.pushMatrix();
    pg.fill(255, 76, 52);
    pg.scale(-1, 1);
    pg.translate(-this.s1Size, 0);
    this.drawDiamond(pg, app.config.DIAMOND_DISTANCE_FROM_CENTER);
    pg.popMatrix();
    pg.pushMatrix();
    pg.fill(255, 76, 52);
    pg.scale(1, 1);
    this.drawDiamond(pg, app.config.DIAMOND_DISTANCE_FROM_CENTER);
    pg.popMatrix();
    pg.pushMatrix();
    pg.fill(255, 76, 52);
    pg.scale(-1, -1);
    pg.translate(-this.s1Size, -this.s1Size);
    this.drawDiamond(pg, app.config.DIAMOND_DISTANCE_FROM_CENTER);
    pg.popMatrix();
    pg.pushMatrix();
    pg.fill(255, 76, 52);
    pg.scale(1, -1);
    pg.translate(0, -this.s1Size);
    this.drawDiamond(pg, app.config.DIAMOND_DISTANCE_FROM_CENTER);
    pg.popMatrix();
  }

  drawBezierFins(pg: PGraphics, redness: number, fins: number, finRotationClockWise: boolean): void {
    pg.strokeWeight(5);
    pg.bezierDetail(10); // default 20 - fins are small, halving detail cuts JOGL tessellation
    const xOffset = -20;
    const yOffset = app.config.BEZIER_Y_OFFSET;

    if (app.config.RAINBOW_FINS) pg.colorMode(HSB, 360, 255, 255);
    for (let i = 0; i < fins; i++) {
      if (app.config.RAINBOW_FINS) {
        const hue = ((i / fins) * 360 + animationFrames() * 0.4 + app.config.GLOBAL_REDNESS * 60) % 360;
        pg.stroke(hue, 220, 255);
        pg.fill(app.config.APPEAR_HAND_DRAWN ? app.g.color(hue, 200, 200, 100) : app.g.color(0, 0));
      } else {
        pg.stroke(7);
        if (app.config.APPEAR_HAND_DRAWN) pg.fill(247, 9, 143, 100);
        else pg.noFill();
      }

      pg.pushMatrix();
      let rotationAmount = 2 * (i / fins) * PI;
      if (finRotationClockWise === true) {
        rotationAmount = 0 - rotationAmount;
      }
      pg.translate(this.s1Size / 2.0, this.s1Size / 2.0);
      pg.scale(1.75 * app.uiScale());
      const random_noise_spin = app.noise(i * 0.3, animationFrames() * 0.01);
      pg.rotate(radians(animationFrames() + random_noise_spin) / 2.0);
      pg.rotate(rotationAmount);
      pg.bezier(-36 + xOffset, -126 + yOffset, -36 + xOffset, -126 + yOffset, 32 + xOffset, -118 + yOffset, 68 + xOffset, -52 + yOffset);
      pg.bezier(-36 + xOffset, -126 + yOffset, -36 + xOffset, -126 + yOffset, -10 + xOffset, -88 + yOffset, -22 + xOffset, -52 + yOffset);
      pg.bezier(-22 + xOffset, -52 + yOffset, -22 + xOffset, -52 + yOffset, 20 + xOffset, -74 + yOffset, 68 + xOffset, -52 + yOffset);
      pg.popMatrix();
    }
    if (app.config.RAINBOW_FINS) pg.colorMode(RGB, 255);
  }

  applyBlendModeOnDrop(intensityOutOfTen: number): void {
    app.config.FIN_REDNESS_ANGRY = true;
    const randomNumber = app.random(1, 10);
    if (intensityOutOfTen > randomNumber) {
      app.changeBlendMode();
    }
  }

  modifyDiamondCenterPoint(closerToCenter: boolean): void {
    if (closerToCenter) {
      app.config.DIAMOND_DISTANCE_FROM_CENTER = app.config.DIAMOND_DISTANCE_FROM_CENTER + app.width * 0.02;
    } else {
      app.config.DIAMOND_DISTANCE_FROM_CENTER = app.config.DIAMOND_DISTANCE_FROM_CENTER - app.width * 0.02;
    }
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
    app.config.DIAMOND_RIGHT_EDGE_X = this.s1Size * 0.92;
    app.config.DIAMOND_LEFT_EDGE_X = this.s1Size * 0.74;
    app.config.DIAMOND_RIGHT_EDGE_Y = this.s1Size * 0.71;
    app.config.DIAMOND_LEFT_EDGE_Y = this.s1Size * 0.92;
    app.config.MAX_DIAMOND_DISTANCE = this.s1Size * 0.3;
    app.config.MIN_DIAMOND_DISTANCE = this.s1Size * 0.1;

    pg.stroke(0);
    pg.noStroke();

    // Background fill only when not stacking. When BACKGROUND_ENABLED is false
    // the previous frame's pixels are kept inside the square (trails), while
    // the final pillarbox overlay still keeps the bars black each frame.
    if (app.config.BACKGROUND_ENABLED) {
      pg.background(0);
      pg.pushStyle();
      pg.noStroke();
      pg.fill(200);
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

    if (app.config.DIAMOND_DISTANCE_FROM_CENTER >= app.config.MAX_DIAMOND_DISTANCE) {
      app.config.INCREMENT_DIAMOND_DISTANCE = false;
    } else if (app.config.DIAMOND_DISTANCE_FROM_CENTER <= app.config.MIN_DIAMOND_DISTANCE) {
      app.config.INCREMENT_DIAMOND_DISTANCE = true;
    }

    if (app.config.APPEAR_HAND_DRAWN) {
      pg.fill(255, 76, 52);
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

    if (app.config.DRAW_WAVEFORM) {
      const r_line = (animationFrames() % 255) / 10.0;
      const g_line = (animationFrames() % 255) - 75;
      const b_line = animationFrames() % 255;
      const wBufSz = app.audio.bufferSize();
      pg.pushStyle();
      pg.strokeWeight(4);
      pg.strokeCap(ROUND);
      pg.stroke(r_line, g_line, b_line);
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
      this.drawBezierFins(pg, app.config.FIN_REDNESS, app.config.FINS, app.config.finRotationClockWise);
    }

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
    app.sceneHUD(pg, 'Mandala', [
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

    if (app.analyzer.mid > 0.8) {
      this.modifyDiamondCenterPoint(app.config.INCREMENT_DIAMOND_DISTANCE);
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
    app.g.background(200);
  }

  onExit(): void {}

  handleKey(k: string): void {
    if (k === 'd') {
      this.modifyDiamondCenterPoint(false);
    } else if (k === 'D') {
      this.modifyDiamondCenterPoint(true);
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
      '=== Original Scene (Mandala) ===',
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
