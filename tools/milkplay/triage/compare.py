#!/usr/bin/env python3
"""Compare two engines' triage results preset by preset.

    python3 tools/milkplay/triage/compare.py --a projectm-3.1.12 --b projectm-4.1.8 [--out .milk-triage]

Prints a bucket cross-table (rows engine A, columns engine B) and writes
<out>/compare.html with side-by-side thumbnails, disagreements first:
  - A bad, B ok   -> engine A limit (an upgrade to B fixes it)
  - A ok, B bad   -> regression in B (check before switching engines)
  - both bad      -> preset needs features neither engine has, hide it
Uses the newest result per preset and engine at the same size.
"""
import argparse, collections, html, json, pathlib

GOOD = {"ok", "slow", "dim", "static"}     # draws something a person can judge


def newest(out, engine, size):
    rows = {}
    for line in (out / "results.jsonl").read_text().splitlines():
        try:
            r = json.loads(line)
        except ValueError:
            continue
        if r.get("engine") == engine and r.get("size") == size:
            rows[r["sha256"]] = r
    return rows


def verdict(a, b):
    good_a, good_b = a["bucket"] in GOOD, b["bucket"] in GOOD
    if good_a and good_b:
        return "both draw"
    if good_b:
        return "fixed by B"
    if good_a:
        return "broken in B"
    return "neither"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--a", required=True)
    ap.add_argument("--b", required=True)
    ap.add_argument("--size", default="960x540")
    ap.add_argument("--out", default=".milk-triage")
    args = ap.parse_args()
    out = pathlib.Path(args.out)
    ra, rb = newest(out, args.a, args.size), newest(out, args.b, args.size)
    shared = sorted(set(ra) & set(rb), key=lambda k: (ra[k]["collection"], ra[k]["name"].lower()))
    if not shared:
        raise SystemExit("no presets with results for both engines")

    buckets = sorted({ra[k]["bucket"] for k in shared} | {rb[k]["bucket"] for k in shared})
    cross = collections.Counter((ra[k]["bucket"], rb[k]["bucket"]) for k in shared)
    verdicts = collections.Counter(verdict(ra[k], rb[k]) for k in shared)
    width = max(len(b) for b in buckets) + 2
    print(f"{len(shared)} presets with both engines ({args.a} rows, {args.b} columns)")
    print(" " * width + "".join(b[:10].rjust(12) for b in buckets))
    for x in buckets:
        print(x.ljust(width) + "".join(str(cross.get((x, y), 0)).rjust(12) for y in buckets))
    print(dict(verdicts))

    order = {"fixed by B": 0, "broken in B": 1, "neither": 2, "both draw": 3}
    shared.sort(key=lambda k: order[verdict(ra[k], rb[k])])

    def strip(r):
        return "".join(f'<img loading="lazy" src="thumbs/{html.escape(t)}">' for t in r.get("thumbs", []))

    cards = []
    for k in shared:
        a, b = ra[k], rb[k]
        v = verdict(a, b)
        cards.append(
            f'<div class="card" data-v="{v}"><div class="name">{html.escape(a["name"])} '
            f'<span class="v">{v}</span></div>'
            f'<div class="row"><span class="eng">{html.escape(args.a)}<br>{a["bucket"]}</span>{strip(a)}</div>'
            f'<div class="row"><span class="eng">{html.escape(args.b)}<br>{b["bucket"]}</span>{strip(b)}</div>'
            f'<div class="path">{html.escape(a["path"])}</div></div>')
    buttons = "".join(f'<button data-v="{v}">{v} <b>{n}</b></button>' for v, n in
                      sorted(verdicts.items(), key=lambda kv: order[kv[0]]))
    page = f"""<!DOCTYPE html><html><head><meta charset="utf-8"><title>MilkDrop engines compared</title>
<style>body{{background:#0b0d12;color:#ddd;font:13px system-ui,sans-serif;margin:16px}}
button{{background:#1b2030;color:#ddd;border:1px solid #445;padding:4px 10px;margin:2px;cursor:pointer}}
button.on{{background:#3a5f9a}} .card{{background:#141824;padding:6px;margin:8px 0;max-width:1100px}}
.row{{display:flex;gap:2px;align-items:center}} .row img{{width:320px;aspect-ratio:16/9;background:#000}}
.eng{{width:120px;color:#9ab;font-size:11px}} .name{{font-weight:600}} .v{{color:#db3;font-weight:400}}
.path{{color:#678;font-size:11px}}</style></head><body>
<h1>{html.escape(args.a)} vs {html.escape(args.b)}: {len(shared)} presets</h1>
<p>Same reference audio and size. "fixed by B": B draws where A does not.</p>
<div><button data-v="all" class="on">all <b>{len(shared)}</b></button>{buttons}</div>
{''.join(cards)}
<script>for(const b of document.querySelectorAll('button'))b.onclick=()=>{{
document.querySelectorAll('button').forEach(x=>x.classList.remove('on'));b.classList.add('on');
for(const c of document.querySelectorAll('.card'))c.style.display=(b.dataset.v==='all'||c.dataset.v===b.dataset.v)?'':'none';}};</script>
</body></html>"""
    (out / "compare.html").write_text(page)
    print(f"-> {out / 'compare.html'}")


if __name__ == "__main__":
    main()
