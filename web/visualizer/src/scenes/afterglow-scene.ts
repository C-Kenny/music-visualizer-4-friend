import { app } from '../core/app';
import { Controller } from '../core/controller';
import { ControllerLayout } from '../core/controller-layout';
import { SceneParam } from '../core/scene-param';
import { CENTER, PGraphics, RGB, TWO_PI, abs, constrain, exp, lerp, max, min, round } from '../processing/index';
import { copyOf } from '../processing/java';
import { PerformanceShaderScene } from './performance-shader-scene';

// Four ranges remember the spectrum at different depths in time.
export class AfterglowScene extends PerformanceShaderScene {
  readonly ranges: Float32Array = new Float32Array(4 * 48);
  meteorAge = 0;
  transitAge = 0;
  transitWait = 0;
  flight = 0;
  solarAge = 0;
  lowFloor = 0;
  meteorSeed = 0;
  previousDirection = 0;
  fly = false;

  // The foreground clock keeps running when orbital drift is reversed.
  elapsed = 0;
  voyage = 0;
  cooldown = 0;
  triggerHold = 0;
  charge = 0;
  blast = 0;
  beaconAge = 0;
  steerX = 0;
  steerY = 0;
  aimX = 0;
  aimY = 0;
  nextVisit = 0;
  visitAge = 0;
  nextAwakening = 0;
  lastX = 0;
  lastY = 0;
  lastA = 0;
  musicLevel = 0;
  cueLength = 0;
  realm = 0;
  destination = 0;
  visitor = 0;
  visitCount = 0;
  taps = 0;
  visits = 0;
  charging = false;
  triggerLatch = false;
  bothHeld = false;
  firstEye = false;
  autoEye = false;

  // Local to this visit. Do not write rehearsal settings to featureflags.json.
  readonly cast: string[] = ['Shark', 'Manta', 'Saucer', 'Boat', 'Whale', 'Leviathan', 'Astronaut', 'Shuttle', 'Tentacles'];
  readonly rehearsalBadge: string[] = ['=== AFTERGLOW REHEARSAL ===', '', ''];
  interval = 0;
  selection = 0;
  previewIndex = 0;
  previewIn = 0;

  clearRehearsal(): void {
    for (let i = 5; i < this.knobs.length; i++) this.knobs[i].reset();
    this.interval = this.selection = 0;
    this.previewIndex = -1;
    this.previewIn = 0;
  }

  rehearseVisitors(dt: number): void {
    const seconds = round(this.knobs[5].value);
    const pick = round(this.knobs[6].value);
    if (seconds === 0) {
      if (this.interval !== 0) {
        this.visitAge = 100;
        this.nextVisit = 7;
        this.previewIndex = -1;
      }
      this.interval = 0;
      return;
    }
    if (this.interval !== seconds || this.selection !== pick) this.previewIn = 0;
    this.interval = seconds;
    this.selection = pick;
    if (this.voyage < 20) {
      this.previewIn = 0;
      return;
    }
    this.previewIn -= dt;
    if (this.previewIn <= 0) {
      this.previewIndex = this.selection === 0 ? (this.previewIndex + 1) % this.cast.length : this.selection - 1;
      this.visitorCue(this.previewIndex);
      // Centre the pass even at one-second intervals. Long intervals show
      // the entire approach and departure at natural speed.
      this.visitAge = max(0, 8.5 - this.interval * 0.5);
      this.previewIn = this.interval;
      this.rehearsalBadge[1] =
        (this.selection === 0 ? 'Cycle' : 'Repeat') +
        ' every ' +
        this.interval +
        's   ' +
        (this.previewIndex + 1) +
        ' ' +
        this.cast[this.previewIndex];
    }
  }

  hudBadgeLines(): string[] {
    if (this.interval === 0) return null;
    this.rehearsalBadge[2] = ', . select   ; finish   $ eye';
    return this.rehearsalBadge;
  }

