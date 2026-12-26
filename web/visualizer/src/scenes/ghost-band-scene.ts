import { app } from '../core/app';
import { Controller } from '../core/controller';
import { ControllerLayout } from '../core/controller-layout';
import { ease, frameClock } from '../core/frame-clock';
import { IScene } from '../core/i-scene';
import { SceneParam } from '../core/scene-param';
import {
  ADD,
  BLEND,
  CORNER,
  DISABLE_DEPTH_MASK,
  DISABLE_DEPTH_TEST,
  ENABLE_DEPTH_MASK,
  ENABLE_DEPTH_TEST,
  JSONObject,
  LEFT,
  PGraphics,
  PI,
  PShader,
  PShape,
  TRIANGLES,
  TWO_PI,
  atan2,
  constrain,
  cos,
  dist,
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
  println,
  radians,
  sin,
  split,
  sqrt,
} from '../processing/index';
import { GhostCast } from './ghost-band-character';
import { GHOST_LEARN_HATS, GHOST_LEARN_KICK, GHOST_LEARN_SNARE } from './ghost-band-groove';
import {
  GHOST_LANE_ACCENT,
  GHOST_LANE_COUNT,
  GHOST_LANE_HATS,
  GHOST_LANE_SNARE,
  GHOST_NO_SLOT,
  GhostPerformer,
  GhostStrikePoint,
} from './ghost-band-performer';
import {
  GHOST_GROUP_COUNT,
  GHOST_GROUP_KIT,
  GHOST_GROUP_MIC,
  GHOST_GROUP_SPEAKERS,
  GHOST_GROUP_STAGE,
  GHOST_PART_BEATER,
  GHOST_PART_CONE,
  GHOST_PART_COUNT,
  GHOST_PART_CYMBAL,
  GHOST_PART_FLOOR,
  GHOST_PART_HIHAT,
  GHOST_PART_KICK_SKIN,
  GHOST_PART_MIC_HEAD,
  GHOST_PART_NEON,
  GHOST_PART_SNARE_SKIN,
  GHOST_PART_STATIC,
  GhostLaneTrust,
  GhostMeshBuilder,
  GhostPart,
  GhostSpring,
} from './ghost-band-rig';

// GhostBandScene - an empty neon stage where the instruments play themselves.
//
//   kick drum   front skin bulges, beater swings      analyzer.kick
//   snare       top skin jumps                        analyzer.snare
//   hi-hat, crash  tilt on their stands and wobble    analyzer.hats
//   speakers    cones pump                            analyzer.bassLine
//   microphone  head glows                            analyzer.vocals
//
// Ghost hands play the snare, hi-hat and crash with glowing sticks
// (GhostBandPerformer.pde, GhostBandGroove.pde). They play ALONG like a
// drummer joining a DJ set: listen for at least 5 s, nod to the beat, count
// in with the sticks, then play a learned groove on the beat grid (every
// stroke scheduled ahead, so contact lands on the beat). A tempo change makes
// them back off and listen again. Once locked, the kick pedal follows the
// grid too; before that it reacts to detected kicks.
//
// When a lane is unsure (no hits, constant hits, jittery level) its
// instrument only glows softly from a slow average and its strokes stay
// small: see GhostLaneTrust.
//
// Cost: the stage is ONE mesh built at warm-up (GhostBandRig.pde); per frame
// the CPU computes ~10 spring values and sends them as uniforms, and the vertex
// shader moves the parts. All characters are one more mesh, skinned on the GPU
// (GhostBandCharacter.pde). Four draw calls: haze backdrop, stage, ghosts, light beams.
//
// Assets (all optional, missing parts get placeholders):
//   data/ghostband/meshes/ghostband.json   manifest: part name -> file, pivot, radius, ...
//   data/ghostband/meshes/*.obj            OBJ, Y up, metres, floor at y=0, audience at +Z,
//                                          moving parts relative to their pivot
//   data/ghostband/hands/ghost_hands.json  character rig (bones, limbs, sockets) + skinned OBJ;
//                                          missing = placeholder hands built in code
//   data/ghostband/shaders/                stage.vert/.frag, beams.vert/.frag, backdrop.glsl, ghost.vert/.frag
export class GhostBandScene extends IScene {
  readonly MESH_FOLDER = 'ghostband/meshes/';
  readonly SHADER_FOLDER = 'ghostband/shaders/';
  readonly MANIFEST: string = this.MESH_FOLDER + 'ghostband.json';
  readonly BAND_FOLDER = 'ghostband/';
  readonly DEFAULT_CHARACTERS: string[] = ['hands/ghost_hands.json']; // in BAND_FOLDER; the manifest may list "characters"

  // Motion feel. Hertz = wobbles per second, damping 0 rings forever, 1 never overshoots.
  readonly KICK_SKIN_HERTZ = 7; // push = metres per second added per hit
  readonly KICK_SKIN_DAMPING = 0.42;
  readonly KICK_SKIN_PUSH = 0.55;
  readonly BEATER_HERTZ = 4.5; // radians per second per hit
  readonly BEATER_DAMPING = 0.55;
  readonly BEATER_SWING = 9;
  readonly BEATER_REST_ANGLE = -0.35;
  readonly BEATER_FURTHEST_BACK = -0.06;
  readonly SNARE_SKIN_HERTZ = 11;
  readonly SNARE_SKIN_DAMPING = 0.38;
  readonly SNARE_SKIN_PUSH = 0.4;
  readonly HIHAT_HERTZ = 2.4;
  readonly HIHAT_DAMPING = 0.12;
  readonly HIHAT_TILT = 1.3;
  readonly CYMBAL_HERTZ = 1.6;
  readonly CYMBAL_DAMPING = 0.08;
  readonly CYMBAL_TILT = 0.8;
  readonly SKIN_MOST_BULGE = 0.05; // metres, keeps a hard hit from turning the skin inside out
  readonly CYMBAL_MOST_TILT = 0.5; // radians, about 30 degrees
  readonly CONE_TRAVEL = 0.035; // metres a speaker cone moves at full bass
  readonly KICK_SHARE_OF_CONES = 0.45;
  readonly CONE_ATTACK_PER_SECOND = 28;
  readonly CONE_RELEASE_PER_SECOND = 7;
  readonly UNSURE_DRIFT = 0.35; // share of a slow average an unsure instrument still shows
  readonly FLASH_FADE_PER_SECOND = 5;
  readonly RING_SPEED = 3.2; // floor ripple from the kick drum
  readonly RING_FADE_PER_SECOND = 1.6;
  readonly IDLE_BREATH_SECONDS = 7; // the empty stage's slow ghostly breathing
  readonly CRASH_TILT = 1.4; // radians per second per crash stroke
  readonly CYMBAL_SHARE_OF_HATS = 0.3; // the crash still shivers a little with the hi-hat
  readonly ACCENT_LIFT = 0.16; // master level this far above its average + a kick = an accent (crash)
  readonly ACCENT_TRUST = 0.35;
  readonly CRASH_REST_SECONDS = 2.5;
  readonly MASTER_AVERAGE_PER_SECOND = 0.4;
  readonly GHOST_HUE_SHIFT = -0.3; // from the kit's pink toward violet-blue

  // Camera: low, front-left of the kit (the star), so the mic and speakers sit to its
  // right and nothing hides the kick drum's face. Slowly wandering, never square-on.
  readonly CAMERA_SIDE_ANGLE = -0.55;
  readonly CAMERA_ORBIT_RANGE = 0.8;
  readonly CAMERA_SWAY = 0.2;
  readonly CAMERA_HEIGHT = 1.35;
  readonly CAMERA_HEIGHT_SWAY = 0.22;
  readonly CAMERA_DISTANCE = 3.9;
  readonly CAMERA_DISTANCE_SWAY = 0.3;
  readonly SWAY_SECONDS = 41;
  readonly HEIGHT_SECONDS = 29;
  readonly DISTANCE_SECONDS = 53;
  readonly WANDER_SECONDS = 67;
  readonly LOOK_CENTRE = -0.6;
  readonly LOOK_HEIGHT = 0.75;
  readonly LOOK_DEPTH = -0.8;
  readonly LOOK_WANDER = 0.55;
  readonly COMPOSITION_SHIFT = 0.65;
  readonly FIELD_OF_VIEW = PI / 3.6;
  readonly NEAR_CLIP = 0.05;
  readonly FAR_CLIP = 60;
  readonly CAMERA_FOLLOW = 0.05; // per 60 fps frame, through ease()

