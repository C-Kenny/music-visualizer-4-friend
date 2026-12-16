"""Tempo bench, scoring: how fast and how reliably BeatClock locks on.

Usage: python3 score.py <data dir> <run name> songs|mixes

Reads <data>/tempo/<run>/<id>.beats and .state (written by TempoBench.java)
and the reference beats: <data>/ref/<id>.txt for bench songs,
<data>/transitions/<id>.ref (+ .json with the change window) for mixes.

Words used below:
  grid OK      the predicted beats of the last LOOKBACK seconds all land within
               HIT_WINDOW of a reference beat (or of a half-beat when the clock
               runs at double tempo). This is "a drummer playing on this grid
               would sound in time".
  x1 / octave  the clock's tempo equals the true tempo (x1), or is double or
               half of it (octave: still in time, but twice or half as busy).
  lock         the clock's own claim (isLocked(); for old clocks: hasTempo()).
  first good   first moment after which the grid stays OK for HOLD seconds.
  phase        signed error of each predicted beat vs the nearest reference
               beat, in ms (negative = early). Only beats with grid OK tempo.
  wrong lock   seconds the clock claimed lock while the grid was NOT OK.
No song names anywhere: ids only.
"""
import json
import os
import sys

import numpy as np

HIT_WINDOW = 0.07          # seconds, the usual beat-tracking tolerance
LOOKBACK = 2.0             # seconds of predicted beats judged at each moment
HOLD = 4.0                 # a good grid must last this long to count as found
SETTLED_AFTER = 10.0       # seconds: tempo shares are measured after this
SAME_TEMPO = 0.04          # within 4% counts as the same tempo
LOCAL_TEMPO_SECONDS = 4.0  # half-width of the window for the local true tempo


def load(path, columns=1):
    if not os.path.exists(path) or os.path.getsize(path) == 0:
        return np.zeros((0, columns)) if columns > 1 else np.array([])
    data = np.loadtxt(path, ndmin=2 if columns > 1 else 1)
    return data


def local_period(reference, t):
    near = reference[(reference > t - LOCAL_TEMPO_SECONDS) & (reference < t + LOCAL_TEMPO_SECONDS)]
    if len(near) < 3:
        return np.nan
    gaps = np.diff(near)
    typical = np.median(gaps)
    gaps = gaps[np.abs(gaps / typical - 1) < 0.3]
    return np.mean(gaps) if len(gaps) else np.nan


def tempo_class(bpm, true_bpm):
    if bpm <= 0 or np.isnan(true_bpm):
        return "none"
    ratio = bpm / true_bpm
    if abs(ratio - 1) < SAME_TEMPO:
        return "x1"
    if abs(ratio / 2 - 1) < SAME_TEMPO or abs(ratio * 2 - 1) < SAME_TEMPO:
        return "octave"
    return "wrong"


def nearest_error(times, targets):
    if len(targets) == 0:
        return np.full(len(times), np.inf)
    idx = np.clip(np.searchsorted(targets, times), 1, len(targets) - 1)
    left, right = targets[idx - 1], targets[idx]
    return np.where(np.abs(times - left) < np.abs(times - right), times - left, times - right)


