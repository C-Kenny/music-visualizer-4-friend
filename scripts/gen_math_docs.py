#!/usr/bin/env python3
"""
gen_math_docs.py - builds the "how the scenes work" maths documentation.

Each page lives in documentation/math/NN_name.md and is written once, as
Markdown with LaTeX maths. This script turns every page into:

  docs-site/index.html            contents page
  docs-site/pages/<name>.html     one web page per scene (maths drawn by KaTeX)
  docs-site/pdf/<name>.pdf        one PDF per scene (needs pdflatex)
  docs-site/pdf/visualizer-math-book.pdf   every page in one book

Usage:
    scripts/gen_math_docs.py              build the site and all PDFs
    scripts/gen_math_docs.py --no-pdf     site only (no pdflatex needed)
    scripts/gen_math_docs.py --check      parse every page, build nothing

PAGE FORMAT
    ---
    title: Torus Knot
    scene: TorusKnotScene
    source: Music_Visualizer_CK/src/scenes/TorusKnotScene.pde
    summary: One line shown on the contents page.
    ---
    ## Section heading
    A paragraph with inline maths like $x_n$ and `code` and **bold**.

    $$
    \\dot{x} = \\sigma (y - x)
    $$

    - bullet list      1. numbered list      > a note
    | table | header |
    |-------|--------|
    | cell  | cell   |
    ```glsl
    code block
    ```

Rules enforced (the script stops with a message if broken):
  - plain ASCII only (no em dashes, no curly quotes); write maths in LaTeX
  - every page needs title, scene, source, summary
  - code lines up to MAX_CODE_LINE_CHARS wide (longer lines run off the PDF)
"""
import html
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
PAGES_DIR = REPO_ROOT / "documentation" / "math"
OUTPUT_DIR = REPO_ROOT / "docs-site"

SITE_TITLE = "How the Visualizer Works"
SITE_SUBTITLE = "The mathematics behind each scene, with the code it comes from"
BOOK_FILE_NAME = "visualizer-math-book"
REQUIRED_FIELDS = ("title", "scene", "source", "summary")
MAX_CODE_LINE_CHARS = 78
KATEX_VERSION = "0.16.11"
KATEX_BASE_URL = f"https://cdn.jsdelivr.net/npm/katex@{KATEX_VERSION}/dist"


# ── Reading pages ─────────────────────────────────────────────────────────────

class PageError(Exception):
    pass


class Page:
    def __init__(self, path, meta, body):
        self.path = path
        self.slug = path.stem                      # e.g. 20_torus_knot
        self.meta = meta
        self.body = body
        self.title = meta["title"]
        self.blocks = parse_blocks(body, path)


def read_page(path):
    text = path.read_text(encoding="utf-8")
    check_plain_ascii(text, path)
    lines = text.split("\n")
    if not lines or lines[0].strip() != "---":
        raise PageError(f"{path.name}: must start with a --- front matter block")
    try:
        end = lines.index("---", 1)
    except ValueError:
        raise PageError(f"{path.name}: front matter is missing its closing ---")
    meta = {}
    for line in lines[1:end]:
        if not line.strip():
            continue
        key, sep, value = line.partition(":")
        if not sep:
            raise PageError(f"{path.name}: bad front matter line: {line!r}")
        meta[key.strip()] = value.strip()
    for field in REQUIRED_FIELDS:
        if not meta.get(field):
            raise PageError(f"{path.name}: front matter is missing '{field}'")
    return Page(path, meta, "\n".join(lines[end + 1:]))


def check_plain_ascii(text, path):
    for number, line in enumerate(text.split("\n"), 1):
        for char in line:
            if ord(char) > 127:
                raise PageError(
                    f"{path.name}:{number}: non-ASCII character {char!r} "
                    f"(U+{ord(char):04X}). Use plain ASCII; put symbols in $...$ LaTeX."
                )


# ── Block parsing ─────────────────────────────────────────────────────────────

