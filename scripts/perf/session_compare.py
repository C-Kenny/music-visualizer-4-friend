#!/usr/bin/env -S sh -c 'exec "$(dirname "$0")/../python" "$0" "$@"'
"""session_compare.py - one line per FrameMetrics session, to compare runs.

Usage:
    python3 scripts/perf/session_compare.py [METRICS_DIR_OR_FILES...] [--last N]
    python3 scripts/perf/session_compare.py --sched profiles/<run>/sched.csv

Per session: build, window, fps, slow frames per minute, missed refreshes %,
median p95, GC, and from slow-*.csv the median time a slow frame spent
OUTSIDE the six draw() phases (interval minus their sum, non-switch frames).
A large "outside" means the wait is between draw() calls (swap, vsync,
compositor, context switch), not scene code.

--scenes A.json B.json ... prints each scene's missed %, p95 and p99 side by
side for those sessions (newest metrics if given --last N instead of files).

--sched summarises a sched_sample.py CSV: draw thread CPU %, run-queue wait
and GPU busy per 5 s window.
Standard library only.
"""
import csv
import glob
import json
import os
import sys

PHASES = ["audio_ms", "input_ms", "scene_ms", "postfx_ms", "compose_ms", "hud_ms"]


def outside_median(slow_csv):
    if not os.path.exists(slow_csv):
        return None
    vals = []
    with open(slow_csv) as f:
        for r in csv.DictReader(f):
            if r.get("after_switch"):
                continue
            vals.append(float(r["interval_ms"]) - sum(float(r[p]) for p in PHASES))
    vals.sort()
    return vals[len(vals) // 2] if vals else None


def session_line(path):
    d = json.load(open(path))
    sc = d.get("scenes", [])
    frames = sum(s["frames"] for s in sc)
    secs = sum(s["seconds"] for s in sc) or 1
    slow = sum(s["slow"] for s in sc)
    missed = sum(s.get("missed", 0) for s in sc)
    p95 = sorted(s["p95_ms"] for s in sc)
    out = outside_median(path.replace("frames-", "slow-").replace(".json", ".csv"))
    return (f"{d['session']}  {str(d.get('build')):11} {d.get('window'):>9}  "
            f"fps={frames / secs:4.0f} secs={secs:5.0f} slow/min={slow / secs * 60:6.1f} "
            f"missed%={100 * missed / max(frames, 1):5.1f} medp95={p95[len(p95) // 2] if p95 else 0:>3} "
            f"outside_med={'-' if out is None else f'{out:.0f}ms':>5} "
            f"gc={d.get('gc_count')}/{d.get('gc_time_ms')}ms scenes={len(sc)}")


def sched_summary(path, window=5.0):
    rows = [r for r in csv.DictReader(open(path)) if not r["wall"].startswith("#")]
    if len(rows) < 2:
        print("too few rows")
        return
    t0 = float(rows[0]["wall"])
    buckets = {}
    for a, b in zip(rows, rows[1:]):
        k = int((float(b["wall"]) - t0) // window)
        x = buckets.setdefault(k, [0.0, 0.0, 0.0, []])
        x[0] += float(b["wall"]) - float(a["wall"])
        dcpu = int(b["cpu_ns"]) - int(a["cpu_ns"])
        if dcpu < 0:   # new draw thread: counters restart
            continue
        x[1] += dcpu / 1e9
        x[2] += max(0, int(b["runnable_ns"]) - int(a["runnable_ns"])) / 1e9
        if b["gpu"]:
            x[3].append(int(b["gpu"]))
    for k in sorted(buckets):
        w, cpu, runq, g = buckets[k]
        gpu = f"{sum(g) / len(g):5.1f}" if g else "    -"
        print(f"t={k * window:5.0f}s  draw cpu%={100 * cpu / w:5.1f}  runq%={100 * runq / w:5.1f}  gpu%={gpu}")


def scenes_table(files):
    runs = [json.load(open(f)) for f in files]
    names = []
    for d in runs:
        for s in d.get("scenes", []):
            if s["name"] not in names:
                names.append(s["name"])
    print(f"{'scene':26}" + "".join(f"  {d['session'][5:]:>23}" for d in runs))
    for n in names:
        cells = []
        for d in runs:
            s = next((x for x in d["scenes"] if x["name"] == n), None)
            cells.append("-" if not s else
                         f"{100 * s.get('missed', 0) / max(s['frames'], 1):4.1f}% p95 {s['p95_ms']:>3.0f} p99 {s['p99_ms']:>3.0f}")
        print(f"{n[:26]:26}" + "".join(f"  {c:>23}" for c in cells))


def main(argv):
    if argv[:1] == ["--scenes"]:
        rest = argv[1:]
        if rest[:1] == ["--last"]:
            rest = sorted(glob.glob("Music_Visualizer_CK/metrics/frames-*.json"))[-int(rest[1]):]
        scenes_table(rest)
        return
    if argv[:1] == ["--sched"]:
        sched_summary(argv[1])
        return
    last = None
    if "--last" in argv:
        i = argv.index("--last")
        last = int(argv[i + 1])
        argv = argv[:i] + argv[i + 2:]
    files = []
    for a in argv or ["Music_Visualizer_CK/metrics"]:
        files += sorted(glob.glob(os.path.join(a, "frames-*.json"))) if os.path.isdir(a) else [a]
    if last:
        files = files[-last:]
    for f in files:
        try:
            print(session_line(f))
        except (ValueError, KeyError, OSError) as e:
            print(f"{f}: unreadable ({e})")


if __name__ == "__main__":
    main(sys.argv[1:])
