#!/usr/bin/env -S sh -c 'exec "$(dirname "$0")/../python" "$0" "$@"'
"""soak-report.py - verdict for a soak run (scripts/test/soak.sh).

    python3 scripts/test/soak-report.py .docker-out/soak/soak.csv --log .docker-out/soak/soak.log

Reads the CSV SoakProbe.pde writes (one row per scene visit, taken right
after a forced garbage collection) and prints:
  - growth per full cycle of heap, process memory, threads, open files and GL
    objects, measured from cycle 2 on (cycle 1 is warm-up: caches, lazy set-up)
  - the scenes on screen when memory jumped
  - scenes that make buffers / images / shaders on every visit (leak suspects)
  - exceptions and SceneGuard blacklistings from the log
FAIL when growth per cycle is over a limit, a scene was blacklisted or the
sketch ran out of memory.

Exit status: 0 PASS, 1 FAIL.
"""
import argparse
import collections
import csv
import re
import sys

# Growth per full cycle (all scenes once) that counts as a leak. A show of
# 4 hours at about 6 minutes per cycle is about 40 cycles: 5 MB per cycle
# would be 200 MB, enough to push a 1 GB heap into constant collections.
DEFAULT_HEAP_MB_PER_CYCLE = 5.0
DEFAULT_RSS_MB_PER_CYCLE = 30.0     # process memory is noisier (allocator, JIT)
DEFAULT_THREADS_PER_CYCLE = 0.5   # one thread left behind per cycle is already a leak
DEFAULT_FILES_PER_CYCLE = 2.0
DEFAULT_GL_PER_CYCLE = 10.0
JUMP_LIST_LENGTH = 10
WARM_UP_CYCLES = 1
EXCEPTION_PATTERN = re.compile(r"(\w+(?:\.\w+)*(?:Exception|Error))\b(.*)")
BLACKLIST_PATTERN = re.compile(r"^\[GUARD\] (\S+) blacklisted")
THREADS_PATTERN = re.compile(r"^\[SOAK\] threads cycle=(\d+):(.*)")


def read_rows(path):
    with open(path, newline="") as handle:
        rows = list(csv.DictReader(handle))
    for row in rows:
        for key, value in row.items():
            if key != "scene":
                try:
                    row[key] = float(value)
                except (TypeError, ValueError):
                    row[key] = 0.0
    return rows


def slope_per_cycle(rows, column):
    """Least-squares growth of `column` per cycle, using fractional cycle
    position (visit number / visits per cycle) as x."""
    points = [(row["cycle_position"], row[column]) for row in rows if row[column] >= 0]
    if len(points) < 2:
        return None
    mean_x = sum(x for x, _ in points) / len(points)
    mean_y = sum(y for _, y in points) / len(points)
    spread = sum((x - mean_x) ** 2 for x, _ in points)
    if spread == 0:
        return None
    return sum((x - mean_x) * (y - mean_y) for x, y in points) / spread


def last_cycle_growth(rows, column):
    """Change of `column` over the most recent full cycle: the last sample
    against the same scene's sample one cycle earlier."""
    if not rows:
        return None
    final = rows[-1]
    for row in reversed(rows[:-1]):
        if row["scene"] == final["scene"] and row["cycle"] < final["cycle"]:
            return final[column] - row[column]
    return None


def same_scene_growth(rows, column):
    """Average change of `column` between the same scene's visits in
    consecutive cycles: robust against one scene that simply needs more."""
    by_scene = collections.defaultdict(list)
    for row in rows:
        by_scene[row["scene"]].append(row[column])
    changes = []
    for values in by_scene.values():
        changes.extend(later - earlier for earlier, later in zip(values, values[1:]))
    return sum(changes) / len(changes) if changes else None