  resetVoyage(): void {
    this.clearRehearsal();
    this.voyage = this.visitAge = this.beaconAge = 100;
    this.triggerHold = this.charge = this.blast = this.steerX = this.steerY = this.aimX = this.aimY = 0;
    this.charging = this.triggerLatch = this.bothHeld = this.firstEye = false;
    this.lastX = this.lastY = this.lastA = -5;
    this.taps = this.realm = this.destination = 0;
    this.cooldown = 45;
    this.nextVisit = 7;
    this.nextAwakening = 900;
    this.autoEye = false;
  }

  revealEye(): void {
    if (this.voyage < 20) return;
    this.voyage = this.beaconAge = 0;
    this.cooldown = 135;
    // One journey lasts 40 beats when a reliable musical tempo is available.
    this.cueLength = app.analyzer.bpm > 0 ? constrain(2400.0 / app.analyzer.bpm, 16, 26) : 20;
    if (this.interval > 0) this.cueLength = this.knobs[7].value;
    this.firstEye = true;
    this.destination = this.realm;
  }

  nextWorld(): void {
    if (this.voyage < 20) return;
    this.firstEye = false;
    this.destination = (this.realm + 1) % 7;
    this.cueLength = 2.6;
    this.voyage = 0;
  }

  visitorCue(kind: number): void {
    this.visitor = kind;
    this.visitAge = 0;
    this.nextVisit = 69 + 9 * (this.visitCount % 5);
  }

  tickVoyage(dt: number): void {
    this.elapsed += dt;
    if (!app.config.USING_CONTROLLER && (this.charging || this.bothHeld)) {
      this.charging = this.bothHeld = this.triggerLatch = false;
      this.triggerHold = this.charge = this.aimX = this.aimY = 0;
    }
    this.cooldown = max(0, this.cooldown - dt);
    if (this.bothHeld && !this.triggerLatch) {
      this.triggerHold += dt;
      if (this.triggerHold >= 0.75) {
        this.revealEye();
        this.triggerLatch = true;
      }
    }
    if (this.charging) this.charge = min(1, this.charge + dt * 0.65);
    if (this.pulseAge >= 2) this.blast = 0;
    if (this.voyage < 20) {
      this.voyage += (dt * 20) / this.cueLength;
      if (this.voyage >= 10) this.realm = this.destination;
      if (this.voyage >= 20) {
        this.aimX = this.aimY = 0;
        this.nextVisit = 4;
      }
    }
    if (!app.config.USING_CONTROLLER) this.aimX = this.aimY = 0;
    const follow = 1 - exp(-4 * dt);
    this.steerX = lerp(this.steerX, this.aimX, follow);
    this.steerY = lerp(this.steerY, this.aimY, follow);
    this.beaconAge = min(100, this.beaconAge + dt);
    if ((this.nextAwakening -= dt) <= 0) {
      this.beaconAge = 0;
      this.nextAwakening = 1180;
    }
    this.visitAge = min(100, this.visitAge + dt);
    this.rehearseVisitors(dt);
    if (this.interval === 0 && this.voyage >= 20 && (this.nextVisit -= dt) <= 0) {
      ++this.visitCount;
      // Odd visits are sharks. Longer sets get progressively rarer encounters.
      const kind =
        this.visitCount % 40 === 0
          ? 5
          : this.visitCount % 20 === 0
            ? 8
            : this.visitCount % 10 === 0
              ? 4
              : this.visitCount % 6 === 0
                ? 3
                : this.visitCount % 4 === 0
                  ? 2
                  : this.visitCount % 2 === 0
                    ? 1
                    : 0;
      this.visitorCue(kind);
    }
    this.program.set('journey', min(this.voyage, 20), this.realm, this.firstEye ? 1.0 : 0.0, this.elapsed);
    this.program.set('helm', this.steerX, this.steerY, this.charge, this.blast);
    this.program.set('encounter', this.visitor, this.visitAge, this.beaconAge, this.musicLevel);
  }

