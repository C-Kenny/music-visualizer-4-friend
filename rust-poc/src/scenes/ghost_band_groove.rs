//! GhostBandPerformer.pde + GhostBandGroove.pde: the ghost drummer plays
//! ALONG with the music on the beat grid, like a session drummer joining a
//! DJ set. It listens (at least 5 s per tempo), nods to the beat, counts in
//! with the sticks, then plays a learned groove on the grid: every stroke is
//! scheduled ahead, so the contact lands on the beat. A tempo change makes it
//! back off and listen again. Detected hits only teach the pattern.
//!
//! Every decision runs once per 60 Hz logic tick with fixed-size arrays, so
//! 60 and 144 fps make the same decisions.

use super::ghost_band::{Limb, Spring, smooth_step};
use crate::analysis::Analysis;

pub const LANE_SNARE: usize = 0;
pub const LANE_HATS: usize = 1;
pub const LANE_ACCENT: usize = 2;
pub const LANE_COUNT: usize = 3;
pub const LANE_NAMES: [&str; LANE_COUNT] = ["snare", "hats", "accent"];
/// lane -> the part it strikes; a character file may override it
pub const LANE_DEFAULT_PARTS: [&str; LANE_COUNT] = ["snare_skin", "hihat_top", "crash"];
pub const LEARN_KICK: usize = 0;
pub const LEARN_SNARE: usize = 1;
pub const LEARN_HATS: usize = 2;
pub const LEARN_ACCENT: usize = 3;
const LEARN_COUNT: usize = 4;
const LANE_LEARNS: [usize; LANE_COUNT] = [LEARN_SNARE, LEARN_HATS, LEARN_ACCENT];
pub const NO_SLOT: i32 = i32::MIN;

const LISTENING: usize = 0;
const COUNT_IN: usize = 1;
const LOCKED: usize = 2;
const BACKING_OFF: usize = 3;
const STATE_NAMES: [&str; 4] = ["listening", "count-in", "locked", "backing off"];

const TICK_SECONDS: f32 = 1.0 / 60.0;
const SLOTS_PER_BEAT: i32 = 4; // 16th notes
const BEATS_PER_BAR: i32 = 4;
const SLOTS_PER_BAR: i32 = SLOTS_PER_BEAT * BEATS_PER_BAR;

// state machine (seconds, confidence 0..1)
const LEAST_LISTEN_SECONDS: f32 = 5.0;
const JOIN_CONFIDENCE: f32 = 0.65;
const JOIN_HOLD_SECONDS: f32 = 1.0;
const STAY_CONFIDENCE: f32 = 0.4;
const LOSE_HOLD_SECONDS: f32 = 1.2;
const BACK_OFF_SECONDS: f32 = 2.5;
const LIGHT_HATS_CONFIDENCE: f32 = 0.25;
const LIGHT_HATS_SHARE: f32 = 0.4;
const COUNT_IN_BEATS: i32 = 4;
const SELF_PLAY_SHARE: f32 = 0.45;
const CRASH_GRACE_SECONDS: f32 = 0.1;

// stroke feel (metres, seconds)
const HOVER_HEIGHT: f32 = 0.11;
const MOST_LIFT: f32 = 0.3;
const LIFT_PER_SECOND_OF_GAP: f32 = 0.5;
const LONGEST_WIND_UP_SECONDS: f32 = 0.38;
const PLANNED_DOWNSTROKE_SECONDS: f32 = 0.09;
const DOWNSTROKE_SHARE_OF_GAP: f32 = 0.4;
const STROKE_SHARE_OF_GAP: f32 = 0.85;
const SHORTEST_DOWNSTROKE_SECONDS: f32 = 0.03;
const LONGEST_LEAD_SECONDS: f32 = LONGEST_WIND_UP_SECONDS + PLANNED_DOWNSTROKE_SECONDS;
const FASTEST_HATS_SECONDS: f32 = 0.1;
const FAST_DOWNSTROKE_SECONDS: f32 = 0.04;
const TRAVEL_SECONDS_PER_METRE: f32 = 0.05;
const REBOUND_SPEED: f32 = 2.4;
const BOUNCE_HERTZ: f32 = 3.2;
const BOUNCE_DAMPING: f32 = 0.5;
const RECOVER_SECONDS: f32 = 0.16;
const FOLLOW_PER_SECOND: f32 = 9.0;
const IDLE_AFTER_SECONDS: f32 = 1.5;
const LIFT_BACK_SHARE: f32 = 0.35;
const ROOT_FOLLOW_SHARE: f32 = 0.3;
const REACH_COMFORT: f32 = 0.92;
const SHARED_SPOT_SPREAD: f32 = 0.035;
const HIT_GLOW_FADE_PER_SECOND: f32 = 7.0;
const CLICK_HEIGHT: f32 = 0.3;
const CLICK_TOWARD_PLAYER: f32 = 0.12;
const CLICK_SPREAD: f32 = 0.012;
const CLICK_WIND_UP_SECONDS: f32 = 0.22;
const CLICK_STRENGTH: f32 = 0.35;
const CLICK_LIFT: f32 = 0.12;
const NOD_DEPTH: f32 = 0.045;
const NOD_SHARPNESS: f32 = 3.0;
const NOD_FROM_CONFIDENCE: f32 = 0.15;
const NOD_FULL_CONFIDENCE: f32 = 0.6;
const NOD_SETTLE_PER_SECOND: f32 = 2.0;

const HAND_FREE: usize = 0;
const HAND_WINDING: usize = 1;
const HAND_DOWN: usize = 2;

const TWO_PI: f32 = std::f32::consts::TAU;

/// Processing's round(): half up
fn round(x: f32) -> f32 {
    (x + 0.5).floor()
}
fn dist3(a: [f32; 3], b: [f32; 3]) -> f32 {
    ((a[0] - b[0]).powi(2) + (a[1] - b[1]).powi(2) + (a[2] - b[2]).powi(2)).sqrt()
}

/// Where a stick should land on a part, kept up to date as the part swings.
#[derive(Clone)]
pub struct StrikePoint {
    pub part: String,
    pub rest: [f32; 3],
    rest_normal: [f32; 3],
    pub at: [f32; 3],
    pub n: [f32; 3],
    spread: f32,
}

impl StrikePoint {
    pub fn new(part: &str, p: [f32; 3], n: [f32; 3]) -> Self {
        let l = (n[0] * n[0] + n[1] * n[1] + n[2] * n[2]).sqrt().max(1e-6);
        let n = [n[0] / l, n[1] / l, n[2] / l];
        StrikePoint {
            part: part.to_string(),
            rest: p,
            rest_normal: n,
            at: p,
            n,
            spread: SHARED_SPOT_SPREAD,
        }
    }
    /// Follow the part: turn the rest point and normal about its pivot.
    pub fn follow(&mut self, pivot: [f32; 3], axis: [f32; 3], angle: f32) {
        let local = [
            self.rest[0] - pivot[0],
            self.rest[1] - pivot[1],
            self.rest[2] - pivot[2],
        ];
        let t = super::ghost_band::turned(local, axis, angle);
        self.at = [pivot[0] + t[0], pivot[1] + t[1], pivot[2] + t[2]];
        self.n = super::ghost_band::turned(self.rest_normal, axis, angle);
    }
}

