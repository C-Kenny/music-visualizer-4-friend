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

final int GHOST_LANE_SNARE = 0, GHOST_LANE_HATS = 1, GHOST_LANE_ACCENT = 2, GHOST_LANE_COUNT = 3;
final String[] GHOST_LANE_NAMES = { "snare", "hats", "accent" };
// The performer mapping: lane -> the part it strikes. A character file can override it
// with performer: { lanes: { snare: "snare_skin", ... } }.
final String[] GHOST_LANE_DEFAULT_PARTS = { "snare_skin", "hihat_top", "crash" };
final int[] GHOST_LANE_LEARNS = { GHOST_LEARN_SNARE, GHOST_LEARN_HATS, GHOST_LEARN_ACCENT };   // lane -> groove memory lane
final int GHOST_NO_SLOT = Integer.MIN_VALUE;

final int GHOST_LISTENING = 0, GHOST_COUNT_IN = 1, GHOST_LOCKED = 2, GHOST_BACKING_OFF = 3;
final String[] GHOST_STATE_NAMES = { "listening", "count-in", "locked", "backing off" };

// State machine (seconds, confidence 0..1).
final float GHOST_LEAST_LISTEN_SECONDS = 5;       // per tempo, before any count-in
final float GHOST_JOIN_CONFIDENCE = .65;          // to start a count-in ...
final float GHOST_JOIN_HOLD_SECONDS = 1;          // ... held this long
final float GHOST_STAY_CONFIDENCE = .4;           // locked stays locked above this ...
final float GHOST_LOSE_HOLD_SECONDS = 1.2;        // ... and only backs off when below it this long
final float GHOST_BACK_OFF_SECONDS = 2.5;         // light hats this long before listening again
final float GHOST_LIGHT_HATS_CONFIDENCE = .25;    // backing off: light hats only while the grid is still believable
final float GHOST_LIGHT_HATS_SHARE = .4;
final int GHOST_COUNT_IN_BEATS = 4;
final float GHOST_SELF_PLAY_SHARE = .45;          // not playing along: instruments still shiver with detected hits
final float GHOST_CRASH_GRACE_SECONDS = .1;       // an accent this soon after a downbeat crashes right away

// Stroke feel (metres, seconds).
final float GHOST_HOVER_HEIGHT = .11;             // stick tip above the head when resting
final float GHOST_MOST_LIFT = .3;                 // the biggest wind-up
final float GHOST_LIFT_PER_SECOND_OF_GAP = .5;    // longer gaps between hits = bigger strokes
final float GHOST_LONGEST_WIND_UP_SECONDS = .38;
final float GHOST_PLANNED_DOWNSTROKE_SECONDS = .09;
final float GHOST_DOWNSTROKE_SHARE_OF_GAP = .4;   // fast notes: the downstroke takes at most this share of the gap
final float GHOST_STROKE_SHARE_OF_GAP = .85;      // wind-up + downstroke fit in this share of the gap (the hand is free again in time)
final float GHOST_SHORTEST_DOWNSTROKE_SECONDS = .03;
final float GHOST_LONGEST_LEAD_SECONDS = GHOST_LONGEST_WIND_UP_SECONDS + GHOST_PLANNED_DOWNSTROKE_SECONDS;
final float GHOST_FASTEST_HATS_SECONDS = .1;      // 16th hats faster than this fall back to 8ths
final float GHOST_FAST_DOWNSTROKE_SECONDS = .04;  // crash right after a downbeat, and the "boo" button
final float GHOST_TRAVEL_SECONDS_PER_METRE = .05; // a fast stroke to a far part takes a little longer
final float GHOST_REBOUND_SPEED = 2.4;            // metres per second upward at contact, full strength
final float GHOST_BOUNCE_HERTZ = 3.2, GHOST_BOUNCE_DAMPING = .5;
final float GHOST_RECOVER_SECONDS = .16;          // a limb that just struck prefers a rest
final float GHOST_FOLLOW_PER_SECOND = 9;          // how fast a resting hand drifts over its next part
final float GHOST_IDLE_AFTER_SECONDS = 1.5;
final float GHOST_LIFT_BACK_SHARE = .35;          // a lifted stick also comes back toward the player
final float GHOST_ROOT_FOLLOW_SHARE = .3;         // the elbow follows the tip a little
final float GHOST_REACH_COMFORT = .92;            // past this share of full reach the elbow floats toward the target
final float GHOST_SHARED_SPOT_SPREAD = .035;      // two hands on one part hit beside each other
final float GHOST_HIT_GLOW_FADE_PER_SECOND = 7;
// Count-in clicks: the sticks meet in the air above the kit.
final float GHOST_CLICK_HEIGHT = .3, GHOST_CLICK_TOWARD_PLAYER = .12, GHOST_CLICK_SPREAD = .012;
final float GHOST_CLICK_WIND_UP_SECONDS = .22, GHOST_CLICK_STRENGTH = .35, GHOST_CLICK_LIFT = .12;
// Nodding along while listening.
final float GHOST_NOD_DEPTH = .045;               // metres the hands dip on each beat
final float GHOST_NOD_SHARPNESS = 3;              // higher = a shorter dip
final float GHOST_NOD_FROM_CONFIDENCE = .15, GHOST_NOD_FULL_CONFIDENCE = .6;
final float GHOST_NOD_SETTLE_PER_SECOND = 2;

