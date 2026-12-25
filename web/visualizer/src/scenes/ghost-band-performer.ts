import { newTick } from '../core/frame-clock';
import { TWO_PI, constrain, cos, dist, exp, int, lerp, max, min, nf, pow, println, sin, sqrt } from '../processing/index';
import { floorMod } from '../processing/java';
import { GhostCast, GhostLimb } from './ghost-band-character';
import {
  GHOST_LEARN_ACCENT,
  GHOST_LEARN_HATS,
  GHOST_LEARN_KICK,
  GHOST_LEARN_SNARE,
  GHOST_SLOTS_PER_BAR,
  GHOST_SLOTS_PER_BEAT,
  GHOST_TICK_SECONDS,
  GhostBeatGrid,
  GhostGrooveMemory,
  GhostLockJudge,
  GhostTempoSource,
  GhostTimingLog,
  MILLISECONDS_PER_SECOND_F,
} from './ghost-band-groove';
import { GhostSpring } from './ghost-band-rig';

// GhostBandPerformer - the ghost drummer: plays ALONG with the music on the
// beat grid, like a session drummer joining a DJ set.
//
// Why not react to each detected hit? A hit is detected after it sounds
// (an audio block plus a tick, ~30 ms), and a stroke needs ~100-400 ms of
// wind-up to read as a stroke. Chasing hits is always late and jittery. A
// real drummer instead listens, finds the pulse, counts in, and then plays a
// groove on the pulse: every stroke is SCHEDULED on a predicted grid moment,
// the stick lifts early and the contact lands on the beat.
//
// States (GhostBandGroove.pde has the grid, lock judge and groove memory):
//   LISTENING   hands float, sway and nod to the beat; instruments only
//               shiver softly by themselves. At least 5 s per new tempo.
//   COUNT_IN    sure enough for a while: the sticks click together on the
//               four beats before a downbeat ("1, 2, 3, 4").
//   LOCKED      play the learned groove (or hats on 8ths, snare on 2 and 4)
//               on the grid; the kick pedal too. Detected hits only teach the
//               pattern and confirm the lock. Big accents crash on a downbeat.
//   BACKING_OFF confidence dropped or the tempo changed: strokes in flight
//               finish, then only light hats on the beat (if the grid is still
//               believable), then listen again and rejoin with a count-in.
// Hysteresis everywhere: a higher bar to join than to stay, and each change
// must hold for a while, so the state never flickers.
//
// Which limb takes a stroke comes from the character file (each limb lists the
// parts it can play, preferred first) and a cost: distance, "still busy with
// the last stroke", and "would cross another limb".

export const GHOST_LANE_SNARE = 0;

export const GHOST_LANE_HATS = 1;

export const GHOST_LANE_ACCENT = 2;

export const GHOST_LANE_COUNT = 3;
export const GHOST_LANE_NAMES: string[] = ['snare', 'hats', 'accent'];
// The performer mapping: lane -> the part it strikes. A character file can override it
// with performer: { lanes: { snare: "snare_skin", ... } }.
export const GHOST_LANE_DEFAULT_PARTS: string[] = ['snare_skin', 'hihat_top', 'crash'];
export const GHOST_LANE_LEARNS: Int32Array = Int32Array.of(GHOST_LEARN_SNARE, GHOST_LEARN_HATS, GHOST_LEARN_ACCENT); // lane -> groove memory lane
export const GHOST_NO_SLOT = -0x80000000;

export const GHOST_LISTENING = 0;

export const GHOST_COUNT_IN = 1;

export const GHOST_LOCKED = 2;

export const GHOST_BACKING_OFF = 3;
export const GHOST_STATE_NAMES: string[] = ['listening', 'count-in', 'locked', 'backing off'];

// State machine (seconds, confidence 0..1).
export const GHOST_LEAST_LISTEN_SECONDS = 5; // per tempo, before any count-in
export const GHOST_JOIN_CONFIDENCE = 0.65; // to start a count-in ...
export const GHOST_JOIN_HOLD_SECONDS = 1; // ... held this long
export const GHOST_STAY_CONFIDENCE = 0.4; // locked stays locked above this ...
export const GHOST_LOSE_HOLD_SECONDS = 1.2; // ... and only backs off when below it this long
export const GHOST_BACK_OFF_SECONDS = 2.5; // light hats this long before listening again
export const GHOST_LIGHT_HATS_CONFIDENCE = 0.25; // backing off: light hats only while the grid is still believable
export const GHOST_LIGHT_HATS_SHARE = 0.4;
export const GHOST_COUNT_IN_BEATS = 4;
export const GHOST_SELF_PLAY_SHARE = 0.45; // not playing along: instruments still shiver with detected hits
export const GHOST_CRASH_GRACE_SECONDS = 0.1; // an accent this soon after a downbeat crashes right away