def parse_blocks(body, path):
    """Split the body into (kind, data) blocks: heading, para, list, quote,
    table, code, math."""
    lines = body.split("\n")
    blocks = []
    i = 0
    while i < len(lines):
        line = lines[i]
        stripped = line.strip()

        if not stripped:
            i += 1
        elif stripped.startswith("```"):
            language = stripped[3:].strip()
            code = []
            i += 1
            while i < len(lines) and not lines[i].strip().startswith("```"):
                code.append(lines[i])
                i += 1
            if i >= len(lines):
                raise PageError(f"{path.name}: code block never closed")
            i += 1
            for code_line in code:
                if len(code_line) > MAX_CODE_LINE_CHARS:
                    raise PageError(
                        f"{path.name}: code line is {len(code_line)} characters "
                        f"(max {MAX_CODE_LINE_CHARS}): {code_line[:40]}..."
                    )
            blocks.append(("code", (language, code)))
        elif stripped.startswith("$$"):
            math = []
            first = stripped[2:]
            if first.endswith("$$") and len(first) >= 2:
                math.append(first[:-2])
                i += 1
            else:
                if first:
                    math.append(first)
                i += 1
                while i < len(lines) and not lines[i].strip().endswith("$$"):
                    math.append(lines[i])
                    i += 1
                if i >= len(lines):
                    raise PageError(f"{path.name}: display maths block never closed with $$")
                last = lines[i].strip()[:-2]
                if last:
                    math.append(last)
                i += 1
            blocks.append(("math", "\n".join(math).strip()))
        elif stripped.startswith("#"):
            hashes = len(stripped) - len(stripped.lstrip("#"))
            blocks.append(("heading", (hashes, stripped[hashes:].strip())))
            i += 1
        elif stripped.startswith(">"):
            quote = []
            while i < len(lines) and lines[i].strip().startswith(">"):
                quote.append(lines[i].strip()[1:].strip())
                i += 1
            blocks.append(("quote", " ".join(quote)))
        elif stripped.startswith("|"):
            rows = []
            while i < len(lines) and lines[i].strip().startswith("|"):
                rows.append(lines[i].strip())
                i += 1
            blocks.append(("table", parse_table(rows, path)))
        elif re.match(r"^(- |\d+\. )", stripped):
            ordered = bool(re.match(r"^\d+\. ", stripped))
            items = []
            while i < len(lines) and re.match(r"^(- |\d+\. )", lines[i].strip()):
                items.append(re.sub(r"^(- |\d+\. )", "", lines[i].strip()))
                i += 1
            blocks.append(("list", (ordered, items)))
        else:
            para = []
            while (i < len(lines) and lines[i].strip()
                   and not lines[i].strip().startswith(("#", "```", "$$", ">", "|"))
                   and not re.match(r"^(- |\d+\. )", lines[i].strip())):
                para.append(lines[i].strip())
                i += 1
            blocks.append(("para", " ".join(para)))
    return blocks


def parse_table(rows, path):
    def cells(row):
        return [cell.strip() for cell in row.strip("|").split("|")]
    if len(rows) < 3 or not re.match(r"^\|[\s:|-]+\|$", rows[1]):
        raise PageError(f"{path.name}: a table needs a header row, a |---| row, then data")
    header = cells(rows[0])
    body = [cells(row) for row in rows[2:]]
    for row in body:
        if len(row) != len(header):
            raise PageError(f"{path.name}: table row has {len(row)} cells, header has {len(header)}")
    return header, body


# ── Inline text ───────────────────────────────────────────────────────────────

INLINE_TOKEN = re.compile(
    r"(?P<math>\$[^$\n]+\$)"
    r"|(?P<code>`[^`\n]+`)"
    r"|(?P<link>\[[^\]\n]+\]\([^)\n]+\))"
    r"|(?P<bold>\*\*[^*\n]+\*\*)"
    r"|(?P<italic>\*[^*\n]+\*)"
)


