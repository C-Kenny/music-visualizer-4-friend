#!/usr/bin/env -S sh -c 'exec "$(dirname "$0")/../python" "$0" "$@"'
"""jfr_hot.py - where the draw thread spends its samples in a JFR recording.

Usage: python3 scripts/perf/jfr_hot.py RECORDING.jfr [--thread main-FPSAWTAnimator] [--top 20] [--bucket 10]

Runs `jfr print` (JDK tool, on PATH) for ExecutionSample (Java CPU) and
NativeMethodSample (blocked in native code, e.g. glXMakeContextCurrent,
glXSwapBuffers, glReadPixels), groups by top frame + callers, and prints
how the hottest frames spread over time (per --bucket seconds), so a change
at a fullscreen switch or scene change shows up. Standard library only.
"""
import argparse
import collections
import re
import subprocess


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("jfr")
    ap.add_argument("--thread", default="FPSAWTAnimator")
    ap.add_argument("--top", type=int, default=20)
    ap.add_argument("--bucket", type=float, default=10)
    a = ap.parse_args()
    text = subprocess.run(
        ["jfr", "print", "--events", "jdk.ExecutionSample,jdk.NativeMethodSample", "--stack-depth", "10", a.jfr],
        capture_output=True, text=True, check=True).stdout
    stacks = collections.Counter()
    times = collections.defaultdict(list)
    for ev in text.split("\njdk.")[1:]:
        th = re.search(r'sampledThread = "([^"]+)"', ev)
        if not th or a.thread not in th.group(1):
            continue
        t = re.search(r"startTime = (\d+):(\d+):([\d.]+)", ev)
        sec = int(t.group(1)) * 3600 + int(t.group(2)) * 60 + float(t.group(3)) if t else 0
        frames = [f.split("(")[0].replace("Music_Visualizer_CK$", "")
                  for f in re.findall(r"^\s+([\w$.<>]+\(.*?\))\s+line", ev, re.M)]
        if not frames:
            continue
        kind = "native" if ev.startswith("NativeMethodSample") else "cpu"
        key = (kind, frames[0], " <- ".join(f.rsplit(".", 1)[-1] for f in frames[1:6]))
        stacks[key] += 1
        times[key].append(sec)
    if not times:
        print("no samples for thread", a.thread)
        return
    t0 = min(min(v) for v in times.values())
    total = sum(stacks.values())
    print(f"{total} samples on threads matching '{a.thread}'")
    for (kind, top, callers), n in stacks.most_common(a.top):
        spread = collections.Counter(int((s - t0) // a.bucket) * int(a.bucket) for s in times[(kind, top, callers)])
        print(f"{n:6} {kind:6} {top}  <- {callers}")
        print(f"         per {a.bucket:.0f}s: {sorted(spread.items())}")


if __name__ == "__main__":
    main()
