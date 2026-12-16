"""Lane bench, scoring: how well each instrument lane follows its instrument.

Usage: python3 score.py <data dir> <run name>
       python3 score.py <data dir> --compare <run a> <run b>

The answer key comes from the Demucs stems (one track per instrument):
  kick / snare / hats  hits found in the DRUMS stem only, each in its own
                       frequency range (kick 30-150 Hz, snare 1-5 kHz,
                       hats 7-16 kHz). No bass or voice can fool it there.
  bassLine / vocals    loudness of the BASS / VOCALS stem, block by block.
The lanes themselves ran over the full mix (LaneBench.java), as live.

Numbers (all per song, then averaged; documentation/instrument_lanes_accuracy.md):
  F        hit lanes: 1.0 = every real hit found and no extra hits.
  P / R    precision (share of lane hits that are real) / recall (share of
           real hits the lane caught).
  corr     rank correlation of lane.level with the instrument's loudness
           (1 = rises and falls exactly together, 0 = unrelated).
  false    level lanes: share of the time the instrument is silent but the
           lane still shows more than half level. Lower is better.
  bleed    hit lanes: share of lane hits that line up ONLY with another
           instrument (bass note, vocal, ...) and not with their own drum.
  ghost    the same song with the instrument's stem removed: how much
           activity is left, as a share of the activity with all stems
           (hit rate for hit lanes, mean level for level lanes). 0 = goes
           quiet when the instrument is gone, 1 = cannot tell.
  conf_*   only if the lane code has a confidence field: its mean in the
           mix, its mean without the instrument (should be lower), and
           conf_auc: how well it tells "instrument playing" from "not
           playing" (0.5 = coin flip, 1.0 = always right).
  share    level-bleed matrix: how much of the lane's movement is explained
           by each instrument's loudness (non-negative regression).
Writes <data dir>/lanes/report_<run>.txt and summary_<run>.json.
"""
import json
import os
import sys

import numpy as np
from scipy.io import wavfile
from scipy.ndimage import maximum_filter1d, uniform_filter1d
from scipy.optimize import nnls
from scipy.stats import rankdata, spearmanr

SAMPLE_RATE = 44100
BLOCK_SIZE = 1024             # the sketch's analysis block
TICK_HZ = 60.0
SKIP_SECONDS = 3.0            # lanes need a moment to learn the song's levels
HIT_EARLY_SECONDS = 0.02      # a lane hit may land this much before the real hit
HIT_LATE_SECONDS = 0.06       # ... or this much after (the block + tick delay is 10-50 ms)
MIN_TRUE_HITS = 10            # fewer real hits than this: F not scored for the song
SILENT_SHARE_OF_TYPICAL = 0.1  # instrument "silent" below 10 % (-20 dB) of its typical loudness
LANE_ON_LEVEL = 0.5           # lane "shows" the instrument above half level
LEVEL_FLOOR_DB = 40.0         # loudness answer key: dB range below the song's loudest
PRESENT_LOUDNESS = 0.5        # confidence check: instrument "playing" = within 20 dB of its loudest

LANES = ["kick", "bassLine", "vocals", "snare", "hats"]
HIT_LANES = ["kick", "snare", "hats"]
LEVEL_LANES = ["bassLine", "vocals"]
STEMS = ["drums", "bass", "vocals", "guitar", "piano", "other"]
# Drum parts inside the drums stem: frequency range of each.
DRUM_PARTS = {"kick": (30, 150), "snare": (1000, 5000), "hats": (7000, 16000)}
# Two hits of the same part are at least this far apart (s). A kick's long
# booming tail wobbles in loudness; without this every wobble counts as a kick.
HIT_SPACING_SECONDS = {"kick": 0.07, "snare": 0.05, "hats": 0.04}
OTHER_HIT_SPACING_SECONDS = 0.05
# What each lane should follow (source names below), and which stem to remove for the ghost test.
TARGET_SOURCE = {"kick": "kick", "snare": "snare", "hats": "hats", "bassLine": "bass", "vocals": "vocals"}
REMOVED_INPUT = {"kick": "no_drums", "snare": "no_drums", "hats": "no_drums", "bassLine": "no_bass", "vocals": "no_vocals"}
SOURCES = ["kick", "snare", "hats", "bass", "vocals", "instruments"]