  constructor() {
    super(
      'afterglow',
      'Bass bends starlight, snares send meteors, drops launch a gravity wave.',
      [
        new SceneParam('tilt', 'Orbit tilt', -0.65, 0.65, 0.24),
        new SceneParam('altitude', 'Eclipse height', 0.22, 0.53, 0.395),
        new SceneParam('relief', 'Peak height', 0, 2, 1),
        new SceneParam('speed', 'Speed', 0, 3, 1),
        new SceneParam('lens', 'Zoom', 0.7, 1.45, 1),
        new SceneParam('rehearse', 'Rehearsal interval (s, 0 off)', 0, 30, 0),
        new SceneParam('visitor', 'Visitor (0 cycle, 1-9 repeat)', 0, 9, 0),
        new SceneParam('dive', 'Eye duration (s)', 6, 26, 12),
        new SceneParam('anchors', 'Fixed edge dots (0 off)', 0, 1, 0),
      ],
      'Gravity wave',
      'Edge-on rings',
      'Ice age',
    );
    // No wandering zoom or parameter drift. The shader adds musical
    // movement around the exact values chosen by the performer.
    for (const knob of this.knobs) knob.drifts = false;
  }

  onExit(): void {
    this.clearRehearsal();
    super.onExit();
  }

  onEnter(): void {
    super.onEnter();
    this.ranges.fill(0);
    this.meteorSeed = 0;
    this.lowFloor = this.flight = 0;
    this.idleMix = this.kickLight = this.snareLight = this.phrase = 0;
    this.beatAge = 2;
    this.lastStickTick = app.config.logicalFrameCount;
    this.previousDirection = app.analyzer.rotDir;
    this.resetSky();
    this.elapsed = this.musicLevel = 0;
    this.visitCount = 0;
    if (++this.visits % 100 === 0) this.visitorCue(6);
  }

  resetSky(): void {
    this.resetVoyage();
    this.fly = false;
    this.meteorAge = this.solarAge = this.transitAge = 30;
    this.transitWait = 94;
  }

  shower(): void {
    this.meteorAge = 0;
    this.meteorSeed = (this.meteorSeed + 1) % 97;
  }

  transit(): void {
    this.transitAge = 0;
    this.transitWait = 173;
    this.shower();
  }

  // Keep the camera independent of the automatic performance. The scene
  // reacts on the analysis clock even when frames are skipped.
  idleMix = 0;
  kickLight = 0;
  snareLight = 0;
  beatAge = 0;
  phrase = 0;
  lastStickTick = 0;

  onAudioTick(): void {
    const nowTick = app.config.logicalFrameCount;
    const free =
      app.paramAutoPilot != null &&
      app.paramAutoPilot.enabled &&
      nowTick - max(this.lastStickTick, app.paramAutoPilot.lastActivityFrame) >= 300 &&
      this.interval === 0 &&
      !this.fly &&
      this.voyage >= 20;
    this.idleMix = lerp(this.idleMix, free ? 1 : 0, free ? 0.014 : 0.085);
    this.beatAge = min(2, this.beatAge + 1.0 / 60);
    this.kickLight *= 0.87;
    this.snareLight *= 0.9;
    if ((app.analyzer.isBeat || app.analyzer.kick.hit) && this.beatAge > 0.22) {
      this.beatAge = 0;
      this.kickLight = 1;
    }
    if (app.analyzer.snare.hit) this.snareLight = 1;
    const tempo = app.analyzer.bpm > 0 ? constrain(app.analyzer.bpm, 70, 160) : 108;
    this.phrase += (TWO_PI * tempo) / (60 * 60 * 32.0);

    // Cascade at analysis rate so the distant ridges retain older notes.
    for (let i = this.ranges.length - 1; i >= 0; --i) {
      const target = i < 48 ? constrain(app.analyzer.spectrum[i], 0, 1) : this.ranges[i - 48];
      this.ranges[i] = lerp(this.ranges[i], target, i < 48 ? 0.15 : 0.035);
    }
    // Use the shared major-drop cue, with a bass-onset fallback for live input.
    const surge = app.analyzer.kick.hit && app.analyzer.bass > max(0.68, this.lowFloor + 0.32);
    if (this.previousDirection !== app.analyzer.rotDir || (surge && this.solarAge > 9)) this.solarAge = 0;
    this.musicLevel = lerp(this.musicLevel, constrain(app.analyzer.master, 0, 1), 0.035);
    if (
      this.idleMix > 0.8 &&
      this.interval === 0 &&
      this.autoEye &&
      this.cooldown <= 0 &&
      (this.previousDirection !== app.analyzer.rotDir || (surge && this.lowFloor < 0.32 && app.analyzer.bass > 0.85))
    )
      this.revealEye();
    this.previousDirection = app.analyzer.rotDir;
    this.lowFloor = lerp(this.lowFloor, app.analyzer.bass, 0.025);
    if (app.analyzer.snare.hit && this.meteorAge > 2.6) this.shower();
  }