final int GHOST_HAND_FREE = 0, GHOST_HAND_WINDING = 1, GHOST_HAND_DOWN = 2;

// Where a stick should land on a part, kept up to date as the part swings.
class GhostStrikePoint {
  final String part;
  float restX, restY, restZ, normalX, normalY = 1, normalZ;
  float x, y, z, nx, ny = 1, nz;                         // live, stage metres
  float spread = GHOST_SHARED_SPOT_SPREAD;               // how far apart two hands land on it

  GhostStrikePoint(String part, float x, float y, float z, float nx, float ny, float nz) {
    this.part = part;
    restX = x; restY = y; restZ = z;
    float length = max(1e-6, sqrt(nx * nx + ny * ny + nz * nz));
    normalX = nx / length; normalY = ny / length; normalZ = nz / length;
    this.x = x; this.y = y; this.z = z; this.nx = normalX; this.ny = normalY; this.nz = normalZ;
  }

  // Follow the part: turn the rest point and normal about the part's pivot (Rodrigues' formula).
  void follow(float pivotX, float pivotY, float pivotZ, float axisX, float axisY, float axisZ, float angle) {
    float c = cos(angle), s = sin(angle);
    float px = restX - pivotX, py = restY - pivotY, pz = restZ - pivotZ;
    float along = (axisX * px + axisY * py + axisZ * pz) * (1 - c);
    x = pivotX + px * c + (axisY * pz - axisZ * py) * s + axisX * along;
    y = pivotY + py * c + (axisZ * px - axisX * pz) * s + axisY * along;
    z = pivotZ + pz * c + (axisX * py - axisY * px) * s + axisZ * along;
    along = (axisX * normalX + axisY * normalY + axisZ * normalZ) * (1 - c);
    nx = normalX * c + (axisY * normalZ - axisZ * normalY) * s + axisX * along;
    ny = normalY * c + (axisZ * normalX - axisX * normalZ) * s + axisY * along;
    nz = normalZ * c + (axisX * normalY - axisY * normalX) * s + axisZ * along;
  }
}

// One limb's motion: hover, wind up, come down, bounce off.
class GhostHand {
  final GhostLimb limb;
  final float side;                   // -1 / +1: which side of the character it is on
  final float idlePhase;
  final GhostSpring bounce = new GhostSpring(GHOST_BOUNCE_HERTZ, GHOST_BOUNCE_DAMPING);
  int mode = GHOST_HAND_FREE;
  GhostStrikePoint over, home;
  int lane = -1;                      // which instrument sounds at contact, -1 = none (clicks, "boo")
  float strength;
  float baseX, baseY, baseZ, normalX, normalY = 1, normalZ;   // the spot on the head it hovers over
  float height;                       // tip above the head along its normal
  float contactAt, windStart, peak, startHeight, plannedDown;
  float downStart, downSeconds, fromX, fromY, fromZ, arc;
  int slot = GHOST_NO_SLOT;           // the grid slot a scheduled stroke lands on
  boolean scheduled, followsGrid, soundAtContact;
  float lastContact = -99;
  float nod;                          // metres to dip right now (nodding to the beat)

  GhostHand(GhostLimb limb, float side, float idlePhase) {
    this.limb = limb;
    this.side = side;
    this.idlePhase = idlePhase;
  }

  void reset(float now) {
    mode = GHOST_HAND_FREE; bounce.reset(); scheduled = followsGrid = soundAtContact = false;
    lane = -1; slot = GHOST_NO_SLOT; lastContact = now - 99; height = GHOST_HOVER_HEIGHT; limb.glow = 0; nod = 0;
    over = home;
    if (home != null) { spotOf(home); baseX = spotX; baseY = spotY; baseZ = spotZ; }
    else { baseX = limb.restTipX; baseY = limb.restTipY - GHOST_HOVER_HEIGHT; baseZ = limb.restTipZ; }
  }

  boolean busy() { return mode != GHOST_HAND_FREE; }

  // The spot on a part this hand aims at: the strike point, nudged to its own side.
  float spotX, spotY, spotZ;
  void spotOf(GhostStrikePoint point) {
    spotX = point.x + side * point.spread + point.nx * limb.contactRadius;
    spotY = point.y + point.ny * limb.contactRadius;
    spotZ = point.z + point.nz * limb.contactRadius;
  }