// ── tempo source, beat grid, lock judge, groove memory ─────────────────────

/// Reads the beat clock and its lock fields once per tick.
#[derive(Default)]
struct TempoSource {
    has_tempo: bool,
    seconds_per_beat: f32,
    seconds_until_beat: f32,
    lock_confidence: f32,
    locked: bool,
    tempo_changes: i32,
}

impl TempoSource {
    fn read(&mut self, a: &Analysis) {
        self.has_tempo = a.has_tempo && a.bpm > 0.0;
        self.lock_confidence = a.tempo_confidence.clamp(0.0, 1.0);
        self.locked = a.tempo_locked;
        self.tempo_changes = a.tempo_changes;
        if !self.has_tempo {
            return;
        }
        self.seconds_per_beat = 60.0 / a.bpm;
        self.seconds_until_beat = (1.0 - a.beat_phase.clamp(0.0, 1.0)) * self.seconds_per_beat;
    }
}

const PERIOD_FOLLOW_PER_TICK: f32 = 0.05;
const PHASE_FOLLOW_PER_TICK: f32 = 0.12;
const TEMPO_JUMP_SHARE: f32 = 0.04;
const PHASE_ERROR_AVERAGING: f32 = 0.03;

/// Our smooth copy of the beat clock's grid, in scene seconds: nudged
/// toward the clock each tick, restarted on a tempo jump.
struct BeatGrid {
    valid: bool,
    period: f32,
    anchor_time: f32,
    anchor_beat: i32,
    phase_error_average: f32,
    started_at: f32,
    fresh: i32,
}

impl BeatGrid {
    fn new() -> Self {
        BeatGrid {
            valid: false,
            period: 0.5,
            anchor_time: 0.0,
            anchor_beat: 0,
            phase_error_average: 0.0,
            started_at: -99.0,
            fresh: 0,
        }
    }
    fn update(&mut self, now: f32, tempo: &TempoSource) {
        if !tempo.has_tempo {
            if self.valid {
                self.valid = false;
                self.fresh += 1;
            }
            return;
        }
        let observed = now + tempo.seconds_until_beat;
        if !self.valid || (tempo.seconds_per_beat / self.period - 1.0).abs() > TEMPO_JUMP_SHARE {
            self.valid = true;
            self.period = tempo.seconds_per_beat;
            self.anchor_time = observed;
            self.anchor_beat = 0;
            self.phase_error_average = 0.0;
            self.started_at = now;
            self.fresh += 1;
            return;
        }
        while self.anchor_time + self.period <= now {
            self.anchor_time += self.period;
            self.anchor_beat += 1;
        }
        self.period += (tempo.seconds_per_beat - self.period) * PERIOD_FOLLOW_PER_TICK;
        let beats = (observed - self.anchor_time) / self.period;
        let error = (beats - round(beats)) * self.period;
        self.anchor_time += error * PHASE_FOLLOW_PER_TICK;
        self.phase_error_average +=
            (error.abs() - self.phase_error_average) * PHASE_ERROR_AVERAGING;
    }
    fn reset(&mut self) {
        self.valid = false;
        self.phase_error_average = 0.0;
        self.started_at = -99.0;
    }
    fn slot_seconds(&self) -> f32 {
        self.period / SLOTS_PER_BEAT as f32
    }
    fn slots_from_anchor(&self, moment: f32) -> f32 {
        (moment - self.anchor_time) / self.slot_seconds()
    }
    fn anchor_slot(&self) -> i32 {
        self.anchor_beat * SLOTS_PER_BEAT
    }
    fn slot_at(&self, moment: f32) -> i32 {
        self.anchor_slot() + self.slots_from_anchor(moment).floor() as i32
    }
    fn nearest_slot(&self, moment: f32) -> i32 {
        self.anchor_slot() + round(self.slots_from_anchor(moment)) as i32
    }
    fn time_of_slot(&self, slot: i32) -> f32 {
        self.anchor_time + (slot - self.anchor_slot()) as f32 * self.slot_seconds()
    }
    fn beat_fraction(&self, moment: f32) -> f32 {
        let beats = (moment - self.anchor_time) / self.period;
        beats - beats.floor()
    }
    fn tempo_age(&self, now: f32) -> f32 {
        if self.valid {
            now - self.started_at
        } else {
            0.0
        }
    }
}

const DEFAULT_HIT_DELAY: f32 = 0.03;
const MOST_HIT_DELAY: f32 = 0.09;
const DELAY_LEARNING: f32 = 0.05;
const FIT_AVERAGING: f32 = 0.06;
const FIT_FORGET_PER_TICK: f32 = 0.002;
const FIT_UNKNOWN: f32 = 0.5;
const FIT_POOR: f32 = 0.56;
const FIT_GOOD: f32 = 0.76;
const PHASE_CALM_SECONDS: f32 = 0.012;
const PHASE_SHAKY_SECONDS: f32 = 0.045;
const TEMPO_SETTLED_FROM: f32 = 1.0;
const TEMPO_SETTLED_BY: f32 = 4.0;
const CONFIDENCE_SETTLE_PER_TICK: f32 = 0.04;

/// How sure we are the grid is right. The performer uses the tempo lock's
/// confidence; the own estimate (steady tempo, steady phase, hits on slots)
/// is for the HUD. It also learns the detection delay from the kick.
struct LockJudge {
    fit_average: f32,
    hit_delay: f32,
    own_confidence: f32,
    confidence: f32,
}