// Stroke feel (metres, seconds).
export const GHOST_HOVER_HEIGHT = 0.11; // stick tip above the head when resting
export const GHOST_MOST_LIFT = 0.3; // the biggest wind-up
export const GHOST_LIFT_PER_SECOND_OF_GAP = 0.5; // longer gaps between hits = bigger strokes
export const GHOST_LONGEST_WIND_UP_SECONDS = 0.38;
export const GHOST_PLANNED_DOWNSTROKE_SECONDS = 0.09;
export const GHOST_DOWNSTROKE_SHARE_OF_GAP = 0.4; // fast notes: the downstroke takes at most this share of the gap
export const GHOST_STROKE_SHARE_OF_GAP = 0.85; // wind-up + downstroke fit in this share of the gap (the hand is free again in time)
export const GHOST_SHORTEST_DOWNSTROKE_SECONDS = 0.03;
export const GHOST_LONGEST_LEAD_SECONDS = GHOST_LONGEST_WIND_UP_SECONDS + GHOST_PLANNED_DOWNSTROKE_SECONDS;
export const GHOST_FASTEST_HATS_SECONDS = 0.1; // 16th hats faster than this fall back to 8ths
export const GHOST_FAST_DOWNSTROKE_SECONDS = 0.04; // crash right after a downbeat, and the "boo" button
export const GHOST_TRAVEL_SECONDS_PER_METRE = 0.05; // a fast stroke to a far part takes a little longer
export const GHOST_REBOUND_SPEED = 2.4; // metres per second upward at contact, full strength
export const GHOST_BOUNCE_HERTZ = 3.2;
export const GHOST_BOUNCE_DAMPING = 0.5;
export const GHOST_RECOVER_SECONDS = 0.16; // a limb that just struck prefers a rest
export const GHOST_FOLLOW_PER_SECOND = 9; // how fast a resting hand drifts over its next part
export const GHOST_IDLE_AFTER_SECONDS = 1.5;
export const GHOST_LIFT_BACK_SHARE = 0.35; // a lifted stick also comes back toward the player
export const GHOST_ROOT_FOLLOW_SHARE = 0.3; // the elbow follows the tip a little
export const GHOST_REACH_COMFORT = 0.92; // past this share of full reach the elbow floats toward the target
export const GHOST_SHARED_SPOT_SPREAD = 0.035; // two hands on one part hit beside each other
export const GHOST_HIT_GLOW_FADE_PER_SECOND = 7;
// Count-in clicks: the sticks meet in the air above the kit.
export const GHOST_CLICK_HEIGHT = 0.3;
export const GHOST_CLICK_TOWARD_PLAYER = 0.12;
export const GHOST_CLICK_SPREAD = 0.012;
export const GHOST_CLICK_WIND_UP_SECONDS = 0.22;
export const GHOST_CLICK_STRENGTH = 0.35;
export const GHOST_CLICK_LIFT = 0.12;
// Nodding along while listening.
export const GHOST_NOD_DEPTH = 0.045; // metres the hands dip on each beat
export const GHOST_NOD_SHARPNESS = 3; // higher = a shorter dip
export const GHOST_NOD_FROM_CONFIDENCE = 0.15;
export const GHOST_NOD_FULL_CONFIDENCE = 0.6;
export const GHOST_NOD_SETTLE_PER_SECOND = 2;

export const GHOST_HAND_FREE = 0;

export const GHOST_HAND_WINDING = 1;

export const GHOST_HAND_DOWN = 2;

// Where a stick should land on a part, kept up to date as the part swings.
export class GhostStrikePoint {
  part!: string;
  restX = 0;
  restY = 0;
  restZ = 0;
  normalX = 0;
  normalY = 1;
  normalZ = 0;
  x = 0; // live, stage metres
  y = 0;
  z = 0;
  nx = 0;
  ny = 1;
  nz = 0;
  spread = GHOST_SHARED_SPOT_SPREAD; // how far apart two hands land on it

  constructor(part: string, x: number, y: number, z: number, nx: number, ny: number, nz: number) {
    this.part = part;
    this.restX = x;
    this.restY = y;
    this.restZ = z;
    const length = max(1e-6, sqrt(nx * nx + ny * ny + nz * nz));
    this.normalX = nx / length;
    this.normalY = ny / length;
    this.normalZ = nz / length;
    this.x = x;
    this.y = y;
    this.z = z;
    this.nx = this.normalX;
    this.ny = this.normalY;
    this.nz = this.normalZ;
  }

  // Follow the part: turn the rest point and normal about the part's pivot (Rodrigues' formula).
  follow(pivotX: number, pivotY: number, pivotZ: number, axisX: number, axisY: number, axisZ: number, angle: number): void {
    const c = cos(angle);
    const s = sin(angle);
    const px = this.restX - pivotX;
    const py = this.restY - pivotY;
    const pz = this.restZ - pivotZ;
    let along = (axisX * px + axisY * py + axisZ * pz) * (1 - c);
    this.x = pivotX + px * c + (axisY * pz - axisZ * py) * s + axisX * along;
    this.y = pivotY + py * c + (axisZ * px - axisX * pz) * s + axisY * along;
    this.z = pivotZ + pz * c + (axisX * py - axisY * px) * s + axisZ * along;
    along = (axisX * this.normalX + axisY * this.normalY + axisZ * this.normalZ) * (1 - c);
    this.nx = this.normalX * c + (axisY * this.normalZ - axisZ * this.normalY) * s + axisX * along;
    this.ny = this.normalY * c + (axisZ * this.normalX - axisX * this.normalZ) * s + axisY * along;
    this.nz = this.normalZ * c + (axisX * this.normalY - axisY * this.normalX) * s + axisZ * along;
  }
}