  // Wind up now for a contact at `moment` (on grid slot `slot`).
  void plan(GhostStrikePoint point, int lane, float strength, float now, float moment, float lift, float downSeconds, int slot) {
    over = point; this.lane = lane; this.strength = strength; this.slot = slot;
    mode = GHOST_HAND_WINDING;
    scheduled = true; followsGrid = true; soundAtContact = lane >= 0;
    windStart = now; contactAt = moment; plannedDown = downSeconds;
    peak = max(height, lift);
    startHeight = height;
  }

  // Strike as fast as reads well (crash right after a downbeat, the "boo" button).
  void strikeNow(GhostStrikePoint point, int lane, float strength, float now, boolean soundAtContact) {
    spotOf(point);
    float travel = dist(baseX, baseY, baseZ, spotX, spotY, spotZ);
    over = point; this.lane = lane; this.strength = strength; slot = GHOST_NO_SLOT;
    scheduled = false; followsGrid = false; this.soundAtContact = soundAtContact;
    startDown(now, GHOST_FAST_DOWNSTROKE_SECONDS + travel * GHOST_TRAVEL_SECONDS_PER_METRE, travel);
  }

  void startDown(float now, float seconds, float travel) {
    mode = GHOST_HAND_DOWN;
    downStart = now; downSeconds = max(1e-3, seconds);
    contactAt = now + downSeconds;
    startHeight = height;
    fromX = baseX; fromY = baseY; fromZ = baseZ;
    arc = travel * .5;   // lift over rims when moving to another part
  }

  // Advance by dt. Returns true on the frame the stick touches: the drawn frame
  // nearest the contact moment (it touches when less than half a frame is left).
  boolean advance(float now, float dt, float idleness, float time) {
    boolean touched = false;
    float halfFrame = dt * .5;
    float hover = GHOST_HOVER_HEIGHT * (1 + .35 * idleness * sin(TWO_PI * time / 3.7 + idlePhase));
    if (mode == GHOST_HAND_WINDING) {
      followSpot(over, dt);
      float downAt = contactAt - plannedDown;
      float s = constrain((now - windStart) / max(1e-3, downAt - windStart), 0, 1);
      height = lerp(startHeight, peak, s * s * (3 - 2 * s));
      if (now + halfFrame >= downAt) startDown(now, contactAt - now, 0);
    }
    if (mode == GHOST_HAND_DOWN) {
      spotOf(over);
      if (now + halfFrame >= contactAt) {
        // Contact: the head pushes the stick back up (a bounce around the hover height).
        mode = GHOST_HAND_FREE;
        baseX = spotX; baseY = spotY; baseZ = spotZ;
        bounce.offset = -hover;
        bounce.speed = GHOST_REBOUND_SPEED * (.35 + .65 * strength);
        height = 0;
        lastContact = now;
        limb.glow = max(limb.glow, .4 + .6 * strength);
        touched = true;
      } else {
        float s = constrain((now - downStart) / downSeconds, 0, 1);
        float travelShare = s * s * (3 - 2 * s);
        baseX = lerp(fromX, spotX, travelShare); baseY = lerp(fromY, spotY, travelShare); baseZ = lerp(fromZ, spotZ, travelShare);
        float falling = 1 - s;
        height = startHeight * falling * falling + arc * 4 * s * (1 - s);   // speeds up into the head, like a whip
      }
    }
    if (mode == GHOST_HAND_FREE) {
      bounce.advance(dt);
      if (!touched) {
        boolean resting = now - lastContact > GHOST_IDLE_AFTER_SECONDS;
        GhostStrikePoint target = resting && home != null ? home : over;
        followSpot(target, dt);
        height = hover + bounce.offset - nod;
      }
    }
    limb.glow *= exp(-dt * GHOST_HIT_GLOW_FADE_PER_SECOND);
    return touched;
  }

  void followSpot(GhostStrikePoint point, float dt) {
    if (point == null) return;
    spotOf(point);
    float follow = 1 - exp(-dt * GHOST_FOLLOW_PER_SECOND);
    baseX += (spotX - baseX) * follow; baseY += (spotY - baseY) * follow; baseZ += (spotZ - baseZ) * follow;
    normalX += (point.nx - normalX) * follow; normalY += (point.ny - normalY) * follow; normalZ += (point.nz - normalZ) * follow;
  }

