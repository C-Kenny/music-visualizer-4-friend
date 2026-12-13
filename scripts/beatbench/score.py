"""Beat bench, scoring: compare a detector's beats with the reference beats.

Usage: python score.py <detector name>     (reads /data/det/<name>/NN.txt)

Metrics, all from mir_eval (the standard in beat-tracking research):
  F      F-measure with a +-70 ms window: precision and recall of beats.
         1.0 = every beat hit, no extras. This is "lands on the beat".
  F-any  best F over the reference at 1x, double and half tempo. Nodding on
         every other beat (or twice per beat) still feels in time, so this is
         the "can you nod to it" score.
  wobble how unevenly the beats are spaced: median distance of each gap
         from the typical gap, in % of it (0 = metronome). Lower is better.
  P/R    precision (fraction of detections that are real beats) and recall
         (fraction of beats detected) at 1x, to tell "misses kicks" (low R)
         from "fires on everything" (low P).
Writes /data/report_<name>.txt and prints a per-genre summary.
"""
import collections
import os
import sys

import mir_eval
import numpy as np

DATA = "/data"
WINDOW_SECONDS = 0.07
# mir_eval ignores beats in the first 5 s by default (trackers need a run-in);
# keep that, live detectors need it even more.


def load(path):
    if not os.path.exists(path) or os.path.getsize(path) == 0:
        return np.array([])
    return np.atleast_1d(np.loadtxt(path))


def double_tempo(beats):
    if len(beats) < 2:
        return beats
    midpoints = (beats[:-1] + beats[1:]) / 2
    return np.sort(np.concatenate([beats, midpoints]))


def precision_recall(reference, estimated):
    reference = mir_eval.beat.trim_beats(reference)
    estimated = mir_eval.beat.trim_beats(estimated)
    if len(reference) == 0 or len(estimated) == 0:
        return 0.0, 0.0
    matching = mir_eval.util.match_events(reference, estimated, WINDOW_SECONDS)
    return len(matching) / len(estimated), len(matching) / len(reference)


def wobble_percent(estimated):
    beats = estimated[estimated > 10]   # after the tracker has settled
    if len(beats) < 4:
        return float("nan")
    gaps = np.diff(beats)
    typical = np.median(gaps)
    return 100 * np.median(np.abs(gaps - typical)) / typical


def main():
    name = sys.argv[1]
    rows = [line.rstrip("\n").split("\t") for line in open(f"{DATA}/index.tsv") if line.strip()]
    lines = [f"{'id':3s} {'genre':18s} {'BPM':>6s} {'F':>5s} {'F-any':>6s} {'P':>5s} {'R':>5s} {'wob%':>5s}  song"]
    by_genre = collections.defaultdict(list)
    all_f, all_f_any, all_wobble = [], [], []
    for song_id, genre, tempo, song in rows:
        reference = load(f"{DATA}/ref/{song_id}.txt")
        estimated = load(f"{DATA}/det/{name}/{song_id}.txt")
        f = mir_eval.beat.f_measure(reference, estimated, WINDOW_SECONDS)
        f_any = max(
            f,
            mir_eval.beat.f_measure(double_tempo(reference), estimated, WINDOW_SECONDS),
            mir_eval.beat.f_measure(reference[::2], estimated, WINDOW_SECONDS),
            mir_eval.beat.f_measure(reference[1::2], estimated, WINDOW_SECONDS))
        precision, recall = precision_recall(reference, estimated)
        wobble = wobble_percent(estimated)
        if not np.isnan(wobble):
            all_wobble.append(wobble)
        by_genre[genre].append(f_any)
        all_f.append(f)
        all_f_any.append(f_any)
        lines.append(f"{song_id:3s} {genre:18s} {float(tempo):6.1f} {f:5.2f} {f_any:6.2f} {precision:5.2f} {recall:5.2f} {wobble:5.1f}  {song[:55]}")
    lines.append("")
    lines.append(f"MEAN  F = {np.mean(all_f):.3f}   F-any = {np.mean(all_f_any):.3f}   wobble = {np.median(all_wobble):.1f}% (worst tenth {np.percentile(all_wobble, 90):.1f}%)   ({len(rows)} songs, detector: {name})")
    lines.append("")
    lines.append("per genre (mean F-any):")
    for genre, scores in sorted(by_genre.items(), key=lambda item: np.mean(item[1])):
        lines.append(f"  {genre:18s} {np.mean(scores):.2f}  (n={len(scores)})")
    report = "\n".join(lines)
    with open(f"{DATA}/report_{name}.txt", "w") as report_file:
        report_file.write(report + "\n")
    print(report)


if __name__ == "__main__":
    main()