ONSET_FRAME = 1024
ONSET_HOP = 256
ONSET_JUMP_DB = 3.0           # a hit makes its range at least this much louder, suddenly
ONSET_JUMP_FRAMES_AFTER = 5   # loudest of the next ~30 ms ...
ONSET_JUMP_FRAMES_BEFORE = 6  # ... against the average of the ~35 ms before
ONSET_MEAN_SECONDS = 0.5      # compared with the average around it (+-0.5 s)
ONSET_STRENGTH_SHARE = 0.2    # and at least 20 % as strong as the song's typical strong hit
ONSET_QUIET_DB = 35.0         # ignore "hits" this far below the part's loudest moment


def read_mono(path):
    rate, data = wavfile.read(path)
    assert rate == SAMPLE_RATE, path
    data = data.astype(np.float32) / 32768.0
    return data.mean(axis=1) if data.ndim == 2 else data


def block_spectra(samples):
    """Power spectrum of each complete analysis block, like the lane FFT."""
    blocks = len(samples) // BLOCK_SIZE
    frames = samples[: blocks * BLOCK_SIZE].reshape(blocks, BLOCK_SIZE) * np.hanning(BLOCK_SIZE)
    return np.abs(np.fft.rfft(frames, axis=1)) ** 2


def band_power(power, low_hz, high_hz, frame_size):
    bin_hz = SAMPLE_RATE / frame_size
    first, last = max(1, int(round(low_hz / bin_hz))), int(round(high_hz / bin_hz))
    return power[:, first: last + 1].sum(axis=1)


def loudness_01(power):
    """Block power -> 0..1 loudness: dB, top = song's loudest (99th percentile)."""
    db = 10 * np.log10(power + 1e-12)
    top = np.percentile(db, 99)
    return np.clip((db - (top - LEVEL_FLOOR_DB)) / LEVEL_FLOOR_DB, 0, 1)