  // Aim the limb: tip over the spot, lifted along the head's normal and a little back
  // toward the player; the elbow follows and floats closer if the target is far.
  void aim(float idleness, float time) {
    float nl = max(1e-6, sqrt(normalX * normalX + normalY * normalY + normalZ * normalZ));
    float ux = normalX / nl, uy = normalY / nl, uz = normalZ / nl;
    float backX = limb.restRootX - baseX, backZ = limb.restRootZ - baseZ;
    float bl = max(1e-6, sqrt(backX * backX + backZ * backZ));
    float lift = max(0, height);
    float swayX = idleness * .03 * sin(TWO_PI * time / 5.3 + idlePhase);
    float swayZ = idleness * .02 * sin(TWO_PI * time / 4.1 + idlePhase * 1.7);
    limb.tipX = baseX + ux * height + backX / bl * lift * GHOST_LIFT_BACK_SHARE + swayX;
    limb.tipY = baseY + uy * height;
    limb.tipZ = baseZ + uz * height + backZ / bl * lift * GHOST_LIFT_BACK_SHARE + swayZ;
    float floatY = idleness * .025 * sin(TWO_PI * time / 6.1 + idlePhase);
    float rx = limb.restRootX + (limb.tipX - limb.restTipX) * GHOST_ROOT_FOLLOW_SHARE;
    float ry = limb.restRootY + (limb.tipY - limb.restTipY) * GHOST_ROOT_FOLLOW_SHARE + floatY;
    float rz = limb.restRootZ + (limb.tipZ - limb.restTipZ) * GHOST_ROOT_FOLLOW_SHARE;
    // Too far to reach: the ghost elbow drifts toward the target (it has no shoulder to stop it).
    float dx = limb.tipX - rx, dy = limb.tipY - ry, dz = limb.tipZ - rz;
    float distance = sqrt(dx * dx + dy * dy + dz * dz);
    float comfortable = limb.reach() * GHOST_REACH_COMFORT;
    if (distance > comfortable) {
      float shift = min(distance - comfortable, limb.rootTravel) / distance;
      rx += dx * shift; ry += dy * shift; rz += dz * shift;
    }
    limb.rootX = rx; limb.rootY = ry; limb.rootZ = rz;
  }
}

class GhostPerformer {
  GhostHand[] hands = new GhostHand[0];
  final GhostStrikePoint[] lanePoint = new GhostStrikePoint[GHOST_LANE_COUNT];
  GhostStrikePoint clickPoint;
  final GhostTempoSource tempo = new GhostTempoSource();
  final GhostBeatGrid grid = new GhostBeatGrid();
  final GhostLockJudge judge = new GhostLockJudge();
  final GhostGrooveMemory groove = new GhostGrooveMemory();
  final GhostTimingLog timing = new GhostTimingLog();
  final float[] soundNow = new float[GHOST_LANE_COUNT];   // per lane: strength the instrument should sound with this frame, 0 = none
  final int[] cursor = new int[GHOST_LANE_COUNT];          // per lane: the next grid slot to consider
  final float[] lastPlanned = new float[GHOST_LANE_COUNT];  // per lane: the last scheduled contact
  float idleness = 1, presence = .5, nodAmount = 0;

  int state = GHOST_LISTENING;
  float stateFor = 0, readyFor = 0, lostFor = 0;
  int joinSlot, clickSlot, crashSlot = GHOST_NO_SLOT;
  int seenGridRestarts = 0, seenTempoChanges = 0;
  // The kick pedal (no hand): the next scheduled kick, read by the scene for its beater.
  int kickSlot = GHOST_NO_SLOT;
  float kickAt, kickStrength, kickContactNow;
  float response = 1, lastNow = 0;
  int statusTicks = 0;
  final int GHOST_STATUS_EVERY_TICKS = 120;   // test-mode status line every 2 s

  // points: every strike point the stage offers, by part name.
  void cast(GhostCast cast, GhostStrikePoint[] points, String[] laneParts) {
    for (int lane = 0; lane < GHOST_LANE_COUNT; lane++) lanePoint[lane] = find(points, laneParts[lane]);
    hands = new GhostHand[cast.limbs.length];
    float middleX = 0;
    for (GhostLimb limb : cast.limbs) middleX += limb.restRootX / cast.limbs.length;
    final float IDLE_PHASE_STEP = 2.1;
    float clickX = 0, clickY = 0, clickZ = 0;
    for (int i = 0; i < hands.length; i++) {
      GhostLimb limb = cast.limbs[i];
      hands[i] = new GhostHand(limb, limb.restRootX >= middleX ? 1 : -1, i * IDLE_PHASE_STEP);
      hands[i].home = find(points, limb.home);
      GhostStrikePoint home = hands[i].home;
      clickX += (home != null ? home.restX : limb.restTipX) / hands.length;
      clickY += (home != null ? home.restY : limb.restTipY) / hands.length;
      clickZ += (home != null ? home.restZ : limb.restTipZ) / hands.length;
    }
    // Count-in: the sticks meet in the air between the hands' home parts.
    clickPoint = new GhostStrikePoint("sticks", clickX, clickY + GHOST_CLICK_HEIGHT, clickZ - GHOST_CLICK_TOWARD_PLAYER, 0, 1, 0);
    clickPoint.spread = GHOST_CLICK_SPREAD;
  }

