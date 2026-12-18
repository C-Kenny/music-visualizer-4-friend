#!/usr/bin/env python3
"""Leaderboard of the internal MilkDrop votes (+ / - in the MilkDrop scene).

Reads the append-only vote log the scene writes (MilkVotes.pde) and prints
presets best first: score = up votes - down votes.

    python3 tools/milkplay/votes.py                 # Music_Visualizer_CK/milkdrop/votes.tsv
    python3 tools/milkplay/votes.py --worst         # worst first
    python3 tools/milkplay/votes.py --log PATH --top 50
"""
import argparse
import collections
import os
import sys

DEFAULT_LOG = os.path.join(os.path.dirname(__file__), "..", "..", "Music_Visualizer_CK", "milkdrop", "votes.tsv")


def read_votes(log_path):
    """{sha256: [ups, downs, latest path]} from the log; bad lines are skipped."""
    tally = collections.OrderedDict()
    with open(log_path, encoding="utf-8", errors="replace") as log:
        for line in log:
            if line.startswith("#"):
                continue
            parts = line.rstrip("\n").split("\t")
            if len(parts) < 4 or parts[1] not in ("+1", "-1"):
                continue
            entry = tally.setdefault(parts[2], [0, 0, parts[3]])
            entry[0 if parts[1] == "+1" else 1] += 1
            entry[2] = parts[3]   # the latest path it was voted under
    return tally


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--log", default=DEFAULT_LOG, help="vote log (default: %(default)s)")
    parser.add_argument("--top", type=int, default=30, help="how many presets to list (0 = all)")
    parser.add_argument("--worst", action="store_true", help="list the lowest scores first")
    args = parser.parse_args()

    if not os.path.isfile(args.log):
        sys.exit("No votes yet: " + os.path.normpath(args.log) + " does not exist. Vote with + / - in the MilkDrop scene.")
    tally = read_votes(args.log)
    ranked = sorted(tally.items(), key=lambda item: (item[1][0] - item[1][1], item[1][0]), reverse=not args.worst)
    if args.top > 0:
        ranked = ranked[:args.top]
    print("%6s %4s %4s  preset" % ("score", "up", "down"))
    for sha, (ups, downs, path) in ranked:
        name = os.path.splitext(os.path.basename(path))[0]
        folder = os.path.basename(os.path.dirname(path))
        print("%+6d %4d %4d  %s / %s" % (ups - downs, ups, downs, folder, name))
    print("\n%d presets voted on, %d votes." % (len(tally), sum(u + d for u, d, _ in tally.values())))


if __name__ == "__main__":
    main()
