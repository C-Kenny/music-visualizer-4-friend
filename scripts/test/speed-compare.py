#!/usr/bin/env -S sh -c 'exec "$(dirname "$0")/../python" "$0" "$@"'
"""speed-compare.py - compare the pictures of two speed-test runs.

    speed-compare.py [--threshold N] [--label NAME] <folder at 60 fps> <folder at 144 fps>

Each folder holds PNGs named by pretend moment (02.25s.png, 04.25s.png, ...), made
by scripts/test/speed-test.sh. For every moment found in both folders the two
pictures are shrunk to a small thumbnail (so a particle a few pixels off does
not count, but a shape turned or moved further does). The score is the mean
colour difference of the thumbnails divided by their mean brightness, in
percent: how much of what is on screen is different. Dividing by brightness
keeps thin lines on black (a scrolling graph) from scoring near zero just
because most of the picture is empty. 0 = identical; over 100 is possible
when a bright thing sits where the other picture is dark.

PASS when every moment scores at or below the threshold. Exit 0 = PASS,
1 = FAIL, 2 = nothing to compare. Needs Pillow (included in the Docker
image).
"""
import argparse
import pathlib
import sys

from PIL import Image, ImageChops, ImageFilter, ImageStat

# Calibrated with MV_FORCE_EVERY_FRAME=1 (see the Checks section of
# documentation/frame_rate_independence.md): scenes timed by millis() scored
# CoastGlobe 2%, ShaderTunnel 6-14% (its audio smoothing is still per frame);
# frame-tied ones BeatDebug 39-45%, Worm 36-53%. Unforced, unconverted: 0%.
DEFAULT_THRESHOLD_PERCENT = 20.0
THUMBNAIL_WIDTH = 160          # pixels; small enough that random sparkle averages out
# Thin lines on a dark picture: a one-pixel edge difference (anti-aliasing,
# a sub-frame timing offset) would count fully. A slight blur on the thumbnail
# forgives offsets of about a thumbnail pixel; a shape turned or moved further
# by a wrong speed still scores high.
EDGE_FORGIVENESS_BLUR = 1.0    # thumbnail pixels
DARKEST_BRIGHTNESS_PERCENT = 2.0  # an almost black picture is scored as if this bright
FULL_BRIGHTNESS = 255.0
PERCENT = 100.0
EXIT_PASS, EXIT_FAIL, EXIT_NOTHING = 0, 1, 2


def thumbnail(path):
    picture = Image.open(path).convert("RGB")
    height = max(1, round(picture.height * THUMBNAIL_WIDTH / picture.width))
    small = picture.resize((THUMBNAIL_WIDTH, height), Image.Resampling.BOX)
    return small.filter(ImageFilter.GaussianBlur(EDGE_FORGIVENESS_BLUR))


def mean_percent(picture):
    per_channel = ImageStat.Stat(picture).mean
    return sum(per_channel) / len(per_channel) / FULL_BRIGHTNESS * PERCENT


def compare(first_path, second_path):
    """(score, plain difference, brightness), all in percent."""
    first, second = thumbnail(first_path), thumbnail(second_path)
    difference = mean_percent(ImageChops.difference(first, second))
    brightness = (mean_percent(first) + mean_percent(second)) / 2
    score = difference / max(brightness, DARKEST_BRIGHTNESS_PERCENT) * PERCENT
    return score, difference, brightness


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("low_fps_folder", type=pathlib.Path)
    parser.add_argument("high_fps_folder", type=pathlib.Path)
    parser.add_argument("--threshold", type=float, default=DEFAULT_THRESHOLD_PERCENT,
                        help="highest passing score in percent (default %(default)s)")
    parser.add_argument("--label", default="", help="name to print with the result")
    args = parser.parse_args()

    moments = sorted(p.name for p in args.low_fps_folder.glob("*.png")
                     if (args.high_fps_folder / p.name).exists())
    label = f"{args.label}: " if args.label else ""
    if not moments:
        print(f"[speed] {label}no matching pictures in {args.low_fps_folder} and {args.high_fps_folder}")
        return EXIT_NOTHING

    worst = 0.0
    for moment in moments:
        score, difference, brightness = compare(args.low_fps_folder / moment, args.high_fps_folder / moment)
        worst = max(worst, score)
        print(f"[speed] {label}{pathlib.Path(moment).stem:>4}  score {score:6.1f}%"
              f"  (difference {difference:5.2f}% of full brightness, picture brightness {brightness:5.1f}%)")
    verdict = "PASS" if worst <= args.threshold else "FAIL"
    print(f"[speed] {label}{verdict} (worst {worst:.1f}%, threshold {args.threshold:.1f}%)")
    return EXIT_PASS if verdict == "PASS" else EXIT_FAIL


if __name__ == "__main__":
    sys.exit(main())
