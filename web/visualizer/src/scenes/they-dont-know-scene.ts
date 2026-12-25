import { app } from '../core/app';
import { Controller } from '../core/controller';
import { ControllerLayout } from '../core/controller-layout';
import { beatOnce, ease, frameClock } from '../core/frame-clock';
import { IScene } from '../core/i-scene';
import { handleParamKey, routeParamsToSticks } from '../core/param-router';
import { SceneParam } from '../core/scene-param';
import {
  BLEND,
  CENTER,
  CORNER,
  ENABLE_DEPTH_TEST,
  JSONObject,
  PGraphics,
  PI,
  PShader,
  PShape,
  TWO_PI,
  constrain,
  exp,
  fileExists,
  floor,
  int,
  lerp,
  loadJSONObject,
  loadShader,
  max,
  min,
  nf,
  pow,
  println,
  sin,
} from '../processing/index';
import { TDKFigure, TDKMeshBuilder } from './tdk-rig';

/**
 * TheyDontKnowScene - the party diorama, rebuilt from Blender meshes.
 *
 * A lonely guest in a party hat stands apart from the crowd with a red cup.
 * Around him: nine dancers, string lights, a snack table, a plant, a stack of
 * speakers with neon rings and a disco ball. The camera is the view from the
 * doorway; a thought bubble carries his dry one-line observations.
 *
 * Assets (made by tools/they_dont_know.py, see documentation/blender_pipeline.md):
 *   data/theydontknow/theydontknow.json    manifest: pivots, figure layout, budget
 *   data/theydontknow/meshes/*.obj         Y-up triangles, metres, baked light in
 *                                          "v x y z r g b" vertex colours, no UVs
 *   data/theydontknow/shaders/party.*      neon rim, self-lit bulbs, haze
 * TDKRig.pde reads the OBJ text itself because Processing's loadShape() drops
 * vertex colours. Everything is loaded once in warmUp(); per frame the CPU
 * only pushes matrix transforms and a few shader uniforms.
 *
 * All motion is a function of elapsed time (scene time, ease(), beatOnce()),
 * so the picture is the same at 60 and 144 Hz. Drawn cost: about 44,000
 * triangles in about 31 draw calls, inside the laptop budget.
 */
export class TheyDontKnowScene extends IScene {
  readonly TDK_MESH_FOLDER = 'theydontknow/meshes/';
  readonly TDK_SHADER_FOLDER = 'theydontknow/shaders/';
  readonly TDK_MANIFEST = 'theydontknow/theydontknow.json';
  readonly TDK_WORLD_PARTS: string[] = ['floor', 'room', 'lights', 'speaker', 'speaker_led', 'plant', 'table'];
  readonly TDK_VARIANTS: string[] = ['a', 'b', 'c'];

  // Fresh, short, character-driven lines. No song lyrics, no in-jokes about
  // the code, no personal details. The joke stays "they don't know ...".
  readonly QUOTES: string[] = [
    "they don't know I came for the cheese",
    "they don't know I'm leaving at nine",
    "they don't know the dip is my masterpiece",
    "they don't know I rehearsed this nod",
    "they don't know I'm the designated driver",
    "they don't know the plant is my plus one",
    "they don't know I only came for the dog",
    "they don't know I have already peaked",
    "they don't know the playlist is on shuffle",
    "they don't know I'm standing in the good spot",
    "they don't know I taught them that move",
    "they don't know I can hear the fridge hum",
    "they don't know I already said goodbye",
    "they don't know this hat was a compromise",
  ];

  // Camera: the generator's preview view (doorway, slightly above the crowd).
  readonly CAMERA_EYE_X = 0.55;
  readonly CAMERA_EYE_Y = 2.1;
  readonly CAMERA_EYE_Z = 6.9;
  readonly CAMERA_AIM_X = 0.25;
  readonly CAMERA_AIM_Y = 1.35;
  readonly CAMERA_AIM_Z = -0.8;
  readonly FIELD_OF_VIEW = PI / 4.4;
  readonly NEAR_CLIP = 0.05;
  readonly FAR_CLIP = 60;
  readonly CAMERA_SWAY_SECONDS = 29;
  readonly CAMERA_HEIGHT_SECONDS = 37;
  readonly CAMERA_DISTANCE_SECONDS = 43;
  readonly CAMERA_SWAY = 0.16;
  readonly CAMERA_HEIGHT_SWAY = 0.09;
  readonly CAMERA_DISTANCE_SWAY = 0.22;

