#!/usr/bin/env -S sh -c 'exec "$(dirname "$0")/../python" "$0" "$@"'
"""screenshot-guard.py - clean and check pictures before anyone shares them.

    screenshot-guard.py clean  <raw.png> <out.png>   copy keeping only the picture itself
    screenshot-guard.py check  <png>...              fail unless each one is safe to share
    screenshot-guard.py selftest                     prove check catches planted leaks

clean keeps only the PNG chunks that make up the picture (IHDR, PLTE, tRNS,
IDAT, IEND). Text (tEXt, iTXt, zTXt), time (tIME), Exif (eXIf) and anything
else a writer may add are dropped, so no name, path or date travels along.

check fails a picture when:
  - its file name is not "<SceneClass>-<seconds>s.png" or "<SceneClass>-sheet.png"
  - it holds any chunk beyond the picture chunks above
  - OCR (tesseract, when installed) reads a forbidden word in it: an
    absolute path (/home/..., /media/...), an audio file name, the bundled silent song's name (a sign a
    song name display got through), or any word in SCREENSHOT_FORBIDDEN
    (comma separated; scripts/docker.sh passes the user and host names)
  - tesseract is missing or failed and SCREENSHOT_REQUIRE_OCR=1 (screenshot.sh
    sets it: no OCR means no checked picture may leave)
It prints "scene text: yes" when OCR reads ordinary words, so a picture with a
scene's own labels is marked, and "scene text: no" when it reads none.

Exit status: 0 all safe, 3 a picture failed, 64 usage.
"""
import os
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import zlib
from pathlib import Path

PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"
PICTURE_CHUNKS = {b"IHDR", b"PLTE", b"tRNS", b"IDAT", b"IEND"}
ALLOWED_NAME = re.compile(r"^[A-Za-z][A-Za-z0-9]*-(?:[0-9]+(?:\.[0-9]+)?s|sheet)\.png$")

# OCR: a word counts as readable scene text when tesseract is this sure of it
# and it has at least this many letters. Below that it is mostly noise read
# into shapes and colours.
OCR_CONFIDENT_PERCENT = 80
OCR_MIN_WORD_LETTERS = 3
# Forbidden in any picture, whatever OCR's confidence (case ignored).
ALWAYS_FORBIDDEN = [
    # Any absolute path (/home/..., /Users/..., /media/...). Loose on purpose:
    # OCR misreads letters ("/nome/"), so the folder name itself is not matched.
    r"(?:^|\s)/[a-z]{2,}/",
    r"\.(?:mp3|flac|wav|ogg|m4a|opus|aac|wma)\b",
    r"smoke[- ]?test",   # the bundled silent song: its name on screen = a song name leak
]
MIN_FORBIDDEN_WORD_LENGTH = 3
# Text is often light on a light scene or dark on a dark one, where plain OCR
# misses it. OCR also reads versions that keep only very bright or only very
# dark pixels (as black on white), and an inverted one.
BRIGHT_TEXT_LEVEL = 215   # 0..255 brightness at or above which a pixel may be light text
DARK_TEXT_LEVEL = 40      # at or below which a pixel may be dark text
OCR_UPSCALE = 2           # tesseract reads small HUD fonts better when bigger   # shorter user/host names would match OCR noise everywhere

EXIT_FAILED = 3
EXIT_USAGE = 64


def read_chunks(path):
    data = Path(path).read_bytes()
    if not data.startswith(PNG_SIGNATURE):
        raise ValueError("not a PNG")
    chunks, offset = [], len(PNG_SIGNATURE)
    while offset < len(data):
        length, kind = struct.unpack(">I4s", data[offset:offset + 8])
        body = data[offset + 8:offset + 8 + length]
        chunks.append((kind, body))
        offset += 12 + length
        if kind == b"IEND":
            break
    return chunks


def write_chunks(path, chunks):
    with open(path, "wb") as out:
        out.write(PNG_SIGNATURE)
        for kind, body in chunks:
            out.write(struct.pack(">I", len(body)) + kind + body)
            out.write(struct.pack(">I", zlib.crc32(kind + body) & 0xFFFFFFFF))


def clean(raw_path, out_path):
    kept = [(kind, body) for kind, body in read_chunks(raw_path) if kind in PICTURE_CHUNKS]
    write_chunks(out_path, kept)


def forbidden_patterns():
    """[(label, regex)]. A label never contains the forbidden word itself, so
    the report can be posted anywhere."""
    patterns = [(p, re.compile(p, re.IGNORECASE)) for p in ALWAYS_FORBIDDEN]
    for word in os.environ.get("SCREENSHOT_FORBIDDEN", "").split(","):
        word = word.strip()
        if len(word) >= MIN_FORBIDDEN_WORD_LENGTH:
            patterns.append(("a word from SCREENSHOT_FORBIDDEN",
                             re.compile(r"\b" + re.escape(word) + r"\b", re.IGNORECASE)))
    return patterns


def ocr_versions(path, folder):
    """The picture as OCR should read it: as it is, plus bright-only, dark-only
    and inverted versions, all enlarged."""
    from PIL import Image, ImageOps
    grey = Image.open(path).convert("L")
    grey = grey.resize((grey.width * OCR_UPSCALE, grey.height * OCR_UPSCALE))
    versions = {
        "plain": grey,
        "bright": grey.point(lambda level: 0 if level >= BRIGHT_TEXT_LEVEL else 255),
        "dark": grey.point(lambda level: 0 if level <= DARK_TEXT_LEVEL else 255),
        "inverted": ImageOps.invert(grey),
    }
    paths = []
    for name, picture in versions.items():
        version_path = Path(folder) / f"{name}.png"
        picture.save(version_path)
        paths.append(version_path)
    return paths


