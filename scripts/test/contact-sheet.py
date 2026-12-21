#!/usr/bin/env -S sh -c 'exec "$(dirname "$0")/../python" "$0" "$@"'
"""contact-sheet.py - put a scene's captured pictures in one labelled grid.

    python3 scripts/test/contact-sheet.py <capture folder> <sheet.png>

Takes the NNs.png / NN.NNs.png files capture-scene.sh (or speed-test.sh) wrote, in time
order, and lays them out three to a row, each labelled with its pretend
second. One picture is easier to hand to a critic than six.
"""
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

PICTURES_PER_ROW = 3
GAP_PIXELS = 8
LABEL_MARGIN_PIXELS = 10
LABEL_HEIGHT_SHARE = 0.06   # label text height as a share of one picture's height
BACKGROUND = (20, 20, 20)
LABEL_COLOUR = (255, 255, 255)
LABEL_SHADOW = (0, 0, 0)
EXIT_USAGE = 64


def picture_seconds(path):
    """'04s.png' or '04.25s.png' (speed-test.sh names) -> seconds, else None."""
    try:
        return float(path.stem[:-1])
    except ValueError:
        return None


def main():
    if len(sys.argv) != 3:
        print(__doc__.strip(), file=sys.stderr)
        return EXIT_USAGE
    folder, sheet_path = Path(sys.argv[1]), Path(sys.argv[2])
    picture_files = sorted((p for p in folder.glob("*s.png") if picture_seconds(p) is not None),
                           key=picture_seconds)
    if not picture_files:
        print(f"[sheet] no NNs.png pictures in {folder}", file=sys.stderr)
        return 1
    pictures = [Image.open(p).convert("RGB") for p in picture_files]
    width, height = pictures[0].size
    rows = (len(pictures) + PICTURES_PER_ROW - 1) // PICTURES_PER_ROW
    columns = min(len(pictures), PICTURES_PER_ROW)
    sheet = Image.new("RGB", (columns * width + (columns - 1) * GAP_PIXELS,
                              rows * height + (rows - 1) * GAP_PIXELS), BACKGROUND)
    draw = ImageDraw.Draw(sheet)
    font = ImageFont.load_default(size=max(12, int(height * LABEL_HEIGHT_SHARE)))
    for index, (picture, file) in enumerate(zip(pictures, picture_files)):
        left = (index % PICTURES_PER_ROW) * (width + GAP_PIXELS)
        top = (index // PICTURES_PER_ROW) * (height + GAP_PIXELS)
        sheet.paste(picture.resize((width, height)), (left, top))
        label = f"{picture_seconds(file):g} s"
        label_at = (left + LABEL_MARGIN_PIXELS, top + LABEL_MARGIN_PIXELS)
        draw.text((label_at[0] + 2, label_at[1] + 2), label, fill=LABEL_SHADOW, font=font)
        draw.text(label_at, label, fill=LABEL_COLOUR, font=font)
    sheet.save(sheet_path)
    print(f"[sheet] {len(pictures)} pictures -> {sheet_path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