  readonly orbit = new SceneParam('orbit', 'Camera orbit', -1, 1, 0);
  readonly response = new SceneParam('response', 'Response strength', 0.3, 1.8, 1);
  readonly hue = new SceneParam('hue', 'Neon hue', 0, 1, 0.88);
  readonly haze = new SceneParam('haze', 'Haze', 0, 1, 0.6);
  readonly ghostGlow = new SceneParam('ghostGlow', 'Ghost brightness', 0.8, 3, 1.8);
  readonly params: SceneParam[] = [this.orbit, this.response, this.hue, this.haze, this.ghostGlow];

  // Parts with the placeholder layout (stage metres, Y up). The manifest can move pivots.
  readonly parts: GhostPart[] = new Array<GhostPart>(GHOST_PART_COUNT).fill(null);
  stage!: PShape;
  beams!: PShape;
  stageShader!: PShader;
  beamShader!: PShader;
  backdropShader!: PShader;
  ghostShader!: PShader;

  // Characters (ghost hands for now) and what they play.
  readonly cast = new GhostCast();
  readonly performer = new GhostPerformer();
  strikePoints: GhostStrikePoint[] = new Array<GhostStrikePoint>(0).fill(null);
  strikeParts: Int32Array = new Int32Array(0); // per strike point: the GhostPart it moves with, -1 = none
  readonly laneHits: boolean[] = new Array<boolean>(GHOST_LANE_COUNT).fill(false);
  readonly laneTrust: Float32Array = new Float32Array(GHOST_LANE_COUNT);
  readonly laneStrength: Float32Array = new Float32Array(GHOST_LANE_COUNT);
  readonly ghostTint: Float32Array = new Float32Array(4);
  masterAverage = 0;
  lastCrash = -99;
  kickSwungFor = GHOST_NO_SLOT; // the scheduled kick each spring already started for
  kickSkinFor = GHOST_NO_SLOT;
  beaterLead = 0; // seconds from a spring's strike to its furthest swing (the contact)
  kickSkinLead = 0;

  readonly kickSkin = new GhostSpring(this.KICK_SKIN_HERTZ, this.KICK_SKIN_DAMPING);
  readonly beater = new GhostSpring(this.BEATER_HERTZ, this.BEATER_DAMPING);
  readonly snareSkin = new GhostSpring(this.SNARE_SKIN_HERTZ, this.SNARE_SKIN_DAMPING);
  readonly hihat = new GhostSpring(this.HIHAT_HERTZ, this.HIHAT_DAMPING);
  readonly cymbal = new GhostSpring(this.CYMBAL_HERTZ, this.CYMBAL_DAMPING);
  readonly kickTrust = new GhostLaneTrust();
  readonly snareTrust = new GhostLaneTrust();
  readonly hatsTrust = new GhostLaneTrust();
  readonly bassTrust = new GhostLaneTrust();
  readonly vocalTrust = new GhostLaneTrust();

  // Uniform data, filled in place every frame (no allocation).
  readonly swing: Float32Array = new Float32Array(GHOST_PART_COUNT * 4);
  readonly push: Float32Array = new Float32Array(GHOST_PART_COUNT * 4);
  readonly partGlow: Float32Array = new Float32Array(GHOST_PART_COUNT);
  readonly groupColour: Float32Array = new Float32Array(GHOST_GROUP_COUNT * 4);
  readonly beamColour: Float32Array = new Float32Array(3 * 4);
  readonly rgb: Float32Array = new Float32Array(3);

  time = 0;

  cameraOrbit = 0;

  conePush = 0;

  kickFlash = 0;

  snareFlash = 0;

  hatsFlash = 0;

  ringAge = 99;

  ringStrength = 0;
  ringX = 0;
  ringZ = 0;
  meshesFromBlender = false;

  constructor() {
    super();
    this.parts[GHOST_PART_STATIC] = new GhostPart(GHOST_PART_STATIC, 'static', GHOST_GROUP_KIT);
    this.parts[GHOST_PART_KICK_SKIN] = new GhostPart(GHOST_PART_KICK_SKIN, 'kick_skin', GHOST_GROUP_KIT)
      .pivot(-1.2, 0.3, -0.6)
      .push(0, 0, 1, 0.28);
    this.parts[GHOST_PART_BEATER] = new GhostPart(GHOST_PART_BEATER, 'kick_beater', GHOST_GROUP_KIT).pivot(-1.2, 0.05, -1.25).axis(1, 0, 0);
    this.parts[GHOST_PART_BEATER].restAngle = this.BEATER_REST_ANGLE;
    this.parts[GHOST_PART_SNARE_SKIN] = new GhostPart(GHOST_PART_SNARE_SKIN, 'snare_skin', GHOST_GROUP_KIT)
      .pivot(-0.75, 0.67, -1.1)
      .push(0, 1, 0, 0.18);
    this.parts[GHOST_PART_HIHAT] = new GhostPart(GHOST_PART_HIHAT, 'hihat_top|hihat', GHOST_GROUP_KIT)
      .pivot(-0.3, 0.95, -1.2)
      .axis(1, 0, 0.35);
    this.parts[GHOST_PART_CYMBAL] = new GhostPart(GHOST_PART_CYMBAL, 'crash|cymbal', GHOST_GROUP_KIT)
      .pivot(-1.8, 1.35, -1.1)
      .axis(0.3, 0, 1);
    this.parts[GHOST_PART_CONE] = new GhostPart(GHOST_PART_CONE, 'speaker_cone', GHOST_GROUP_SPEAKERS).push(0, 0, 1, 0.18);
    this.parts[GHOST_PART_MIC_HEAD] = new GhostPart(GHOST_PART_MIC_HEAD, 'mic_head', GHOST_GROUP_MIC).pivot(0.6, 1.55, 0.6);
    this.parts[GHOST_PART_FLOOR] = new GhostPart(GHOST_PART_FLOOR, 'floor', GHOST_GROUP_STAGE);
    this.parts[GHOST_PART_NEON] = new GhostPart(GHOST_PART_NEON, 'neon', GHOST_GROUP_STAGE);
  }

  // Placeholder speaker cone centres, used if the manifest gives none.
  coneCentres: Float32Array[] = [
    Float32Array.of(2.4, 0.25, -0.94),
    Float32Array.of(2.4, 0.65, -0.94),
    Float32Array.of(2.4, 1.15, -0.94),
    Float32Array.of(2.4, 1.55, -0.94),
  ];
  coneTurns!: Float32Array[]; // per cone rest rotation from the manifest (axis xyz, radians)

  getParams(): SceneParam[] {
    return this.params;
  }
  rendersEveryFrame(): boolean {
    return true;
  }
  needsWarmUp(): boolean {
    return true;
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
    if (this.stageShader == null) {
      this.stageShader = loadShader(this.SHADER_FOLDER + 'stage.frag', this.SHADER_FOLDER + 'stage.vert');
      this.beamShader = loadShader(this.SHADER_FOLDER + 'beams.frag', this.SHADER_FOLDER + 'beams.vert');
      this.backdropShader = loadShader(this.SHADER_FOLDER + 'backdrop.glsl');
      this.ghostShader = loadShader(this.SHADER_FOLDER + 'ghost.frag', this.SHADER_FOLDER + 'ghost.vert');
    }
    this.kickSkin.reset();
    this.beater.reset();
    this.snareSkin.reset();
    this.hihat.reset();
    this.cymbal.reset();
    this.kickTrust.reset();
    this.snareTrust.reset();
    this.hatsTrust.reset();
    this.bassTrust.reset();
    this.vocalTrust.reset();
    this.time = 0;
    this.conePush = this.kickFlash = this.snareFlash = this.hatsFlash = this.ringStrength = 0;
    this.ringAge = 99;
    this.cameraOrbit = this.orbit.value;
    this.masterAverage = 0;
    this.lastCrash = -99;
    this.kickSwungFor = this.kickSkinFor = GHOST_NO_SLOT;
    this.beaterLead = this.secondsToPeak(this.BEATER_HERTZ, this.BEATER_DAMPING);
    this.kickSkinLead = this.secondsToPeak(this.KICK_SKIN_HERTZ, this.KICK_SKIN_DAMPING);
    this.performer.reset(this.time);
  }
  onExit(): void {}