  // Dance: seconds per cycle, kept slow enough to read at 144 Hz.
  readonly BOUNCE_SECONDS = 0.85;
  readonly ARM_SECONDS = 1.7;
  readonly SHIMMY_SECONDS = 3.1;
  readonly BOUNCE_HEIGHT = 0.17;
  readonly ARM_SWING = 0.3;
  readonly BODY_LEAN = 0.05;
  readonly LONELY_SWAY_SECONDS = 6.5;
  readonly LONELY_SIP_SECONDS = 11.0;
  readonly DISCO_SPIN_SECONDS = 14;
  readonly FLASH_FADE_PER_SECOND = 4.2;
  readonly QUOTE_APPEAR_SECONDS = 0.45;

  // Live knobs (ParamRouter spine - sticks, keyboard, web, idle autopilot).
  readonly pHype = new SceneParam('hype', 'Crowd Hype', 0, 2.5, 1);
  readonly pGlow = new SceneParam('glow', 'Neon Glow', 0, 2, 0.8);
  readonly pHaze = new SceneParam('haze', 'Room Haze', 0, 1.5, 0.65);
  readonly pThink = new SceneParam('think', 'Thought Cycle (s)', 2, 10, 6.5);
  readonly params: SceneParam[] = [this.pHype, this.pGlow, this.pHaze, this.pThink];

  partyShader!: PShader;
  staticMesh!: PShape;
  lonelyBody!: PShape;
  lonelyArm!: PShape;
  discoBall!: PShape;
  readonly dancerBody: PShape[] = new Array<PShape>(3).fill(null);
  readonly dancerArm: PShape[] = new Array<PShape>(3).fill(null);
  readonly shoulderX: Float32Array = new Float32Array(3);
  readonly shoulderY: Float32Array = new Float32Array(3);
  readonly shoulderZ: Float32Array = new Float32Array(3);
  lonely!: TDKFigure;
  crowd!: TDKFigure[];
  lonelyShoulderX = 0;
  lonelyShoulderY = 0;
  lonelyShoulderZ = 0;
  ballX = 0;
  ballY = 0;
  ballZ = 0;
  manifest!: JSONObject;
  drawnTriangles = 0;
  meshesFromBlender = false;

  time = 0;

  bass = 0;

  mid = 0;

  high = 0;

  warmth = 0;

  beatFlash = 0;

  quoteTimer = 0;
  quoteIndex = 0;
  readonly neon: Float32Array = new Float32Array(3);

  rendersEveryFrame(): boolean {
    return true;
  }
  needsWarmUp(): boolean {
    return true;
  }
  getParams(): SceneParam[] {
    return this.params;
  }

  warmUp(pg: PGraphics): void {
    this.onEnter();
    pg.beginDraw();
    try {
      this.drawScene(pg);
    } finally {
      pg.endDraw();
    }
  }

  onEnter(): void {
    if (this.partyShader == null) {
      this.partyShader = loadShader(this.TDK_SHADER_FOLDER + 'party.frag', this.TDK_SHADER_FOLDER + 'party.vert');
    }
    this.time = 0;
    this.bass = this.mid = this.high = this.warmth = this.beatFlash = this.quoteTimer = 0;
    this.quoteIndex = int(app.random(this.QUOTES.length));
  }
  onExit(): void {}
  handleKey(k: string): void {
    handleParamKey(k);
  }
  applyController(c: Controller): void {
    routeParamsToSticks(c, this.params);
  }

  // ── Loading the diorama (once, behind the startup screen) ─────────────────