def render_inline(text, target):
    """Turn inline Markdown into HTML or LaTeX. 'target' is 'html' or 'tex'."""
    out = []
    position = 0
    for match in INLINE_TOKEN.finditer(text):
        out.append(escape_text(text[position:match.start()], target))
        kind = match.lastgroup
        token = match.group(0)
        if kind == "math":
            out.append(html.escape(token, quote=False) if target == "html" else token)
        elif kind == "code":
            inner = token[1:-1]
            out.append(f"<code>{html.escape(inner, quote=False)}</code>" if target == "html"
                       else r"\texttt{" + escape_tex(inner) + "}")
        elif kind == "link":
            label, url = re.match(r"\[([^\]]+)\]\(([^)]+)\)", token).groups()
            out.append(f'<a href="{html.escape(url)}">{html.escape(label, quote=False)}</a>' if target == "html"
                       else r"\href{" + url + "}{" + escape_tex(label) + "}")
        elif kind == "bold":
            inner = render_inline(token[2:-2], target)
            out.append(f"<strong>{inner}</strong>" if target == "html" else r"\textbf{" + inner + "}")
        elif kind == "italic":
            inner = render_inline(token[1:-1], target)
            out.append(f"<em>{inner}</em>" if target == "html" else r"\emph{" + inner + "}")
        position = match.end()
    out.append(escape_text(text[position:], target))
    return "".join(out)


def escape_text(text, target):
    return html.escape(text, quote=False) if target == "html" else escape_tex(text)


TEX_SPECIAL = {
    "\\": r"\textbackslash{}", "{": r"\{", "}": r"\}", "#": r"\#", "$": r"\$",
    "%": r"\%", "&": r"\&", "_": r"\_", "^": r"\^{}", "~": r"\~{}",
}


def escape_tex(text):
    return "".join(TEX_SPECIAL.get(char, char) for char in text)


# ── HTML output ───────────────────────────────────────────────────────────────

SITE_CSS = """
:root { color-scheme: light dark; --ink:#1d2433; --paper:#fbfbf8; --muted:#5b6475;
  --accent:#0b6e4f; --rule:#d9dccf; --code:#f0f1ea; --note:#eef5f1; }
@media (prefers-color-scheme: dark) {
  :root { --ink:#e6e9f0; --paper:#10141c; --muted:#9aa3b5; --accent:#46d39a;
    --rule:#2a3140; --code:#192030; --note:#14231d; } }
* { box-sizing: border-box; }
body { margin:0; background:var(--paper); color:var(--ink);
  font: 17px/1.65 Georgia, "Times New Roman", serif; }
main { max-width: 46rem; margin: 0 auto; padding: 2rem 1.25rem 5rem; }
header.site { border-bottom: 1px solid var(--rule); padding: .9rem 1.25rem; }
header.site a { color: var(--accent); text-decoration: none;
  font: 600 .95rem system-ui, sans-serif; letter-spacing: .02em; }
h1 { font-size: 2.1rem; line-height: 1.2; margin: .2rem 0 .4rem; }
h2 { font-size: 1.35rem; margin: 2.4rem 0 .6rem; border-bottom: 1px solid var(--rule); padding-bottom:.25rem; }
h3 { font-size: 1.1rem; margin: 1.6rem 0 .4rem; }
.meta { color: var(--muted); font: .9rem system-ui, sans-serif; margin-bottom: 1.5rem; }
.meta code { font-size: .85em; }
code { background: var(--code); padding: .08em .3em; border-radius: 4px;
  font: .88em ui-monospace, Menlo, Consolas, monospace; }
pre { background: var(--code); padding: .9rem 1rem; overflow-x: auto; border-radius: 6px;
  font-size: .85rem; line-height: 1.5; }
pre code { background: none; padding: 0; }
blockquote { background: var(--note); border-left: 4px solid var(--accent);
  margin: 1.2rem 0; padding: .6rem 1rem; border-radius: 0 6px 6px 0; }
table { border-collapse: collapse; margin: 1.2rem 0; font: .92rem system-ui, sans-serif; width:100%; }
th, td { border: 1px solid var(--rule); padding: .4rem .6rem; text-align: left; vertical-align: top; }
th { background: var(--code); }
.katex-display { overflow-x: auto; overflow-y: hidden; padding: .2rem 0; }
nav.pager { display:flex; justify-content:space-between; gap:1rem; margin-top:3rem;
  font: .95rem system-ui, sans-serif; }
nav.pager a, .pdf a { color: var(--accent); }
.pdf { margin: 0 0 1.4rem; font: .92rem system-ui, sans-serif; }
ol.contents { padding-left: 0; list-style: none; }
ol.contents li { margin: 0 0 1.1rem; }
ol.contents a { font: 600 1.15rem Georgia, serif; color: var(--accent); text-decoration: none; }
ol.contents p { margin: .1rem 0 0; color: var(--muted); font-size: .95rem; }
"""