  GhostStrikePoint find(GhostStrikePoint[] points, String part) {
    for (GhostStrikePoint point : points) if (point != null && point.part.equals(part)) return point;
    return null;
  }

  void reset(float now) {
    for (GhostHand hand : hands) hand.reset(now);
    for (int i = 0; i < GHOST_LANE_COUNT; i++) { soundNow[i] = 0; cursor[i] = GHOST_NO_SLOT; lastPlanned[i] = now - 99; }
    grid.reset(); judge.reset(); groove.reset();
    seenGridRestarts = grid.fresh; seenTempoChanges = tempo.tempoChanges;
    state = GHOST_LISTENING; stateFor = readyFor = lostFor = 0;
    crashSlot = kickSlot = GHOST_NO_SLOT; kickContactNow = 0;
    idleness = 1; nodAmount = 0;
  }

  boolean joined() { return state == GHOST_LOCKED || state == GHOST_COUNT_IN; }
  boolean playsKick() { return joined() && grid.valid; }
  // The scene's kick follows the grid (not detected kicks) once the band plays along.
  boolean kickFromGrid() { return state == GHOST_LOCKED; }

  // hits: lane hit on this frame (once per hit, on a tick); kickHit likewise.
  // laneStrength: how hard an instrument shivers by itself when not played along.
  void update(float now, float dt, float time, boolean[] hits, float[] laneStrength, boolean kickHit, float response) {
    this.response = response;
    lastNow = now;
    for (int i = 0; i < GHOST_LANE_COUNT; i++) soundNow[i] = 0;
    kickContactNow = 0;
    if (newTick()) tick(now, hits, laneStrength, kickHit);

    // Scheduled strokes follow the grid as it drifts (tiny moves, smooth).
    for (GhostHand hand : hands) {
      if (!hand.busy() || !hand.followsGrid || !grid.valid) continue;
      hand.contactAt = grid.timeOfSlot(hand.slot);
      // Keep the final descent and the kick on the same corrected clock.
      if (hand.mode == GHOST_HAND_DOWN) hand.downSeconds = max(1e-3, hand.contactAt - hand.downStart);
    }
    if (kickSlot != GHOST_NO_SLOT && grid.valid) {
      kickAt = grid.timeOfSlot(kickSlot);
      if (now + dt * .5 >= kickAt) {
        kickContactNow = kickStrength;
        timing.contact(now, kickAt, tempo);
        kickSlot = GHOST_NO_SLOT;
      }
    }

    // Nod to the beat while not playing: a short dip on every beat of our grid.
    float nodTarget = grid.valid && state != GHOST_LOCKED
      ? GHOST_NOD_DEPTH * judge.smoothStep(GHOST_NOD_FROM_CONFIDENCE, GHOST_NOD_FULL_CONFIDENCE, judge.confidence) : 0;
    nodAmount += (nodTarget - nodAmount) * (1 - exp(-dt * GHOST_NOD_SETTLE_PER_SECOND));
    float dip = grid.valid ? pow(.5 + .5 * cos(TWO_PI * grid.beatFraction(now)), GHOST_NOD_SHARPNESS) : 0;

    float sinceStroke = 99;
    for (GhostHand hand : hands) {
      hand.nod = nodAmount * dip;
      boolean wasScheduled = hand.scheduled;
      float plannedAt = hand.contactAt;
      if (hand.advance(now, dt, idleness, time)) {
        if (hand.soundAtContact && hand.lane >= 0) soundNow[hand.lane] = max(soundNow[hand.lane], hand.strength);
        if (wasScheduled && hand.lane >= 0) timing.contact(now, plannedAt, tempo);
        hand.scheduled = false;
      }
      sinceStroke = min(sinceStroke, now - hand.lastContact);
      hand.aim(idleness, time);
    }
    // Sway grows when nothing has been played for a while; the ghosts fade in as they find the groove.
    float idleTarget = constrain((sinceStroke - GHOST_IDLE_AFTER_SECONDS) / GHOST_IDLE_AFTER_SECONDS, 0, 1);
    final float IDLE_SETTLE_PER_SECOND = 1.5, PRESENCE_SETTLE_PER_SECOND = 1.2;
    idleness += (idleTarget - idleness) * (1 - exp(-dt * IDLE_SETTLE_PER_SECOND));
    float presenceTarget;
    if (state == GHOST_LISTENING) presenceTarget = .45 + .35 * judge.confidence;
    else if (state == GHOST_COUNT_IN) presenceTarget = .9;
    else if (state == GHOST_LOCKED) presenceTarget = .85 + .15 * exp(-sinceStroke / 2);
    else presenceTarget = .65;
    presence += (presenceTarget - presence) * (1 - exp(-dt * PRESENCE_SETTLE_PER_SECOND));
  }