  buildDiorama(pg: PGraphics): void {
    this.readLayout();

    const world = new TDKMeshBuilder();
    let foundAll = true;
    for (let i = 0; i < this.TDK_WORLD_PARTS.length; i++) {
      const name = this.TDK_WORLD_PARTS[i];
      world.use(this.kindOf(name), i * 0.31);
      if (!world.appendObj(this.TDK_MESH_FOLDER + name + '.obj')) foundAll = false;
    }
    this.staticMesh = world.build(pg);

    this.lonelyBody = this.loadPart(pg, 'lonely_body', 0.11);
    this.lonelyArm = this.loadPart(pg, 'lonely_arm', 0.53);
    for (let i = 0; i < this.TDK_VARIANTS.length; i++) {
      this.dancerBody[i] = this.loadPart(pg, 'dancer_' + this.TDK_VARIANTS[i] + '_body', 0.7 + i * 0.19);
      this.dancerArm[i] = this.loadPart(pg, 'dancer_' + this.TDK_VARIANTS[i] + '_arm', 1.3 + i * 0.19);
    }
    this.discoBall = this.loadPart(pg, 'disco_ball', 2.4);
    this.meshesFromBlender = foundAll && this.lonelyBody != null && this.discoBall != null;

    this.drawnTriangles =
      this.manifest != null && this.manifest.hasKey('drawn_triangles') ? this.manifest.getInt('drawn_triangles') : 44346;
    println(
      '[TheyDontKnow] ' +
        (this.meshesFromBlender ? 'Blender meshes' : 'some meshes missing') +
        ', ' +
        this.drawnTriangles +
        ' triangles per frame, ' +
        this.drawCallCount() +
        ' draw calls',
    );
  }

  // Static world mesh, the lonely body and arm, three PShapes per dancer, and
  // the disco ball.
  drawCallCount(): number {
    return 4 + (this.crowd == null ? 0 : this.crowd.length * 3);
  }

  loadPart(pg: PGraphics, name: string, seed: number): PShape {
    const builder = new TDKMeshBuilder();
    builder.use(this.kindOf(name), seed);
    if (!builder.appendObj(this.TDK_MESH_FOLDER + name + '.obj')) return null;
    return builder.build(pg);
  }

  kindOf(name: string): number {
    if (this.manifest != null && this.manifest.hasKey('files')) {
      const files = this.manifest.getJSONObject('files');
      if (files.hasKey(name)) return files.getJSONObject(name).getInt('kind');
    }
    if (name === 'floor') return 2;
    if (name === 'disco_ball') return 4;
    if (name === 'lights' || name === 'speaker_led') return 1;
    return 0;
  }

  // Layout comes from the generator's manifest, so the scene and the Blender
  // preview always agree. The fallbacks match tools/they_dont_know.py.
  readLayout(): void {
    this.manifest = !fileExists(this.TDK_MANIFEST) ? null : loadJSONObject(this.TDK_MANIFEST);
    this.lonelyShoulderX = 0.235;
    this.lonelyShoulderY = 1.46;
    this.lonelyShoulderZ = 0;
    this.shoulderX[0] = 0.19;
    this.shoulderY[0] = 1.37;
    this.shoulderZ[0] = 0;
    this.shoulderX[1] = 0.18;
    this.shoulderY[1] = 1.35;
    this.shoulderZ[1] = 0;
    this.shoulderX[2] = 0.19;
    this.shoulderY[2] = 1.37;
    this.shoulderZ[2] = 0;
    this.ballX = 0.95;
    this.ballY = 3.55;
    this.ballZ = -1.35;
    this.lonely = new TDKFigure('lonely', -1.85, 0.75, 0.28, 1, 0.7);
    this.crowd = this.defaultCrowd();

    const pivots = this.manifest != null && this.manifest.hasKey('pivots') ? this.manifest.getJSONObject('pivots') : null;
    if (pivots != null) {
      if (pivots.hasKey('lonely_shoulder')) {
        const p = pivots.getJSONArray('lonely_shoulder');
        this.lonelyShoulderX = p.getFloat(0);
        this.lonelyShoulderY = p.getFloat(1);
        this.lonelyShoulderZ = p.getFloat(2);
      }
      if (pivots.hasKey('dancer_shoulder')) {
        const shoulders = pivots.getJSONObject('dancer_shoulder');
        for (let i = 0; i < this.TDK_VARIANTS.length; i++) {
          const variant = this.TDK_VARIANTS[i];
          if (!shoulders.hasKey(variant)) continue;
          const p = shoulders.getJSONArray(variant);
          this.shoulderX[i] = p.getFloat(0);
          this.shoulderY[i] = p.getFloat(1);
          this.shoulderZ[i] = p.getFloat(2);
        }
      }
      if (pivots.hasKey('disco_ball')) {
        const p = pivots.getJSONArray('disco_ball');
        this.ballX = p.getFloat(0);
        this.ballY = p.getFloat(1);
        this.ballZ = p.getFloat(2);
      }
    }
    if (this.manifest != null && this.manifest.hasKey('figures')) {
      const figures = this.manifest.getJSONObject('figures');
      if (figures.hasKey('lonely')) this.lonely = this.figureFromJson(figures.getJSONObject('lonely'), 'lonely');
      if (figures.hasKey('crowd')) {
        const entries = figures.getJSONArray('crowd');
        this.crowd = new Array<TDKFigure>(entries.size()).fill(null);
        for (let i = 0; i < entries.size(); i++) {
          this.crowd[i] = this.figureFromJson(entries.getJSONObject(i), 'a');
        }
      }
    }
  }