def katex_head():
    return f"""
<link rel="stylesheet" href="{KATEX_BASE_URL}/katex.min.css">
<script defer src="{KATEX_BASE_URL}/katex.min.js"></script>
<script defer src="{KATEX_BASE_URL}/contrib/auto-render.min.js"
  onload="renderMathInElement(document.body, {{delimiters: [
    {{left: '$$', right: '$$', display: true}},
    {{left: '$', right: '$', display: false}}]}});"></script>"""


def html_blocks(blocks):
    out = []
    for kind, data in blocks:
        if kind == "heading":
            level, text = data
            tag = f"h{min(level, 3)}"
            out.append(f"<{tag}>{render_inline(text, 'html')}</{tag}>")
        elif kind == "para":
            out.append(f"<p>{render_inline(data, 'html')}</p>")
        elif kind == "math":
            out.append(f"<div class=\"display-math\">$$\n{html.escape(data, quote=False)}\n$$</div>")
        elif kind == "list":
            ordered, items = data
            tag = "ol" if ordered else "ul"
            lis = "".join(f"<li>{render_inline(item, 'html')}</li>" for item in items)
            out.append(f"<{tag}>{lis}</{tag}>")
        elif kind == "quote":
            out.append(f"<blockquote>{render_inline(data, 'html')}</blockquote>")
        elif kind == "code":
            language, code = data
            out.append(f"<pre><code class=\"language-{html.escape(language)}\">"
                       f"{html.escape(chr(10).join(code), quote=False)}</code></pre>")
        elif kind == "table":
            header, rows = data
            head = "".join(f"<th>{render_inline(cell, 'html')}</th>" for cell in header)
            body = "".join("<tr>" + "".join(f"<td>{render_inline(cell, 'html')}</td>" for cell in row) + "</tr>"
                           for row in rows)
            out.append(f"<table><thead><tr>{head}</tr></thead><tbody>{body}</tbody></table>")
    return "\n".join(out)


def html_page(page, previous_page, next_page, has_pdf):
    sources = "; ".join(f"<code>{html.escape(s.strip())}</code>" for s in page.meta["source"].split(";"))
    pdf_link = (f'<p class="pdf">Download as PDF: <a href="../pdf/{page.slug}.pdf">this page</a>'
                f' | <a href="../pdf/{BOOK_FILE_NAME}.pdf">the whole book</a></p>') if has_pdf else ""
    previous_link = (f'<a href="{previous_page.slug}.html">&larr; {html.escape(previous_page.title)}</a>'
                     if previous_page else "<span></span>")
    next_link = (f'<a href="{next_page.slug}.html">{html.escape(next_page.title)} &rarr;</a>'
                 if next_page else "<span></span>")
    return f"""<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{html.escape(page.title)} - {SITE_TITLE}</title>
<style>{SITE_CSS}</style>{katex_head()}
</head><body>
<header class="site"><a href="../index.html">{SITE_TITLE}</a></header>
<main>
<h1>{html.escape(page.title)}</h1>
<div class="meta">Scene class <code>{html.escape(page.meta['scene'])}</code> &middot; source {sources}</div>
{pdf_link}
{html_blocks(page.blocks)}
<nav class="pager">{previous_link}{next_link}</nav>
</main></body></html>
"""