impl LockJudge {
    fn new() -> Self {
        LockJudge {
            fit_average: FIT_UNKNOWN,
            hit_delay: DEFAULT_HIT_DELAY,
            own_confidence: 0.0,
            confidence: 0.0,
        }
    }
    fn heard(&mut self, now: f32, grid: &BeatGrid, is_kick: bool) {
        if !grid.valid {
            return;
        }
        let slots = grid.slots_from_anchor(now - self.hit_delay);
        let fit = 1.0 - 2.0 * (slots - round(slots)).abs();
        self.fit_average += (fit - self.fit_average) * FIT_AVERAGING;
        if !is_kick {
            return;
        }
        let eighths = grid.slots_from_anchor(now) / 2.0;
        let eighth_seconds = grid.period / 2.0;
        let late = (eighths - round(eighths)) * eighth_seconds;
        if late.abs() < eighth_seconds / 4.0 {
            self.hit_delay = (self.hit_delay + (late - self.hit_delay) * DELAY_LEARNING)
                .clamp(0.0, MOST_HIT_DELAY);
        }
    }
    fn update(&mut self, now: f32, grid: &BeatGrid, tempo: &TempoSource) {
        self.fit_average += (FIT_UNKNOWN - self.fit_average) * FIT_FORGET_PER_TICK;
        let mut target = 0.0;
        if grid.valid {
            let settled = smooth_step(TEMPO_SETTLED_FROM, TEMPO_SETTLED_BY, grid.tempo_age(now));
            let steady = 1.0
                - smooth_step(
                    PHASE_CALM_SECONDS,
                    PHASE_SHAKY_SECONDS,
                    grid.phase_error_average,
                );
            target = settled * steady * smooth_step(FIT_POOR, FIT_GOOD, self.fit_average);
        }
        self.own_confidence += (target - self.own_confidence) * CONFIDENCE_SETTLE_PER_TICK;
        // the tempo source provides a lock
        self.confidence = if grid.valid {
            tempo.lock_confidence
        } else {
            0.0
        };
    }
    fn reset(&mut self) {
        self.fit_average = FIT_UNKNOWN;
        self.own_confidence = 0.0;
        self.confidence = 0.0;
    }
}

const BAR_KEEP: f32 = 0.75;
const SLOT_STARTS: f32 = 0.55;
const SLOT_STOPS: f32 = 0.3;
const SLOT_TOLERANCE: f32 = 0.3;
const BARS_TO_TRUST: f32 = 2.0;
const MOST_BARS_COUNTED: f32 = 16.0;
const KEEP_ON_NEW_TEMPO: f32 = 0.3;
const BAR_CLOSE_MARGIN: f32 = 0.15;
const REALIGN_MARGIN: f32 = 0.5;
const SPB: usize = SLOTS_PER_BAR as usize;

/// Per lane and slot of a bar: the share of recent bars with a hit there
/// (each bar keeps 75%). A slot starts playing above 0.55 and stops below
/// 0.3. Lanes with nothing learned play a basic pattern.
pub struct GrooveMemory {
    share: [[f32; SPB]; LEARN_COUNT],
    plays: [[bool; SPB]; LEARN_COUNT],
    heard_in_bar: [[[bool; SPB]; LEARN_COUNT]; 2],
    bar_offset_beats: i32,
    bar_open: bool,
    open_bar: i32,
    bars_heard: f32,
}

impl GrooveMemory {
    fn new() -> Self {
        GrooveMemory {
            share: [[0.0; SPB]; LEARN_COUNT],
            plays: [[false; SPB]; LEARN_COUNT],
            heard_in_bar: [[[false; SPB]; LEARN_COUNT]; 2],
            bar_offset_beats: 0,
            bar_open: false,
            open_bar: 0,
            bars_heard: 0.0,
        }
    }
    fn bar_of(&self, slot: i32) -> i32 {
        (slot - self.bar_offset_beats * SLOTS_PER_BEAT).div_euclid(SLOTS_PER_BAR)
    }
    fn slot_in_bar(&self, slot: i32) -> usize {
        (slot - self.bar_offset_beats * SLOTS_PER_BEAT).rem_euclid(SLOTS_PER_BAR) as usize
    }
    fn is_downbeat(&self, slot: i32) -> bool {
        self.slot_in_bar(slot) == 0
    }
    fn heard(&mut self, lane: usize, sound_time: f32, grid: &BeatGrid) {
        if !grid.valid {
            return;
        }
        let slots = grid.slots_from_anchor(sound_time);
        if (slots - round(slots)).abs() > SLOT_TOLERANCE {
            return;
        }
        let slot = grid.nearest_slot(sound_time);
        let bar = self.bar_of(slot);
        if !self.bar_open {
            self.bar_open = true;
            self.open_bar = bar;
        }
        if bar < self.open_bar || bar > self.open_bar + 1 {
            return;
        }
        let s = self.slot_in_bar(slot);
        self.heard_in_bar[(bar & 1) as usize][lane][s] = true;
    }
    fn update(&mut self, now: f32, grid: &BeatGrid) {
        if !grid.valid {
            return;
        }
        let bar = self.bar_of(grid.slot_at(now - BAR_CLOSE_MARGIN));
        if !self.bar_open {
            self.bar_open = true;
            self.open_bar = bar;
            return;
        }
        if bar - self.open_bar > 2 {
            self.open_bar = bar - 2;
        }
        while self.open_bar < bar {
            self.tally((self.open_bar & 1) as usize);
            self.open_bar += 1;
        }
    }
    fn tally(&mut self, which: usize) {
        for lane in 0..LEARN_COUNT {
            for slot in 0..SPB {
                let heard = self.heard_in_bar[which][lane][slot];
                self.heard_in_bar[which][lane][slot] = false;
                let v =
                    self.share[lane][slot] * BAR_KEEP + if heard { 1.0 - BAR_KEEP } else { 0.0 };
                self.share[lane][slot] = v;
                if v > SLOT_STARTS {
                    self.plays[lane][slot] = true;
                } else if v < SLOT_STOPS {
                    self.plays[lane][slot] = false;
                }
            }
        }
        self.bars_heard = (self.bars_heard + 1.0).min(MOST_BARS_COUNTED);
        self.find_beat_one();
    }
    /// Snare usually sits on 2 and 4, accents and kicks on 1: if the tally
    /// says otherwise, move "beat one".
    fn find_beat_one(&mut self) {
        if self.bars_heard < BARS_TO_TRUST * 2.0 {
            return;
        }
        let s = &self.share;
        let backbeat = s[LEARN_SNARE][4] + s[LEARN_SNARE][12];
        let one_and_three = s[LEARN_SNARE][0] + s[LEARN_SNARE][8];
        if one_and_three > backbeat + REALIGN_MARGIN {
            self.shift_beat_one(1);
            return;
        }
        let on_one = 2.0 * s[LEARN_ACCENT][0] + s[LEARN_KICK][0];
        let on_three = 2.0 * s[LEARN_ACCENT][8] + s[LEARN_KICK][8];
        if on_three > on_one + REALIGN_MARGIN {
            self.shift_beat_one(2);
        }
    }
    fn shift_beat_one(&mut self, beats: i32) {
        self.bar_offset_beats = (self.bar_offset_beats + beats).rem_euclid(BEATS_PER_BAR);
        let by = (beats * SLOTS_PER_BEAT) as usize;
        for lane in 0..LEARN_COUNT {
            self.share[lane].rotate_left(by % SPB);
            self.plays[lane].rotate_left(by % SPB);
        }
        self.clear_open_bars();
    }
    fn clear_open_bars(&mut self) {
        self.bar_open = false;
        self.heard_in_bar = [[[false; SPB]; LEARN_COUNT]; 2];
    }
    fn new_tempo(&mut self) {
        for lane in 0..LEARN_COUNT {
            for slot in 0..SPB {
                self.share[lane][slot] *= KEEP_ON_NEW_TEMPO;
                if self.share[lane][slot] < SLOT_STOPS {
                    self.plays[lane][slot] = false;
                }
            }
        }
        self.bars_heard *= KEEP_ON_NEW_TEMPO;
        self.bar_offset_beats = 0;
        self.clear_open_bars();
    }
    fn reset(&mut self) {
        *self = GrooveMemory::new();
    }
    fn learned(&self, lane: usize) -> bool {
        self.bars_heard >= BARS_TO_TRUST && self.plays[lane].iter().any(|&p| p)
    }
    /// The learned pattern, or hats on 8ths, snare on 2 and 4, kick on beats.
    fn plays_at(&self, lane: usize, slot: i32) -> bool {
        let in_bar = self.slot_in_bar(slot);
        if self.learned(lane) {
            return self.plays[lane][in_bar];
        }
        match lane {
            LEARN_HATS => in_bar % 2 == 0,
            LEARN_SNARE => in_bar == 4 || in_bar == 12,
            LEARN_KICK => in_bar % SLOTS_PER_BEAT as usize == 0,
            _ => false,
        }
    }
    /// Beat one loudest, then beats, 8ths, 16ths.
    fn accent_of(&self, slot: i32) -> f32 {
        let in_bar = self.slot_in_bar(slot);
        if in_bar == 0 {
            1.0
        } else if in_bar % SLOTS_PER_BEAT as usize == 0 {
            0.85
        } else if in_bar % 2 == 0 {
            0.7
        } else {
            0.55
        }
    }
    /// "x . x ..." for the HUD (x learned, o basic).
    pub fn pattern_line(&self, lane: usize) -> String {
        let own = self.learned(lane);
        (0..SPB)
            .map(|slot| {
                let on = if own {
                    self.plays[lane][slot]
                } else {
                    self.plays_at(lane, slot as i32 + self.bar_offset_beats * SLOTS_PER_BEAT)
                };
                match (on, own) {
                    (true, true) => 'x',
                    (true, false) => 'o',
                    _ => '.',
                }
            })
            .collect()
    }
}

