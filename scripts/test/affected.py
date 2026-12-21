#!/usr/bin/env -S sh -c 'exec "$(dirname "$0")/../python" "$0" "$@"'
"""Run only the checks a change needs (issue #49).

A README or script change does not need the whole visualizer smoke test.
This reads the changed files (branch vs base, plus uncommitted work) and
picks the smallest set of checks that still covers them:

  docs only (*.md, documentation/)   docs checks, no compile
  a Python or shell script           syntax check + its own test, if any
  one scene (src/scenes/XScene.pde)  compile + smoke of that scene + frame-lint
  MilkDrop / Preset Lab              ... + scripts/test/preset-lab.sh
  anything else in the sketch, run.sh, show.sh, build files, data,
  libraries, workflows               compile + full quick smoke (the old default)

Usage:
  scripts/test/affected.py                 run the checks for develop...HEAD + work tree
  scripts/test/affected.py --base REF      compare with another ref
  scripts/test/affected.py --plan          print the plan, run nothing
  scripts/test/affected.py --needs-app     exit 0 if compile/smoke is needed, 1 if not (CI)
  scripts/test/affected.py FILE...         plan for these files instead of git

When unsure a file falls in "everything else": a wrong guess costs a full
smoke, never a skipped one.
"""
import argparse
import os
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SKETCH = "Music_Visualizer_CK/"
SCENES = SKETCH + "src/scenes/"
MILK = {"MilkDropScene", "PresetLabScene", "MilkVotes", "MilkFx", "MilkPipe"}

DOC_CHECKS = [
    [sys.executable, "scripts/gen_scene_list.py", "--check"],
    [sys.executable, "scripts/gen_controls_doc.py", "--check"],
    [sys.executable, "scripts/check_architecture_docs.py"],
]


def git(*args):
    return subprocess.run(["git", *args], cwd=ROOT, capture_output=True, text=True).stdout.split("\n")


def changed_files(base):
    files = set()
    for line in git("diff", "--name-only", base + "...HEAD") + git("diff", "--name-only", "HEAD"):
        if line.strip():
            files.add(line.strip())
    for line in git("ls-files", "--others", "--exclude-standard"):
        if line.strip():
            files.add(line.strip())
    return sorted(files)


def is_doc(f):
    return f.endswith((".md", ".txt")) and not f.startswith(SKETCH + "data/") or f.startswith("documentation/")


def own_test(f):
    """tools/x/foo.py -> tools/x/test_foo.py when that exists."""
    d, name = os.path.split(f)
    candidate = os.path.join(d, "test_" + name)
    return candidate if name.endswith(".py") and not name.startswith("test_") and os.path.exists(os.path.join(ROOT, candidate)) else None


def plan(files):
    """Returns (checks, reasons). checks: ordered unique command lists."""
    checks, reasons = [], []
    full = False
    scenes = set()
    docs = False

    def add(cmd):
        if cmd not in checks:
            checks.append(cmd)

    for f in files:
        base = os.path.basename(f)
        stem = os.path.splitext(base)[0]
        if is_doc(f):
            docs = True
            reasons.append(f"{f}: docs")
        elif f.startswith(SCENES) and f.endswith(".pde"):
            scenes.add(stem)
            reasons.append(f"{f}: scene {stem}")
        elif f.endswith(".py") and not f.startswith(SKETCH):
            add([sys.executable, "-m", "py_compile", f])
            t = own_test(f) or (f if base.startswith("test_") else None)
            if t:
                add([sys.executable, "-m", "pytest", "-q", t] if has_pytest() else [sys.executable, t])
            reasons.append(f"{f}: script" + (f" + {t}" if t else ""))
            if f.startswith("scripts/") and base in ("gen_scene_list.py", "gen_controls_doc.py", "check_architecture_docs.py"):
                docs = True
        elif f.endswith(".sh") and f.startswith(("scripts/", "tools/")) and not f.startswith(("scripts/build/", "scripts/docker", "scripts/dev/")) \
                and base not in ("smoketest.sh",):
            add(["bash", "-n", f])
            if f == "scripts/test/preset-lab.sh":
                add(["bash", f])
            reasons.append(f"{f}: shell script")
        else:
            full = True
            reasons.append(f"{f}: app, build or CI file -> full smoke")

    if docs or scenes:   # scene_list.md and controls.md come from the scenes
        for c in DOC_CHECKS:
            add(c)
    if scenes or full:
        add([sys.executable, "scripts/check_reserved_names.py"])
        add(["scripts/docker.sh", "compile"])
        if full:
            add(["scripts/docker.sh", "smoke"])
        else:
            add(["scripts/docker.sh", "smoke", "--scenes", ",".join(sorted(scenes))])
        add(["scripts/docker.sh", "lint"])
        if scenes & MILK:
            add(["bash", "scripts/test/preset-lab.sh"])
    return checks, reasons, bool(scenes or full)


_pytest = None
def has_pytest():
    global _pytest
    if _pytest is None:
        _pytest = subprocess.run([sys.executable, "-c", "import pytest"], capture_output=True).returncode == 0
    return _pytest


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("files", nargs="*")
    ap.add_argument("--base", default="origin/develop")
    ap.add_argument("--plan", action="store_true", help="print the plan, run nothing")
    ap.add_argument("--needs-app", action="store_true", help="exit 0 if compile/smoke is needed, else 1")
    a = ap.parse_args()

    files = a.files or changed_files(a.base)
    checks, reasons, app = plan(files)
    if a.needs_app:
        print("app checks needed" if app else "no app checks needed")
        return 0 if app else 1
    print(f"[affected] {len(files)} changed file(s)")
    for r in reasons:
        print("  " + r)
    if not checks:
        print("[affected] nothing to check")
        return 0
    print("[affected] plan:")
    for c in checks:
        print("  " + " ".join(c))
    if a.plan:
        return 0
    for c in checks:
        print("[affected] $ " + " ".join(c), flush=True)
        if subprocess.run(c, cwd=ROOT).returncode != 0:
            print("[affected] FAILED: " + " ".join(c))
            return 1
    print(f"[affected] PASS  {len(checks)} check(s)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