  // ── Building the stage (once) ──────────────────────────────────────────────

  buildStage(pg: PGraphics): void {
    const mesh = new GhostMeshBuilder();
    const manifest = this.readManifest();
    const entries = manifest != null && manifest.hasKey('parts') ? manifest.getJSONObject('parts') : null;
    if (entries != null) this.readPivots(entries);
    this.moveMicAside();

    this.buildFloor(mesh);
    const blenderStatic = this.appendPart(mesh, entries, this.parts[GHOST_PART_STATIC], true);
    if (!blenderStatic) this.buildPlaceholderStatic(mesh);
    if (!this.appendPart(mesh, entries, this.parts[GHOST_PART_KICK_SKIN], false)) this.buildPlaceholderKickSkin(mesh);
    if (!this.appendPart(mesh, entries, this.parts[GHOST_PART_BEATER], false)) this.buildPlaceholderBeater(mesh);
    if (!this.appendPart(mesh, entries, this.parts[GHOST_PART_SNARE_SKIN], false)) this.buildPlaceholderSnareSkin(mesh);
    if (!this.appendPart(mesh, entries, this.parts[GHOST_PART_HIHAT], false))
      this.buildPlaceholderCymbal(mesh, this.parts[GHOST_PART_HIHAT], 0.18, true);
    if (!this.appendPart(mesh, entries, this.parts[GHOST_PART_CYMBAL], false))
      this.buildPlaceholderCymbal(mesh, this.parts[GHOST_PART_CYMBAL], 0.24, false);
    if (!this.appendCones(mesh, entries)) this.buildPlaceholderCones(mesh);
    if (!this.appendPart(mesh, entries, this.parts[GHOST_PART_MIC_HEAD], false)) this.buildPlaceholderMicHead(mesh);
    this.appendPart(mesh, entries, this.parts[GHOST_PART_NEON], true);
    this.meshesFromBlender = blenderStatic;
    this.stage = mesh.build(pg);
    this.beams = this.buildBeams(pg);
    const skin = this.parts[GHOST_PART_KICK_SKIN];
    this.ringX = skin.pivotX;
    this.ringZ = skin.pivotZ;
    println(
      '[GhostBand] stage mesh: ' + int(mesh.vertexCount() / 3) + ' triangles, ' + (blenderStatic ? 'Blender meshes' : 'placeholders'),
    );
    this.buildStrikePoints(entries);
    this.buildCast(pg, manifest);
  }

  // ── Characters ─────────────────────────────────────────────────────────────

  // Where sticks land: the manifest's "strike" per part, or a guess from the pivots.
  buildStrikePoints(entries: JSONObject): void {
    const SNARE_TOWARD_PLAYER = 0.04;
    const HAT_BOW = 0.1;
    const HAT_TOP = 0.02;
    const CRASH_EDGE = 0.19;
    const names: string[] = ['snare_skin', 'hihat_top', 'crash'];
    const partOf: Int32Array = Int32Array.of(GHOST_PART_SNARE_SKIN, GHOST_PART_HIHAT, GHOST_PART_CYMBAL);
    // Local spots (the part's own frame, before its rest tilt), toward the drummer (-Z).
    const guesses: Float32Array[] = [
      Float32Array.of(0, 0, -SNARE_TOWARD_PLAYER),
      Float32Array.of(0, HAT_TOP, -HAT_BOW),
      Float32Array.of(0, 0, -CRASH_EDGE),
    ];
    this.strikePoints = new Array<GhostStrikePoint>(names.length).fill(null);
    this.strikeParts = new Int32Array(names.length);
    const turner = new GhostMeshBuilder();
    for (let i = 0; i < names.length; i++) {
      const part = this.parts[partOf[i]];
      const entry = entries != null && entries.hasKey(names[i]) ? entries.getJSONObject(names[i]) : null;
      const strike = entry != null && entry.hasKey('strike') && !entry.isNull('strike') ? entry.getJSONObject('strike') : null;
      let point = this.vector3(strike, 'point');
      let normal = this.vector3(strike, 'normal');
      if (point == null) {
        const local = turner.turned(guesses[i][0], guesses[i][1], guesses[i][2], part.turnX, part.turnY, part.turnZ, part.turnRadians);
        point = Float32Array.of(part.pivotX + local[0], part.pivotY + local[1], part.pivotZ + local[2]);
      }
      if (normal == null) normal = turner.turned(0, 1, 0, part.turnX, part.turnY, part.turnZ, part.turnRadians);
      this.strikePoints[i] = new GhostStrikePoint(names[i], point[0], point[1], point[2], normal[0], normal[1], normal[2]);
      this.strikeParts[i] = partOf[i];
    }
  }

  // Loads every character file (or builds placeholder hands) into one cast.
  buildCast(pg: PGraphics, manifest: JSONObject): void {
    let files = this.DEFAULT_CHARACTERS;
    if (manifest != null && manifest.hasKey('characters') && !manifest.isNull('characters'))
      files = manifest.getJSONArray('characters').getStringArray();
    for (const file of files) this.cast.load(this.BAND_FOLDER + file);
    if (this.cast.limbList.length === 0) {
      const hat = this.strikePoints[1];
      const snare = this.strikePoints[0];
      this.cast.buildPlaceholderHands(
        ['left', 'right'],
        [Float32Array.of(hat.restX, hat.restY, hat.restZ), Float32Array.of(snare.restX, snare.restY, snare.restZ)],
        [
          ['hihat_top', 'snare_skin'],
          ['snare_skin', 'crash', 'hihat_top'],
        ],
      );
    }
    this.cast.finish(pg);
    this.performer.cast(this.cast, this.strikePoints, this.cast.laneParts);
    this.performer.reset(this.time);
  }

  // Lanes -> strokes -> instrument reactions, then aim every limb.
  perform(dt: number): void {
    for (let i = 0; i < this.strikePoints.length; i++) {
      const part = this.parts[this.strikeParts[i]];
      this.strikePoints[i].follow(
        part.pivotX,
        part.pivotY,
        part.pivotZ,
        part.axisX,
        part.axisY,
        part.axisZ,
        this.swing[part.index * 4 + 3],
      );
    }
    const strength = this.response.value;
    this.masterAverage += (app.analyzer.master - this.masterAverage) * (1 - exp(-dt * this.MASTER_AVERAGE_PER_SECOND));
    const accent =
      this.kickTrust.hitNow &&
      this.kickTrust.trust > this.ACCENT_TRUST &&
      app.analyzer.master - this.masterAverage > this.ACCENT_LIFT &&
      this.time - this.lastCrash > this.CRASH_REST_SECONDS;
    if (accent) this.lastCrash = this.time;
    this.laneHits[GHOST_LANE_SNARE] = this.snareTrust.hitNow;
    this.laneHits[GHOST_LANE_HATS] = this.hatsTrust.hitNow;
    this.laneHits[GHOST_LANE_ACCENT] = accent;
    this.laneTrust[GHOST_LANE_SNARE] = this.snareTrust.trust;
    this.laneTrust[GHOST_LANE_HATS] = this.hatsTrust.trust;
    this.laneTrust[GHOST_LANE_ACCENT] = max(this.kickTrust.trust, this.hatsTrust.trust);
    for (let lane = 0; lane < GHOST_LANE_COUNT; lane++) this.laneStrength[lane] = (0.25 + 0.75 * this.laneTrust[lane]) * min(1.2, strength);
    this.performer.update(this.time, dt, this.time, this.laneHits, this.laneStrength, this.kickTrust.hitNow, strength);
    const snare = this.performer.soundNow[GHOST_LANE_SNARE];
    const hats = this.performer.soundNow[GHOST_LANE_HATS];
    const crash = this.performer.soundNow[GHOST_LANE_ACCENT];
    if (snare > 0) {
      this.snareSkin.strike(this.SNARE_SKIN_PUSH * snare);
      this.snareFlash = max(this.snareFlash, snare);
    }
    if (hats > 0) {
      this.hihat.strike(this.HIHAT_TILT * hats);
      this.cymbal.strike(this.CYMBAL_TILT * this.CYMBAL_SHARE_OF_HATS * hats * (this.cymbal.offset > 0 ? -1 : 1));
      this.hatsFlash = max(this.hatsFlash, hats);
    }
    if (crash > 0) {
      this.cymbal.strike(this.CRASH_TILT * crash * (this.cymbal.offset > 0 ? -1 : 1));
      this.hatsFlash = max(this.hatsFlash, crash);
    }
  }