// One limb's motion: hover, wind up, come down, bounce off.
export class GhostHand {
  limb!: GhostLimb;
  side = 0; // -1 / +1: which side of the character it is on
  idlePhase = 0;
  readonly bounce = new GhostSpring(GHOST_BOUNCE_HERTZ, GHOST_BOUNCE_DAMPING);
  mode = GHOST_HAND_FREE;
  over!: GhostStrikePoint;
  home!: GhostStrikePoint;
  lane = -1; // which instrument sounds at contact, -1 = none (clicks, "boo")
  strength = 0;
  baseX = 0; // the spot on the head it hovers over
  baseY = 0;
  baseZ = 0;
  normalX = 0;
  normalY = 1;
  normalZ = 0;
  height = 0; // tip above the head along its normal
  contactAt = 0;
  windStart = 0;
  peak = 0;
  startHeight = 0;
  plannedDown = 0;
  downStart = 0;
  downSeconds = 0;
  fromX = 0;
  fromY = 0;
  fromZ = 0;
  arc = 0;
  slot = GHOST_NO_SLOT; // the grid slot a scheduled stroke lands on
  scheduled = false;
  followsGrid = false;
  soundAtContact = false;
  lastContact = -99;
  nod = 0; // metres to dip right now (nodding to the beat)

  constructor(limb: GhostLimb, side: number, idlePhase: number) {
    this.limb = limb;
    this.side = side;
    this.idlePhase = idlePhase;
  }

  reset(now: number): void {
    this.mode = GHOST_HAND_FREE;
    this.bounce.reset();
    this.scheduled = this.followsGrid = this.soundAtContact = false;
    this.lane = -1;
    this.slot = GHOST_NO_SLOT;
    this.lastContact = now - 99;
    this.height = GHOST_HOVER_HEIGHT;
    this.limb.glow = 0;
    this.nod = 0;
    this.over = this.home;
    if (this.home != null) {
      this.spotOf(this.home);
      this.baseX = this.spotX;
      this.baseY = this.spotY;
      this.baseZ = this.spotZ;
    } else {
      this.baseX = this.limb.restTipX;
      this.baseY = this.limb.restTipY - GHOST_HOVER_HEIGHT;
      this.baseZ = this.limb.restTipZ;
    }
  }

  busy(): boolean {
    return this.mode !== GHOST_HAND_FREE;
  }

  // The spot on a part this hand aims at: the strike point, nudged to its own side.
  spotX = 0;
  spotY = 0;
  spotZ = 0;
  spotOf(point: GhostStrikePoint): void {
    this.spotX = point.x + this.side * point.spread + point.nx * this.limb.contactRadius;
    this.spotY = point.y + point.ny * this.limb.contactRadius;
    this.spotZ = point.z + point.nz * this.limb.contactRadius;
  }

  // Wind up now for a contact at `moment` (on grid slot `slot`).
  plan(
    point: GhostStrikePoint,
    lane: number,
    strength: number,
    now: number,
    moment: number,
    lift: number,
    downSeconds: number,
    slot: number,
  ): void {
    this.over = point;
    this.lane = lane;
    this.strength = strength;
    this.slot = slot;
    this.mode = GHOST_HAND_WINDING;
    this.scheduled = true;
    this.followsGrid = true;
    this.soundAtContact = lane >= 0;
    this.windStart = now;
    this.contactAt = moment;
    this.plannedDown = downSeconds;
    this.peak = max(this.height, lift);
    this.startHeight = this.height;
  }

  // Strike as fast as reads well (crash right after a downbeat, the "boo" button).
  strikeNow(point: GhostStrikePoint, lane: number, strength: number, now: number, soundAtContact: boolean): void {
    this.spotOf(point);
    const travel = dist(this.baseX, this.baseY, this.baseZ, this.spotX, this.spotY, this.spotZ);
    this.over = point;
    this.lane = lane;
    this.strength = strength;
    this.slot = GHOST_NO_SLOT;
    this.scheduled = false;
    this.followsGrid = false;
    this.soundAtContact = soundAtContact;
    this.startDown(now, GHOST_FAST_DOWNSTROKE_SECONDS + travel * GHOST_TRAVEL_SECONDS_PER_METRE, travel);
  }

  startDown(now: number, seconds: number, travel: number): void {
    this.mode = GHOST_HAND_DOWN;
    this.downStart = now;
    this.downSeconds = max(1e-3, seconds);
    this.contactAt = now + this.downSeconds;
    this.startHeight = this.height;
    this.fromX = this.baseX;
    this.fromY = this.baseY;
    this.fromZ = this.baseZ;
    this.arc = travel * 0.5; // lift over rims when moving to another part
  }

  // Advance by dt. Returns true on the frame the stick touches: the drawn frame
  // nearest the contact moment (it touches when less than half a frame is left).
  advance(now: number, dt: number, idleness: number, time: number): boolean {
    let touched = false;
    const halfFrame = dt * 0.5;
    const hover = GHOST_HOVER_HEIGHT * (1 + 0.35 * idleness * sin((TWO_PI * time) / 3.7 + this.idlePhase));
    if (this.mode === GHOST_HAND_WINDING) {
      this.followSpot(this.over, dt);
      const downAt = this.contactAt - this.plannedDown;
      const s = constrain((now - this.windStart) / max(1e-3, downAt - this.windStart), 0, 1);
      this.height = lerp(this.startHeight, this.peak, s * s * (3 - 2 * s));
      if (now + halfFrame >= downAt) this.startDown(now, this.contactAt - now, 0);
    }
    if (this.mode === GHOST_HAND_DOWN) {
      this.spotOf(this.over);
      if (now + halfFrame >= this.contactAt) {
        // Contact: the head pushes the stick back up (a bounce around the hover height).
        this.mode = GHOST_HAND_FREE;
        this.baseX = this.spotX;
        this.baseY = this.spotY;
        this.baseZ = this.spotZ;
        this.bounce.offset = -hover;
        this.bounce.speed = GHOST_REBOUND_SPEED * (0.35 + 0.65 * this.strength);
        this.height = 0;
        this.lastContact = now;
        this.limb.glow = max(this.limb.glow, 0.4 + 0.6 * this.strength);
        touched = true;
      } else {
        const s = constrain((now - this.downStart) / this.downSeconds, 0, 1);
        const travelShare = s * s * (3 - 2 * s);
        this.baseX = lerp(this.fromX, this.spotX, travelShare);
        this.baseY = lerp(this.fromY, this.spotY, travelShare);
        this.baseZ = lerp(this.fromZ, this.spotZ, travelShare);
        const falling = 1 - s;
        this.height = this.startHeight * falling * falling + this.arc * 4 * s * (1 - s); // speeds up into the head, like a whip
      }
    }
    if (this.mode === GHOST_HAND_FREE) {
      this.bounce.advance(dt);
      if (!touched) {
        const resting = now - this.lastContact > GHOST_IDLE_AFTER_SECONDS;
        const target = resting && this.home != null ? this.home : this.over;
        this.followSpot(target, dt);
        this.height = hover + this.bounce.offset - this.nod;
      }
    }
    this.limb.glow *= exp(-dt * GHOST_HIT_GLOW_FADE_PER_SECOND);
    return touched;
  }

