#!/usr/bin/env python3
"""scene_time.py - how long each scene has been on screen, over every session.

No extra recording: the visualizer already writes, per session, how many
seconds each scene was on screen (metrics/frames-<session>.json, written in
the background by FrameMetrics.pde). This adds them up across sessions. It
all stays local; nothing is sent anywhere.

"On screen" is not proof someone watched: a window left running counts too.
Smoke tests and fixed-step captures are left out when the session says so
("automated": true, written since 2026-12-19). Older sessions do not say,
so they are all counted, and the report says how many there were.

Usage:
    python3 scripts/scene_time.py                     all sessions, longest first
    python3 scripts/scene_time.py --since 2026-12-15  only sessions from that day on
    python3 scripts/scene_time.py --top 10
    python3 scripts/scene_time.py PATH                a metrics folder

Only the Python standard library is used.
"""
import argparse
import collections
import json
import os
import re
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
# Same places scripts/frame_report.py looks: dev runs, then the installed .deb.
SEARCH_DIRS = [
    REPO / "Music_Visualizer_CK" / "metrics",
    Path(os.environ.get("XDG_CONFIG_HOME") or Path.home() / ".config") / "music-visualizer" / "metrics",
]
SESSION_DATE = re.compile(r"frames-(\d{4}-\d{2}-\d{2})_")


def friendly(class_name):
    """CanadaReefScene -> Canada Reef, TableTennis3DScene -> Table Tennis 3D."""
    name = class_name[:-5] if class_name.endswith("Scene") else class_name
    return re.sub(r"(?<=[a-z])(?=[A-Z0-9])|(?<=[A-Z])(?=[A-Z][a-z])", " ", name)


def clock(seconds):
    seconds = int(round(seconds))
    hours, rest = divmod(seconds, 3600)
    return "%d:%02d:%02d" % (hours, rest // 60, rest % 60)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("folder", nargs="?", help="metrics folder (default: the usual places)")
    parser.add_argument("--since", help="only sessions on or after this day, YYYY-MM-DD")
    parser.add_argument("--top", type=int, default=0, help="list only the top N scenes")
    args = parser.parse_args()

    folders = [Path(args.folder)] if args.folder else [d for d in SEARCH_DIRS if d.is_dir()]
    files = sorted(f for d in folders for f in d.glob("frames-*.json"))
    if not files:
        sys.exit("No sessions found in: " + ", ".join(str(d) for d in (folders or SEARCH_DIRS)))

    seconds = collections.Counter()
    sessions_seen = collections.Counter()
    counted = skipped_automated = unflagged = unreadable = 0
    for path in files:
        day = SESSION_DATE.search(path.name)
        if args.since and day and day.group(1) < args.since:
            continue
        try:
            session = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            unreadable += 1   # a session cut off mid-write
            continue
        if session.get("automated") is True:
            skipped_automated += 1
            continue
        if "automated" not in session:
            unflagged += 1
        counted += 1
        for scene in session.get("scenes", []):
            name = scene.get("name", "?")
            seconds[name] += float(scene.get("seconds", 0))
            sessions_seen[name] += 1

    total = sum(seconds.values())
    if total <= 0:
        sys.exit("No screen time in the sessions read.")
    ranked = seconds.most_common(args.top or None)
    print("%-28s %10s %6s %9s %12s" % ("scene", "on screen", "share", "sessions", "per session"))
    for name, secs in ranked:
        print("%-28s %10s %5.1f%% %9d %12s" % (friendly(name)[:28], clock(secs), 100 * secs / total,
                                               sessions_seen[name], clock(secs / sessions_seen[name])))
    print("\n%s on screen in %d sessions, %d scenes." % (clock(total), counted, len(seconds)))
    if skipped_automated:
        print("Left out %d automated sessions (smoke tests, captures)." % skipped_automated)
    if unflagged:
        print("%d older sessions predate the automated flag and are all counted;"
              " a few may be test runs." % unflagged)
    if unreadable:
        print("Skipped %d unreadable session files." % unreadable)


if __name__ == "__main__":
    main()