  // Playing along: the pedal is scheduled on the grid. A spring reaches its
  // furthest swing a little after it is struck, so each one is struck that
  // much BEFORE the planned contact: beater and skin meet on the beat.
  playScheduledKick(dt: number, strength: number): void {
    const slot = this.performer.kickSlot;
    const halfFrame = dt * 0.5;
    if (slot !== GHOST_NO_SLOT) {
      if (slot !== this.kickSwungFor && this.time + halfFrame >= this.performer.kickAt - this.beaterLead) {
        this.beater.strike(this.BEATER_SWING * min(1.2, strength) * this.performer.kickStrength);
        this.kickSwungFor = slot;
      }
      if (slot !== this.kickSkinFor && this.time + halfFrame >= this.performer.kickAt - this.kickSkinLead) {
        this.kickSkin.strike(this.KICK_SKIN_PUSH * strength * this.performer.kickStrength);
        this.kickSkinFor = slot;
      }
    }
    const kick = this.performer.kickContactNow;
    if (kick > 0) {
      this.kickFlash = max(this.kickFlash, kick);
      this.ringAge = 0;
      this.ringStrength = kick;
    }
  }

  // A spring struck from rest swings out furthest after this many seconds.
  secondsToPeak(hertz: number, damping: number): number {
    const settle = sqrt(1 - damping * damping);
    return atan2(settle, damping) / (TWO_PI * hertz * settle);
  }

  readManifest(): JSONObject {
    if (!fileExists(this.MANIFEST)) return null; // not exported yet: placeholders
    try {
      return loadJSONObject(this.MANIFEST);
    } catch (broken) {
      println('[GhostBand] manifest unreadable, using placeholders: ' + broken.message);
      return null;
    }
  }

  // The manifest entry for a part. Names can have aliases: "hihat_top|hihat".
  entryFor(entries: JSONObject, part: GhostPart): JSONObject {
    if (entries == null) return null;
    for (const name of split(part.manifestName, '|')) if (entries.hasKey(name)) return entries.getJSONObject(name);
    return null;
  }

  vector3(entry: JSONObject, key: string): Float32Array {
    const values = entry != null && entry.hasKey(key) ? entry.getJSONArray(key) : null;
    return values != null && values.size() === 3 ? values.getFloatArray() : null;
  }

  // Reads pivots, rest rotations, motion axes and radii from the manifest
  // (contract v1 by ghost-blender). Motion axes are in the part's own frame,
  // so they are turned by the rest rotation like the vertices are.
  readPivots(entries: JSONObject): void {
    for (const part of this.parts) {
      const entry = this.entryFor(entries, part);
      if (entry == null) continue;
      const pivot = this.vector3(entry, 'pivot');
      if (pivot != null) part.pivot(pivot[0], pivot[1], pivot[2]);
      this.readRestRotation(entry, part);
      const motion = entry.hasKey('motion') ? entry.getJSONObject('motion') : null;
      let axis = this.vector3(motion, 'axis');
      if (axis == null) axis = this.vector3(entry, 'axis');
      const pushes = part.index === GHOST_PART_KICK_SKIN || part.index === GHOST_PART_SNARE_SKIN || part.index === GHOST_PART_CONE;
      if (pushes && entry.hasKey('radius')) part.bulgeRadius = entry.getFloat('radius');
      const type = motion != null && motion.hasKey('type') ? motion.getString('type') : '';
      const swings = type === 'swing' || type === 'wobble';
      if (!pushes && !swings) axis = null; // e.g. the hi-hat "slide": keep the scene's own tilt axis
      if (motion != null && motion.hasKey('max_bulge')) part.mostPush = motion.getFloat('max_bulge');
      if (motion != null && motion.hasKey('travel')) part.mostPush = motion.getFloat('travel');
      if (motion != null && motion.hasKey('max_degrees')) part.mostSwing = radians(motion.getFloat('max_degrees'));
      if (axis != null) {
        const turnedAxis = new GhostMeshBuilder().turned(axis[0], axis[1], axis[2], part.turnX, part.turnY, part.turnZ, part.turnRadians);
        if (pushes) part.push(turnedAxis[0], turnedAxis[1], turnedAxis[2], part.bulgeRadius);
        else part.axis(turnedAxis[0], turnedAxis[1], turnedAxis[2]);
      }
      if (motion != null && motion.hasKey('strike_degrees')) part.strikeSign = motion.getFloat('strike_degrees') < 0 ? -1 : 1;
      if (part.index === GHOST_PART_BEATER) part.restAngle = 0; // Blender bakes the lean into rest_rotation
    }
    // Speaker cone centres (used for the cones, their beam and rim colours).
    const cone = entries.hasKey('speaker_cone') ? entries.getJSONObject('speaker_cone') : null;
    const instances = cone != null && cone.hasKey('instances') ? cone.getJSONArray('instances') : null;
    if (instances != null && instances.size() > 0) {
      this.coneCentres = new Array<Float32Array>(instances.size()).fill(null);
      this.coneTurns = new Array<Float32Array>(instances.size()).fill(null);
      for (let i = 0; i < instances.size(); i++) {
        const asObject = instances.get(i) instanceof JSONObject ? instances.getJSONObject(i) : null;
        this.coneCentres[i] = asObject != null ? this.vector3(asObject, 'pivot') : instances.getJSONArray(i).getFloatArray();
        const turn = new GhostPart(GHOST_PART_CONE, '', GHOST_GROUP_SPEAKERS);
        if (asObject != null) this.readRestRotation(asObject, turn);
        this.coneTurns[i] = Float32Array.of(turn.turnX, turn.turnY, turn.turnZ, turn.turnRadians);
      }
      // The cones all face the same way, so the first one's turn aims the shared push.
      const cones = this.parts[GHOST_PART_CONE];
      const t = this.coneTurns[0];
      const aimed = new GhostMeshBuilder().turned(cones.pushX, cones.pushY, cones.pushZ, t[0], t[1], t[2], t[3]);
      cones.push(aimed[0], aimed[1], aimed[2], cones.bulgeRadius);
    }
  }

  readRestRotation(entry: JSONObject, part: GhostPart): void {
    const rest = entry.hasKey('rest_rotation') && !entry.isNull('rest_rotation') ? entry.getJSONObject('rest_rotation') : null;
    const axis = this.vector3(rest, 'axis');
    if (axis == null || !rest.hasKey('degrees')) return;
    const length = max(1e-6, sqrt(axis[0] * axis[0] + axis[1] * axis[1] + axis[2] * axis[2]));
    part.turnX = axis[0] / length;
    part.turnY = axis[1] / length;
    part.turnZ = axis[2] / length;
    part.turnRadians = radians(rest.getFloat('degrees'));
  }

  // Appends a part's OBJ if the manifest lists it and the file exists.
  appendPart(mesh: GhostMeshBuilder, entries: JSONObject, part: GhostPart, stageCoordinates: boolean): boolean {
    const entry = this.entryFor(entries, part);
    if (entry == null || !entry.hasKey('file')) return false;
    mesh.use(part);
    const before = mesh.vertexCount();
    const x = stageCoordinates ? 0 : part.pivotX;
    const y = stageCoordinates ? 0 : part.pivotY;
    const z = stageCoordinates ? 0 : part.pivotZ;
    const found = mesh.appendObj(this.MESH_FOLDER + entry.getString('file'), x, y, z, part.turnX, part.turnY, part.turnZ, part.turnRadians);
    if (!found) {
      println('[GhostBand] missing ' + entry.getString('file') + ', placeholder used');
      return false;
    }
    if (stageCoordinates) {
      this.moveMicVertices(mesh, before);
      this.groupByNearestInstrument(mesh, before);
    }
    const emissive = entry.hasKey('emissive') && !entry.isNull('emissive') && entry.getBoolean('emissive');
    if (emissive) for (let i = before; i < mesh.vertexCount(); i++) mesh.looks[i * 2 + 1] = 1;
    return true;
  }