  figureFromJson(entry: JSONObject, defaultVariant: string): TDKFigure {
    const variant = entry.hasKey('variant') ? entry.getString('variant') : defaultVariant;
    let x = -1.85;
    let z = 0.75;
    if (entry.hasKey('pos')) {
      const pos = entry.getJSONArray('pos');
      x = pos.getFloat(0);
      z = pos.getFloat(1);
    }
    const yaw = entry.hasKey('yaw') ? entry.getFloat('yaw') : 0;
    const figureScale = entry.hasKey('scale') ? entry.getFloat('scale') : 1;
    const phase = entry.hasKey('phase') ? entry.getFloat('phase') : 0;
    return new TDKFigure(variant, x, z, yaw, figureScale, phase);
  }

  defaultCrowd(): TDKFigure[] {
    return [
      new TDKFigure('a', 0.35, -2.75, -0.22, 1.0, 0.0),
      new TDKFigure('b', 1.25, -2.95, 0.14, 0.97, 0.37),
      new TDKFigure('c', 2.15, -2.45, -0.3, 1.03, 0.71),
      new TDKFigure('a', 3.0, -1.95, 0.36, 0.98, 0.18),
      new TDKFigure('c', -0.35, -1.75, 0.2, 0.96, 0.55),
      new TDKFigure('b', 0.75, -1.5, -0.12, 1.02, 0.83),
      new TDKFigure('a', 1.75, -1.22, 0.24, 1.0, 0.29),
      new TDKFigure('b', 2.62, -0.8, -0.2, 0.95, 0.64),
      new TDKFigure('c', 0.05, -0.68, 0.3, 0.99, 0.92),
    ];
  }

  // ── Every frame ───────────────────────────────────────────────────────────

  drawScene(pg: PGraphics): void {
    if (this.partyShader == null) this.onEnter();
    if (this.staticMesh == null) this.buildDiorama(pg);
    const dt = frameClock.frameSeconds;
    this.time += dt;
    this.listen(dt);
    this.quoteTimer += dt;
    if (this.quoteTimer > this.pThink.value) {
      this.quoteTimer = 0;
      this.quoteIndex = (this.quoteIndex + 1) % this.QUOTES.length;
    }
    this.render(pg);
  }

  listen(dt: number): void {
    const bassTarget = app.analyzer != null ? constrain(app.analyzer.bass, 0, 1) : 0;
    const midTarget = app.analyzer != null ? constrain(app.analyzer.mid, 0, 1) : 0;
    const highTarget = app.analyzer != null ? constrain(app.analyzer.high, 0, 1) : 0;
    const masterTarget = app.analyzer != null ? constrain(app.analyzer.master, 0, 1) : 0;
    this.bass = lerp(this.bass, bassTarget, ease(0.25));
    this.mid = lerp(this.mid, midTarget, ease(0.18));
    this.high = lerp(this.high, highTarget, ease(0.18));
    this.warmth = lerp(this.warmth, masterTarget, ease(0.12));
    if (beatOnce()) this.beatFlash = 1;
    this.beatFlash *= exp(-dt * this.FLASH_FADE_PER_SECOND);
    // Hue drifts slowly; the music only lifts brightness, so the palette never
    // flickers between frames at a high refresh rate.
    this.tdkHsv(0.83 + 0.06 * sin((TWO_PI * this.time) / 41), 0.72, 0.55 + 0.35 * this.high + 0.3 * this.beatFlash);
  }

  // HSB (all 0..1) to RGB, written into the reusable neon array.
  tdkHsv(h: number, saturation: number, brightness: number): void {
    h -= floor(h);
    const sector = h * 6;
    const f = sector - floor(sector);
    const p = brightness * (1 - saturation);
    const q = brightness * (1 - saturation * f);
    const t = brightness * (1 - saturation * (1 - f));
    const which = floor(sector) % 6;
    this.neon[0] = which === 0 || which === 5 ? brightness : which === 1 ? q : which === 4 ? t : p;
    this.neon[1] = which === 1 || which === 2 ? brightness : which === 0 ? t : which === 3 ? q : p;
    this.neon[2] = which === 3 || which === 4 ? brightness : which === 2 ? t : which === 5 ? q : p;
  }