def ocr_words(path):
    """[(word, confidence)] read by tesseract, or None when it is not installed.

    A failed tesseract call raises: returning no words instead would make a
    picture look clean when nothing was read at all.
    """
    if shutil.which("tesseract") is None:
        return None
    words = []
    with tempfile.TemporaryDirectory() as folder:
        for version in ocr_versions(path, folder):
            result = subprocess.run(["tesseract", str(version), "stdout", "tsv"],
                                    capture_output=True, text=True, check=False)
            if result.returncode != 0:
                raise RuntimeError("tesseract failed on a picture version")
            for line in result.stdout.splitlines()[1:]:
                columns = line.split("\t")
                if len(columns) >= 12 and columns[11].strip():
                    try:
                        words.append((columns[11].strip(), float(columns[10])))
                    except ValueError:
                        pass
    return words


def check(path, patterns):
    """List of reasons the picture is unsafe (empty = safe), and the text note."""
    reasons = []
    name = Path(path).name
    if not ALLOWED_NAME.match(name):
        reasons.append("file name is not <SceneClass>-<seconds>s.png")
    try:
        extra = sorted({kind.decode("latin-1") for kind, _ in read_chunks(path)} - {k.decode() for k in PICTURE_CHUNKS})
    except (ValueError, struct.error):
        return ["not a readable PNG"], "scene text: unknown"
    if extra:
        reasons.append("holds metadata chunks: " + ", ".join(extra))
    try:
        words = ocr_words(path)
    except (OSError, RuntimeError, ValueError):
        return reasons + ["OCR did not finish"], "scene text: unknown"
    if words is None:
        if os.environ.get("SCREENSHOT_REQUIRE_OCR") == "1":
            return reasons + ["OCR is not available"], "scene text: unknown"
        return reasons, "scene text: not checked (no tesseract)"
    all_text = " ".join(word for word, _ in words)
    for label, pattern in patterns:
        if pattern.search(all_text):
            # Say which rule fired, never the matched text itself.
            reasons.append("OCR read a forbidden word (rule: " + label + ")")
    readable = [w for w, confidence in words
                if confidence >= OCR_CONFIDENT_PERCENT and sum(c.isalpha() for c in w) >= OCR_MIN_WORD_LETTERS]
    return reasons, "scene text: " + ("yes" if readable else "no")


def check_all(paths):
    patterns = forbidden_patterns()
    failed = False
    for path in paths:
        reasons, text_note = check(path, patterns)
        if reasons:
            failed = True
            print(f"[guard] FAIL {path}: " + "; ".join(reasons))
        else:
            print(f"[guard] ok   {path} ({text_note})")
    return EXIT_FAILED if failed else 0


def selftest():
    """Plant each kind of leak and make sure check catches it."""
    from PIL import Image, ImageDraw, ImageFont
    from PIL.PngImagePlugin import PngInfo
    failures = []
    with tempfile.TemporaryDirectory() as folder:
        folder = Path(folder)
        plain = folder / "raw.png"
        Image.new("RGB", (640, 200), (10, 10, 40)).save(plain)

        with_text_chunk = folder / "chunk.png"
        info = PngInfo()
        info.add_text("Comment", "planted")
        Image.open(plain).save(with_text_chunk, pnginfo=info)
        renamed = folder / "PlantedScene-4.25s.png"
        shutil.copy(with_text_chunk, renamed)
        if not any("metadata" in r for r in check(renamed, forbidden_patterns())[0]):
            failures.append("a tEXt chunk was not caught")
        cleaned = folder / "CleanScene-4.25s.png"
        clean(with_text_chunk, cleaned)
        if any("metadata" in r for r in check(cleaned, forbidden_patterns())[0]):
            failures.append("clean did not remove the tEXt chunk")

        bad_name = folder / "song name by someone.png"
        shutil.copy(cleaned, bad_name)
        if not any("file name" in r for r in check(bad_name, forbidden_patterns())[0]):
            failures.append("a bad file name was not caught")

        if shutil.which("tesseract"):
            planted = folder / "WordsScene-4.25s.png"
            picture = Image.new("RGB", (1200, 200), (0, 0, 0))
            draw = ImageDraw.Draw(picture)
            try:
                font = ImageFont.truetype("DejaVuSans.ttf", 40)
            except OSError:
                font = ImageFont.load_default(size=40)
            draw.text((20, 70), "/home/plantedname/Music/track.mp3", fill=(255, 255, 255), font=font)
            picture.save(planted)
            os.environ["SCREENSHOT_FORBIDDEN"] = "plantedname"
            reasons = check(planted, forbidden_patterns())[0]
            if not any("(?:^|" in r for r in reasons):
                failures.append("OCR missed a planted home path")
            if not any("SCREENSHOT_FORBIDDEN" in r for r in reasons):
                failures.append("OCR missed a planted forbidden word")
            if check(cleaned, forbidden_patterns())[1] != "scene text: no":
                failures.append("OCR read words in an empty picture")
        else:
            print("[guard] selftest: no tesseract here, OCR part skipped")
    for failure in failures:
        print("[guard] selftest FAIL: " + failure)
    if not failures:
        print("[guard] selftest PASS")
    return EXIT_FAILED if failures else 0


def main():
    if len(sys.argv) >= 2 and sys.argv[1] == "selftest":
        return selftest()
    if len(sys.argv) == 4 and sys.argv[1] == "clean":
        clean(sys.argv[2], sys.argv[3])
        return 0
    if len(sys.argv) >= 3 and sys.argv[1] == "check":
        return check_all(sys.argv[2:])
    print(__doc__.strip(), file=sys.stderr)
    return EXIT_USAGE


if __name__ == "__main__":
    sys.exit(main())
