#!/usr/bin/env python3
"""
check_architecture_docs.py - fails when an architecture diagram names
something the code no longer has.

Why this exists: the diagrams in documentation/architecture/ are hand-written
Mermaid. They are only useful while they match the code, and the most common
way they go stale is a rename or a move: a file goes to another folder, a
class or method gets a new name, and the picture quietly keeps the old one.
This catches those three cases. It cannot tell whether an arrow is still
right; a person or agent changing that part of the code updates the page
(see documentation/architecture/README.md, "Keeping them current").

Checked, in every page of documentation/architecture/:
  1. every file listed in the page's `source:` front matter exists;
  2. every repo path written in the text (scripts/..., web/..., *.pde, ...)
     exists;
  3. every class name that looks like one of ours (CamelCase ending in a
     known suffix such as Scene, Manager, Server) is declared in some .pde;
  4. every method written as name() or obj.name() is declared in some .pde
     or is a known Processing / Java / Minim method.

Fast text check: no window, no compile. Safe while someone uses the monitor.

Usage:
    python3 scripts/check_architecture_docs.py     # exit 1 on anything stale
"""

import pathlib
import re
import sys

REPO_ROOT = pathlib.Path(__file__).resolve().parent.parent
DOCS_FOLDER = REPO_ROOT / "documentation" / "architecture"
SKETCH_FOLDER = REPO_ROOT / "Music_Visualizer_CK"

# Class names ending like this are assumed to be ours, so they must exist.
OUR_CLASS_SUFFIXES = (
    "Scene", "Manager", "Server", "Socket", "Controller", "Registry",
    "Switcher", "Lanes", "Lane", "Clock", "Tracker", "Guard", "Watchdog",
    "Stack", "Capture", "Detect", "Lock", "Bridge", "Analyser", "Streamer",
    "Recorder", "Pilot", "Choreographer", "Predictor",
)

# Words that end like our classes but are plain words or library names.
NOT_OUR_CLASSES = {"WebSocket"}

# Methods the diagrams mention that come from Processing, Java or Minim,
# not from our .pde files.
LIBRARY_METHODS = {
    "draw", "setup", "lerp", "map", "image", "tint", "blendMode", "get",
    "beginDraw", "endDraw", "loadFile", "getLineIn", "logAverages",
    "noise", "createGraphics", "fetch",
}

# Repo-relative paths: a known top folder followed by a path, or a bare
# file name with one of our extensions.
PATH_PATTERN = re.compile(
    r"(?<![\w/.-])((?:scripts|web|docker|documentation|Music_Visualizer_CK|\.github)/[\w./*-]+"
    r"|[\w-]+\.(?:sh|py|pde))"
)
CLASS_PATTERN = re.compile(r"\b([A-Z][a-z]+(?:[A-Z][a-z0-9]*)+)\b")
METHOD_PATTERN = re.compile(r"(?:\b\w+\.)?\b([a-z]\w*)\(\)")
FRONT_MATTER_SOURCE = re.compile(r"^source:\s*(.+)$", re.MULTILINE)


def read_all_sketch_code():
    return "\n".join(p.read_text(errors="replace") for p in SKETCH_FOLDER.rglob("*.pde"))


def path_exists(written_path):
    """True if the path exists, as written or under the sketch folder."""
    cleaned = written_path.rstrip(".,:;)")
    if "*" in cleaned:  # a glob such as scripts/build/* or web/remote/*
        return any(REPO_ROOT.glob(cleaned))
    candidates = [REPO_ROOT / cleaned, SKETCH_FOLDER / cleaned]
    if "/" not in cleaned:  # a bare file name: look for it anywhere we keep code
        return any(REPO_ROOT.glob("scripts/**/" + cleaned)) or any(
            SKETCH_FOLDER.rglob(cleaned)) or (REPO_ROOT / cleaned).exists()
    return any(c.exists() for c in candidates)


def check_page(page, sketch_code, declared_classes):
    text = page.read_text()
    problems = []

    source_line = FRONT_MATTER_SOURCE.search(text)
    if not source_line:
        problems.append("no `source:` front matter listing the files it describes")
    else:
        for listed in (s.strip() for s in source_line.group(1).split(";")):
            if listed and not (REPO_ROOT / listed).exists():
                problems.append(f"source file missing: {listed}")

    body = text[source_line.end():] if source_line else text
    for written_path in sorted(set(PATH_PATTERN.findall(body))):
        if written_path.startswith("documentation/architecture/"):
            continue
        if not path_exists(written_path):
            problems.append(f"path not found: {written_path}")

    for name in sorted(set(CLASS_PATTERN.findall(body))):
        if name.endswith(OUR_CLASS_SUFFIXES) and name not in declared_classes \
                and name not in NOT_OUR_CLASSES:
            problems.append(f"class not declared in any .pde: {name}")

    for method in sorted(set(METHOD_PATTERN.findall(body))):
        if method in LIBRARY_METHODS:
            continue
        declared = re.search(r"[\w>\]]\s+" + re.escape(method) + r"\s*\(", sketch_code)
        if not declared:
            problems.append(f"method not declared in any .pde: {method}()")

    return problems


def main():
    sketch_code = read_all_sketch_code()
    declared_classes = set(re.findall(r"\b(?:class|interface)\s+(\w+)", sketch_code))
    pages = sorted(DOCS_FOLDER.glob("[0-9]*.md"))
    if not pages:
        print(f"no pages found in {DOCS_FOLDER}")
        return 1

    stale_count = 0
    for page in pages:
        for problem in check_page(page, sketch_code, declared_classes):
            print(f"{page.relative_to(REPO_ROOT)}: {problem}")
            stale_count += 1

    if stale_count:
        print(f"\n{stale_count} stale reference(s). Update the page, or the "
              "lists at the top of this script if a name is a library one.")
        return 1
    print(f"OK: {len(pages)} architecture pages match the code")
    return 0


if __name__ == "__main__":
    sys.exit(main())