  // Once per 60 Hz logic tick: listen, learn, decide, schedule.
  void tick(float now, boolean[] hits, float[] laneStrength, boolean kickHit) {
    tempo.read(now);
    grid.update(now, tempo);
    float hitDelay = judge.hitDelay;
    if (kickHit) { judge.heard(now, grid, true); groove.heard(GHOST_LEARN_KICK, now - hitDelay, grid); }
    for (int lane = 0; lane < GHOST_LANE_COUNT; lane++) {
      if (!hits[lane]) continue;
      if (lane != GHOST_LANE_ACCENT) judge.heard(now, grid, false);
      groove.heard(GHOST_LANE_LEARNS[lane], now - hitDelay, grid);
      // Not playing along: the instrument shivers by itself, softly.
      if (!joined()) soundNow[lane] = max(soundNow[lane], laneStrength[lane] * GHOST_SELF_PLAY_SHARE);
    }
    judge.update(now, grid, tempo);
    groove.update(now, grid);
    decide(now);
    if (timing.on() && (statusTicks++ % GHOST_STATUS_EVERY_TICKS) == 0) {
      println("[GhostBand status] " + nf(now, 1, 2) + " s " + status() + "  fit " + nf(judge.fitAverage, 1, 2)
        + "  phase error " + nf(grid.phaseErrorAverage * MILLISECONDS_PER_SECOND_F, 1, 1) + " ms  hit delay " + nf(judge.hitDelay * MILLISECONDS_PER_SECOND_F, 1, 0) + " ms");
    }
    if (!grid.valid) return;
    if (hits[GHOST_LANE_ACCENT] && state == GHOST_LOCKED) crashOnDownbeat(now, hitDelay);
    if (state == GHOST_COUNT_IN) scheduleClicks(now);
    if (joined() || state == GHOST_BACKING_OFF) {
      scheduleLane(GHOST_LANE_ACCENT, now);   // crash first: it replaces the hats on its slot
      scheduleLane(GHOST_LANE_SNARE, now);
      scheduleLane(GHOST_LANE_HATS, now);
    }
    if (playsKick()) scheduleKick(now);
  }

  // ── The state machine ──────────────────────────────────────────────────────

  void decide(float now) {
    boolean newTempo = grid.fresh != seenGridRestarts || (tempo.providesLock && tempo.tempoChanges != seenTempoChanges);
    seenGridRestarts = grid.fresh; seenTempoChanges = tempo.tempoChanges;
    if (newTempo) {
      groove.newTempo();
      for (GhostHand hand : hands) hand.followsGrid = false;   // strokes in flight finish where they were heading
      for (int lane = 0; lane < GHOST_LANE_COUNT; lane++) cursor[lane] = GHOST_NO_SLOT;
      crashSlot = kickSlot = GHOST_NO_SLOT;
    }
    float confidence = judge.confidence;
    boolean clockSaysLocked = !tempo.providesLock || tempo.locked;
    boolean ready = grid.valid && clockSaysLocked && confidence >= GHOST_JOIN_CONFIDENCE && grid.tempoAge(now) >= GHOST_LEAST_LISTEN_SECONDS;
    boolean holding = grid.valid && clockSaysLocked && confidence >= GHOST_STAY_CONFIDENCE;
    readyFor = ready ? readyFor + GHOST_TICK_SECONDS : 0;
    lostFor = holding ? 0 : lostFor + GHOST_TICK_SECONDS;
    stateFor += GHOST_TICK_SECONDS;
    if (state == GHOST_LISTENING) {
      if (readyFor >= GHOST_JOIN_HOLD_SECONDS) startCountIn(now);
    } else if (state == GHOST_COUNT_IN) {
      if (newTempo || lostFor >= GHOST_LOSE_HOLD_SECONDS) become(GHOST_LISTENING, now);
      else if (grid.slotAt(now) >= joinSlot) become(GHOST_LOCKED, now);
    } else if (state == GHOST_LOCKED) {
      if (newTempo || lostFor >= GHOST_LOSE_HOLD_SECONDS) become(GHOST_BACKING_OFF, now);
    } else if (stateFor >= GHOST_BACK_OFF_SECONDS) {
      become(GHOST_LISTENING, now);
    }
  }

