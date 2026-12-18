#!/usr/bin/env python3
"""Build a static HTML contact sheet from triage results.

    python3 tools/milkplay/triage/report.py [--out .milk-triage] [--engine projectm-3.1.12]

Writes <out>/index.html (open it in a browser; thumbnails load lazily) and
<out>/summary.json (bucket counts per collection, for docs and scripts).
Only the newest result per (preset, engine, size) is used.
"""
import argparse, collections, html, json, pathlib

BUCKET_ORDER = ["ok", "slow", "static", "dim", "black", "shader_error", "load_error", "timeout", "crash"]
BUCKET_HINT = {
    "ok": "renders and moves",
    "slow": "p95 frame time over 16.7 ms at the triage size",
    "static": "lit but frozen",
    "dim": "very little light",
    "black": "nothing drawn, no error printed (silent failure)",
    "shader_error": "projectM could not compile a shader and the output is black or dim",
    "load_error": "the engine refused the file (parse error or missing file)",
    "timeout": "helper stopped answering",
    "crash": "helper exited",
}


def load(out, engine):
    latest = {}
    for line in (out / "results.jsonl").read_text().splitlines():
        try:
            r = json.loads(line)
        except ValueError:
            continue
        if engine and r.get("engine") != engine:
            continue
        latest[(r["sha256"], r["engine"], r["size"])] = r
    return list(latest.values())


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=".milk-triage")
    ap.add_argument("--engine")
    args = ap.parse_args()
    out = pathlib.Path(args.out)
    rows = load(out, args.engine)
    rows.sort(key=lambda r: (BUCKET_ORDER.index(r["bucket"]) if r["bucket"] in BUCKET_ORDER else 99,
                             r["collection"], r["name"].lower()))
    totals = collections.Counter(r["bucket"] for r in rows)
    per_collection = collections.defaultdict(collections.Counter)
    for r in rows:
        per_collection[r["collection"].split("/")[0]][r["bucket"]] += 1
    (out / "summary.json").write_text(json.dumps(
        {"total": len(rows), "buckets": dict(totals),
         "collections": {k: dict(v) for k, v in sorted(per_collection.items())}}, indent=2))

    buttons = "".join(
        f'<button data-b="{b}">{b} <b>{totals.get(b, 0)}</b></button>' for b in BUCKET_ORDER if totals.get(b))
    cards = []
    for r in rows:
        thumbs = "".join(f'<img loading="lazy" src="thumbs/{html.escape(t)}">' for t in r.get("thumbs", []))
        err = html.escape(r.get("error_text", "").splitlines()[0][:160]) if r.get("error_text") else ""
        cards.append(
            f'<div class="card {r["bucket"]}" data-b="{r["bucket"]}" data-c="{html.escape(r["collection"])}">'
            f'<div class="thumbs">{thumbs}</div>'
            f'<div class="name">{html.escape(r["name"])}</div>'
            f'<div class="meta"><span class="tag">{r["bucket"]}</span> lit {r["lit_max"]:.2f} '
            f'luma {r["luma_mean"]:.3f} motion {r["motion_max"]:.4f} p95 {r.get("ms_p95")} ms '
            f'clip {r.get("seconds_clip", 8):g} s</div>'
            f'<div class="err">{err}</div>'
            f'<div class="path" title="original file">{html.escape(r["path"])}</div></div>')
    table = "".join(
        f"<tr><td>{html.escape(c)}</td>" + "".join(f"<td>{v.get(b, 0)}</td>" for b in BUCKET_ORDER)
        + f"<td>{sum(v.values())}</td></tr>" for c, v in sorted(per_collection.items()))
    head = "".join(f"<th title='{BUCKET_HINT[b]}'>{b}</th>" for b in BUCKET_ORDER)
    page = f"""<!DOCTYPE html><html><head><meta charset="utf-8"><title>MilkDrop triage</title>
<style>
body{{background:#0b0d12;color:#ddd;font:13px system-ui,sans-serif;margin:16px}}
h1{{font-size:18px}} table{{border-collapse:collapse;margin:8px 0 16px}}
td,th{{border:1px solid #333;padding:3px 8px;text-align:right}} td:first-child{{text-align:left}}
button{{background:#1b2030;color:#ddd;border:1px solid #445;padding:4px 10px;margin:2px;cursor:pointer}}
button.on{{background:#3a5f9a}} #grid{{display:grid;grid-template-columns:repeat(auto-fill,minmax(500px,1fr));gap:10px}}
.card{{background:#141824;padding:6px;border-left:4px solid #555}} .card.ok{{border-color:#3c9}}
.card.black,.card.shader_error,.card.load_error,.card.crash,.card.timeout{{border-color:#d54}} .card.dim,.card.static,.card.slow{{border-color:#db3}}
.thumbs{{display:flex;gap:2px}} .thumbs img{{width:33%;aspect-ratio:16/9;background:#000}}
.name{{font-weight:600;margin-top:4px}} .meta{{color:#9ab}} .err{{color:#e88;font-family:monospace;font-size:11px}}
.path{{color:#678;font-size:11px;word-break:break-all}} .tag{{background:#223;padding:0 4px}}
</style></head><body>
<h1>MilkDrop triage: {len(rows)} presets{(' - ' + html.escape(args.engine)) if args.engine else ''}</h1>
<p>Same generated reference audio for every preset. Thumbnails at 1/8, 1/2 and the end of each clip (8 s, or longer for rechecked presets).
Hover a column for its meaning. Click buckets to filter.</p>
<table><tr><th>collection</th>{head}<th>total</th></tr>{table}</table>
<div><button data-b="all" class="on">all <b>{len(rows)}</b></button>{buttons}
<input id="q" placeholder="filter by name or folder" style="margin-left:8px;padding:4px;width:260px"></div>
<div id="grid">{''.join(cards)}</div>
<script>
let bucket='all';const q=document.getElementById('q');
function apply(){{const t=q.value.toLowerCase();for(const c of document.querySelectorAll('.card')){{
const ok=(bucket==='all'||c.dataset.b===bucket)&&(!t||c.textContent.toLowerCase().includes(t));c.style.display=ok?'':'none';}}}}
for(const b of document.querySelectorAll('button')) b.onclick=()=>{{document.querySelectorAll('button').forEach(x=>x.classList.remove('on'));
b.classList.add('on');bucket=b.dataset.b;apply();}};q.oninput=apply;
</script></body></html>"""
    (out / "index.html").write_text(page)
    print(f"[report] {len(rows)} presets -> {out / 'index.html'}  {dict(totals)}")


if __name__ == "__main__":
    main()