def score_one(reference, beats, state, change=None):
    predicted = beats[:, 0] if len(beats) else np.array([])
    with_halves = np.sort(np.concatenate([reference, (reference[:-1] + reference[1:]) / 2])) if len(reference) > 1 else reference
    times, bpm, locked = state[:, 0], state[:, 1], state[:, 4]
    has_tempo = state[:, 2]
    if np.all(locked < 0):   # older clock without lock: hasTempo is its only claim
        locked = has_tempo
    true_bpm = np.array([60 / local_period(reference, t) for t in times])
    classes = np.array([tempo_class(b, tb) for b, tb in zip(bpm, true_bpm)])
    # Error of each predicted beat at the clock's own level (x1 or double).
    error_x1 = nearest_error(predicted, reference)
    error_half = nearest_error(predicted, with_halves)
    end_of_reference = reference[-1] if len(reference) else 0

    grid_ok = np.zeros(len(times), bool)
    for i, t in enumerate(times):
        if classes[i] not in ("x1", "octave"):
            continue
        recent = (predicted > t - LOOKBACK) & (predicted <= t)
        if recent.sum() < 2:
            continue
        doubled = bpm[i] / true_bpm[i] > 1.5
        errors = error_half[recent] if doubled else error_x1[recent]
        grid_ok[i] = np.all(np.abs(errors) < HIT_WINDOW)
    in_reference = times <= end_of_reference

    def first_good(start):
        step = times[1] - times[0] if len(times) > 1 else 0.05
        need = int(round(HOLD / step))
        for i in np.nonzero(times >= start)[0]:
            if i + need <= len(times) and grid_ok[i:i + need].all():
                return times[i]
        return np.nan

    result = {}
    settled = (times >= SETTLED_AFTER) & in_reference
    if change is not None:   # the transition itself is nobody's fault: skip it
        settled &= ~((times >= change["start"]) & (times < change["end"]))
    for name in ("x1", "octave", "wrong", "none"):
        result[name] = 100 * np.mean(classes[settled] == name) if settled.any() else np.nan
    result["grid_ok"] = 100 * np.mean(grid_ok[settled]) if settled.any() else np.nan
    result["first_good"] = first_good(0)
    lock_times = times[locked > 0.5]
    result["first_lock"] = lock_times[0] if len(lock_times) else np.nan
    judged = in_reference & (times >= 0)
    if change is not None:
        judged &= ~((times >= change["start"]) & (times < change["end"]))
    step = times[1] - times[0] if len(times) > 1 else 0.05
    result["wrong_lock_s"] = step * np.sum((locked > 0.5) & ~grid_ok & judged)
    result["locked_s"] = step * np.sum((locked > 0.5) & judged)
    good_beats = predicted[(predicted > SETTLED_AFTER) & (np.abs(error_x1) < HIT_WINDOW * 1.5)]
    errors_ms = 1000 * nearest_error(good_beats, reference)
    result["phase_median_ms"] = np.median(errors_ms) if len(errors_ms) else np.nan
    result["phase_p90_ms"] = np.percentile(np.abs(errors_ms), 90) if len(errors_ms) else np.nan
    if change is not None:
        # Re-lock = a good grid on the NEW song: judged from the middle of the
        # fade (where the reference switches to song B), counted from its end.
        middle = (change["start"] + change["end"]) / 2
        relock = first_good(middle) if change["kind"] != "drift" else np.nan
        result["relock_after_end"] = relock - change["end"] if not np.isnan(relock) else np.nan
        # Does the clock notice? First moment after the change starts that the
        # lock drops or the tempo-change counter moves.
        counter = state[:, 5]
        noticed = np.nan
        start_index = np.searchsorted(times, change["start"])
        if start_index < len(times):
            base = counter[start_index]
            for i in range(start_index, len(times)):
                if locked[i] < 0.5 or (base >= 0 and counter[i] != base):
                    noticed = times[i] - change["start"]
                    break
        result["noticed_after_start"] = noticed
    return result


def main():
    data, run, kind = sys.argv[1], sys.argv[2], sys.argv[3]
    out = f"{data}/tempo/{run}"
    rows = []
    if kind == "songs":
        for line in open(f"{data}/index.tsv"):
            if line.strip():
                song_id, genre = line.split("\t")[:2]
                rows.append((song_id, genre, f"{data}/ref/{song_id}.txt", None))
    else:
        for name in sorted(os.listdir(f"{data}/transitions")):
            if name.endswith(".json"):
                mix_id = name[:-5]
                info = json.load(open(f"{data}/transitions/{name}"))
                rows.append((mix_id, info["kind"], f"{data}/transitions/{mix_id}.ref", info))
    keys = ["first_good", "first_lock", "x1", "octave", "wrong", "none", "grid_ok", "phase_median_ms", "phase_p90_ms", "wrong_lock_s", "locked_s"]
    if kind != "songs":
        keys += ["noticed_after_start", "relock_after_end"]
    header = f"{'id':24s} {'kind':16s} " + " ".join(f"{k[:9]:>9s}" for k in keys)
    lines = [header]
    table = []
    for row_id, label, ref_path, info in rows:
        reference = load(ref_path)
        beats = load(f"{out}/{row_id}.beats", 2)
        state = load(f"{out}/{row_id}.state", 6)
        if len(reference) < 4 or len(state) == 0:
            continue
        r = score_one(reference, beats, state, info)
        table.append(r)
        lines.append(f"{row_id:24s} {label[:16]:16s} " + " ".join(f"{r[k]:9.1f}" for k in keys))
    lines.append("")
    for k in keys:
        values = np.array([r[k] for r in table], float)
        never = int(np.sum(np.isnan(values)))
        values = values[~np.isnan(values)]
        if len(values) == 0:
            continue
        worst = np.max(values) if k not in ("x1", "grid_ok") else np.min(values)
        lines.append(f"  {k:20s} mean {np.mean(values):7.1f}  median {np.median(values):7.1f}  worst {worst:7.1f}"
                     + (f"  never: {never}" if never else ""))
    report = "\n".join(lines)
    with open(f"{out}/report.txt", "w") as report_file:
        report_file.write(report + "\n")
    print(report)


if __name__ == "__main__":
    main()