// ── hands ──────────────────────────────────────────────────────────────────

/// One limb's motion: hover, wind up, come down, bounce off.
struct Hand {
    limb: usize,
    side: f32,
    idle_phase: f32,
    bounce: Spring,
    mode: usize,
    over: Option<usize>,
    home: Option<usize>,
    lane: i32,
    strength: f32,
    base: [f32; 3],
    normal: [f32; 3],
    height: f32,
    contact_at: f32,
    wind_start: f32,
    peak: f32,
    start_height: f32,
    planned_down: f32,
    down_start: f32,
    down_seconds: f32,
    from: [f32; 3],
    arc: f32,
    slot: i32,
    scheduled: bool,
    follows_grid: bool,
    sound_at_contact: bool,
    last_contact: f32,
    nod: f32,
    spot: [f32; 3],
}

impl Hand {
    fn new(limb: usize, side: f32, idle_phase: f32) -> Self {
        Hand {
            limb,
            side,
            idle_phase,
            bounce: Spring::new(BOUNCE_HERTZ, BOUNCE_DAMPING),
            mode: HAND_FREE,
            over: None,
            home: None,
            lane: -1,
            strength: 0.0,
            base: [0.0; 3],
            normal: [0.0, 1.0, 0.0],
            height: HOVER_HEIGHT,
            contact_at: 0.0,
            wind_start: 0.0,
            peak: 0.0,
            start_height: 0.0,
            planned_down: 0.0,
            down_start: 0.0,
            down_seconds: 0.0,
            from: [0.0; 3],
            arc: 0.0,
            slot: NO_SLOT,
            scheduled: false,
            follows_grid: false,
            sound_at_contact: false,
            last_contact: -99.0,
            nod: 0.0,
            spot: [0.0; 3],
        }
    }

    /// The spot on a part this hand aims at, nudged to its own side.
    fn spot_on(&self, limb: &Limb, p: &StrikePoint) -> [f32; 3] {
        let r = limb.contact_radius;
        [
            p.at[0] + self.side * p.spread + p.n[0] * r,
            p.at[1] + p.n[1] * r,
            p.at[2] + p.n[2] * r,
        ]
    }

    fn reset(&mut self, limb: &mut Limb, points: &[StrikePoint], now: f32) {
        self.mode = HAND_FREE;
        self.bounce.reset();
        self.scheduled = false;
        self.follows_grid = false;
        self.sound_at_contact = false;
        self.lane = -1;
        self.slot = NO_SLOT;
        self.last_contact = now - 99.0;
        self.height = HOVER_HEIGHT;
        limb.glow = 0.0;
        self.nod = 0.0;
        self.over = self.home;
        self.base = match self.home {
            Some(h) => self.spot_on(limb, &points[h]),
            None => [
                limb.rest_tip[0],
                limb.rest_tip[1] - HOVER_HEIGHT,
                limb.rest_tip[2],
            ],
        };
    }

    fn busy(&self) -> bool {
        self.mode != HAND_FREE
    }

    /// Wind up now for a contact at `moment` (on grid slot `slot`).
    #[allow(clippy::too_many_arguments)]
    fn plan(
        &mut self,
        point: usize,
        lane: i32,
        strength: f32,
        now: f32,
        moment: f32,
        lift: f32,
        down: f32,
        slot: i32,
    ) {
        self.over = Some(point);
        self.lane = lane;
        self.strength = strength;
        self.slot = slot;
        self.mode = HAND_WINDING;
        self.scheduled = true;
        self.follows_grid = true;
        self.sound_at_contact = lane >= 0;
        self.wind_start = now;
        self.contact_at = moment;
        self.planned_down = down;
        self.peak = self.height.max(lift);
        self.start_height = self.height;
    }

    /// Strike as fast as reads well (crash right after a downbeat, "boo").
    fn strike_now(
        &mut self,
        limb: &Limb,
        points: &[StrikePoint],
        point: usize,
        lane: i32,
        strength: f32,
        now: f32,
        sound: bool,
    ) {
        self.spot = self.spot_on(limb, &points[point]);
        let travel = dist3(self.base, self.spot);
        self.over = Some(point);
        self.lane = lane;
        self.strength = strength;
        self.slot = NO_SLOT;
        self.scheduled = false;
        self.follows_grid = false;
        self.sound_at_contact = sound;
        self.start_down(
            now,
            FAST_DOWNSTROKE_SECONDS + travel * TRAVEL_SECONDS_PER_METRE,
            travel,
        );
    }

    fn start_down(&mut self, now: f32, seconds: f32, travel: f32) {
        self.mode = HAND_DOWN;
        self.down_start = now;
        self.down_seconds = seconds.max(1e-3);
        self.contact_at = now + self.down_seconds;
        self.start_height = self.height;
        self.from = self.base;
        self.arc = travel * 0.5; // lift over rims when moving to another part
    }