def html_index(pages, has_pdf):
    items = "\n".join(
        f'<li><a href="pages/{p.slug}.html">{html.escape(p.title)}</a>'
        f'<p>{html.escape(p.meta["summary"])}</p></li>' for p in pages)
    book = (f'<p class="pdf">All pages as one PDF: <a href="pdf/{BOOK_FILE_NAME}.pdf">'
            f'{BOOK_FILE_NAME}.pdf</a></p>') if has_pdf else ""
    return f"""<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{SITE_TITLE}</title><style>{SITE_CSS}</style></head><body>
<header class="site"><a href="index.html">{SITE_TITLE}</a></header>
<main>
<h1>{SITE_TITLE}</h1>
<p class="meta">{SITE_SUBTITLE}</p>
{book}
<ol class="contents">
{items}
</ol>
</main></body></html>
"""


# ── LaTeX output ──────────────────────────────────────────────────────────────

def tex_blocks(blocks, section_offset=0):
    """section_offset 0: '##' is \\section. In the book (offset 0 too) pages are
    \\chapter, so '##' stays \\section."""
    out = []
    for kind, data in blocks:
        if kind == "heading":
            level, text = data
            command = {1: "section", 2: "section", 3: "subsection"}.get(level, "subsubsection")
            out.append("\\" + command + "{" + render_inline(text, "tex") + "}")
        elif kind == "para":
            out.append(render_inline(data, "tex") + "\n")
        elif kind == "math":
            out.append("\\[\n" + data + "\n\\]")
        elif kind == "list":
            ordered, items = data
            env = "enumerate" if ordered else "itemize"
            body = "\n".join("\\item " + render_inline(item, "tex") for item in items)
            out.append(f"\\begin{{{env}}}\n{body}\n\\end{{{env}}}")
        elif kind == "quote":
            out.append("\\begin{quote}\n" + render_inline(data, "tex") + "\n\\end{quote}")
        elif kind == "code":
            _, code = data
            out.append("\\begin{small}\n\\begin{verbatim}\n" + "\n".join(code) + "\n\\end{verbatim}\n\\end{small}")
        elif kind == "table":
            header, rows = data
            width = round(0.94 / len(header) - 0.02, 3)
            spec = "|" + "|".join(
                f">{{\\raggedright\\arraybackslash}}p{{{width}\\linewidth}}" for _ in header) + "|"
            lines = [f"\\begin{{tabular}}{{{spec}}}", "\\hline",
                     " & ".join("\\textbf{" + render_inline(c, "tex") + "}" for c in header) + " \\\\ \\hline"]
            for row in rows:
                lines.append(" & ".join(render_inline(c, "tex") for c in row) + " \\\\ \\hline")
            lines.append("\\end{tabular}\n")
            out.append("\\begin{center}\n" + "\n".join(lines) + "\\end{center}")
    return "\n\n".join(out)


TEX_PREAMBLE = r"""\usepackage[utf8]{inputenc}
\usepackage[T1]{fontenc}
\usepackage{amsmath,amssymb}
\usepackage{array}
\usepackage[a4paper,margin=2.5cm]{geometry}
\usepackage{fancyhdr}
\usepackage[hidelinks]{hyperref}
\pagestyle{fancy}
\fancyhf{}
\renewcommand{\headrulewidth}{0.3pt}
\fancyfoot[C]{\thepage}
\setlength{\parindent}{0pt}
\setlength{\parskip}{0.7em}
\emergencystretch=2em
"""


def tex_single(page):
    sources = escape_tex(page.meta["source"]).replace(";", r"\\")
    return (r"\documentclass[11pt]{article}" + "\n" + TEX_PREAMBLE +
            r"\fancyhead[L]{" + escape_tex(SITE_TITLE) + "}\n"
            r"\fancyhead[R]{" + escape_tex(page.title) + "}\n"
            r"\begin{document}" + "\n"
            r"\begin{center}{\LARGE\bfseries " + escape_tex(page.title) + r"}\\[0.4em]" + "\n"
            r"{\small Scene class \texttt{" + escape_tex(page.meta["scene"]) + r"}}\\" + "\n"
            r"{\small Source: \texttt{" + sources + "}}\\end{center}\n\n" +
            tex_blocks(page.blocks) + "\n\\end{document}\n")