  // Speaker cones: one OBJ, drawn at every listed centre.
  appendCones(mesh: GhostMeshBuilder, entries: JSONObject): boolean {
    const entry = this.entryFor(entries, this.parts[GHOST_PART_CONE]);
    if (entry == null || !entry.hasKey('file') || this.coneTurns == null) return false;
    for (let i = 0; i < this.coneCentres.length; i++) {
      const at = this.coneCentres[i];
      const turn = this.coneTurns[i];
      mesh.useWithPartPivotXPivotYPivotZ(this.parts[GHOST_PART_CONE], at[0], at[1], at[2]);
      if (!mesh.appendObj(this.MESH_FOLDER + entry.getString('file'), at[0], at[1], at[2], turn[0], turn[1], turn[2], turn[3]))
        return false;
    }
    return true;
  }

  // The mic stood right in the camera's line to the speakers and hid them, so the
  // whole mic (stand in static.obj and neon.obj, head, beam) moves a little left and forward.
  readonly MIC_SHIFT_X = -0.55;
  readonly MIC_SHIFT_Z = 0.1;
  readonly MIC_STAND_RADIUS = 0.17; // every static vertex this close to the stand's pole is part of the mic
  micOldX = NaN;
  micOldZ = 0;

  moveMicAside(): void {
    const head = this.parts[GHOST_PART_MIC_HEAD];
    this.micOldX = head.pivotX;
    this.micOldZ = head.pivotZ;
    head.pivot(head.pivotX + this.MIC_SHIFT_X, head.pivotY, head.pivotZ + this.MIC_SHIFT_Z);
  }
  moveMicVertices(mesh: GhostMeshBuilder, from: number): void {
    if (Number.isNaN(this.micOldX)) return;
    for (let i = from; i < mesh.vertexCount(); i++) {
      const x = mesh.positions[i * 3];
      const z = mesh.positions[i * 3 + 2];
      if (dist(x, z, this.micOldX, this.micOldZ) > this.MIC_STAND_RADIUS) continue;
      mesh.positions[i * 3] = x + this.MIC_SHIFT_X;
      mesh.positions[i * 3 + 2] = z + this.MIC_SHIFT_Z;
      mesh.pivots[i * 3] = mesh.pivots[i * 3] + this.MIC_SHIFT_X;
      mesh.pivots[i * 3 + 2] = mesh.pivots[i * 3 + 2] + this.MIC_SHIFT_Z;
    }
  }

  // Blender's static.obj holds every still piece; colour each vertex's rim by
  // the instrument it stands closest to (kit, speakers, mic), or the stage.
  groupByNearestInstrument(mesh: GhostMeshBuilder, from: number): void {
    const NEAR_ENOUGH = 1.6;
    const kitX = this.parts[GHOST_PART_SNARE_SKIN].pivotX;
    const kitZ = this.parts[GHOST_PART_SNARE_SKIN].pivotZ;
    const speakerX = this.coneCentres[0][0];
    const speakerZ = this.coneCentres[0][2];
    const micX = this.parts[GHOST_PART_MIC_HEAD].pivotX;
    const micZ = this.parts[GHOST_PART_MIC_HEAD].pivotZ;
    for (let i = from; i < mesh.vertexCount(); i++) {
      const x = mesh.positions[i * 3];
      const z = mesh.positions[i * 3 + 2];
      const toKit = dist(x, z, kitX, kitZ);
      const toSpeakers = dist(x, z, speakerX, speakerZ);
      const toMic = dist(x, z, micX, micZ);
      let group = GHOST_GROUP_STAGE;
      let nearest = NEAR_ENOUGH;
      if (toKit < nearest) {
        nearest = toKit;
        group = GHOST_GROUP_KIT;
      }
      if (toSpeakers < nearest) {
        nearest = toSpeakers;
        group = GHOST_GROUP_SPEAKERS;
      }
      if (toMic < nearest) group = GHOST_GROUP_MIC;
      mesh.looks[i * 2] = group;
    }
  }

  // The stage platform (always built here, not in Blender) with a neon front edge.
  buildFloor(mesh: GhostMeshBuilder): void {
    const LEFT = -4.6;
    const RIGHT = 4.6;
    const BACK = -3.2;
    const FRONT = 2.3;
    const THICKNESS = 0.35;
    const STRIP = 0.03;
    mesh.use(this.parts[GHOST_PART_FLOOR]);
    mesh.colour(0x0f0c13);
    mesh.quad(LEFT, 0, FRONT, RIGHT, 0, FRONT, RIGHT, 0, BACK, LEFT, 0, BACK);
    mesh.use(this.parts[GHOST_PART_STATIC]);
    mesh.group = GHOST_GROUP_STAGE;
    mesh.colour(0x0c0a10);
    mesh.quad(LEFT, -THICKNESS, FRONT, RIGHT, -THICKNESS, FRONT, RIGHT, 0, FRONT, LEFT, 0, FRONT);
    mesh.use(this.parts[GHOST_PART_NEON]);
    mesh.emissive = true;
    mesh.colour(0xffffff);
    mesh.box(0, -STRIP, FRONT + STRIP / 2, RIGHT - LEFT, STRIP, STRIP);
    mesh.box(0, STRIP / 2, BACK + 1.1, RIGHT - LEFT - 1.2, STRIP, STRIP); // a dim far line, for depth
  }

  buildPlaceholderStatic(mesh: GhostMeshBuilder): void {
    const SIDES = 24;
    const THIN_SIDES = 8;
    const SHELL = 0x3a1734;
    const CHROME = 0x6c6c78;
    const CABINET = 0x141318;
    const GRILLE = 0x24232a;
    const kick = this.parts[GHOST_PART_KICK_SKIN];
    const snare = this.parts[GHOST_PART_SNARE_SKIN];
    const hat = this.parts[GHOST_PART_HIHAT];
    const crash = this.parts[GHOST_PART_CYMBAL];
    const mic = this.parts[GHOST_PART_MIC_HEAD];
    mesh.use(this.parts[GHOST_PART_STATIC]);
    mesh.group = GHOST_GROUP_KIT;
    // Kick drum shell, back skin and a neon hoop.
    mesh.colour(SHELL);
    mesh.tube(kick.pivotX, kick.pivotY, kick.pivotZ - 0.4, kick.pivotX, kick.pivotY, kick.pivotZ - 0.005, 0.28, SIDES, false);
    mesh.colour(0xbab4aa);
    mesh.disc(kick.pivotX, kick.pivotY, kick.pivotZ - 0.4, 0, 0, -1, 0.28, 0, 1, SIDES);
    mesh.emissive = true;
    mesh.colour(0xffffff);
    mesh.tube(kick.pivotX, kick.pivotY, kick.pivotZ - 0.02, kick.pivotX, kick.pivotY, kick.pivotZ + 0.005, 0.292, SIDES, false);
    mesh.emissive = false;
    // Snare shell and stand.
    mesh.colour(SHELL);
    mesh.tube(snare.pivotX, snare.pivotY - 0.14, snare.pivotZ, snare.pivotX, snare.pivotY - 0.003, snare.pivotZ, 0.18, SIDES, false);
    mesh.colour(CHROME);
    mesh.tube(snare.pivotX, 0, snare.pivotZ, snare.pivotX, snare.pivotY - 0.14, snare.pivotZ, 0.012, THIN_SIDES, false);
    // Floor tom, so the kit reads as a kit.
    mesh.colour(SHELL);
    mesh.tube(-1.75, 0.1, -1.45, -1.75, 0.5, -1.45, 0.2, SIDES, true);
    // Cymbal stands (tip just below each pivot).
    mesh.colour(CHROME);
    mesh.tube(hat.pivotX, 0, hat.pivotZ, hat.pivotX, hat.pivotY - 0.03, hat.pivotZ, 0.01, THIN_SIDES, false);
    mesh.tube(crash.pivotX, 0, crash.pivotZ, crash.pivotX, crash.pivotY - 0.02, crash.pivotZ, 0.01, THIN_SIDES, false);
    // Speaker stack: two cabinets, front at z = -0.95.
    mesh.group = GHOST_GROUP_SPEAKERS;
    mesh.colour(CABINET);
    mesh.box(2.4, 0.45, -1.2, 0.6, 0.9, 0.5);
    mesh.box(2.4, 1.35, -1.2, 0.6, 0.9, 0.5);
    mesh.colour(GRILLE);
    for (const c of this.coneCentres) mesh.disc(c[0], c[1], c[2] - 0.005, 0, 0, 1, 0.2, 0, 1, SIDES);
    mesh.emissive = true;
    mesh.colour(0xffffff);
    mesh.box(2.4, 0.9, -0.948, 0.6, 0.012, 0.012);
    mesh.box(2.4, 1.8, -0.948, 0.6, 0.012, 0.012);
    mesh.emissive = false;
    // Mic stand: round base, pole, a short angled handle.
    mesh.group = GHOST_GROUP_MIC;
    mesh.colour(CHROME);
    mesh.disc(mic.pivotX, 0.01, mic.pivotZ, 0, 1, 0, 0.14, 0, 1, SIDES);
    mesh.tube(mic.pivotX, 0, mic.pivotZ, mic.pivotX, mic.pivotY - 0.25, mic.pivotZ, 0.011, THIN_SIDES, false);
    mesh.colour(0x1c1c22);
    mesh.tube(mic.pivotX, mic.pivotY - 0.25, mic.pivotZ, mic.pivotX, mic.pivotY - 0.05, mic.pivotZ + 0.03, 0.018, THIN_SIDES, true);
  }

