#!/usr/bin/env python3
"""
render_diagrams.py - turns the architecture diagrams into PNG pictures.

The diagrams in documentation/architecture/ are Mermaid text inside Markdown.
GitHub and VS Code draw them, but many browsers, text editors and file
viewers only show the raw text. This script renders every diagram to a PNG
and writes a plain HTML gallery that opens in any browser, no JavaScript:

  documentation/architecture/images/<page>--<heading>.png   one per diagram
  documentation/architecture/images/index.html              gallery
  documentation/architecture/images/diagrams.json           fingerprints

Draw.io files (documentation/architecture/*.drawio) are rendered too, when
the draw.io desktop app's command line (`drawio`) is installed.

Only diagrams whose text changed are re-rendered: diagrams.json keeps a
fingerprint (sha256) of each diagram's source. The same fingerprints let
--check spot stale pictures in a second, without a browser, so the release
checks can run it anywhere (pre-push hook on tags, release.yml).

Usage:
    python3 scripts/render_diagrams.py            render what changed
    python3 scripts/render_diagrams.py --force    render everything again
    python3 scripts/render_diagrams.py --check    exit 1 if any picture is
                                                  missing, stale or orphaned

Rendering needs Node.js (npx) and a Chrome or Chromium. The Mermaid command
line tool is fetched by npx on first use (pinned version below) and cached
in ~/.npm. To use another copy, set MERMAID_CLI=/path/to/mmdc.
"""

import concurrent.futures
import hashlib
import html
import json
import os
import pathlib
import re
import shutil
import subprocess
import sys
import tempfile

REPO_ROOT = pathlib.Path(__file__).resolve().parent.parent
DOCS_FOLDER = REPO_ROOT / "documentation" / "architecture"
IMAGES_FOLDER = DOCS_FOLDER / "images"
FINGERPRINT_FILE = IMAGES_FOLDER / "diagrams.json"
GALLERY_FILE = IMAGES_FOLDER / "index.html"

MERMAID_CLI_VERSION = "11.17.1"   # pinned so everyone renders the same way
PICTURE_SCALE = 2                 # 2x pixels: sharp on high-DPI screens
BACKGROUND = "white"
PARALLEL_RENDERS = 4              # each render starts its own headless browser
# Natural size per diagram. Without this Mermaid stretches every diagram to
# the page width, so a three-box diagram comes out as big as the largest one.
MERMAID_SETTINGS = {kind: {"useMaxWidth": False} for kind in (
    "flowchart", "sequence", "state", "class", "er", "gantt", "pie", "journey")}

MERMAID_BLOCK = re.compile(r"^```mermaid\n(.*?)^```", re.MULTILINE | re.DOTALL)
HEADING = re.compile(r"^#{1,6}\s+(.+)$", re.MULTILINE)
CHROME_CANDIDATES = (
    "google-chrome", "google-chrome-stable", "chromium", "chromium-browser",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
)


class Diagram:
    """One diagram: where it lives, what it is called, its source text."""

    def __init__(self, name, page, heading, kind, source):
        self.name = name          # file name without extension
        self.page = page          # pathlib.Path of the .md or .drawio file
        self.heading = heading    # nearest heading above it, for the gallery
        self.kind = kind          # "mermaid" or "drawio"
        self.source = source      # text (mermaid) or bytes (drawio)

    @property
    def picture(self):
        return IMAGES_FOLDER / (self.name + ".png")

    @property
    def fingerprint(self):
        data = self.source if isinstance(self.source, bytes) else self.source.encode()
        return hashlib.sha256(data).hexdigest()


def slug(text):
    words = re.sub(r"[`*_]", "", text).lower()
    return re.sub(r"[^a-z0-9]+", "-", words).strip("-")[:48] or "diagram"


def find_diagrams():
    diagrams, used_names = [], set()

    def unique(name):
        candidate, count = name, 1
        while candidate in used_names:
            count += 1
            candidate = f"{name}-{count}"
        used_names.add(candidate)
        return candidate

    for page in sorted(DOCS_FOLDER.glob("*.md")):
        text = page.read_text()
        headings = [(m.start(), m.group(1).strip()) for m in HEADING.finditer(text)]
        for block in MERMAID_BLOCK.finditer(text):
            above = [title for start, title in headings if start < block.start()]
            heading = above[-1] if above else page.stem
            name = unique(f"{page.stem}--{slug(heading)}")
            diagrams.append(Diagram(name, page, heading, "mermaid", block.group(1)))

    for drawing in sorted(DOCS_FOLDER.glob("*.drawio")):
        name = unique(drawing.stem)
        diagrams.append(Diagram(name, drawing, drawing.stem, "drawio", drawing.read_bytes()))
    return diagrams


