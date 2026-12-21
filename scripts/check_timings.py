#!/usr/bin/env -S sh -c 'exec "$(dirname "$0")/python" "$0" "$@"'
"""How long the headless checks take, from .docker-out/timings/checks.tsv.

scripts/docker.sh appends one line per run (compile, lint, smoke, speed,
export, soak, ...). This prints, per check: how many runs, the typical
(median) and slowest time, and how often it ran while other toolchain
containers were busy, since a parallel soak or smoke slows everything.

  python3 scripts/check_timings.py            # all runs
  python3 scripts/check_timings.py --last 20  # only the newest 20 runs
  python3 scripts/check_timings.py --runs     # also list every run
"""
import argparse
import csv
import statistics
from pathlib import Path

TIMINGS = Path(__file__).resolve().parent.parent / ".docker-out" / "timings" / "checks.tsv"


def minutes(seconds):
    return f"{seconds // 60}m{seconds % 60:02d}s"


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--last", type=int, default=0, help="only the newest N runs")
    parser.add_argument("--runs", action="store_true", help="list every run too")
    args = parser.parse_args()

    if not TIMINGS.exists():
        print(f"No timings yet: {TIMINGS} appears after the first scripts/docker.sh run.")
        return
    with TIMINGS.open() as f:
        rows = [r for r in csv.DictReader(f, delimiter="\t") if r.get("seconds", "").isdigit()]
    if args.last:
        rows = rows[-args.last:]

    by_check = {}
    for r in rows:
        by_check.setdefault(r["command"], []).append(r)

    print(f"{'check':10} {'runs':>4} {'typical':>9} {'slowest':>9} {'failed':>6} {'busy':>5}")
    print("-" * 48)
    for check, runs in sorted(by_check.items(), key=lambda kv: -statistics.median(int(r["seconds"]) for r in kv[1])):
        times = [int(r["seconds"]) for r in runs]
        failed = sum(1 for r in runs if r["exit"] != "0")
        busy = sum(1 for r in runs if r["other_containers"] not in ("0", "", "?"))
        print(f"{check:10} {len(runs):>4} {minutes(int(statistics.median(times))):>9} {minutes(max(times)):>9} {failed:>6} {busy:>5}")
    print("\n(busy = runs that started while other toolchain containers were running)")

    if args.runs:
        print()
        for r in rows:
            print(f"{r['started']}  {r['command']:8} {minutes(int(r['seconds'])):>8}  exit {r['exit']:>3}  "
                  f"{r['commit']}  others {r['other_containers']}  load {r['load']}  {r['args']}")


if __name__ == "__main__":
    main()