  buildPlaceholderKickSkin(mesh: GhostMeshBuilder): void {
    const skin = this.parts[GHOST_PART_KICK_SKIN];
    mesh.use(skin);
    mesh.colour(0xcfc8bc);
    mesh.disc(skin.pivotX, skin.pivotY, skin.pivotZ, 0, 0, 1, skin.bulgeRadius, 0, 6, 28);
  }

  buildPlaceholderBeater(mesh: GhostMeshBuilder): void {
    const part = this.parts[GHOST_PART_BEATER];
    mesh.use(part);
    const x = part.pivotX;
    const y = part.pivotY;
    const z = part.pivotZ;
    mesh.colour(0x6c6c78);
    mesh.tube(x, y, z, x, y + 0.32, z, 0.007, 6, false);
    mesh.colour(0xd8d0c4);
    mesh.ball(x, y + 0.34, z, 0.035, 5, 8);
    mesh.colour(0x2a2a30);
    mesh.box(x, 0.015, z - 0.12, 0.09, 0.02, 0.28); // the pedal plate stays with the beater, it is tiny
  }

  buildPlaceholderSnareSkin(mesh: GhostMeshBuilder): void {
    const skin = this.parts[GHOST_PART_SNARE_SKIN];
    mesh.use(skin);
    mesh.colour(0xd6d0c6);
    mesh.disc(skin.pivotX, skin.pivotY, skin.pivotZ, 0, 1, 0, skin.bulgeRadius, 0, 5, 24);
  }

  // A brass dish (two for the hi-hat), slightly domed, with a neon edge.
  buildPlaceholderCymbal(mesh: GhostMeshBuilder, part: GhostPart, radius: number, pair: boolean): void {
    const DOME = 0.02;
    mesh.use(part);
    mesh.colour(0x9c7a34);
    mesh.disc(part.pivotX, part.pivotY, part.pivotZ, 0, 1, 0, radius, -DOME, 3, 28);
    mesh.disc(part.pivotX, part.pivotY - 0.002, part.pivotZ, 0, -1, 0, radius, DOME, 3, 28);
    if (pair) {
      mesh.disc(part.pivotX, part.pivotY - 0.03, part.pivotZ, 0, -1, 0, radius, DOME, 3, 28);
      mesh.disc(part.pivotX, part.pivotY - 0.028, part.pivotZ, 0, 1, 0, radius, -DOME, 3, 28);
    }
    mesh.emissive = true;
    mesh.colour(0xffffff);
    mesh.tube(part.pivotX, part.pivotY - 0.004, part.pivotZ, part.pivotX, part.pivotY + 0.002, part.pivotZ, radius, 28, false);
    mesh.emissive = false;
  }

  buildPlaceholderCones(mesh: GhostMeshBuilder): void {
    for (const c of this.coneCentres) {
      mesh.useWithPartPivotXPivotYPivotZ(this.parts[GHOST_PART_CONE], c[0], c[1], c[2]);
      mesh.colour(0x2c2b33);
      mesh.disc(c[0], c[1], c[2], 0, 0, 1, this.parts[GHOST_PART_CONE].bulgeRadius, 0.06, 4, 24);
      mesh.colour(0x7a7884);
      mesh.disc(c[0], c[1], c[2] + 0.002, 0, 0, 1, 0.045, -0.02, 2, 16); // dust cap
    }
  }

  buildPlaceholderMicHead(mesh: GhostMeshBuilder): void {
    const head = this.parts[GHOST_PART_MIC_HEAD];
    mesh.use(head);
    mesh.colour(0x9a9aa6);
    mesh.ball(head.pivotX, head.pivotY, head.pivotZ + 0.03, 0.05, 8, 14);
  }

  // Three soft light cones hanging from an unseen truss, one per instrument.
  buildBeams(pg: PGraphics): PShape {
    const TRUSS_HEIGHT = 4.4;
    const FLOOR_RADIUS = 0.95;
    const SOURCE_RADIUS = 0.06;
    const SIDES = 20;
    const targets: Float32Array[] = [
      Float32Array.of(this.parts[GHOST_PART_SNARE_SKIN].pivotX - 0.2, this.parts[GHOST_PART_SNARE_SKIN].pivotZ + 0.2),
      Float32Array.of(this.coneCentres[0][0], this.coneCentres[0][2] + 0.4),
      Float32Array.of(this.parts[GHOST_PART_MIC_HEAD].pivotX, this.parts[GHOST_PART_MIC_HEAD].pivotZ),
    ];
    const sourceOffsetX: Float32Array = Float32Array.of(0.4, -0.5, -0.3);
    const shape = pg.createShape();
    shape.beginShape(TRIANGLES);
    shape.noStroke();
    shape.fill(255);
    for (let beam = 0; beam < targets.length; beam++) {
      const topX = targets[beam][0] + sourceOffsetX[beam];
      const topZ = targets[beam][1] - 0.8;
      const bottomX = targets[beam][0];
      const bottomZ = targets[beam][1];
      for (let i = 0; i < SIDES; i++) {
        const a0 = (TWO_PI * i) / SIDES;
        const a1 = (TWO_PI * (i + 1)) / SIDES;
        const ring: Float32Array[] = [
          Float32Array.of(topX + cos(a0) * SOURCE_RADIUS, TRUSS_HEIGHT, topZ + sin(a0) * SOURCE_RADIUS, 0, cos(a0), sin(a0)),
          Float32Array.of(bottomX + cos(a0) * FLOOR_RADIUS, 0, bottomZ + sin(a0) * FLOOR_RADIUS, 1, cos(a0), sin(a0)),
          Float32Array.of(bottomX + cos(a1) * FLOOR_RADIUS, 0, bottomZ + sin(a1) * FLOOR_RADIUS, 1, cos(a1), sin(a1)),
          Float32Array.of(topX + cos(a1) * SOURCE_RADIUS, TRUSS_HEIGHT, topZ + sin(a1) * SOURCE_RADIUS, 0, cos(a1), sin(a1)),
        ];
        const order: Int32Array = Int32Array.of(0, 1, 2, 0, 2, 3);
        for (const k of order) {
          shape.attrib('beam', beam, ring[k][3]); // which beam, 0 at the lamp .. 1 on the floor
          shape.normal(ring[k][4], 0, ring[k][5]);
          shape.vertex(ring[k][0], ring[k][1], ring[k][2]);
        }
      }
    }
    shape.endShape();
    return shape;
  }

  // ── Every frame ────────────────────────────────────────────────────────────

  drawScene(pg: PGraphics): void {
    if (this.stageShader == null) this.onEnter();
    if (this.stage == null) this.buildStage(pg);
    const dt = frameClock.frameSeconds;
    this.time += dt;
    this.listen(dt);
    this.fillUniforms();
    this.cast.pose();
    this.render(pg);
  }