  followSpot(point: GhostStrikePoint, dt: number): void {
    if (point == null) return;
    this.spotOf(point);
    const follow = 1 - exp(-dt * GHOST_FOLLOW_PER_SECOND);
    this.baseX += (this.spotX - this.baseX) * follow;
    this.baseY += (this.spotY - this.baseY) * follow;
    this.baseZ += (this.spotZ - this.baseZ) * follow;
    this.normalX += (point.nx - this.normalX) * follow;
    this.normalY += (point.ny - this.normalY) * follow;
    this.normalZ += (point.nz - this.normalZ) * follow;
  }

  // Aim the limb: tip over the spot, lifted along the head's normal and a little back
  // toward the player; the elbow follows and floats closer if the target is far.
  aim(idleness: number, time: number): void {
    const nl = max(1e-6, sqrt(this.normalX * this.normalX + this.normalY * this.normalY + this.normalZ * this.normalZ));
    const ux = this.normalX / nl;
    const uy = this.normalY / nl;
    const uz = this.normalZ / nl;
    const backX = this.limb.restRootX - this.baseX;
    const backZ = this.limb.restRootZ - this.baseZ;
    const bl = max(1e-6, sqrt(backX * backX + backZ * backZ));
    const lift = max(0, this.height);
    const swayX = idleness * 0.03 * sin((TWO_PI * time) / 5.3 + this.idlePhase);
    const swayZ = idleness * 0.02 * sin((TWO_PI * time) / 4.1 + this.idlePhase * 1.7);
    this.limb.tipX = this.baseX + ux * this.height + (backX / bl) * lift * GHOST_LIFT_BACK_SHARE + swayX;
    this.limb.tipY = this.baseY + uy * this.height;
    this.limb.tipZ = this.baseZ + uz * this.height + (backZ / bl) * lift * GHOST_LIFT_BACK_SHARE + swayZ;
    const floatY = idleness * 0.025 * sin((TWO_PI * time) / 6.1 + this.idlePhase);
    let rx = this.limb.restRootX + (this.limb.tipX - this.limb.restTipX) * GHOST_ROOT_FOLLOW_SHARE;
    let ry = this.limb.restRootY + (this.limb.tipY - this.limb.restTipY) * GHOST_ROOT_FOLLOW_SHARE + floatY;
    let rz = this.limb.restRootZ + (this.limb.tipZ - this.limb.restTipZ) * GHOST_ROOT_FOLLOW_SHARE;
    // Too far to reach: the ghost elbow drifts toward the target (it has no shoulder to stop it).
    const dx = this.limb.tipX - rx;
    const dy = this.limb.tipY - ry;
    const dz = this.limb.tipZ - rz;
    const distance = sqrt(dx * dx + dy * dy + dz * dz);
    const comfortable = this.limb.reach() * GHOST_REACH_COMFORT;
    if (distance > comfortable) {
      const shift = min(distance - comfortable, this.limb.rootTravel) / distance;
      rx += dx * shift;
      ry += dy * shift;
      rz += dz * shift;
    }
    this.limb.rootX = rx;
    this.limb.rootY = ry;
    this.limb.rootZ = rz;
  }
}

export class GhostPerformer {
  hands: GhostHand[] = new Array<GhostHand>(0).fill(null);
  readonly lanePoint: GhostStrikePoint[] = new Array<GhostStrikePoint>(GHOST_LANE_COUNT).fill(null);
  clickPoint!: GhostStrikePoint;
  readonly tempo = new GhostTempoSource();
  readonly grid = new GhostBeatGrid();
  readonly judge = new GhostLockJudge();
  readonly groove = new GhostGrooveMemory();
  readonly timing = new GhostTimingLog();
  readonly soundNow: Float32Array = new Float32Array(GHOST_LANE_COUNT); // per lane: strength the instrument should sound with this frame, 0 = none
  readonly cursor: Int32Array = new Int32Array(GHOST_LANE_COUNT); // per lane: the next grid slot to consider
  readonly lastPlanned: Float32Array = new Float32Array(GHOST_LANE_COUNT); // per lane: the last scheduled contact
  idleness = 1;
  presence = 0.5;
  nodAmount = 0;

