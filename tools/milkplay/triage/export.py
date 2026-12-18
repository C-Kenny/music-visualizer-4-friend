#!/usr/bin/env python3
"""Write the verdicts MilkDropScene reads to skip broken presets.

    python3 tools/milkplay/triage/export.py [--out .milk-triage] \
        [--to Music_Visualizer_CK/milkdrop/triage.tsv]

One line per preset and engine: engine, bucket, file size, original path,
tab separated, newest result wins. The scene keeps only rows for the engine
it runs (MV_MILK_ENGINE, default projectm-3.1.12) and buckets that draw
nothing, and shows a preset again if its size changed since triage. The
default target is the user milkdrop folder of a dev checkout; elsewhere pass
--to <user data>/milkdrop/triage.tsv or point MV_MILK_TRIAGE at the file.
"""
import argparse, collections, json, os, pathlib


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=".milk-triage")
    ap.add_argument("--to", default="Music_Visualizer_CK/milkdrop/triage.tsv")
    args = ap.parse_args()
    newest = {}
    for line in (pathlib.Path(args.out) / "results.jsonl").read_text().splitlines():
        try:
            r = json.loads(line)
            newest[(r["path"], r["engine"])] = r
        except (ValueError, KeyError):
            continue
    rows, counts = [], collections.Counter()
    for (path, engine), r in sorted(newest.items()):
        if not os.path.isfile(path) or "\t" in path or "\n" in path:
            continue
        rows.append(f"{engine}\t{r['bucket']}\t{os.path.getsize(path)}\t{path}")
        counts[(engine, r["bucket"])] += 1
    target = pathlib.Path(args.to)
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp = target.with_suffix(".tmp")
    tmp.write_text("\n".join(rows) + "\n", encoding="utf-8")
    os.replace(tmp, target)
    print(f"[export] {len(rows)} rows -> {target}")
    for (engine, bucket), n in sorted(counts.items()):
        print(f"  {engine:18} {bucket:13} {n}")


if __name__ == "__main__":
    main()