  listen(dt: number): void {
    // Bring existing motion to this frame before applying contacts at time.
    this.kickSkin.advance(dt);
    this.beater.advance(dt);
    this.snareSkin.advance(dt);
    this.hihat.advance(dt);
    this.cymbal.advance(dt);
    const flashFade = exp(-dt * this.FLASH_FADE_PER_SECOND);
    this.kickFlash *= flashFade;
    this.snareFlash *= flashFade;
    this.hatsFlash *= flashFade;
    this.ringAge += dt;

    this.kickTrust.update(app.analyzer.kick, dt);
    this.snareTrust.update(app.analyzer.snare, dt);
    this.hatsTrust.update(app.analyzer.hats, dt);
    this.bassTrust.update(app.analyzer.bassLine, dt);
    this.vocalTrust.update(app.analyzer.vocals, dt);
    const strength = this.response.value;
    // Before the band plays along, the kick drum reacts to detected kicks.
    if (this.kickTrust.hitNow && !this.performer.kickFromGrid()) {
      const sure = 0.25 + 0.75 * this.kickTrust.trust;
      this.kickSkin.strike(this.KICK_SKIN_PUSH * strength * sure);
      this.beater.strike(this.BEATER_SWING * min(1.2, strength) * sure);
      this.kickFlash = max(this.kickFlash, sure);
      this.ringAge = 0;
      this.ringStrength = sure;
    }
    this.perform(dt); // snare, hi-hat and crash: played by the ghost hands
    this.playScheduledKick(dt, strength);
    // Speaker cones follow the bass line level: fast out, slower back.
    // The bass lane is the least reliable one, so the kick also shoves the cones (real speakers do that too).
    const bass = constrain(
      this.bassTrust.lift() * (this.UNSURE_DRIFT + (1 - this.UNSURE_DRIFT) * this.bassTrust.calmness()) * this.bassTrust.presence() +
        this.KICK_SHARE_OF_CONES * this.kickFlash,
      0,
      1,
    );
    const rate = bass > this.conePush ? this.CONE_ATTACK_PER_SECOND : this.CONE_RELEASE_PER_SECOND;
    this.conePush += (bass - this.conePush) * (1 - exp(-dt * rate));
    this.cameraOrbit = lerp(this.cameraOrbit, this.orbit.value, ease(this.CAMERA_FOLLOW));
  }

  fillUniforms(): void {
    const strength = this.response.value;
    for (let i = 0; i < GHOST_PART_COUNT; i++) {
      const part = this.parts[i];
      this.setVector(this.swing, i, part.axisX, part.axisY, part.axisZ, 0);
      this.setVector(this.push, i, part.pushX, part.pushY, part.pushZ, 0);
      this.partGlow[i] = 0;
    }
    // Unsure lanes still drift with their slow average, but gently.
    const kickDrift = (1 - this.kickTrust.trust) * this.UNSURE_DRIFT * this.kickTrust.softLevel * this.SKIN_MOST_BULGE * strength;
    const snareDrift = (1 - this.snareTrust.trust) * this.UNSURE_DRIFT * this.snareTrust.softLevel * this.SKIN_MOST_BULGE * strength;
    const kickMost = this.limit(this.parts[GHOST_PART_KICK_SKIN].mostPush, this.SKIN_MOST_BULGE);
    const snareMost = this.limit(this.parts[GHOST_PART_SNARE_SKIN].mostPush, this.SKIN_MOST_BULGE);
    this.push[GHOST_PART_KICK_SKIN * 4 + 3] = constrain(this.kickSkin.offset + kickDrift, -kickMost * 0.5, kickMost);
    this.push[GHOST_PART_SNARE_SKIN * 4 + 3] = constrain(this.snareSkin.offset + snareDrift, -snareMost * 0.5, snareMost);
    this.push[GHOST_PART_CONE * 4 + 3] =
      this.conePush * this.limit(this.parts[GHOST_PART_CONE].mostPush, this.CONE_TRAVEL) * min(1.4, strength);
    const beaterPart = this.parts[GHOST_PART_BEATER];
    this.swing[GHOST_PART_BEATER * 4 + 3] =
      beaterPart.restAngle + beaterPart.strikeSign * max(this.beater.offset, this.BEATER_FURTHEST_BACK);
    const hihatMost = this.limit(this.parts[GHOST_PART_HIHAT].mostSwing, this.CYMBAL_MOST_TILT);
    const cymbalMost = this.limit(this.parts[GHOST_PART_CYMBAL].mostSwing, this.CYMBAL_MOST_TILT);
    this.swing[GHOST_PART_HIHAT * 4 + 3] = constrain(this.hihat.offset, -hihatMost, hihatMost);
    this.swing[GHOST_PART_CYMBAL * 4 + 3] = constrain(this.cymbal.offset, -cymbalMost, cymbalMost);

    // Glow: a sure hit flashes; an unsure lane glows softly from its slow average.
    const breath = 0.5 + 0.5 * sin((TWO_PI * this.time) / this.IDLE_BREATH_SECONDS);
    this.partGlow[GHOST_PART_KICK_SKIN] = this.kickFlash + (1 - this.kickTrust.trust) * 0.5 * this.kickTrust.softLevel;
    this.partGlow[GHOST_PART_BEATER] = this.kickFlash * 0.6;
    this.partGlow[GHOST_PART_SNARE_SKIN] = this.snareFlash + (1 - this.snareTrust.trust) * 0.5 * this.snareTrust.softLevel;
    this.partGlow[GHOST_PART_HIHAT] = this.hatsFlash + (1 - this.hatsTrust.trust) * 0.4 * this.hatsTrust.softLevel;
    this.partGlow[GHOST_PART_CYMBAL] = this.hatsFlash * 0.7 + (1 - this.hatsTrust.trust) * 0.3 * this.hatsTrust.softLevel;
    this.partGlow[GHOST_PART_CONE] = this.conePush * 0.8;
    const voice = 0.25 * this.vocalTrust.softLevel + 0.75 * this.vocalTrust.lift(); // a dim presence, brighter when the voice rises
    this.partGlow[GHOST_PART_MIC_HEAD] = 2.2 * voice * (this.UNSURE_DRIFT + (1 - this.UNSURE_DRIFT) * this.vocalTrust.calmness());
    for (let i = 0; i < GHOST_PART_COUNT; i++) this.partGlow[i] *= min(1.4, strength);

    // Neon colours: kit at the chosen hue, speakers opposite, mic warm in between.
    const baseHue = this.hue.value;
    this.neon(this.groupColour, GHOST_GROUP_KIT, baseHue, 0.8, 1, 0.35 + 0.15 * breath);
    this.neon(this.groupColour, GHOST_GROUP_SPEAKERS, baseHue - 0.36, 0.85, 1, 0.3 + 0.4 * this.conePush);
    this.neon(this.groupColour, GHOST_GROUP_MIC, baseHue + 0.24, 0.7, 1, 0.3 + 0.15 * breath);
    this.neon(this.groupColour, GHOST_GROUP_STAGE, baseHue - 0.12, 0.6, 0.9, 0.25 + 0.25 * app.analyzer.master);
    this.neon(this.beamColour, 0, baseHue, 0.7, 1, 0.1 + 0.35 * this.kickFlash + 0.05 * breath);
    this.neon(this.beamColour, 1, baseHue - 0.36, 0.7, 1, 0.08 + 0.3 * this.conePush);
    this.neon(this.beamColour, 2, baseHue + 0.24, 0.5, 1, 0.08 + (0.35 * this.partGlow[GHOST_PART_MIC_HEAD]) / 2.2);
    // The ghosts take a cooler shade of the kit's neon (rgb, w unused).
    this.neon(this.ghostTint, 0, baseHue + this.GHOST_HUE_SHIFT, 0.55, 1, 0);
  }

  // The manifest's limit when it gives one, else the scene's own.
  limit(fromManifest: number, sceneDefault: number): number {
    return fromManifest > 0 ? fromManifest : sceneDefault;
  }

  setVector(into: Float32Array, index: number, x: number, y: number, z: number, w: number): void {
    into[index * 4] = x;
    into[index * 4 + 1] = y;
    into[index * 4 + 2] = z;
    into[index * 4 + 3] = w;
  }