  state = GHOST_LISTENING;
  stateFor = 0;
  readyFor = 0;
  lostFor = 0;
  joinSlot = 0;
  clickSlot = 0;
  crashSlot = GHOST_NO_SLOT;
  seenGridRestarts = 0;
  seenTempoChanges = 0;
  // The kick pedal (no hand): the next scheduled kick, read by the scene for its beater.
  kickSlot = GHOST_NO_SLOT;
  kickAt = 0;
  kickStrength = 0;
  kickContactNow = 0;
  response = 1;
  lastNow = 0;
  statusTicks = 0;
  readonly GHOST_STATUS_EVERY_TICKS = 120; // test-mode status line every 2 s

  // points: every strike point the stage offers, by part name.
  cast(cast: GhostCast, points: GhostStrikePoint[], laneParts: string[]): void {
    for (let lane = 0; lane < GHOST_LANE_COUNT; lane++) this.lanePoint[lane] = this.find(points, laneParts[lane]);
    this.hands = new Array<GhostHand>(cast.limbs.length).fill(null);
    let middleX = 0;
    for (const limb of cast.limbs) middleX += limb.restRootX / cast.limbs.length;
    const IDLE_PHASE_STEP = 2.1;
    let clickX = 0;
    let clickY = 0;
    let clickZ = 0;
    for (let i = 0; i < this.hands.length; i++) {
      const limb = cast.limbs[i];
      this.hands[i] = new GhostHand(limb, limb.restRootX >= middleX ? 1 : -1, i * IDLE_PHASE_STEP);
      this.hands[i].home = this.find(points, limb.home);
      const home = this.hands[i].home;
      clickX += (home != null ? home.restX : limb.restTipX) / this.hands.length;
      clickY += (home != null ? home.restY : limb.restTipY) / this.hands.length;
      clickZ += (home != null ? home.restZ : limb.restTipZ) / this.hands.length;
    }
    // Count-in: the sticks meet in the air between the hands' home parts.
    this.clickPoint = new GhostStrikePoint('sticks', clickX, clickY + GHOST_CLICK_HEIGHT, clickZ - GHOST_CLICK_TOWARD_PLAYER, 0, 1, 0);
    this.clickPoint.spread = GHOST_CLICK_SPREAD;
  }

  find(points: GhostStrikePoint[], part: string): GhostStrikePoint {
    for (const point of points) if (point != null && point.part === part) return point;
    return null;
  }

  reset(now: number): void {
    for (const hand of this.hands) hand.reset(now);
    for (let i = 0; i < GHOST_LANE_COUNT; i++) {
      this.soundNow[i] = 0;
      this.cursor[i] = GHOST_NO_SLOT;
      this.lastPlanned[i] = now - 99;
    }
    this.grid.reset();
    this.judge.reset();
    this.groove.reset();
    this.seenGridRestarts = this.grid.fresh;
    this.seenTempoChanges = this.tempo.tempoChanges;
    this.state = GHOST_LISTENING;
    this.stateFor = this.readyFor = this.lostFor = 0;
    this.crashSlot = this.kickSlot = GHOST_NO_SLOT;
    this.kickContactNow = 0;
    this.idleness = 1;
    this.nodAmount = 0;
  }

  joined(): boolean {
    return this.state === GHOST_LOCKED || this.state === GHOST_COUNT_IN;
  }
  playsKick(): boolean {
    return this.joined() && this.grid.valid;
  }
  // The scene's kick follows the grid (not detected kicks) once the band plays along.
  kickFromGrid(): boolean {
    return this.state === GHOST_LOCKED;
  }

  // hits: lane hit on this frame (once per hit, on a tick); kickHit likewise.
  // laneStrength: how hard an instrument shivers by itself when not played along.
  update(now: number, dt: number, time: number, hits: boolean[], laneStrength: Float32Array, kickHit: boolean, response: number): void {
    this.response = response;
    this.lastNow = now;
    for (let i = 0; i < GHOST_LANE_COUNT; i++) this.soundNow[i] = 0;
    this.kickContactNow = 0;
    if (newTick()) this.tick(now, hits, laneStrength, kickHit);

    // Scheduled strokes follow the grid as it drifts (tiny moves, smooth).
    for (const hand of this.hands) {
      if (!hand.busy() || !hand.followsGrid || !this.grid.valid) continue;
      hand.contactAt = this.grid.timeOfSlot(hand.slot);
      // Keep the final descent and the kick on the same corrected clock.
      if (hand.mode === GHOST_HAND_DOWN) hand.downSeconds = max(1e-3, hand.contactAt - hand.downStart);
    }
    if (this.kickSlot !== GHOST_NO_SLOT && this.grid.valid) {
      this.kickAt = this.grid.timeOfSlot(this.kickSlot);
      if (now + dt * 0.5 >= this.kickAt) {
        this.kickContactNow = this.kickStrength;
        this.timing.contact(now, this.kickAt, this.tempo);
        this.kickSlot = GHOST_NO_SLOT;
      }
    }

    // Nod to the beat while not playing: a short dip on every beat of our grid.
    const nodTarget =
      this.grid.valid && this.state !== GHOST_LOCKED
        ? GHOST_NOD_DEPTH * this.judge.smoothStep(GHOST_NOD_FROM_CONFIDENCE, GHOST_NOD_FULL_CONFIDENCE, this.judge.confidence)
        : 0;
    this.nodAmount += (nodTarget - this.nodAmount) * (1 - exp(-dt * GHOST_NOD_SETTLE_PER_SECOND));
    const dip = this.grid.valid ? pow(0.5 + 0.5 * cos(TWO_PI * this.grid.beatFraction(now)), GHOST_NOD_SHARPNESS) : 0;

    let sinceStroke = 99;
    for (const hand of this.hands) {
      hand.nod = this.nodAmount * dip;
      const wasScheduled = hand.scheduled;
      const plannedAt = hand.contactAt;
      if (hand.advance(now, dt, this.idleness, time)) {
        if (hand.soundAtContact && hand.lane >= 0) this.soundNow[hand.lane] = max(this.soundNow[hand.lane], hand.strength);
        if (wasScheduled && hand.lane >= 0) this.timing.contact(now, plannedAt, this.tempo);
        hand.scheduled = false;
      }
      sinceStroke = min(sinceStroke, now - hand.lastContact);
      hand.aim(this.idleness, time);
    }
    // Sway grows when nothing has been played for a while; the ghosts fade in as they find the groove.
    const idleTarget = constrain((sinceStroke - GHOST_IDLE_AFTER_SECONDS) / GHOST_IDLE_AFTER_SECONDS, 0, 1);
    const IDLE_SETTLE_PER_SECOND = 1.5;
    const PRESENCE_SETTLE_PER_SECOND = 1.2;
    this.idleness += (idleTarget - this.idleness) * (1 - exp(-dt * IDLE_SETTLE_PER_SECOND));
    let presenceTarget: number;
    if (this.state === GHOST_LISTENING) presenceTarget = 0.45 + 0.35 * this.judge.confidence;
    else if (this.state === GHOST_COUNT_IN) presenceTarget = 0.9;
    else if (this.state === GHOST_LOCKED) presenceTarget = 0.85 + 0.15 * exp(-sinceStroke / 2);
    else presenceTarget = 0.65;
    this.presence += (presenceTarget - this.presence) * (1 - exp(-dt * PRESENCE_SETTLE_PER_SECOND));
  }