def scan_log(path):
    exceptions = collections.Counter()
    blacklisted = []
    thread_groups = {}
    out_of_memory = False
    if not path:
        return exceptions, blacklisted, thread_groups, out_of_memory
    with open(path, errors="replace") as handle:
        for line in handle:
            line = line.rstrip("\n")
            match = BLACKLIST_PATTERN.match(line)
            if match:
                blacklisted.append(match.group(1))
            match = THREADS_PATTERN.match(line)
            if match:
                groups = {}
                for item in match.group(2).split():
                    name, _, count = item.rpartition("=")
                    groups[name] = int(count) if count.isdigit() else 0
                thread_groups[int(match.group(1))] = groups
            if "OutOfMemoryError" in line:
                out_of_memory = True
            if line.lstrip().startswith("at ") or "Exception" not in line and "Error" not in line:
                continue
            match = EXCEPTION_PATTERN.search(line)
            if match:
                exceptions[(match.group(1) + match.group(2))[:160]] += 1
    return exceptions, blacklisted, thread_groups, out_of_memory


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("csv")
    parser.add_argument("--log")
    parser.add_argument("--heap-mb-per-cycle", type=float, default=DEFAULT_HEAP_MB_PER_CYCLE)
    parser.add_argument("--rss-mb-per-cycle", type=float, default=DEFAULT_RSS_MB_PER_CYCLE)
    parser.add_argument("--threads-per-cycle", type=float, default=DEFAULT_THREADS_PER_CYCLE)
    parser.add_argument("--files-per-cycle", type=float, default=DEFAULT_FILES_PER_CYCLE)
    parser.add_argument("--gl-per-cycle", type=float, default=DEFAULT_GL_PER_CYCLE)
    args = parser.parse_args()

    rows = read_rows(args.csv)
    if not rows:
        print("[soak-report] no samples")
        return 1
    scenes_per_cycle = len({row["scene"] for row in rows}) or 1
    for index, row in enumerate(rows):
        row["cycle_position"] = index / scenes_per_cycle
    cycles_done = len({row["cycle"] for row in rows})   # including a cycle cut short by the time limit
    measured = [row for row in rows if row["cycle"] >= WARM_UP_CYCLES]
    last = rows[-1]

    print("=" * 72)
    print(f"SOAK REPORT  {len(rows)} visits, {scenes_per_cycle} scenes per cycle, "
          f"{cycles_done} cycles, {last['elapsed_s'] / 60:.1f} min")
    print(f"heap max {last['heap_max_mb']:.0f} MB; last sample: heap {last['heap_used_mb']:.0f} MB, "
          f"process {last['rss_mb']:.0f} MB, {last['threads']:.0f} threads, {last['open_files']:.0f} open files, "
          f"{last['gl_live']:.0f} GL objects ({last['gl_pending']:.0f} waiting to be freed)")
    print(f"GC: {last['gc_count']:.0f} collections, {last['gc_time_ms'] / 1000:.1f} s total "
          f"(includes one forced collection per visit)")

    failures = []
    checks = [
        ("heap after GC (MB)", "heap_used_mb", args.heap_mb_per_cycle),
        ("process memory (MB)", "rss_mb", args.rss_mb_per_cycle),
        ("direct buffers (MB)", "direct_buffers_mb", args.heap_mb_per_cycle),
        ("threads", "threads", args.threads_per_cycle),
        ("open files", "open_files", args.files_per_cycle),
        ("GL objects in use", "gl_live", args.gl_per_cycle),
        ("GL objects waiting", "gl_pending", args.gl_per_cycle),
    ]
    print("-" * 72)
    if len({row["cycle"] for row in measured}) < 2 and len(measured) < scenes_per_cycle + 1:
        print("growth per cycle: INCONCLUSIVE - needs at least 2 full cycles (cycle 1 is warm-up)")
        trend_rows = rows
    else:
        trend_rows = measured
    print(f"{'growth per cycle (from cycle 2)':34} {'trend':>9} {'same scene':>11} {'last cycle':>11} {'limit':>7}")
    for label, column, limit in checks:
        trend = slope_per_cycle(trend_rows, column)
        repeat = same_scene_growth(trend_rows, column)
        latest = last_cycle_growth(trend_rows, column)
        if trend is None:
            print(f"  {label:32} {'n/a':>9}")
            continue
        verdict = ""
        # All three estimates must agree. One big scene late in the run moves
        # the trend line but not the same-scene comparison; a one-off step
        # (a cache filled late, the allocator keeping a peak) moves both but
        # does not grow again over the last cycle. A leak grows in all three.
        if trend > limit and (repeat is None or repeat > limit) and (latest is None or latest > limit):
            verdict = "  FAIL"
            failures.append(f"{label} grows {trend:.1f} per cycle (limit {limit:g})")
        elif trend > limit:
            verdict = "  step, not growing at the end"
        print(f"  {label:32} {trend:9.1f} {repeat if repeat is not None else 0:11.1f} "
              f"{latest if latest is not None else 0:11.1f} {limit:7g}{verdict}")

    print("-" * 72)
    print("biggest jumps after warm-up (heap / process memory / GL objects added while that scene was on screen):")
    jumps = []
    for earlier, later in zip(trend_rows, trend_rows[1:]):
        jumps.append((later["heap_used_mb"] - earlier["heap_used_mb"], later["rss_mb"] - earlier["rss_mb"],
                      later["gl_live"] - earlier["gl_live"], int(later["cycle"]) + 1, later["scene"]))
    for heap_jump, rss_jump, gl_jump, cycle, scene in sorted(jumps, key=lambda j: -(j[0] + j[1] / 4))[:JUMP_LIST_LENGTH]:
        print(f"  cycle {cycle:2}  {scene:34} heap {heap_jump:+7.1f} MB  process {rss_jump:+7.1f} MB  GL {gl_jump:+5.0f}")

    print("-" * 72)
    per_scene = collections.defaultdict(lambda: [0, 0, 0, 0])
    for row in measured or rows:
        totals = per_scene[row["scene"]]
        totals[0] += 1
        totals[1] += row["visit_buffers"]
        totals[2] += row["visit_images"]
        totals[3] += row["visit_shaders"]
    makers = [(scene, t) for scene, t in per_scene.items() if t[1] + t[2] + t[3] > 0]
    if makers:
        print("scenes that make buffers / images / shaders on repeat visits (reuse them, or free the old one):")
        for scene, (visits, buffers, images, shaders) in sorted(makers, key=lambda item: -(item[1][1] + item[1][2] + item[1][3]) / item[1][0]):
            print(f"  {scene:34} per visit: {buffers / visits:6.1f} buffers {images / visits:6.1f} images "
                  f"{shaders / visits:6.1f} shaders")
    else:
        print("no scene makes buffers / images / shaders on repeat visits")

    exceptions, blacklisted, thread_groups, out_of_memory = scan_log(args.log)
    if len(thread_groups) >= 2:
        first, final = min(thread_groups), max(thread_groups)
        grown = [(name, thread_groups[first].get(name, 0), count) for name, count in thread_groups[final].items()
                 if count > thread_groups[first].get(name, 0)]
        if grown:
            print("-" * 72)
            print(f"thread groups that grew from cycle {first} to cycle {final}:")
            for name, before, after in grown:
                print(f"  {name:40} {before:4} -> {after}")
    print("-" * 72)
    if blacklisted:
        print("SceneGuard blacklisted: " + ", ".join(blacklisted))
        failures.append("blacklisted: " + ", ".join(blacklisted))
    if out_of_memory:
        failures.append("OutOfMemoryError in the log")
    if exceptions:
        print(f"exceptions in the log ({sum(exceptions.values())}):")
        for text, count in exceptions.most_common(JUMP_LIST_LENGTH):
            print(f"  {count:5}x {text}")
    else:
        print("no exceptions in the log")
    print("=" * 72)
    if failures:
        print("SOAK FAIL: " + "; ".join(failures))
        return 1
    print("SOAK PASS")
    return 0


if __name__ == "__main__":
    sys.exit(main())