def load_fingerprints():
    if not FINGERPRINT_FILE.exists():
        return {}
    return json.loads(FINGERPRINT_FILE.read_text()).get("diagrams", {})


# ── checking ──────────────────────────────────────────────────────────────────

def stale_report(diagrams):
    """List of problems: pictures missing, out of date, or left over."""
    saved = load_fingerprints()
    problems = []
    for d in diagrams:
        if not d.picture.exists():
            problems.append(f"missing picture: {d.picture.relative_to(REPO_ROOT)}")
        elif saved.get(d.name, {}).get("sha256") != d.fingerprint:
            problems.append(f"out of date: {d.picture.relative_to(REPO_ROOT)} "
                            f"({d.page.name}, \"{d.heading}\")")
    current = {d.name for d in diagrams}
    for picture in sorted(IMAGES_FOLDER.glob("*.png")):
        if picture.stem not in current:
            problems.append(f"left over (its diagram is gone): {picture.relative_to(REPO_ROOT)}")
    if diagrams and not GALLERY_FILE.exists():
        problems.append(f"missing gallery: {GALLERY_FILE.relative_to(REPO_ROOT)}")
    return problems


# ── rendering ─────────────────────────────────────────────────────────────────

def find_chrome():
    for candidate in CHROME_CANDIDATES:
        found = shutil.which(candidate) or (candidate if os.path.isfile(candidate) else None)
        if found:
            return found
    return None


def mermaid_command(work_folder):
    """(mmdc program, its render options, environment); exits with a clear
    message when there is no way to run mmdc."""
    environment = dict(os.environ)
    chrome = find_chrome()
    puppeteer_config = work_folder / "puppeteer.json"
    settings = {"args": ["--no-sandbox"]}   # --no-sandbox: needed in containers/CI
    if chrome:
        settings["executablePath"] = chrome
        environment["PUPPETEER_SKIP_DOWNLOAD"] = "1"   # use the installed browser
    puppeteer_config.write_text(json.dumps(settings))

    if os.environ.get("MERMAID_CLI"):
        program = [os.environ["MERMAID_CLI"]]
    elif shutil.which("mmdc"):
        program = ["mmdc"]
    elif shutil.which("npx"):
        program = ["npx", "--yes", "-p", f"@mermaid-js/mermaid-cli@{MERMAID_CLI_VERSION}", "mmdc"]
    else:
        sys.exit("render_diagrams: needs Node.js (npx) or MERMAID_CLI=/path/to/mmdc")
    mermaid_config = work_folder / "mermaid.json"
    mermaid_config.write_text(json.dumps(MERMAID_SETTINGS))
    options = ["--puppeteerConfigFile", str(puppeteer_config), "--configFile", str(mermaid_config),
               "--scale", str(PICTURE_SCALE), "--backgroundColor", BACKGROUND, "--quiet"]
    return program, options, environment


def render_mermaid(diagram, command, environment, work_folder):
    source_file = work_folder / (diagram.name + ".mmd")
    source_file.write_text(diagram.source)
    result = subprocess.run(command + ["-i", str(source_file), "-o", str(diagram.picture)],
                            env=environment, capture_output=True, text=True)
    if result.returncode != 0:
        return f"{diagram.name}: {(result.stderr or result.stdout).strip()[:600]}"
    return None


def render_drawio(diagram):
    drawio = shutil.which("drawio") or shutil.which("draw.io")
    if not drawio:
        return f"{diagram.name}: needs the draw.io desktop app (`drawio` command) to render"
    result = subprocess.run([drawio, "--export", "--format", "png", "--scale", str(PICTURE_SCALE),
                             "--output", str(diagram.picture), str(diagram.page)],
                            capture_output=True, text=True)
    if result.returncode != 0:
        return f"{diagram.name}: {(result.stderr or result.stdout).strip()[:600]}"
    return None


