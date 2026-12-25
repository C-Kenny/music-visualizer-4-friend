#!/usr/bin/env python3
"""Which line of Processing's generated Java each .pde starts at, and where its port goes.

Processing joins the tabs and keeps line counts; each tab is found by its first
distinctive lines rather than by trusting an offset.
"""
import pathlib
import re
import sys


def kebab(name):
    name = re.sub(r"3D(?=[A-Z]|$)", "-3d-", name).strip("-").replace("--", "-")
    name = re.sub(r"([a-z0-9])([A-Z])", r"\1-\2", name)
    return re.sub(r"-+", "-", re.sub(r"([A-Z]+)([A-Z][a-z])", r"\1-\2", name)).lower()


def plain(line):
    # What the preprocessor rewrites: number suffixes, color, int(), public.
    return re.sub(r"[^a-zA-Z_]", "", re.sub(r"\b(public|color|int|PApplet|parseInt|parseFloat)\b|(?<=\d)f\b", "", line))


def main():
    folder, java, overrides = map(pathlib.Path, sys.argv[1:4])
    fixed = dict(line.split()[:2] for line in overrides.read_text().splitlines() if line.strip() and not line.startswith("#"))
    lines = [plain(line) for line in java.read_text().split("\n")]
    names = sorted((path.stem for path in folder.glob("*.pde")), key=str.lower)
    main_tab = folder.name
    names.remove(main_tab)
    found = []
    sources = {path.stem: path.parent for path in pathlib.Path("Music_Visualizer_CK/src").rglob("*.pde")}
    for name in [main_tab, *names]:
        text = [plain(line) for line in (folder / f"{name}.pde").read_text().split("\n")]
        probe = [i for i, line in enumerate(text) if len(line) > 8 and not line.startswith("import")][:6]
        at = next((n for n in range(len(lines)) if all(n + i < len(lines) and lines[n + i] == text[i] for i in probe)), None)
        if at is None:
            sys.exit(f"locate.py: {name} not found in the generated Java")
        place = "src/scenes" if name in sources and sources[name].name != "core" else "src/core"
        if name in sources and sources[name].name in ("fractals", "games"):
            place += "/" + sources[name].name
        found.append((at + 1, name, fixed.get(name, f"{place}/{kebab(name)}")))
    for line, name, path in sorted(found):
        print(name, path, line)


main()