def onsets(samples, low_hz, high_hz, spacing_seconds):
    """Hit times (s) in one frequency range: peaks of the rise in loudness."""
    count = 1 + (len(samples) - ONSET_FRAME) // ONSET_HOP
    index = np.arange(ONSET_FRAME)[None, :] + ONSET_HOP * np.arange(count)[:, None]
    power = np.abs(np.fft.rfft(samples[index] * np.hanning(ONSET_FRAME), axis=1)) ** 2
    bin_hz = SAMPLE_RATE / ONSET_FRAME
    first, last = max(1, int(round(low_hz / bin_hz))), int(round(high_hz / bin_hz))
    band = power[:, first: last + 1]
    loud = np.log1p(1000 * band / (band.max() + 1e-12))
    rise = np.zeros(count)
    rise[2:] = np.maximum(0, loud[2:] - loud[:-2]).sum(axis=1)
    energy_db = 10 * np.log10(band.sum(axis=1) + 1e-12)
    loud_enough = energy_db > energy_db.max() - ONSET_QUIET_DB
    seconds_per_frame = ONSET_HOP / SAMPLE_RATE
    peak_reach = max(1, int(spacing_seconds / seconds_per_frame))
    mean_reach = int(ONSET_MEAN_SECONDS / seconds_per_frame)
    local_max = maximum_filter1d(rise, 2 * peak_reach + 1)
    local_mean = uniform_filter1d(rise, 2 * mean_reach + 1)
    loudest_after = maximum_filter1d(energy_db, ONSET_JUMP_FRAMES_AFTER, origin=-(ONSET_JUMP_FRAMES_AFTER // 2))
    average_before = np.roll(uniform_filter1d(energy_db, ONSET_JUMP_FRAMES_BEFORE), ONSET_JUMP_FRAMES_BEFORE)
    jumps = loudest_after - average_before >= ONSET_JUMP_DB
    candidates = (rise == local_max) & (rise > local_mean * 1.5) & loud_enough & (rise > 0) & jumps
    if candidates.sum() == 0:
        return np.array([])
    typical_strong = np.percentile(rise[candidates], 90)
    keep = candidates & (rise >= ONSET_STRENGTH_SHARE * typical_strong)
    # Frame centre time.
    return (np.nonzero(keep)[0] * ONSET_HOP + ONSET_FRAME / 2) / SAMPLE_RATE


def match_count(truth, hits):
    """One-to-one matches of lane hits to real hits inside the time window."""
    matched, h = 0, 0
    used = np.zeros(len(hits), bool)
    for onset in truth:
        while h < len(hits) and hits[h] < onset - HIT_EARLY_SECONDS:
            h += 1
        k = h
        while k < len(hits) and hits[k] <= onset + HIT_LATE_SECONDS:
            if not used[k]:
                used[k] = True
                matched += 1
                break
            k += 1
    return matched


def near_any(times, events):
    """For each time: is there an event it could be a (late) reaction to?"""
    if len(events) == 0:
        return np.zeros(len(times), bool)
    position = np.searchsorted(events, times + HIT_EARLY_SECONDS, side="right")
    previous = events[np.clip(position - 1, 0, len(events) - 1)]
    return (position > 0) & (times - previous <= HIT_LATE_SECONDS)


def separation(when_present, when_absent):
    """Chance that a random 'present' moment has higher confidence than a
    random 'absent' one (ties count half). 0.5 = no clue, 1.0 = perfect."""
    if len(when_present) == 0 or len(when_absent) == 0:
        return float("nan")
    ranks = rankdata(np.concatenate([when_present, when_absent]))
    present_rank_sum = ranks[: len(when_present)].sum()
    wins = present_rank_sum - len(when_present) * (len(when_present) + 1) / 2
    return float(wins / (len(when_present) * len(when_absent)))


def load_run(path):
    data = np.genfromtxt(path, delimiter=",", names=True)
    return data


def answer_key(data_dir, song):
    cache = f"{data_dir}/lanes/truth/{song}.npz"
    if os.path.exists(cache):
        return dict(np.load(cache))
    stem = {name: read_mono(f"{data_dir}/stems/{song}/{name}.wav") for name in STEMS}
    instruments = stem["guitar"] + stem["piano"] + stem["other"]
    key = {}
    drum_power = block_spectra(stem["drums"])
    for part, (low, high) in DRUM_PARTS.items():
        key[f"level_{part}"] = loudness_01(band_power(drum_power, low, high, BLOCK_SIZE))
        key[f"onsets_{part}"] = onsets(stem["drums"], low, high, HIT_SPACING_SECONDS[part])
    for name, samples in (("bass", stem["bass"]), ("vocals", stem["vocals"]), ("instruments", instruments)):
        power = block_spectra(samples)
        total = power.sum(axis=1)
        key[f"level_{name}"] = loudness_01(total)
        key[f"rms_{name}"] = np.sqrt(total)
        key[f"onsets_{name}"] = onsets(samples, 40, 16000, OTHER_HIT_SPACING_SECONDS)
    os.makedirs(os.path.dirname(cache), exist_ok=True)
    np.savez(cache, **key)
    return key


def per_tick(block_values, times):
    """The block each tick saw: latest complete block (same as LaneBench)."""
    block = (times * SAMPLE_RATE).astype(int) // BLOCK_SIZE - 1
    return block_values[np.clip(block, 0, len(block_values) - 1)]


def score_song(data_dir, run_dir, song):
    key = answer_key(data_dir, song)
    mix = load_run(f"{run_dir}/{song}_mix.csv")
    times = mix["t"]
    scored = times >= SKIP_SECONDS
    duration_min = (times[scored][-1] - times[scored][0]) / 60
    result = {}
    source_levels = {name: per_tick(key[f"level_{name}"], times)[scored] for name in SOURCES}
    for lane in LANES:
        level = mix[f"{lane}_level"][scored]
        row = {}
        target = TARGET_SOURCE[lane]
        truth_level = source_levels[target]
        if np.std(level) > 0 and np.std(truth_level) > 0:
            row["corr"] = float(spearmanr(level, truth_level).statistic)
        # Level bleed: which instruments' loudness explains the lane's movement.
        columns, names = [], []
        for name in SOURCES:
            series = source_levels[name]
            if np.std(series) > 1e-6:
                columns.append((series - series.mean()) / series.std())
                names.append(name)
        if columns and np.std(level) > 0:
            weights, _ = nnls(np.array(columns).T, (level - level.mean()) / level.std())
            total = weights.sum()
            if total > 0:
                row["share"] = {name: float(w / total) for name, w in zip(names, weights)}
        hits = times[(mix[f"{lane}_hit"] > 0) & scored]
        row["hits_per_min"] = len(hits) / duration_min
        if lane in HIT_LANES:
            truth = key[f"onsets_{target}"]
            truth = truth[truth >= SKIP_SECONDS]
            row["true_per_min"] = len(truth) / duration_min
            if len(truth) >= MIN_TRUE_HITS:
                matched = match_count(truth, hits)
                precision = matched / len(hits) if len(hits) else 0.0
                recall = matched / len(truth)
                row["P"], row["R"] = precision, recall
                row["F"] = 2 * precision * recall / (precision + recall) if matched else 0.0
            if len(hits):
                own = near_any(hits, truth)
                others = np.zeros(len(hits), bool)
                for name in SOURCES:
                    if name != target:
                        others |= near_any(hits, key[f"onsets_{name}"])
                row["bleed"] = float(np.mean(others & ~own))
                row["unexplained"] = float(np.mean(~others & ~own))
        else:
            rms = per_tick(key[f"rms_{target}"], times)[scored]
            typical = np.percentile(rms, 95)
            silent = rms < SILENT_SHARE_OF_TYPICAL * typical if typical > 0 else np.ones(len(rms), bool)
            if silent.mean() > 0.02:   # at least about a second of silence to judge
                row["false"] = float(np.mean(level[silent] > LANE_ON_LEVEL))
        removed_path = f"{run_dir}/{song}_{REMOVED_INPUT[lane]}.csv"
        all_stems_path = f"{run_dir}/{song}_stems.csv"
        if os.path.exists(removed_path) and os.path.exists(all_stems_path):
            removed = load_run(removed_path)
            all_stems = load_run(all_stems_path)
            if lane in HIT_LANES:
                full_hits = int(((all_stems[f"{lane}_hit"] > 0) & scored).sum())
                ghost_hits = int(((removed[f"{lane}_hit"] > 0) & scored).sum())
                if full_hits > 0:
                    row["ghost"] = ghost_hits / full_hits
            else:
                full_mean = all_stems[f"{lane}_level"][scored].mean()
                if full_mean > 0:
                    row["ghost"] = float(removed[f"{lane}_level"][scored].mean() / full_mean)
        if f"{lane}_confidence" in mix.dtype.names:
            confidence = mix[f"{lane}_confidence"][scored]
            row["conf_mean"] = float(confidence.mean())
            present = source_levels[target] > PRESENT_LOUDNESS
            if os.path.exists(removed_path):
                removed_confidence = removed[f"{lane}_confidence"][scored]
                row["conf_ghost"] = float(removed_confidence.mean())
                # Present ticks of the real mix against every tick of the song
                # without the instrument: does confidence tell them apart?
                row["conf_auc"] = separation(confidence[present], np.concatenate([confidence[~present], removed_confidence]))
        result[lane] = row
    return result


METRICS = {
    "kick": ["F", "P", "R", "bleed", "ghost", "corr"],
    "snare": ["F", "P", "R", "bleed", "ghost", "corr"],
    "hats": ["F", "P", "R", "bleed", "ghost", "corr"],
    "bassLine": ["corr", "false", "ghost"],
    "vocals": ["corr", "false", "ghost"],
}
HIGHER_IS_BETTER = {"conf_ghost": False, "F": True, "P": True, "R": True, "corr": True, "bleed": False, "false": False, "ghost": False}
WORST_METRIC = {"kick": "F", "snare": "F", "hats": "F", "bassLine": "corr", "vocals": "corr"}


def summarise(per_song):
    summary = {}
    for lane in LANES:
        lane_summary = {}
        for metric in METRICS[lane] + ["conf_mean", "conf_ghost", "conf_auc"]:
            values = [song[lane][metric] for song in per_song.values() if metric in song[lane]]
            if values:
                lane_summary[metric] = {"mean": float(np.mean(values)), "songs": len(values)}
        shares = [song[lane]["share"] for song in per_song.values() if "share" in song[lane]]
        lane_summary["share"] = {name: float(np.mean([s.get(name, 0.0) for s in shares])) for name in SOURCES}
        metric = WORST_METRIC[lane]
        ranked = sorted((song[lane][metric], song_id) for song_id, song in per_song.items() if metric in song[lane])
        lane_summary["worst"] = [(song_id, round(value, 3)) for value, song_id in ranked[:3]]
        summary[lane] = lane_summary
    return summary


def report(per_song, summary, name):
    lines = [f"Lane bench report: {name}  ({len(per_song)} songs, first {SKIP_SECONDS:.0f} s skipped)", ""]
    lines.append("Per-lane means (songs scored in brackets). See documentation/instrument_lanes_accuracy.md")
    for lane in LANES:
        parts = []
        for metric in METRICS[lane] + ["conf_mean", "conf_ghost", "conf_auc"]:
            if metric in summary[lane]:
                entry = summary[lane][metric]
                parts.append(f"{metric} {entry['mean']:.2f} ({entry['songs']})")
        worst = ", ".join(f"{s} ({v})" for s, v in summary[lane]["worst"])
        lines.append(f"  {lane:9s} " + "  ".join(parts))
        lines.append(f"  {'':9s} worst {WORST_METRIC[lane]}: {worst}")
    lines.append("")
    lines.append("Level-bleed matrix: share of each lane's movement explained by each instrument")
    lines.append("  lane       " + "".join(f"{name:>12s}" for name in SOURCES))
    for lane in LANES:
        lines.append(f"  {lane:9s}  " + "".join(f"{summary[lane]['share'][name]:12.2f}" for name in SOURCES))
    lines.append("")
    lines.append("Per song")
    header = "  song " + "".join(f"{lane + ' ' + m:>15s}" for lane in LANES for m in METRICS[lane][:1] + (["bleed"] if lane in HIT_LANES else ["false"]))
    lines.append(header)
    for song_id in sorted(per_song):
        song = per_song[song_id]
        cells = []
        for lane in LANES:
            for metric in METRICS[lane][:1] + (["bleed"] if lane in HIT_LANES else ["false"]):
                value = song[lane].get(metric)
                cells.append(f"{value:15.2f}" if value is not None else f"{'-':>15s}")
        lines.append(f"  {song_id:4s} " + "".join(cells))
    return "\n".join(lines) + "\n"


def compare(data_dir, first, second):
    a = json.load(open(f"{data_dir}/lanes/summary_{first}.json"))
    b = json.load(open(f"{data_dir}/lanes/summary_{second}.json"))
    print(f"{'lane':9s} {'metric':6s} {first:>12s} {second:>12s}   change")
    for lane in LANES:
        for metric in METRICS[lane] + ["conf_mean", "conf_ghost", "conf_auc"]:
            if metric in a[lane] and metric in b[lane]:
                old, new = a[lane][metric]["mean"], b[lane][metric]["mean"]
                better = (new > old) == HIGHER_IS_BETTER.get(metric, True)
                mark = "" if abs(new - old) < 0.005 else ("better" if better else "WORSE")
                print(f"{lane:9s} {metric:6s} {old:12.3f} {new:12.3f}   {mark}")
        print(f"{lane:9s} {'own share':10s} {a[lane]['share'][TARGET_SOURCE[lane]]:8.3f} {b[lane]['share'][TARGET_SOURCE[lane]]:12.3f}")


def main():
    data_dir = sys.argv[1]
    if sys.argv[2] == "--compare":
        compare(data_dir, sys.argv[3], sys.argv[4])
        return
    name = sys.argv[2]
    run_dir = f"{data_dir}/lanes/run/{name}"
    songs = sorted({f.split("_")[0] for f in os.listdir(run_dir) if f.endswith("_mix.csv")})
    per_song = {song: score_song(data_dir, run_dir, song) for song in songs}
    summary = summarise(per_song)
    text = report(per_song, summary, name)
    with open(f"{data_dir}/lanes/report_{name}.txt", "w") as out:
        out.write(text)
    with open(f"{data_dir}/lanes/summary_{name}.json", "w") as out:
        json.dump({**summary, "per_song": per_song}, out, indent=1)
    print(text)


if __name__ == "__main__":
    main()