  render(pg: PGraphics): void {
    const sway = this.CAMERA_SWAY * sin((TWO_PI * this.time) / this.CAMERA_SWAY_SECONDS);
    const eyeY = this.CAMERA_EYE_Y + this.CAMERA_HEIGHT_SWAY * sin((TWO_PI * this.time) / this.CAMERA_HEIGHT_SECONDS);
    const eyeZ = this.CAMERA_EYE_Z + this.CAMERA_DISTANCE_SWAY * sin((TWO_PI * this.time) / this.CAMERA_DISTANCE_SECONDS);

    pg.pushStyle();
    pg.pushMatrix();
    try {
      pg.background(6, 4, 18);
      pg.blendMode(BLEND);
      pg.hint(ENABLE_DEPTH_TEST);
      pg.noLights();
      pg.noStroke();
      // Stage coordinates are Y up in metres; Processing is Y down, so flip once.
      pg.perspective(this.FIELD_OF_VIEW, pg.width / pg.height, this.NEAR_CLIP, this.FAR_CLIP);
      pg.camera(this.CAMERA_EYE_X + sway, -eyeY, eyeZ, this.CAMERA_AIM_X, -this.CAMERA_AIM_Y, this.CAMERA_AIM_Z, 0, 1, 0);
      pg.scale(1, -1, 1);
      pg.shapeMode(CORNER);

      this.partyShader.set('uTime', this.time);
      this.partyShader.set('uPulse', this.beatFlash);
      this.partyShader.set('uWarmth', this.warmth);
      this.partyShader.set('uGlow', this.pGlow.value);
      this.partyShader.set('uHaze', this.pHaze.value);
      this.partyShader.set('uNeon', this.neon[0], this.neon[1], this.neon[2]);
      pg.shader(this.partyShader);

      pg.shape(this.staticMesh);
      this.drawLonely(pg);
      for (const figure of this.crowd) this.drawDancer(pg, figure);
      this.drawDiscoBall(pg);

      pg.resetShader();
      pg.blendMode(BLEND);
      pg.camera();
      pg.perspective();
    } finally {
      pg.resetShader();
      pg.blendMode(BLEND);
      pg.camera();
      pg.perspective();
      pg.popMatrix();
      pg.popStyle();
    }
    // Plain 2D overlay, drawn after the 3D camera is put away.
    this.drawThoughtBubble(pg, this.QUOTES[this.quoteIndex]);
  }

  // The lonely guest: barely moving, one slow sip of the red cup.
  drawLonely(pg: PGraphics): void {
    const lonelySway = 0.012 * sin((TWO_PI * this.time) / this.LONELY_SWAY_SECONDS);
    const sip = pow(max(0, sin((TWO_PI * (this.time - 3)) / this.LONELY_SIP_SECONDS)), 6);
    pg.pushMatrix();
    pg.translate(this.lonely.x + lonelySway, 0, this.lonely.z);
    pg.rotateY(this.lonely.yaw);
    pg.scale(this.lonely.scale);
    if (this.lonelyBody != null) pg.shape(this.lonelyBody);
    if (this.lonelyArm != null) {
      pg.pushMatrix();
      pg.translate(this.lonelyShoulderX, this.lonelyShoulderY, this.lonelyShoulderZ);
      pg.rotateX(-sip * 0.85);
      pg.shape(this.lonelyArm);
      pg.popMatrix();
    }
    pg.popMatrix();
  }