def render(diagrams, force):
    IMAGES_FOLDER.mkdir(parents=True, exist_ok=True)
    saved = load_fingerprints()
    to_render = [d for d in diagrams if force or not d.picture.exists()
                 or saved.get(d.name, {}).get("sha256") != d.fingerprint]

    failures = []
    if to_render:
        print(f"rendering {len(to_render)} of {len(diagrams)} diagrams...")
        with tempfile.TemporaryDirectory() as temporary:
            work_folder = pathlib.Path(temporary)
            mermaid = [d for d in to_render if d.kind == "mermaid"]
            if mermaid:
                program, options, environment = mermaid_command(work_folder)
                # Fetch the pinned CLI once, before rendering in parallel, so
                # parallel npx calls do not all download it at the same time.
                subprocess.run(program + ["--version"], env=environment, capture_output=True)
                command = program + options
                with concurrent.futures.ThreadPoolExecutor(PARALLEL_RENDERS) as pool:
                    results = pool.map(lambda d: render_mermaid(d, command, environment, work_folder),
                                       mermaid)
                    failures += [r for r in results if r]
            failures += [r for r in (render_drawio(d) for d in to_render if d.kind == "drawio") if r]
    else:
        print(f"all {len(diagrams)} pictures are up to date")

    failed_names = {f.split(":")[0] for f in failures}
    for d in diagrams:
        if d.name not in failed_names and d.picture.exists():
            saved[d.name] = {"page": d.page.name, "heading": d.heading, "sha256": d.fingerprint}
    current = {d.name for d in diagrams}
    for picture in IMAGES_FOLDER.glob("*.png"):
        if picture.stem not in current:
            picture.unlink()
            print(f"removed left-over picture {picture.name}")
    saved = {name: entry for name, entry in sorted(saved.items()) if name in current}
    FINGERPRINT_FILE.write_text(json.dumps(
        {"mermaid_cli": MERMAID_CLI_VERSION, "diagrams": saved}, indent=2) + "\n")
    write_gallery(diagrams)
    return failures


def write_gallery(diagrams):
    """A plain HTML page that shows every picture, grouped by page."""
    sections, current_page = [], None
    for d in diagrams:
        if d.page != current_page:
            if current_page is not None:
                sections.append("</section>")
            current_page = d.page
            title = page_title(d.page)
            link = f"../{html.escape(d.page.name)}"
            sections.append(f'<section><h2>{html.escape(title)} '
                            f'<a class="src" href="{link}">{html.escape(d.page.name)}</a></h2>')
        sections.append(f'<figure><figcaption>{html.escape(d.heading)}</figcaption>'
                        f'<a href="{html.escape(d.picture.name)}"><img src="{html.escape(d.picture.name)}" '
                        f'{width_attribute(d.picture)}alt="{html.escape(d.heading)}" loading="lazy"></a></figure>')
    if current_page is not None:
        sections.append("</section>")
    GALLERY_FILE.write_text(GALLERY_TEMPLATE.replace("{sections}", "\n".join(sections)))


def width_attribute(picture):
    width = display_width(picture)
    return f'width="{width}" ' if width else ""


def display_width(picture):
    """Picture width in CSS pixels: PNG width (bytes 16-19) / PICTURE_SCALE,
    so a 2x render shows at its natural size, just sharper."""
    try:
        with open(picture, "rb") as f:
            header = f.read(24)
        return int.from_bytes(header[16:20], "big") // PICTURE_SCALE
    except OSError:
        return None


def page_title(page):
    if page.suffix != ".md":
        return page.stem
    match = re.search(r"^title:\s*(.+)$", page.read_text(), re.MULTILINE)
    return match.group(1).strip() if match else page.stem


GALLERY_TEMPLATE = """<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Architecture diagrams</title>
<style>
  body { margin: 0; background: #f4f5f0; color: #1d2433;
         font: 16px/1.5 system-ui, sans-serif; }
  main { max-width: 72rem; margin: 0 auto; padding: 1.5rem 1rem 4rem; }
  h1 { margin: 0 0 .3rem; }
  p.note { color: #5b6475; margin: 0 0 2rem; }
  h2 { border-bottom: 1px solid #d9dccf; padding-bottom: .3rem; margin-top: 2.5rem; }
  a.src { font-size: .8rem; font-weight: normal; color: #0b6e4f; margin-left: .6rem; }
  figure { margin: 1.2rem 0 2rem; }
  figcaption { font-weight: 600; margin-bottom: .4rem; }
  img { max-width: 100%; height: auto; background: white;
        border: 1px solid #d9dccf; border-radius: 6px; }
</style></head><body><main>
<h1>Architecture diagrams</h1>
<p class="note">Pictures rendered from the Mermaid in documentation/architecture/
by scripts/render_diagrams.py. Edit the .md page, not these files.
Click a picture for full size.</p>
{sections}
</main></body></html>
"""


def main():
    arguments = set(sys.argv[1:])
    unknown = arguments - {"--check", "--force"}
    if unknown:
        sys.exit(f"unknown option(s): {' '.join(sorted(unknown))}\n{__doc__}")
    diagrams = find_diagrams()

    if "--check" in arguments:
        problems = stale_report(diagrams)
        for problem in problems:
            print(problem)
        if problems:
            print("\nDiagram pictures are stale: run python3 scripts/render_diagrams.py")
            return 1
        print(f"OK: {len(diagrams)} diagram pictures match their source")
        return 0

    failures = render(diagrams, force="--force" in arguments)
    for failure in failures:
        print(f"FAILED {failure}")
    if failures:
        return 1
    print(f"done: {IMAGES_FOLDER.relative_to(REPO_ROOT)}/index.html")
    return 0


if __name__ == "__main__":
    sys.exit(main())