  void become(int next, float now) {
    println("[GhostBand] " + GHOST_STATE_NAMES[state] + " -> " + GHOST_STATE_NAMES[next] + " at " + nf(now, 1, 2) + " s"
      + " (confidence " + nf(judge.confidence, 1, 2) + ", " + (grid.valid ? nf(60 / grid.period, 1, 1) + " BPM" : "no tempo")
      + ", hit delay " + nf(judge.hitDelay * MILLISECONDS_PER_SECOND_F, 1, 0) + " ms)");
    if (next == GHOST_LOCKED || next == GHOST_BACKING_OFF) timing.report();
    state = next;
    stateFor = 0;
    if (next != GHOST_LOCKED && next != GHOST_COUNT_IN) kickSlot = GHOST_NO_SLOT;
  }

  // Count in on the four beats before the next downbeat far enough ahead.
  void startCountIn(float now) {
    int firstClick = grid.slotAt(now + GHOST_CLICK_WIND_UP_SECONDS + GHOST_PLANNED_DOWNSTROKE_SECONDS) + 1;
    firstClick += Math.floorMod(-firstClick, GHOST_SLOTS_PER_BEAT);   // onto a beat
    int join = firstClick + GHOST_COUNT_IN_BEATS * GHOST_SLOTS_PER_BEAT;
    for (int step = 0; step < GHOST_SLOTS_PER_BAR && !groove.isDownbeat(join); step += GHOST_SLOTS_PER_BEAT) join += GHOST_SLOTS_PER_BEAT;
    joinSlot = join;
    clickSlot = join - GHOST_COUNT_IN_BEATS * GHOST_SLOTS_PER_BEAT;
    for (int lane = 0; lane < GHOST_LANE_COUNT; lane++) cursor[lane] = joinSlot;
    become(GHOST_COUNT_IN, now);
  }

  // ── Scheduling on the grid ─────────────────────────────────────────────────

  void scheduleClicks(float now) {
    if (clickSlot >= joinSlot) return;
    float contact = grid.timeOfSlot(clickSlot);
    if (now + GHOST_CLICK_WIND_UP_SECONDS + GHOST_PLANNED_DOWNSTROKE_SECONDS < contact) return;
    if (contact - now >= GHOST_SHORTEST_DOWNSTROKE_SECONDS) {
      for (GhostHand hand : hands) {
        if (hand.busy()) continue;
        hand.plan(clickPoint, -1, GHOST_CLICK_STRENGTH, now, contact, GHOST_HOVER_HEIGHT + GHOST_CLICK_LIFT, GHOST_PLANNED_DOWNSTROKE_SECONDS, clickSlot);
      }
    }
    clickSlot += GHOST_SLOTS_PER_BEAT;
  }

  // Does this lane play on this slot right now?
  boolean wanted(int lane, int slot) {
    if (state == GHOST_BACKING_OFF) {
      boolean believable = judge.confidence >= GHOST_LIGHT_HATS_CONFIDENCE;
      return lane == GHOST_LANE_HATS && believable && Math.floorMod(slot, GHOST_SLOTS_PER_BEAT) == 0;
    }
    if (slot < joinSlot && state == GHOST_COUNT_IN) return false;
    if (lane == GHOST_LANE_ACCENT) return slot == crashSlot;
    if (lane == GHOST_LANE_SNARE) return groove.playsAt(GHOST_LEARN_SNARE, slot);
    if (slot == crashSlot) return false;   // the crash takes this hat stroke's place
    boolean tooFast = grid.slotSeconds() < GHOST_FASTEST_HATS_SECONDS && Math.floorMod(slot, 2) == 1;
    return !tooFast && groove.playsAt(GHOST_LEARN_HATS, slot);
  }

  float strengthOf(int lane, int slot) {
    float strength = groove.accentOf(slot) * min(1.2, response);
    if (state == GHOST_BACKING_OFF) strength *= GHOST_LIGHT_HATS_SHARE;
    if (lane == GHOST_LANE_ACCENT) strength = min(1.2, response);
    return strength;
  }

  // Wind up for this lane's next slot once its wind-up should start. A stroke's
  // wind-up and downstroke fit inside the gap since the lane's last stroke, so
  // fast notes get small quick strokes and the hand is free again in time.
  void scheduleLane(int lane, float now) {
    GhostStrikePoint point = lanePoint[lane];
    if (point == null) return;
    int slotNow = grid.slotAt(now);
    if (cursor[lane] == GHOST_NO_SLOT || cursor[lane] <= slotNow) cursor[lane] = slotNow + 1;
    for (int step = 0; step < GHOST_SLOTS_PER_BAR; step++) {
      int slot = cursor[lane];
      float contact = grid.timeOfSlot(slot);
      if (contact > now + GHOST_LONGEST_LEAD_SECONDS) return;
      if (!wanted(lane, slot)) { cursor[lane]++; continue; }
      float gap = constrain(contact - lastPlanned[lane], grid.slotSeconds(), grid.period);
      float down = min(GHOST_PLANNED_DOWNSTROKE_SECONDS, gap * GHOST_DOWNSTROKE_SHARE_OF_GAP);
      float windUp = min(GHOST_LONGEST_WIND_UP_SECONDS, gap * GHOST_STROKE_SHARE_OF_GAP - down);
      if (now < contact - windUp - down) return;   // not yet
      cursor[lane]++;
      if (contact - now < GHOST_SHORTEST_DOWNSTROKE_SECONDS) continue;   // too late for this one
      GhostHand hand = choose(point, now);
      if (hand == null) continue;
      float strength = strengthOf(lane, slot);
      float lift = GHOST_HOVER_HEIGHT * .5 + min(GHOST_MOST_LIFT, GHOST_LIFT_PER_SECOND_OF_GAP * gap) * (.35 + .65 * min(1, strength));
      hand.plan(point, lane, strength, now, contact, lift, down, slot);
      lastPlanned[lane] = contact;
      if (slot == crashSlot) crashSlot = GHOST_NO_SLOT;
    }
  }