  // A dancer: bounce on the bass, lean on the mid, two arms swinging about
  // their shoulder pivots. All of it comes from time and smoothed audio.
  drawDancer(pg: PGraphics, figure: TDKFigure): void {
    const slot = this.variantSlot(figure.variant);
    if (this.dancerBody[slot] == null || this.dancerArm[slot] == null) return;
    const energy = constrain(this.bass * this.pHype.value, 0, 1.5);
    const phase = figure.phase * TWO_PI;
    const beatWave = max(0, sin((TWO_PI * this.time) / this.BOUNCE_SECONDS + phase));
    const bounce = this.BOUNCE_HEIGHT * energy * beatWave * beatWave;
    const lean = this.BODY_LEAN * this.mid * sin((TWO_PI * this.time) / this.SHIMMY_SECONDS + phase);
    const swing = this.ARM_SWING * (0.35 + energy) * sin((TWO_PI * this.time) / this.ARM_SECONDS + phase);

    pg.pushMatrix();
    pg.translate(figure.x, bounce, figure.z);
    pg.rotateY(figure.yaw + 0.06 * sin((TWO_PI * this.time) / this.SHIMMY_SECONDS + phase));
    pg.rotateZ(lean);
    pg.scale(figure.scale);
    pg.shape(this.dancerBody[slot]);

    const shoulder = this.shoulderX[slot];
    for (let side = 1; side >= -1; side -= 2) {
      pg.pushMatrix();
      pg.translate(side * shoulder, this.shoulderY[slot], this.shoulderZ[slot]);
      if (side < 0) pg.scale(-1, 1, 1);
      pg.rotateZ(side > 0 ? swing : -swing);
      pg.shape(this.dancerArm[slot]);
      pg.popMatrix();
    }
    pg.popMatrix();
  }

  variantSlot(variant: string): number {
    for (let i = 0; i < this.TDK_VARIANTS.length; i++) {
      if (this.TDK_VARIANTS[i] === variant) return i;
    }
    return 0;
  }

  drawDiscoBall(pg: PGraphics): void {
    if (this.discoBall == null) return;
    pg.pushMatrix();
    pg.translate(this.ballX, this.ballY, this.ballZ);
    pg.rotateY((TWO_PI * this.time) / this.DISCO_SPIN_SECONDS);
    pg.shape(this.discoBall);
    pg.popMatrix();
  }

  // The thought bubble uses plain 2D primitives so the text stays crisp and
  // visually separate from the 3D diorama.
  drawThoughtBubble(pg: PGraphics, text: string): void {
    pg.pushStyle();
    pg.blendMode(BLEND);
    if (app.monoFont != null) pg.textFont(app.monoFont);
    const fontSize = min(24 * app.uiScale(), pg.width * 0.016);
    pg.textSize(fontSize);
    pg.textAlign(CENTER, CENTER);
    const pad = fontSize * 1.1;
    const bubbleWidth = min(pg.textWidth(text) + pad * 2, pg.width * 0.92);
    const bubbleHeight = pg.textAscent() + pg.textDescent() + pad * 2;
    const bx = pg.width * 0.32;
    const by = pg.height * 0.14;
    const tx = pg.width * 0.24;
    const ty = pg.height * 0.4;
    const appear = constrain(this.quoteTimer / this.QUOTE_APPEAR_SECONDS, 0, 1);

    pg.stroke(24, 20, 34, 230 * appear);
    pg.strokeWeight(max(1, 2.2 * app.uiScale()));
    pg.fill(255, 248, 233, 246 * appear);
    pg.ellipse(bx, by, bubbleWidth, bubbleHeight);
    pg.fill(255, 248, 233, 246 * appear);
    for (let i = 1; i <= 4; i++) {
      const t = i / 5.0;
      const px = lerp(bx - bubbleWidth * 0.18, tx, t);
      const py = lerp(by + bubbleHeight * 0.42, ty, t);
      const dot = lerp(fontSize * 0.95, fontSize * 0.3, t);
      pg.ellipse(px, py, dot, dot);
    }
    pg.noStroke();
    pg.fill(24, 20, 34, 255 * appear);
    pg.text(text, bx, by - fontSize * 0.05);
    pg.popStyle();
  }

  getCodeLines(): string[] {
    return [
      'They Dont Know   ' + (this.meshesFromBlender ? 'Blender diorama' : 'placeholder / missing meshes'),
      'meshes ' + this.drawnTriangles + ' triangles, ' + this.drawCallCount() + ' draw calls',
      'bass ' + nf(this.bass, 1, 2) + '  mid ' + nf(this.mid, 1, 2) + '  high ' + nf(this.high, 1, 2),
      'thought ' + (this.quoteIndex + 1) + '/' + this.QUOTES.length + '  every ' + nf(this.pThink.value, 1, 1) + ' s',
      '< > select knob, - + nudge',
    ];
  }

  getControllerLayout(): ControllerLayout[] {
    return [
      new ControllerLayout('LStick X/Y', 'Crowd hype / neon glow'),
      new ControllerLayout('RStick X/Y', 'Room haze / thought cycle'),
      new ControllerLayout('A', 'Reset knobs'),
    ];
  }
}