  // Once per 60 Hz logic tick: listen, learn, decide, schedule.
  tick(now: number, hits: boolean[], laneStrength: Float32Array, kickHit: boolean): void {
    this.tempo.read(now);
    this.grid.update(now, this.tempo);
    const hitDelay = this.judge.hitDelay;
    if (kickHit) {
      this.judge.heard(now, this.grid, true);
      this.groove.heard(GHOST_LEARN_KICK, now - hitDelay, this.grid);
    }
    for (let lane = 0; lane < GHOST_LANE_COUNT; lane++) {
      if (!hits[lane]) continue;
      if (lane !== GHOST_LANE_ACCENT) this.judge.heard(now, this.grid, false);
      this.groove.heard(GHOST_LANE_LEARNS[lane], now - hitDelay, this.grid);
      // Not playing along: the instrument shivers by itself, softly.
      if (!this.joined()) this.soundNow[lane] = max(this.soundNow[lane], laneStrength[lane] * GHOST_SELF_PLAY_SHARE);
    }
    this.judge.update(now, this.grid, this.tempo);
    this.groove.update(now, this.grid);
    this.decide(now);
    if (this.timing.on() && this.statusTicks++ % this.GHOST_STATUS_EVERY_TICKS === 0) {
      println(
        '[GhostBand status] ' +
          nf(now, 1, 2) +
          ' s ' +
          this.status() +
          '  fit ' +
          nf(this.judge.fitAverage, 1, 2) +
          '  phase error ' +
          nf(this.grid.phaseErrorAverage * MILLISECONDS_PER_SECOND_F, 1, 1) +
          ' ms  hit delay ' +
          nf(this.judge.hitDelay * MILLISECONDS_PER_SECOND_F, 1, 0) +
          ' ms',
      );
    }
    if (!this.grid.valid) return;
    if (hits[GHOST_LANE_ACCENT] && this.state === GHOST_LOCKED) this.crashOnDownbeat(now, hitDelay);
    if (this.state === GHOST_COUNT_IN) this.scheduleClicks(now);
    if (this.joined() || this.state === GHOST_BACKING_OFF) {
      this.scheduleLane(GHOST_LANE_ACCENT, now); // crash first: it replaces the hats on its slot
      this.scheduleLane(GHOST_LANE_SNARE, now);
      this.scheduleLane(GHOST_LANE_HATS, now);
    }
    if (this.playsKick()) this.scheduleKick(now);
  }

  // ── The state machine ──────────────────────────────────────────────────────

  decide(now: number): void {
    const newTempo =
      this.grid.fresh !== this.seenGridRestarts || (this.tempo.providesLock && this.tempo.tempoChanges !== this.seenTempoChanges);
    this.seenGridRestarts = this.grid.fresh;
    this.seenTempoChanges = this.tempo.tempoChanges;
    if (newTempo) {
      this.groove.newTempo();
      for (const hand of this.hands) hand.followsGrid = false; // strokes in flight finish where they were heading
      for (let lane = 0; lane < GHOST_LANE_COUNT; lane++) this.cursor[lane] = GHOST_NO_SLOT;
      this.crashSlot = this.kickSlot = GHOST_NO_SLOT;
    }
    const confidence = this.judge.confidence;
    const clockSaysLocked = !this.tempo.providesLock || this.tempo.locked;
    const ready =
      this.grid.valid && clockSaysLocked && confidence >= GHOST_JOIN_CONFIDENCE && this.grid.tempoAge(now) >= GHOST_LEAST_LISTEN_SECONDS;
    const holding = this.grid.valid && clockSaysLocked && confidence >= GHOST_STAY_CONFIDENCE;
    this.readyFor = ready ? this.readyFor + GHOST_TICK_SECONDS : 0;
    this.lostFor = holding ? 0 : this.lostFor + GHOST_TICK_SECONDS;
    this.stateFor += GHOST_TICK_SECONDS;
    if (this.state === GHOST_LISTENING) {
      if (this.readyFor >= GHOST_JOIN_HOLD_SECONDS) this.startCountIn(now);
    } else if (this.state === GHOST_COUNT_IN) {
      if (newTempo || this.lostFor >= GHOST_LOSE_HOLD_SECONDS) this.become(GHOST_LISTENING, now);
      else if (this.grid.slotAt(now) >= this.joinSlot) this.become(GHOST_LOCKED, now);
    } else if (this.state === GHOST_LOCKED) {
      if (newTempo || this.lostFor >= GHOST_LOSE_HOLD_SECONDS) this.become(GHOST_BACKING_OFF, now);
    } else if (this.stateFor >= GHOST_BACK_OFF_SECONDS) {
      this.become(GHOST_LISTENING, now);
    }
  }