def tex_book(pages):
    chapters = []
    for page in pages:
        chapters.append(
            "\\chapter{" + escape_tex(page.title) + "}\n"
            "{\\small Scene class \\texttt{" + escape_tex(page.meta["scene"]) + "}}\\\\\n"
            "{\\small Source: \\texttt{" + escape_tex(page.meta["source"]).replace(";", r"\\") + "}}\n\n" +
            tex_blocks(page.blocks))
    return (r"\documentclass[11pt]{report}" + "\n" + TEX_PREAMBLE +
            r"\fancyhead[L]{" + escape_tex(SITE_TITLE) + "}\n"
            r"\begin{document}" + "\n"
            r"\begin{titlepage}\centering\vspace*{5cm}" + "\n"
            r"{\Huge\bfseries " + escape_tex(SITE_TITLE) + r"}\\[1em]" + "\n"
            r"{\large " + escape_tex(SITE_SUBTITLE) + "}\\end{titlepage}\n"
            "\\tableofcontents\n\n" + "\n\n".join(chapters) + "\n\\end{document}\n")


def build_pdf(tex_source, pdf_path, passes):
    """Compile in a scratch folder so aux files never reach the repo."""
    with tempfile.TemporaryDirectory() as scratch:
        tex_file = Path(scratch) / "doc.tex"
        tex_file.write_text(tex_source, encoding="utf-8")
        for _ in range(passes):
            result = subprocess.run(
                ["pdflatex", "-interaction=nonstopmode", "-halt-on-error", "doc.tex"],
                cwd=scratch, capture_output=True, text=True)
            if result.returncode != 0:
                tail = "\n".join(result.stdout.splitlines()[-25:])
                raise PageError(f"pdflatex failed for {pdf_path.name}:\n{tail}")
        pdf_path.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy(Path(scratch) / "doc.pdf", pdf_path)


# ── Main ──────────────────────────────────────────────────────────────────────

def main(argv):
    check_only = "--check" in argv
    want_pdf = "--no-pdf" not in argv and not check_only
    if want_pdf and not shutil.which("pdflatex"):
        print("pdflatex not found - building the site only (use --no-pdf to silence)")
        want_pdf = False

    page_files = sorted(PAGES_DIR.glob("[0-9][0-9]_*.md"))
    if not page_files:
        print(f"No pages found in {PAGES_DIR}")
        return 1
    try:
        pages = [read_page(path) for path in page_files]
    except PageError as problem:
        print(f"ERROR: {problem}")
        return 1
    if check_only:
        print(f"OK: {len(pages)} pages parsed")
        return 0

    if OUTPUT_DIR.exists():
        shutil.rmtree(OUTPUT_DIR)
    (OUTPUT_DIR / "pages").mkdir(parents=True)
    try:
        if want_pdf:
            for page in pages:
                build_pdf(tex_single(page), OUTPUT_DIR / "pdf" / f"{page.slug}.pdf", passes=1)
            build_pdf(tex_book(pages), OUTPUT_DIR / "pdf" / f"{BOOK_FILE_NAME}.pdf", passes=2)
    except PageError as problem:
        print(f"ERROR: {problem}")
        return 1

    for index, page in enumerate(pages):
        previous_page = pages[index - 1] if index > 0 else None
        next_page = pages[index + 1] if index + 1 < len(pages) else None
        (OUTPUT_DIR / "pages" / f"{page.slug}.html").write_text(
            html_page(page, previous_page, next_page, want_pdf), encoding="utf-8")
    (OUTPUT_DIR / "index.html").write_text(html_index(pages, want_pdf), encoding="utf-8")

    print(f"Built {len(pages)} pages into {OUTPUT_DIR.relative_to(REPO_ROOT)}/"
          + (" (with PDFs)" if want_pdf else " (no PDFs)"))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