  // Use the full scene buffer so adaptive shader resolution, orbit tilt
  // and camera controls cannot change the reference positions.
  drawScene(pg: PGraphics): void {
    super.drawScene(pg);
    const opacity = this.knobs[8].value;
    if (opacity <= 0) return;
    const unit = min(pg.width, pg.height);
    const diameter = max(5, unit * 0.009);
    pg.pushStyle();
    pg.colorMode(RGB, 255);
    pg.ellipseMode(CENTER);
    pg.strokeWeight(max(1, diameter * 0.23));
    pg.stroke(9, 16, 25, 230 * opacity);
    pg.fill(204, 222, 232, 255 * opacity);
    for (let i = 0; i < 5; i++) {
      const y = pg.height * (0.18 + 0.16 * i);
      const inset = unit * 0.037;
      pg.ellipse(inset, y, diameter, diameter);
      pg.ellipse(pg.width - inset, y, diameter, diameter);
    }
    pg.popStyle();
  }

  setSceneInputs(dt: number): void {
    this.tickVoyage(dt);
    const calm = app.config.calmFactor();
    this.program.set('music', this.kickLight * calm, this.snareLight * calm, this.beatAge, this.phrase);
    this.program.set('solo', this.idleMix * calm * constrain(this.musicLevel * 9, 0, 1));
    this.transitWait -= dt;
    if (this.transitWait <= 0) this.transit();
    this.transitAge = min(30, this.transitAge + dt);
    this.meteorAge = min(30, this.meteorAge + dt);
    this.solarAge = min(30, this.solarAge + dt);
    this.flight = lerp(this.flight, this.fly ? 1 : 0, 1 - exp(-1.3 * dt));
    this.program.set('ridge', this.ranges, 1);
    this.program.set('sky', this.meteorAge, this.meteorSeed, this.transitAge, this.flight);
    this.program.set('shockAge', this.solarAge);
  }

  applyController(c: Controller): void {
    // Held, stationary sticks still count as playing.
    if (
      abs(c.lx - app.width * 0.5) > app.width * 0.06 ||
      abs(c.ly - app.height * 0.5) > app.height * 0.06 ||
      abs(c.rx - app.width * 0.5) > app.width * 0.06 ||
      abs(c.ry - app.height * 0.5) > app.height * 0.06 ||
      c.lt > 0.15 ||
      c.rt > 0.15
    )
      this.lastStickTick = app.config.logicalFrameCount;
    this.bothHeld = c.lt > 0.7 && c.rt > 0.7;
    if (!this.bothHeld) {
      this.triggerHold = 0;
      this.triggerLatch = false;
    }
    if (this.charging && (!c.aButton || c.aJustReleased)) {
      this.blast = this.charge;
      this.charge = 0;
      this.pulseAge = 0;
      this.charging = false;
    }
    // A bare L3 release still belongs to the global auto-switcher.
    if (c.leftStickClickButton && !c.lbButton && (c.aJustPressed || c.bJustPressed || c.xJustPressed || c.yJustPressed)) {
      c.l3WasChorded = true;
      if (c.aJustPressed) this.shower();
      if (c.bJustPressed) this.transit();
      if (c.xJustPressed) this.fly = !this.fly;
      if (c.yJustPressed) this.handleKey('x');
      return;
    }
    if (c.aJustPressed) {
      this.charging = true;
      this.charge = 0;
      this.taps = this.elapsed - this.lastA < 0.42 ? this.taps + 1 : 1;
      this.lastA = this.elapsed;
      if (this.taps === 3) {
        this.visitorCue(5);
        this.taps = 0;
      }
    }
    if (this.bothHeld || this.voyage < 20) {
      this.aimX = constrain((c.rx + c.lx) / app.width - 1, -1, 1);
      this.aimY = constrain(1 - (c.ry + c.ly) / app.height, -1, 1);
      if (c.bJustPressed) this.reverse = !this.reverse;
      return;
    }
    if (!c.lbButton && c.xJustPressed) {
      if (this.elapsed - this.lastX < 0.38) this.beaconAge = 0;
      this.lastX = this.elapsed;
    }
    if (!c.lbButton && c.yJustPressed) {
      if (this.elapsed - this.lastY < 0.38) this.nextWorld();
      this.lastY = this.elapsed;
    }
    const before = this.pulseAge;
    super.applyController(c);
    if (c.aJustPressed) this.pulseAge = before; // discharge on release
  }

