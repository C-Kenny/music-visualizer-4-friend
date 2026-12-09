#!/usr/bin/env python3
"""frame_report.py - read the visualizer's frame metrics and say which scenes struggled.

The sketch writes, per session (see Music_Visualizer_CK/src/core/FrameMetrics.pde):
    metrics/frames-<session>.json   per-scene summary
    metrics/slow-<session>.csv      one line per slow frame
into its user data folder:
    ./run.sh, ./show.sh   Music_Visualizer_CK/metrics/
    installed .deb        ~/.config/music-visualizer/metrics/   (or $XDG_CONFIG_HOME)

Usage:
    python3 scripts/frame_report.py                 newest session found
    python3 scripts/frame_report.py --list          list sessions
    python3 scripts/frame_report.py PATH            a frames-*.json file, or a metrics folder
    python3 scripts/frame_report.py --top 20        show more of the slowest frames

Only the Python standard library is used.
"""
import argparse
import csv
import json
import os
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
SEARCH_DIRS = [
    REPO / "Music_Visualizer_CK" / "metrics",
    Path(os.environ.get("XDG_CONFIG_HOME") or Path.home() / ".config") / "music-visualizer" / "metrics",
]
SLOW_SHARE_WARN = 0.02     # more than 2% slow frames: flag the scene
P95_WARN_MS = 34           # 95th percentile slower than 30 fps: flag the scene


def all_sessions(extra=None):
    dirs = [Path(extra)] if extra else SEARCH_DIRS
    found = []
    for d in dirs:
        if d.is_file():
            found.append(d)
        elif d.is_dir():
            found.extend(d.glob("frames-*.json"))
    return sorted(found, key=lambda p: p.stat().st_mtime)


def load_slow_frames(summary_path):
    csv_path = summary_path.with_name(summary_path.name.replace("frames-", "slow-").replace(".json", ".csv"))
    if not csv_path.exists():
        return []
    with open(csv_path, newline="") as f:
        return list(csv.DictReader(f))


def report(summary_path, top):
    data = json.loads(summary_path.read_text())
    phases = data["phases"]
    scenes = sorted(data["scenes"], key=lambda s: s["p95_ms"], reverse=True)
    print(f"Session {data['session']}  window {data['window']}  "
          f"(slow = over {data['slow_ms']} ms, hitch = over {data['hitch_ms']} ms)")
    print(f"File: {summary_path}\n")

    header = f"{'scene':<28}{'secs':>7}{'p50':>6}{'p95':>6}{'p99':>6}{'worst':>8}{'slow':>7}{'hitch':>6}  heaviest part"
    print(header)
    print("-" * len(header))
    for s in scenes:
        slow_share = s["slow"] / s["frames"] if s["frames"] else 0
        flag = " !" if slow_share > SLOW_SHARE_WARN or s["p95_ms"] > P95_WARN_MS else ""
        phase_ms = s["avg_phase_ms"]
        heaviest = max(range(len(phases)), key=lambda i: phase_ms[i])
        print(f"{s['name'][:27]:<28}{s['seconds']:>7.0f}{s['p50_ms']:>6.0f}{s['p95_ms']:>6.0f}{s['p99_ms']:>6.0f}"
              f"{s['worst_ms']:>8.0f}{s['slow']:>7}{s['hitches']:>6}  {phases[heaviest]} {phase_ms[heaviest]:.1f} ms{flag}")
    print("\n(! = more than 2% slow frames, or 95th percentile slower than 30 fps)")

    slow = load_slow_frames(summary_path)
    if not slow:
        print("\nNo slow frames logged.")
        return
    after_switch = sum(1 for r in slow if r["after_switch"] == "switch")
    print(f"\n{len(slow)} slow frames logged, {after_switch} right after a scene switch.")
    print(f"\nSlowest {min(top, len(slow))} frames:")
    slow.sort(key=lambda r: float(r["interval_ms"]), reverse=True)
    for r in slow[:top]:
        parts = sorted(((float(r[f"{p}_ms"]), p) for p in phases), reverse=True)
        cpu = sum(ms for ms, _ in parts)
        biggest = ", ".join(f"{p} {ms:.0f}" for ms, p in parts[:2] if ms >= 1)
        note = "  [after switch]" if r["after_switch"] == "switch" else ""
        # Little CPU time in a slow frame: the wait was elsewhere (graphics card, screen, garbage collection).
        gpu_hint = "  (CPU busy only %.0f ms: graphics card / GC?)" % cpu if cpu < float(r["interval_ms"]) * 0.5 else ""
        print(f"  {float(r['seconds_into_session']):>8.1f}s  {r['name']:<26} {float(r['interval_ms']):>6.0f} ms  {biggest}{note}{gpu_hint}")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("path", nargs="?", help="a frames-*.json file or a metrics folder")
    ap.add_argument("--list", action="store_true", help="list the sessions found")
    ap.add_argument("--top", type=int, default=10, help="how many of the slowest frames to show")
    args = ap.parse_args()

    sessions = all_sessions(args.path)
    if not sessions:
        print("No frame metrics found in: " + ", ".join(str(d) for d in ([args.path] if args.path else SEARCH_DIRS)))
        return 1
    if args.list:
        for p in sessions:
            print(p)
        return 0
    report(sessions[-1], args.top)
    return 0


if __name__ == "__main__":
    sys.exit(main())
