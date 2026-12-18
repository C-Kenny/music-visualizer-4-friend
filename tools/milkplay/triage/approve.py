#!/usr/bin/env python3
"""Build the approved MilkDrop preset folder from triage results.

    python3 tools/milkplay/triage/approve.py [--out .milk-triage] \
        [--engine projectm-3.1.12] [--to Music_Visualizer_CK/milkdrop/approved]

Copies every preset whose newest triage result for --engine draws something
(ok, dim, static, slow) into --to, keeping each collection's folder layout,
plus the images kept beside it (some packs load their own textures from the
preset's folder). Files are copied byte for byte, never edited.

SOURCES.tsv in the folder maps every copy to its original: original path,
SHA-256, origin (git remote of the collection or "local folder"), triage
engine, bucket and date. MilkDropScene reads only the bundled presets and this
folder when it exists (MV_MILK_LIBRARY=all shows everything again).

Why, and when to revisit: documentation/milkdrop_approved_presets.md.
The folder is per machine and gitignored: community presets are not ours to
commit or ship.
"""
import argparse, hashlib, json, os, pathlib, shutil, subprocess, time

DRAWS = {"ok", "dim", "static", "slow"}
IMAGES = {".jpg", ".jpeg", ".png", ".tga", ".bmp", ".dds"}
BUNDLED = "data/milkdrop"     # ours, already in the app: not copied


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 16), b""):
            h.update(chunk)
    return h.hexdigest()


def collection_root(path, collection):
    """The folder triage was pointed at: path minus the collection's subfolders."""
    depth = len(collection.split("/")) - 1 if collection else 0
    root = pathlib.Path(path).parent
    for _ in range(depth):
        root = root.parent
    return root


def origin_of(root, cache={}):
    if root not in cache:
        try:
            url = subprocess.run(["git", "-C", str(root), "remote", "get-url", "origin"],
                                 capture_output=True, text=True, timeout=10).stdout.strip()
        except (OSError, subprocess.TimeoutExpired):
            url = ""
        cache[root] = url or "local folder (no git remote)"
    return cache[root]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=".milk-triage")
    ap.add_argument("--engine", default="projectm-3.1.12")
    ap.add_argument("--to", default="Music_Visualizer_CK/milkdrop/approved")
    args = ap.parse_args()
    newest = {}
    for line in (pathlib.Path(args.out) / "results.jsonl").read_text().splitlines():
        try:
            r = json.loads(line)
        except ValueError:
            continue
        if r.get("engine") == args.engine:
            newest[r["path"]] = r

    target = pathlib.Path(args.to)
    staging = target.with_name(target.name + ".new")
    if staging.exists():
        shutil.rmtree(staging)
    staging.mkdir(parents=True)
    rows, skipped, copied_images = [], {"changed since triage": 0, "missing": 0, "bundled": 0, "fails": 0}, set()
    for path, r in sorted(newest.items()):
        if BUNDLED in path:
            skipped["bundled"] += 1
            continue
        if r["bucket"] not in DRAWS:
            skipped["fails"] += 1
            continue
        if not os.path.isfile(path):
            skipped["missing"] += 1
            continue
        if sha256(path) != r["sha256"]:
            skipped["changed since triage"] += 1
            continue
        dest = staging / r["collection"] / r["name"]
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(path, dest)
        source_dir = pathlib.Path(path).parent
        for image in source_dir.iterdir():
            if image.suffix.lower() in IMAGES and image.is_file() and (dest.parent, image.name) not in copied_images:
                shutil.copy2(image, dest.parent / image.name)
                copied_images.add((dest.parent, image.name))
        root = collection_root(path, r["collection"])
        rows.append("\t".join([str(dest.relative_to(staging)), path, r["sha256"], origin_of(root),
                               args.engine, r["bucket"], r.get("when", "")]))
    (staging / "SOURCES.tsv").write_text(
        "approved_copy\toriginal_path\tsha256\torigin\tengine\tbucket\ttriaged\n" + "\n".join(rows) + "\n",
        encoding="utf-8")
    (staging / "README.txt").write_text(
        "Approved MilkDrop presets for this machine, built "
        f"{time.strftime('%Y-%m-%d %H:%M')} by tools/milkplay/triage/approve.py.\n"
        f"Every preset here drew a picture in triage on {args.engine}.\n"
        "Byte-for-byte copies; SOURCES.tsv names each original and where it came from.\n"
        "Do not edit files here: fix or replace the original, rerun triage, rerun approve.py.\n"
        "Not ours to commit or ship. Why: documentation/milkdrop_approved_presets.md\n", encoding="utf-8")
    if target.exists():
        shutil.rmtree(target)
    os.replace(staging, target)
    print(f"[approve] {len(rows)} presets, {len(copied_images)} images -> {target}  skipped {skipped}")


if __name__ == "__main__":
    main()