  claimsKey(k: string): boolean {
    return super.claimsKey(k) || (this.interval > 0 && (k === ',' || k === '.')) || '!@#a$%^&*();W'.indexOf(k) >= 0;
  }

  handleKey(k: string): void {
    super.handleKey(k);
    switch (k) {
      case 'W':
        this.knobs[8].set(this.knobs[8].value > 0 ? 0 : 1);
        break;
      case ';':
        this.knobs[5].set(round(this.knobs[5].value) === 0 ? 5 : 0);
        break;
      case ',':
      case '.':
        if (this.interval > 0) {
          const index = (max(0, this.previewIndex) + this.cast.length + (k === '.' ? 1 : -1)) % this.cast.length;
          this.knobs[6].set(index + 1);
          this.previewIn = 0;
        }
        break;
      case 'a':
        this.pulseAge = 0;
        break;
      case '!':
        this.shower();
        break;
      case '@':
        this.transit();
        break;
      case '#':
        this.fly = !this.fly;
        break;
      case '$':
        this.revealEye();
        break;
      case '%':
        if (this.voyage >= 20) this.nextWorld();
        break;
      case '^':
        this.beaconAge = 0;
        break;
      case '&':
        this.visitorCue(0);
        break;
      case '*':
        this.visitorCue(5);
        break;
      case '(':
        this.autoEye = !this.autoEye;
        break;
      case ')':
        this.visitorCue(7);
        break;
      case 'x':
        this.resetSky();
        break;
    }
  }

  getControllerLayout(): ControllerLayout[] {
    let guide = super.getControllerLayout();
    const n = guide.length;
    guide = copyOf(guide, n + 8);
    guide[n] = new ControllerLayout('L3+X / #', 'Side drift');
    guide[n + 1] = new ControllerLayout('L3+A / !', 'Meteor shower');
    guide[n + 2] = new ControllerLayout('L3+B / @', 'Moon transit');
    guide[n + 3] = new ControllerLayout('L3+Y / x', 'Reset');
    guide[n + 4] = new ControllerLayout('LT+RT / $', 'Reveal eye');
    guide[n + 5] = new ControllerLayout('A hold', 'Charge then release');
    guide[n + 6] = new ControllerLayout('XX / ^', 'Wake spires');
    guide[n + 7] = new ControllerLayout('YY / %', 'Next world');
    return guide;
  }

  getCodeLines(): string[] {
    let guide = super.getCodeLines();
    guide = copyOf(guide, guide.length + 2);
    guide[guide.length - 2] = '! Meteors   @ Moon transit   # Side drift   W Edge dots';
    guide[guide.length - 1] = '$ Eye   % World   ^ Spires   & Shark   ( Auto eye ' + (this.autoEye ? 'on' : 'off');
    return guide;
  }
}