  become(next: number, now: number): void {
    println(
      '[GhostBand] ' +
        GHOST_STATE_NAMES[this.state] +
        ' -> ' +
        GHOST_STATE_NAMES[next] +
        ' at ' +
        nf(now, 1, 2) +
        ' s (confidence ' +
        nf(this.judge.confidence, 1, 2) +
        ', ' +
        (this.grid.valid ? nf(60 / this.grid.period, 1, 1) + ' BPM' : 'no tempo') +
        ', hit delay ' +
        nf(this.judge.hitDelay * MILLISECONDS_PER_SECOND_F, 1, 0) +
        ' ms)',
    );
    if (next === GHOST_LOCKED || next === GHOST_BACKING_OFF) this.timing.report();
    this.state = next;
    this.stateFor = 0;
    if (next !== GHOST_LOCKED && next !== GHOST_COUNT_IN) this.kickSlot = GHOST_NO_SLOT;
  }

  // Count in on the four beats before the next downbeat far enough ahead.
  startCountIn(now: number): void {
    let firstClick = this.grid.slotAt(now + GHOST_CLICK_WIND_UP_SECONDS + GHOST_PLANNED_DOWNSTROKE_SECONDS) + 1;
    firstClick += floorMod(-firstClick, GHOST_SLOTS_PER_BEAT); // onto a beat
    let join = firstClick + GHOST_COUNT_IN_BEATS * GHOST_SLOTS_PER_BEAT;
    for (let step = 0; step < GHOST_SLOTS_PER_BAR && !this.groove.isDownbeat(join); step += GHOST_SLOTS_PER_BEAT)
      join += GHOST_SLOTS_PER_BEAT;
    this.joinSlot = join;
    this.clickSlot = join - GHOST_COUNT_IN_BEATS * GHOST_SLOTS_PER_BEAT;
    for (let lane = 0; lane < GHOST_LANE_COUNT; lane++) this.cursor[lane] = this.joinSlot;
    this.become(GHOST_COUNT_IN, now);
  }

  // ── Scheduling on the grid ─────────────────────────────────────────────────

  scheduleClicks(now: number): void {
    if (this.clickSlot >= this.joinSlot) return;
    const contact = this.grid.timeOfSlot(this.clickSlot);
    if (now + GHOST_CLICK_WIND_UP_SECONDS + GHOST_PLANNED_DOWNSTROKE_SECONDS < contact) return;
    if (contact - now >= GHOST_SHORTEST_DOWNSTROKE_SECONDS) {
      for (const hand of this.hands) {
        if (hand.busy()) continue;
        hand.plan(
          this.clickPoint,
          -1,
          GHOST_CLICK_STRENGTH,
          now,
          contact,
          GHOST_HOVER_HEIGHT + GHOST_CLICK_LIFT,
          GHOST_PLANNED_DOWNSTROKE_SECONDS,
          this.clickSlot,
        );
      }
    }
    this.clickSlot += GHOST_SLOTS_PER_BEAT;
  }

  // Does this lane play on this slot right now?
  wanted(lane: number, slot: number): boolean {
    if (this.state === GHOST_BACKING_OFF) {
      const believable = this.judge.confidence >= GHOST_LIGHT_HATS_CONFIDENCE;
      return lane === GHOST_LANE_HATS && believable && floorMod(slot, GHOST_SLOTS_PER_BEAT) === 0;
    }
    if (slot < this.joinSlot && this.state === GHOST_COUNT_IN) return false;
    if (lane === GHOST_LANE_ACCENT) return slot === this.crashSlot;
    if (lane === GHOST_LANE_SNARE) return this.groove.playsAt(GHOST_LEARN_SNARE, slot);
    if (slot === this.crashSlot) return false; // the crash takes this hat stroke's place
    const tooFast = this.grid.slotSeconds() < GHOST_FASTEST_HATS_SECONDS && floorMod(slot, 2) === 1;
    return !tooFast && this.groove.playsAt(GHOST_LEARN_HATS, slot);
  }

  strengthOf(lane: number, slot: number): number {
    let strength = this.groove.accentOf(slot) * min(1.2, this.response);
    if (this.state === GHOST_BACKING_OFF) strength *= GHOST_LIGHT_HATS_SHARE;
    if (lane === GHOST_LANE_ACCENT) strength = min(1.2, this.response);
    return strength;
  }