    /// Advance by dt; true on the drawn frame nearest the contact moment.
    fn advance(
        &mut self,
        limb: &mut Limb,
        points: &[StrikePoint],
        now: f32,
        dt: f32,
        idleness: f32,
        time: f32,
    ) -> bool {
        let mut touched = false;
        let half_frame = dt * 0.5;
        let hover =
            HOVER_HEIGHT * (1.0 + 0.35 * idleness * (TWO_PI * time / 3.7 + self.idle_phase).sin());
        if self.mode == HAND_WINDING {
            self.follow_spot(limb, points, self.over, dt);
            let down_at = self.contact_at - self.planned_down;
            let s =
                ((now - self.wind_start) / (down_at - self.wind_start).max(1e-3)).clamp(0.0, 1.0);
            self.height = lerp(self.start_height, self.peak, s * s * (3.0 - 2.0 * s));
            if now + half_frame >= down_at {
                self.start_down(now, self.contact_at - now, 0.0);
            }
        }
        if self.mode == HAND_DOWN {
            if let Some(o) = self.over {
                self.spot = self.spot_on(limb, &points[o]);
            }
            if now + half_frame >= self.contact_at {
                // contact: the head pushes the stick back up
                self.mode = HAND_FREE;
                self.base = self.spot;
                self.bounce.offset = -hover;
                self.bounce.speed = REBOUND_SPEED * (0.35 + 0.65 * self.strength);
                self.height = 0.0;
                self.last_contact = now;
                limb.glow = limb.glow.max(0.4 + 0.6 * self.strength);
                touched = true;
            } else {
                let s = ((now - self.down_start) / self.down_seconds).clamp(0.0, 1.0);
                let share = s * s * (3.0 - 2.0 * s);
                for k in 0..3 {
                    self.base[k] = lerp(self.from[k], self.spot[k], share);
                }
                let falling = 1.0 - s;
                // speeds up into the head, like a whip
                self.height =
                    self.start_height * falling * falling + self.arc * 4.0 * s * (1.0 - s);
            }
        }
        if self.mode == HAND_FREE {
            self.bounce.advance(dt);
            if !touched {
                let resting = now - self.last_contact > IDLE_AFTER_SECONDS;
                let target = if resting && self.home.is_some() {
                    self.home
                } else {
                    self.over
                };
                self.follow_spot(limb, points, target, dt);
                self.height = hover + self.bounce.offset - self.nod;
            }
        }
        limb.glow *= (-dt * HIT_GLOW_FADE_PER_SECOND).exp();
        touched
    }

    fn follow_spot(&mut self, limb: &Limb, points: &[StrikePoint], point: Option<usize>, dt: f32) {
        let Some(p) = point else { return };
        let p = &points[p];
        self.spot = self.spot_on(limb, p);
        let follow = 1.0 - (-dt * FOLLOW_PER_SECOND).exp();
        for k in 0..3 {
            self.base[k] += (self.spot[k] - self.base[k]) * follow;
            self.normal[k] += (p.n[k] - self.normal[k]) * follow;
        }
    }

    /// Aim the limb: tip over the spot, lifted along the head's normal and a
    /// little back toward the player; the elbow follows and floats closer
    /// if the target is far.
    fn aim(&self, limb: &mut Limb, idleness: f32, time: f32) {
        let n = self.normal;
        let nl = (n[0] * n[0] + n[1] * n[1] + n[2] * n[2]).sqrt().max(1e-6);
        let u = [n[0] / nl, n[1] / nl, n[2] / nl];
        let back_x = limb.rest_root[0] - self.base[0];
        let back_z = limb.rest_root[2] - self.base[2];
        let bl = (back_x * back_x + back_z * back_z).sqrt().max(1e-6);
        let lift = self.height.max(0.0);
        let sway_x = idleness * 0.03 * (TWO_PI * time / 5.3 + self.idle_phase).sin();
        let sway_z = idleness * 0.02 * (TWO_PI * time / 4.1 + self.idle_phase * 1.7).sin();
        let h = self.height;
        limb.tip = [
            self.base[0] + u[0] * h + back_x / bl * lift * LIFT_BACK_SHARE + sway_x,
            self.base[1] + u[1] * h,
            self.base[2] + u[2] * h + back_z / bl * lift * LIFT_BACK_SHARE + sway_z,
        ];
        let float_y = idleness * 0.025 * (TWO_PI * time / 6.1 + self.idle_phase).sin();
        let mut r = [
            limb.rest_root[0] + (limb.tip[0] - limb.rest_tip[0]) * ROOT_FOLLOW_SHARE,
            limb.rest_root[1] + (limb.tip[1] - limb.rest_tip[1]) * ROOT_FOLLOW_SHARE + float_y,
            limb.rest_root[2] + (limb.tip[2] - limb.rest_tip[2]) * ROOT_FOLLOW_SHARE,
        ];
        // too far: the ghost elbow drifts toward the target (no shoulder stops it)
        let d = [limb.tip[0] - r[0], limb.tip[1] - r[1], limb.tip[2] - r[2]];
        let distance = (d[0] * d[0] + d[1] * d[1] + d[2] * d[2]).sqrt();
        let comfortable = limb.reach() * REACH_COMFORT;
        if distance > comfortable {
            let shift = (distance - comfortable).min(limb.root_travel) / distance;
            for k in 0..3 {
                r[k] += d[k] * shift;
            }
        }
        limb.root = r;
    }
}

fn lerp(a: f32, b: f32, t: f32) -> f32 {
    a + (b - a) * t
}

// ── the performer ──────────────────────────────────────────────────────────

pub struct Performer {
    hands: Vec<Hand>,
    /// every strike point the stage offers, then the count-in click point
    pub points: Vec<StrikePoint>,
    lane_point: [Option<usize>; LANE_COUNT],
    click_point: usize,
    tempo: TempoSource,
    grid: BeatGrid,
    judge: LockJudge,
    pub groove: GrooveMemory,
    /// per lane: the strength its instrument sounds with this frame, 0 = none
    pub sound_now: [f32; LANE_COUNT],
    cursor: [i32; LANE_COUNT],
    last_planned: [f32; LANE_COUNT],
    idleness: f32,
    pub presence: f32,
    nod_amount: f32,
    state: usize,
    state_for: f32,
    ready_for: f32,
    lost_for: f32,
    join_slot: i32,
    click_slot: i32,
    crash_slot: i32,
    seen_grid_restarts: i32,
    seen_tempo_changes: i32,
    /// the kick pedal: the next scheduled kick, read by the scene
    pub kick_slot: i32,
    pub kick_at: f32,
    pub kick_strength: f32,
    pub kick_contact_now: f32,
    response: f32,
    last_now: f32,
}