  // Hue/saturation/brightness (all 0..1) to RGB, written in place.
  neon(into: Float32Array, index: number, h: number, saturation: number, brightness: number, glow: number): void {
    h = h - floor(h);
    const sector = h * 6;
    const f = sector - floor(sector);
    const p = brightness * (1 - saturation);
    const q = brightness * (1 - saturation * f);
    const t = brightness * (1 - saturation * (1 - f));
    const which = floor(sector) % 6;
    const r = which === 0 || which === 5 ? brightness : which === 1 ? q : which === 4 ? t : p;
    const g = which === 1 || which === 2 ? brightness : which === 0 ? t : which === 3 ? q : p;
    const b = which === 3 || which === 4 ? brightness : which === 2 ? t : which === 5 ? q : p;
    this.setVector(into, index, r, g, b, glow);
  }

  render(pg: PGraphics): void {
    const yaw =
      this.CAMERA_SIDE_ANGLE +
      this.cameraOrbit * this.CAMERA_ORBIT_RANGE +
      this.CAMERA_SWAY * sin((TWO_PI * this.time) / this.SWAY_SECONDS);
    const height = this.CAMERA_HEIGHT + this.CAMERA_HEIGHT_SWAY * sin((TWO_PI * this.time) / this.HEIGHT_SECONDS);
    const distance = this.CAMERA_DISTANCE + this.CAMERA_DISTANCE_SWAY * sin((TWO_PI * this.time) / this.DISTANCE_SECONDS);
    const lookX = this.LOOK_CENTRE + this.LOOK_WANDER * sin((TWO_PI * this.time) / this.WANDER_SECONDS);
    // Aim a little to the right of the band, so it sits off-centre in the picture.
    const rightX = cos(yaw);
    const rightZ = -sin(yaw);
    const aimX = lookX + rightX * this.COMPOSITION_SHIFT;
    const aimZ = this.LOOK_DEPTH + rightZ * this.COMPOSITION_SHIFT;
    const eyeX = lookX + sin(yaw) * distance;
    const eyeZ = this.LOOK_DEPTH + cos(yaw) * distance;

    pg.pushStyle();
    pg.pushMatrix();
    try {
      pg.background(0);
      pg.hint(DISABLE_DEPTH_TEST);
      pg.noLights();
      pg.noStroke();
      pg.fill(255);
      this.backdropShader.set('resolution', pg.pixelWidth, pg.pixelHeight);
      this.backdropShader.set('look', this.time, this.haze.value, yaw, app.analyzer.master);
      this.backdropShader.set('kitColour', this.groupColour[0], this.groupColour[1], this.groupColour[2]);
      this.backdropShader.set('speakerColour', this.groupColour[4], this.groupColour[5], this.groupColour[6]);
      pg.shader(this.backdropShader);
      pg.rect(0, 0, pg.width, pg.height);
      pg.resetShader();
      pg.hint(ENABLE_DEPTH_TEST);

      // Stage coordinates are Y up in metres; Processing is Y down, so flip once here.
      pg.perspective(this.FIELD_OF_VIEW, pg.width / pg.height, this.NEAR_CLIP, this.FAR_CLIP);
      pg.camera(eyeX, -height, eyeZ, aimX, -this.LOOK_HEIGHT, aimZ, 0, 1, 0);
      pg.scale(1, -1, 1);
      pg.lights();
      this.stageShader.set('swing', this.swing, 4);
      this.stageShader.set('push', this.push, 4);
      this.stageShader.set('partGlow', this.partGlow, 1);
      this.stageShader.set('groupColour', this.groupColour, 4);
      this.stageShader.set(
        'ring',
        this.ringX,
        this.ringZ,
        this.ringAge * this.RING_SPEED,
        this.ringStrength * exp(-this.ringAge * this.RING_FADE_PER_SECOND) * min(1.4, this.response.value),
      );
      this.stageShader.set('haze', this.haze.value);
      pg.shader(this.stageShader);
      pg.shapeMode(CORNER);
      pg.shape(this.stage);
      pg.resetShader();

      // Ghosts and light beams: added on top like light. Solid drums still hide
      // them (depth test on), but they never hide anything (depth mask off).
      pg.blendMode(ADD);
      pg.hint(DISABLE_DEPTH_MASK);
      this.ghostShader.set('tint', this.ghostTint[0], this.ghostTint[1], this.ghostTint[2]);
      this.ghostShader.set('look', this.time, this.performer.presence, this.haze.value, this.ghostGlow.value);
      this.cast.draw(pg, this.ghostShader);
      this.beamShader.set('beamColour', this.beamColour, 4);
      this.beamShader.set('haze', this.haze.value);
      pg.shader(this.beamShader);
      pg.shape(this.beams);
      pg.resetShader();
      pg.hint(ENABLE_DEPTH_MASK);
      pg.blendMode(BLEND);
    } finally {
      pg.resetShader();
      pg.noLights();
      pg.blendMode(BLEND);
      pg.hint(ENABLE_DEPTH_MASK);
      pg.camera();
      pg.perspective();
      pg.popMatrix();
      pg.popStyle();
    }
  }

  // ── Input ──────────────────────────────────────────────────────────────────

  // Everything plays at once: a ghostly "boo" for the A button, Space or a click.
  spook(): void {
    this.kickSkin.strike(this.KICK_SKIN_PUSH * this.response.value);
    this.beater.strike(this.BEATER_SWING);
    this.snareSkin.strike(this.SNARE_SKIN_PUSH * this.response.value);
    this.hihat.strike(this.HIHAT_TILT * this.response.value);
    this.cymbal.strike(this.CYMBAL_TILT * this.response.value);
    this.kickFlash = this.snareFlash = this.hatsFlash = 1;
    this.ringAge = 0;
    this.ringStrength = 1;
    this.performer.spook(this.time);
  }

  applyController(c: Controller): void {
    // Controller axes are in screen coordinates, including the virtual pad.
    this.orbit.nudgeNorm(((2 * c.lx) / app.width - 1) * 0.02);
    this.response.nudgeNorm((1 - (2 * c.ry) / app.height) * 0.016);
    this.hue.nudgeNorm(((2 * c.rx) / app.width - 1) * 0.008);
    if (c.aJustPressed) this.spook();
  }
  claimsKey(k: string): boolean {
    return ' jlkuyrx'.indexOf(k) >= 0;
  }
  handleKey(k: string): void {
    if (k === ' ' && !app.clickForwardedAsSpace) this.spook();
    if (k === 'j' || k === 'l') this.orbit.nudgeNorm(k === 'j' ? -0.08 : 0.08);
    if (k === 'k' || k === 'u') this.hue.nudgeNorm(k === 'k' ? -0.04 : 0.04);
    if (k === 'y' || k === 'r') this.response.nudgeNorm(k === 'y' ? -0.1 : 0.1);
    if (k === 'x') for (const param of this.params) param.reset();
  }
  handleMousePressed(button: number, x: number, y: number): void {
    if (button === LEFT) this.spook();
  }
  handleMouseDragged(button: number, x: number, y: number): void {
    this.orbit.nudgeNorm((app.mouseX - app.pmouseX) * 0.002);
  }

  getCodeLines(): string[] {
    return [
      'Ghost Band   ' + (this.meshesFromBlender ? 'Blender stage' : 'placeholder stage'),
      'trust  kick ' +
        nf(this.kickTrust.trust, 1, 2) +
        '  snare ' +
        nf(this.snareTrust.trust, 1, 2) +
        '  hats ' +
        nf(this.hatsTrust.trust, 1, 2),
      'ghosts ' + this.cast.source + ', ' + this.cast.limbs.length + ' limbs, ' + this.cast.triangles + ' triangles',
      'drummer ' + this.performer.status(),
      'groove  hats ' +
        this.performer.groove.patternLine(GHOST_LEARN_HATS) +
        '  snare ' +
        this.performer.groove.patternLine(GHOST_LEARN_SNARE) +
        '  kick ' +
        this.performer.groove.patternLine(GHOST_LEARN_KICK) +
        '   (x learned, o basic)',
      'Space boo   j/l orbit   k/u hue   y/r response   x reset',
    ];
  }
  getControllerLayout(): ControllerLayout[] {
    return [
      new ControllerLayout('LStick', 'Camera orbit'),
      new ControllerLayout('RStick', 'Neon hue / response'),
      new ControllerLayout('A', 'Everything plays at once'),
    ];
  }
}