  // Wind up for this lane's next slot once its wind-up should start. A stroke's
  // wind-up and downstroke fit inside the gap since the lane's last stroke, so
  // fast notes get small quick strokes and the hand is free again in time.
  scheduleLane(lane: number, now: number): void {
    const point = this.lanePoint[lane];
    if (point == null) return;
    const slotNow = this.grid.slotAt(now);
    if (this.cursor[lane] === GHOST_NO_SLOT || this.cursor[lane] <= slotNow) this.cursor[lane] = slotNow + 1;
    for (let step = 0; step < GHOST_SLOTS_PER_BAR; step++) {
      const slot = this.cursor[lane];
      const contact = this.grid.timeOfSlot(slot);
      if (contact > now + GHOST_LONGEST_LEAD_SECONDS) return;
      if (!this.wanted(lane, slot)) {
        this.cursor[lane]++;
        continue;
      }
      const gap = constrain(contact - this.lastPlanned[lane], this.grid.slotSeconds(), this.grid.period);
      const down = min(GHOST_PLANNED_DOWNSTROKE_SECONDS, gap * GHOST_DOWNSTROKE_SHARE_OF_GAP);
      const windUp = min(GHOST_LONGEST_WIND_UP_SECONDS, gap * GHOST_STROKE_SHARE_OF_GAP - down);
      if (now < contact - windUp - down) return; // not yet
      this.cursor[lane]++;
      if (contact - now < GHOST_SHORTEST_DOWNSTROKE_SECONDS) continue; // too late for this one
      const hand = this.choose(point, now);
      if (hand == null) continue;
      const strength = this.strengthOf(lane, slot);
      const lift = GHOST_HOVER_HEIGHT * 0.5 + min(GHOST_MOST_LIFT, GHOST_LIFT_PER_SECOND_OF_GAP * gap) * (0.35 + 0.65 * min(1, strength));
      hand.plan(point, lane, strength, now, contact, lift, down, slot);
      this.lastPlanned[lane] = contact;
      if (slot === this.crashSlot) this.crashSlot = GHOST_NO_SLOT;
    }
  }

  // The kick pedal: the next slot the learned (or basic) kick pattern plays.
  scheduleKick(now: number): void {
    if (this.kickSlot !== GHOST_NO_SLOT) return;
    let slot = this.grid.slotAt(now) + 1;
    if (this.state === GHOST_COUNT_IN) slot = max(slot, this.joinSlot);
    for (let step = 0; step < GHOST_SLOTS_PER_BAR; step++, slot++) {
      if (!this.groove.playsAt(GHOST_LEARN_KICK, slot)) continue;
      this.kickSlot = slot;
      this.kickAt = this.grid.timeOfSlot(slot);
      this.kickStrength = this.groove.accentOf(slot);
      return;
    }
  }

  // A big accent: crash on the nearest downbeat. Just passed = crash now (fast
  // stroke, still reads as on the downbeat); otherwise on the next one.
  crashOnDownbeat(now: number, hitDelay: number): void {
    const point = this.lanePoint[GHOST_LANE_ACCENT];
    if (point == null) return;
    const slot = this.grid.nearestSlot(now - hitDelay);
    const barStart = slot - this.groove.slotInBar(slot);
    let nearest = slot - barStart <= int(GHOST_SLOTS_PER_BAR / 2) ? barStart : barStart + GHOST_SLOTS_PER_BAR;
    const downbeat = this.grid.timeOfSlot(nearest);
    if (downbeat <= now) {
      if (now - downbeat < GHOST_CRASH_GRACE_SECONDS) {
        const hand = this.choose(point, now);
        if (hand != null) hand.strikeNow(point, GHOST_LANE_ACCENT, this.strengthOf(GHOST_LANE_ACCENT, nearest), now, true);
        return;
      }
      nearest += GHOST_SLOTS_PER_BAR;
    }
    this.crashSlot = nearest;
  }

  // The best free limb for a part: near, rested, preferred, and not crossing another limb.
  choose(point: GhostStrikePoint, now: number): GhostHand {
    const BUSY = 1e6;
    const RECOVER_COST = 0.6;
    const PREFERENCE_COST = 0.15;
    const CROSSING_COST = 2;
    const CROSSING_SLACK = 0.04;
    let best: GhostHand = null;
    let bestCost = BUSY;
    for (const hand of this.hands) {
      if (!hand.limb.plays(point.part) || hand.busy()) continue;
      hand.spotOf(point);
      let cost = dist(hand.baseX, hand.baseY, hand.baseZ, hand.spotX, hand.spotY, hand.spotZ);
      const rested = (now - hand.lastContact) / GHOST_RECOVER_SECONDS;
      if (rested < 1) cost += RECOVER_COST * (1 - rested);
      cost += PREFERENCE_COST * hand.limb.preferenceOf(point.part);
      for (const other of this.hands) {
        if (other === hand) continue;
        // Keep the left-to-right order the limbs have at rest.
        const restOrder = Math.sign(hand.side - other.side);
        if (restOrder === 0) continue;
        const otherX = other.busy() && other.over != null ? other.over.x : other.baseX;
        if ((hand.spotX - otherX) * restOrder < -CROSSING_SLACK) cost += CROSSING_COST;
      }
      if (cost < bestCost) {
        bestCost = cost;
        best = hand;
      }
    }
    return best;
  }

  // Everyone strikes their home part at once (the "boo" button).
  spook(now: number): void {
    for (const hand of this.hands) if (hand.home != null && !hand.busy()) hand.strikeNow(hand.home, -1, 1, now, false);
  }

  // HUD: where the drummer is in finding the groove.
  status(): string {
    let line =
      GHOST_STATE_NAMES[this.state] +
      '  confidence ' +
      nf(this.judge.confidence, 1, 2) +
      (this.tempo.providesLock ? ' (tempo lock)' : ' (own)');
    if (this.grid.valid) line += '  ' + nf(60 / this.grid.period, 1, 1) + ' BPM for ' + nf(this.grid.tempoAge(this.lastNow), 1, 0) + ' s';
    return line;
  }
}