impl Performer {
    pub fn new() -> Self {
        Performer {
            hands: Vec::new(),
            points: Vec::new(),
            lane_point: [None; LANE_COUNT],
            click_point: 0,
            tempo: TempoSource::default(),
            grid: BeatGrid::new(),
            judge: LockJudge::new(),
            groove: GrooveMemory::new(),
            sound_now: [0.0; LANE_COUNT],
            cursor: [NO_SLOT; LANE_COUNT],
            last_planned: [-99.0; LANE_COUNT],
            idleness: 1.0,
            presence: 0.5,
            nod_amount: 0.0,
            state: LISTENING,
            state_for: 0.0,
            ready_for: 0.0,
            lost_for: 0.0,
            join_slot: 0,
            click_slot: 0,
            crash_slot: NO_SLOT,
            seen_grid_restarts: 0,
            seen_tempo_changes: 0,
            kick_slot: NO_SLOT,
            kick_at: 0.0,
            kick_strength: 0.0,
            kick_contact_now: 0.0,
            response: 1.0,
            last_now: 0.0,
        }
    }

    fn find(&self, part: &str) -> Option<usize> {
        self.points.iter().position(|p| p.part == part)
    }

    /// points: every strike point the stage offers, by part name.
    pub fn cast(
        &mut self,
        limbs: &[Limb],
        points: Vec<StrikePoint>,
        lane_parts: &[String; LANE_COUNT],
    ) {
        self.points = points;
        for lane in 0..LANE_COUNT {
            self.lane_point[lane] = self.find(&lane_parts[lane]);
        }
        let n = limbs.len().max(1) as f32;
        let middle_x: f32 = limbs.iter().map(|l| l.rest_root[0] / n).sum();
        let mut click = [0.0f32; 3];
        self.hands.clear();
        for (i, limb) in limbs.iter().enumerate() {
            let mut hand = Hand::new(
                i,
                if limb.rest_root[0] >= middle_x {
                    1.0
                } else {
                    -1.0
                },
                i as f32 * 2.1,
            );
            hand.home = self.find(&limb.home);
            let at = hand
                .home
                .map(|h| self.points[h].rest)
                .unwrap_or(limb.rest_tip);
            for k in 0..3 {
                click[k] += at[k] / n;
            }
            self.hands.push(hand);
        }
        // count-in: the sticks meet in the air between the hands' home parts
        let mut c = StrikePoint::new(
            "sticks",
            [
                click[0],
                click[1] + CLICK_HEIGHT,
                click[2] - CLICK_TOWARD_PLAYER,
            ],
            [0.0, 1.0, 0.0],
        );
        c.spread = CLICK_SPREAD;
        self.points.push(c);
        self.click_point = self.points.len() - 1;
    }

    pub fn reset(&mut self, limbs: &mut [Limb], now: f32) {
        for h in self.hands.iter_mut() {
            h.reset(&mut limbs[h.limb], &self.points, now);
        }
        self.sound_now = [0.0; LANE_COUNT];
        self.cursor = [NO_SLOT; LANE_COUNT];
        self.last_planned = [now - 99.0; LANE_COUNT];
        self.grid.reset();
        self.judge.reset();
        self.groove.reset();
        self.seen_grid_restarts = self.grid.fresh;
        self.seen_tempo_changes = self.tempo.tempo_changes;
        self.state = LISTENING;
        self.state_for = 0.0;
        self.ready_for = 0.0;
        self.lost_for = 0.0;
        self.crash_slot = NO_SLOT;
        self.kick_slot = NO_SLOT;
        self.kick_contact_now = 0.0;
        self.idleness = 1.0;
        self.nod_amount = 0.0;
    }

    fn joined(&self) -> bool {
        self.state == LOCKED || self.state == COUNT_IN
    }
    fn plays_kick(&self) -> bool {
        self.joined() && self.grid.valid
    }
    /// The scene's kick follows the grid once the band plays along.
    pub fn kick_from_grid(&self) -> bool {
        self.state == LOCKED
    }

    #[allow(clippy::too_many_arguments)]
    pub fn update(
        &mut self,
        limbs: &mut [Limb],
        a: &Analysis,
        new_tick: bool,
        now: f32,
        dt: f32,
        hits: &[bool; LANE_COUNT],
        lane_strength: &[f32; LANE_COUNT],
        kick_hit: bool,
        response: f32,
    ) {
        self.response = response;
        self.last_now = now;
        self.sound_now = [0.0; LANE_COUNT];
        self.kick_contact_now = 0.0;
        if new_tick {
            self.tick(limbs, a, now, hits, lane_strength, kick_hit);
        }
        // scheduled strokes follow the grid as it drifts
        if self.grid.valid {
            for h in self.hands.iter_mut() {
                if !h.busy() || !h.follows_grid {
                    continue;
                }
                h.contact_at = self.grid.time_of_slot(h.slot);
                if h.mode == HAND_DOWN {
                    h.down_seconds = (h.contact_at - h.down_start).max(1e-3);
                }
            }
        }
        if self.kick_slot != NO_SLOT && self.grid.valid {
            self.kick_at = self.grid.time_of_slot(self.kick_slot);
            if now + dt * 0.5 >= self.kick_at {
                self.kick_contact_now = self.kick_strength;
                self.kick_slot = NO_SLOT;
            }
        }
        // nod to the beat while not playing
        let nod_target = if self.grid.valid && self.state != LOCKED {
            NOD_DEPTH
                * smooth_step(
                    NOD_FROM_CONFIDENCE,
                    NOD_FULL_CONFIDENCE,
                    self.judge.confidence,
                )
        } else {
            0.0
        };
        self.nod_amount +=
            (nod_target - self.nod_amount) * (1.0 - (-dt * NOD_SETTLE_PER_SECOND).exp());
        let dip = if self.grid.valid {
            (0.5 + 0.5 * (TWO_PI * self.grid.beat_fraction(now)).cos()).powf(NOD_SHARPNESS)
        } else {
            0.0
        };
        let mut since_stroke: f32 = 99.0;
        for h in self.hands.iter_mut() {
            h.nod = self.nod_amount * dip;
            let limb = &mut limbs[h.limb];
            if h.advance(limb, &self.points, now, dt, self.idleness, now) {
                if h.sound_at_contact && h.lane >= 0 {
                    let l = h.lane as usize;
                    self.sound_now[l] = self.sound_now[l].max(h.strength);
                }
                h.scheduled = false;
            }
            since_stroke = since_stroke.min(now - h.last_contact);
            h.aim(limb, self.idleness, now);
        }
        // sway grows when nothing played for a while; ghosts fade in with the groove
        let idle_target =
            ((since_stroke - IDLE_AFTER_SECONDS) / IDLE_AFTER_SECONDS).clamp(0.0, 1.0);
        self.idleness += (idle_target - self.idleness) * (1.0 - (-dt * 1.5).exp());
        let presence_target = match self.state {
            LISTENING => 0.45 + 0.35 * self.judge.confidence,
            COUNT_IN => 0.9,
            LOCKED => 0.85 + 0.15 * (-since_stroke / 2.0).exp(),
            _ => 0.65,
        };
        self.presence += (presence_target - self.presence) * (1.0 - (-dt * 1.2).exp());
    }