  // The kick pedal: the next slot the learned (or basic) kick pattern plays.
  void scheduleKick(float now) {
    if (kickSlot != GHOST_NO_SLOT) return;
    int slot = grid.slotAt(now) + 1;
    if (state == GHOST_COUNT_IN) slot = max(slot, joinSlot);
    for (int step = 0; step < GHOST_SLOTS_PER_BAR; step++, slot++) {
      if (!groove.playsAt(GHOST_LEARN_KICK, slot)) continue;
      kickSlot = slot;
      kickAt = grid.timeOfSlot(slot);
      kickStrength = groove.accentOf(slot);
      return;
    }
  }

  // A big accent: crash on the nearest downbeat. Just passed = crash now (fast
  // stroke, still reads as on the downbeat); otherwise on the next one.
  void crashOnDownbeat(float now, float hitDelay) {
    GhostStrikePoint point = lanePoint[GHOST_LANE_ACCENT];
    if (point == null) return;
    int slot = grid.nearestSlot(now - hitDelay);
    int barStart = slot - groove.slotInBar(slot);
    int nearest = slot - barStart <= GHOST_SLOTS_PER_BAR / 2 ? barStart : barStart + GHOST_SLOTS_PER_BAR;
    float downbeat = grid.timeOfSlot(nearest);
    if (downbeat <= now) {
      if (now - downbeat < GHOST_CRASH_GRACE_SECONDS) {
        GhostHand hand = choose(point, now);
        if (hand != null) hand.strikeNow(point, GHOST_LANE_ACCENT, strengthOf(GHOST_LANE_ACCENT, nearest), now, true);
        return;
      }
      nearest += GHOST_SLOTS_PER_BAR;
    }
    crashSlot = nearest;
  }

  // The best free limb for a part: near, rested, preferred, and not crossing another limb.
  GhostHand choose(GhostStrikePoint point, float now) {
    final float BUSY = 1e6, RECOVER_COST = .6, PREFERENCE_COST = .15, CROSSING_COST = 2, CROSSING_SLACK = .04;
    GhostHand best = null;
    float bestCost = BUSY;
    for (GhostHand hand : hands) {
      if (!hand.limb.plays(point.part) || hand.busy()) continue;
      hand.spotOf(point);
      float cost = dist(hand.baseX, hand.baseY, hand.baseZ, hand.spotX, hand.spotY, hand.spotZ);
      float rested = (now - hand.lastContact) / GHOST_RECOVER_SECONDS;
      if (rested < 1) cost += RECOVER_COST * (1 - rested);
      cost += PREFERENCE_COST * hand.limb.preferenceOf(point.part);
      for (GhostHand other : hands) {
        if (other == hand) continue;
        // Keep the left-to-right order the limbs have at rest.
        float restOrder = Math.signum(hand.side - other.side);
        if (restOrder == 0) continue;
        float otherX = other.busy() && other.over != null ? other.over.x : other.baseX;
        if ((hand.spotX - otherX) * restOrder < -CROSSING_SLACK) cost += CROSSING_COST;
      }
      if (cost < bestCost) { bestCost = cost; best = hand; }
    }
    return best;
  }

  // Everyone strikes their home part at once (the "boo" button).
  void spook(float now) {
    for (GhostHand hand : hands) if (hand.home != null && !hand.busy()) hand.strikeNow(hand.home, -1, 1, now, false);
  }

  // HUD: where the drummer is in finding the groove.
  String status() {
    String line = GHOST_STATE_NAMES[state] + "  confidence " + nf(judge.confidence, 1, 2)
      + (tempo.providesLock ? " (tempo lock)" : " (own)");
    if (grid.valid) line += "  " + nf(60 / grid.period, 1, 1) + " BPM for " + nf(grid.tempoAge(lastNow), 1, 0) + " s";
    return line;
  }
}