    /// Once per 60 Hz logic tick: listen, learn, decide, schedule.
    fn tick(
        &mut self,
        limbs: &mut [Limb],
        a: &Analysis,
        now: f32,
        hits: &[bool; LANE_COUNT],
        lane_strength: &[f32; LANE_COUNT],
        kick_hit: bool,
    ) {
        self.tempo.read(a);
        self.grid.update(now, &self.tempo);
        let hit_delay = self.judge.hit_delay;
        if kick_hit {
            self.judge.heard(now, &self.grid, true);
            self.groove.heard(LEARN_KICK, now - hit_delay, &self.grid);
        }
        for lane in 0..LANE_COUNT {
            if !hits[lane] {
                continue;
            }
            if lane != LANE_ACCENT {
                self.judge.heard(now, &self.grid, false);
            }
            self.groove
                .heard(LANE_LEARNS[lane], now - hit_delay, &self.grid);
            // not playing along: the instrument shivers by itself, softly
            if !self.joined() {
                self.sound_now[lane] =
                    self.sound_now[lane].max(lane_strength[lane] * SELF_PLAY_SHARE);
            }
        }
        self.judge.update(now, &self.grid, &self.tempo);
        self.groove.update(now, &self.grid);
        self.decide(now);
        if !self.grid.valid {
            return;
        }
        if hits[LANE_ACCENT] && self.state == LOCKED {
            self.crash_on_downbeat(limbs, now, hit_delay);
        }
        if self.state == COUNT_IN {
            self.schedule_clicks(now);
        }
        if self.joined() || self.state == BACKING_OFF {
            // crash first: it replaces the hats on its slot
            self.schedule_lane(limbs, LANE_ACCENT, now);
            self.schedule_lane(limbs, LANE_SNARE, now);
            self.schedule_lane(limbs, LANE_HATS, now);
        }
        if self.plays_kick() {
            self.schedule_kick(now);
        }
    }

    fn decide(&mut self, now: f32) {
        let new_tempo = self.grid.fresh != self.seen_grid_restarts
            || self.tempo.tempo_changes != self.seen_tempo_changes;
        self.seen_grid_restarts = self.grid.fresh;
        self.seen_tempo_changes = self.tempo.tempo_changes;
        if new_tempo {
            self.groove.new_tempo();
            for h in self.hands.iter_mut() {
                h.follows_grid = false; // strokes in flight finish where they were heading
            }
            self.cursor = [NO_SLOT; LANE_COUNT];
            self.crash_slot = NO_SLOT;
            self.kick_slot = NO_SLOT;
        }
        let confidence = self.judge.confidence;
        let clock_says_locked = self.tempo.locked;
        let ready = self.grid.valid
            && clock_says_locked
            && confidence >= JOIN_CONFIDENCE
            && self.grid.tempo_age(now) >= LEAST_LISTEN_SECONDS;
        let holding = self.grid.valid && clock_says_locked && confidence >= STAY_CONFIDENCE;
        self.ready_for = if ready {
            self.ready_for + TICK_SECONDS
        } else {
            0.0
        };
        self.lost_for = if holding {
            0.0
        } else {
            self.lost_for + TICK_SECONDS
        };
        self.state_for += TICK_SECONDS;
        match self.state {
            LISTENING => {
                if self.ready_for >= JOIN_HOLD_SECONDS {
                    self.start_count_in(now);
                }
            }
            COUNT_IN => {
                if new_tempo || self.lost_for >= LOSE_HOLD_SECONDS {
                    self.become_state(LISTENING, now);
                } else if self.grid.slot_at(now) >= self.join_slot {
                    self.become_state(LOCKED, now);
                }
            }
            LOCKED => {
                if new_tempo || self.lost_for >= LOSE_HOLD_SECONDS {
                    self.become_state(BACKING_OFF, now);
                }
            }
            _ => {
                if self.state_for >= BACK_OFF_SECONDS {
                    self.become_state(LISTENING, now);
                }
            }
        }
    }

    fn become_state(&mut self, next: usize, now: f32) {
        eprintln!(
            "[GhostBand] {} -> {} at {:.2} s (confidence {:.2}, {})",
            STATE_NAMES[self.state],
            STATE_NAMES[next],
            now,
            self.judge.confidence,
            if self.grid.valid {
                format!("{:.1} BPM", 60.0 / self.grid.period)
            } else {
                "no tempo".into()
            }
        );
        self.state = next;
        self.state_for = 0.0;
        if next != LOCKED && next != COUNT_IN {
            self.kick_slot = NO_SLOT;
        }
    }

    /// Count in on the four beats before the next downbeat far enough ahead.
    fn start_count_in(&mut self, now: f32) {
        let mut first = self
            .grid
            .slot_at(now + CLICK_WIND_UP_SECONDS + PLANNED_DOWNSTROKE_SECONDS)
            + 1;
        first += (-first).rem_euclid(SLOTS_PER_BEAT);
        let mut join = first + COUNT_IN_BEATS * SLOTS_PER_BEAT;
        let mut step = 0;
        while step < SLOTS_PER_BAR && !self.groove.is_downbeat(join) {
            join += SLOTS_PER_BEAT;
            step += SLOTS_PER_BEAT;
        }
        self.join_slot = join;
        self.click_slot = join - COUNT_IN_BEATS * SLOTS_PER_BEAT;
        self.cursor = [join; LANE_COUNT];
        self.become_state(COUNT_IN, now);
    }

    fn schedule_clicks(&mut self, now: f32) {
        if self.click_slot >= self.join_slot {
            return;
        }
        let contact = self.grid.time_of_slot(self.click_slot);
        if now + CLICK_WIND_UP_SECONDS + PLANNED_DOWNSTROKE_SECONDS < contact {
            return;
        }
        if contact - now >= SHORTEST_DOWNSTROKE_SECONDS {
            for h in self.hands.iter_mut() {
                if h.busy() {
                    continue;
                }
                h.plan(
                    self.click_point,
                    -1,
                    CLICK_STRENGTH,
                    now,
                    contact,
                    HOVER_HEIGHT + CLICK_LIFT,
                    PLANNED_DOWNSTROKE_SECONDS,
                    self.click_slot,
                );
            }
        }
        self.click_slot += SLOTS_PER_BEAT;
    }

    fn wanted(&self, lane: usize, slot: i32) -> bool {
        if self.state == BACKING_OFF {
            let believable = self.judge.confidence >= LIGHT_HATS_CONFIDENCE;
            return lane == LANE_HATS && believable && slot.rem_euclid(SLOTS_PER_BEAT) == 0;
        }
        if slot < self.join_slot && self.state == COUNT_IN {
            return false;
        }
        if lane == LANE_ACCENT {
            return slot == self.crash_slot;
        }
        if lane == LANE_SNARE {
            return self.groove.plays_at(LEARN_SNARE, slot);
        }
        if slot == self.crash_slot {
            return false; // the crash takes this hat stroke's place
        }
        let too_fast = self.grid.slot_seconds() < FASTEST_HATS_SECONDS && slot.rem_euclid(2) == 1;
        !too_fast && self.groove.plays_at(LEARN_HATS, slot)
    }

    fn strength_of(&self, lane: usize, slot: i32) -> f32 {
        let mut s = self.groove.accent_of(slot) * self.response.min(1.2);
        if self.state == BACKING_OFF {
            s *= LIGHT_HATS_SHARE;
        }
        if lane == LANE_ACCENT {
            s = self.response.min(1.2);
        }
        s
    }

    /// Wind up for this lane's next slot once its wind-up should start; the
    /// stroke fits inside the gap since the lane's last one.
    fn schedule_lane(&mut self, limbs: &[Limb], lane: usize, now: f32) {
        let Some(point) = self.lane_point[lane] else {
            return;
        };
        let slot_now = self.grid.slot_at(now);
        if self.cursor[lane] == NO_SLOT || self.cursor[lane] <= slot_now {
            self.cursor[lane] = slot_now + 1;
        }
        for _ in 0..SLOTS_PER_BAR {
            let slot = self.cursor[lane];
            let contact = self.grid.time_of_slot(slot);
            if contact > now + LONGEST_LEAD_SECONDS {
                return;
            }
            if !self.wanted(lane, slot) {
                self.cursor[lane] += 1;
                continue;
            }
            let gap = (contact - self.last_planned[lane])
                .clamp(self.grid.slot_seconds(), self.grid.period);
            let down = PLANNED_DOWNSTROKE_SECONDS.min(gap * DOWNSTROKE_SHARE_OF_GAP);
            let wind_up = LONGEST_WIND_UP_SECONDS.min(gap * STROKE_SHARE_OF_GAP - down);
            if now < contact - wind_up - down {
                return; // not yet
            }
            self.cursor[lane] += 1;
            if contact - now < SHORTEST_DOWNSTROKE_SECONDS {
                continue; // too late for this one
            }
            let Some(h) = self.choose(limbs, point, now) else {
                continue;
            };
            let strength = self.strength_of(lane, slot);
            let lift = HOVER_HEIGHT * 0.5
                + MOST_LIFT.min(LIFT_PER_SECOND_OF_GAP * gap) * (0.35 + 0.65 * strength.min(1.0));
            self.hands[h].plan(point, lane as i32, strength, now, contact, lift, down, slot);
            self.last_planned[lane] = contact;
            if slot == self.crash_slot {
                self.crash_slot = NO_SLOT;
            }
        }
    }

    fn schedule_kick(&mut self, now: f32) {
        if self.kick_slot != NO_SLOT {
            return;
        }
        let mut slot = self.grid.slot_at(now) + 1;
        if self.state == COUNT_IN {
            slot = slot.max(self.join_slot);
        }
        for _ in 0..SLOTS_PER_BAR {
            if self.groove.plays_at(LEARN_KICK, slot) {
                self.kick_slot = slot;
                self.kick_at = self.grid.time_of_slot(slot);
                self.kick_strength = self.groove.accent_of(slot);
                return;
            }
            slot += 1;
        }
    }

    /// A big accent: crash on the nearest downbeat (now if it just passed).
    fn crash_on_downbeat(&mut self, limbs: &[Limb], now: f32, hit_delay: f32) {
        let Some(point) = self.lane_point[LANE_ACCENT] else {
            return;
        };
        let slot = self.grid.nearest_slot(now - hit_delay);
        let bar_start = slot - self.groove.slot_in_bar(slot) as i32;
        let mut nearest = if slot - bar_start <= SLOTS_PER_BAR / 2 {
            bar_start
        } else {
            bar_start + SLOTS_PER_BAR
        };
        let downbeat = self.grid.time_of_slot(nearest);
        if downbeat <= now {
            if now - downbeat < CRASH_GRACE_SECONDS {
                if let Some(h) = self.choose(limbs, point, now) {
                    let s = self.strength_of(LANE_ACCENT, nearest);
                    let limb = &limbs[self.hands[h].limb];
                    self.hands[h].strike_now(
                        limb,
                        &self.points,
                        point,
                        LANE_ACCENT as i32,
                        s,
                        now,
                        true,
                    );
                }
                return;
            }
            nearest += SLOTS_PER_BAR;
        }
        self.crash_slot = nearest;
    }

    /// The best free limb for a part: near, rested, preferred, not crossing.
    fn choose(&self, limbs: &[Limb], point: usize, now: f32) -> Option<usize> {
        let p = &self.points[point];
        let mut best = None;
        let mut best_cost = 1e6;
        for (i, h) in self.hands.iter().enumerate() {
            let limb = &limbs[h.limb];
            if !limb.plays(&p.part) || h.busy() {
                continue;
            }
            let spot = h.spot_on(limb, p);
            let mut cost = dist3(h.base, spot);
            let rested = (now - h.last_contact) / RECOVER_SECONDS;
            if rested < 1.0 {
                cost += 0.6 * (1.0 - rested);
            }
            cost += 0.15 * limb.preference_of(&p.part) as f32;
            for (j, o) in self.hands.iter().enumerate() {
                if i == j {
                    continue;
                }
                // keep the left-to-right order the limbs have at rest
                let order = (h.side - o.side).signum();
                if h.side == o.side {
                    continue;
                }
                let other_x = match (o.busy(), o.over) {
                    (true, Some(ov)) => self.points[ov].at[0],
                    _ => o.base[0],
                };
                if (spot[0] - other_x) * order < -0.04 {
                    cost += 2.0;
                }
            }
            if cost < best_cost {
                best_cost = cost;
                best = Some(i);
            }
        }
        best
    }

    /// Everyone strikes their home part at once (the "boo" button).
    pub fn spook(&mut self, limbs: &[Limb], now: f32) {
        for h in self.hands.iter_mut() {
            if let (Some(home), false) = (h.home, h.busy()) {
                let limb = &limbs[h.limb];
                h.strike_now(limb, &self.points, home, -1, 1.0, now, false);
            }
        }
    }

    pub fn status(&self) -> String {
        let mut line = format!(
            "{}  confidence {:.2} (tempo lock)",
            STATE_NAMES[self.state], self.judge.confidence
        );
        if self.grid.valid {
            line += &format!(
                "  {:.1} BPM for {:.0} s",
                60.0 / self.grid.period,
                self.grid.tempo_age(self.last_now)
            );
        }
        line
    }
}
