"""Run all three offscreen GPU benchmarks. Only pass trusted local .milk files."""
import argparse
import csv
import hashlib
import os
from pathlib import Path
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parent
FIELDS = "path preset width height hz frames p50_ms p95_ms p99_ms max_ms late".split()
RESULT = re.compile(r"(\d+)Hz scheduled-to-complete p50=([\d.]+) p95=([\d.]+) "
                    r"p99=([\d.]+) max=([\d.]+) ms late=(\d+)/(\d+)")


def summarize(output, method, cases, hz, frames):
    measured = RESULT.findall(output)
    if len(measured) != len(cases):
        raise ValueError(f"{method}: expected {len(cases)} completed cases, got {len(measured)}")
    for (name, width), values in zip(cases, measured):
        rate, median, p95, p99, maximum, late, count = values
        if int(rate) != hz or int(count) != frames:
            raise ValueError(f"{method}: unexpected pacing or frame count")
        yield [method, name, width, width * 9 // 16, rate, count, median, p95, p99, maximum, late]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("presets", nargs="*", type=Path)
    parser.add_argument("--hz", type=int, default=144)
    parser.add_argument("--frames", type=int, default=720)
    parser.add_argument("--only-4k", action="store_true")
    args = parser.parse_args()
    if not 60 <= args.hz <= 480 or not 100 <= args.frames <= 20 * args.hz:
        parser.error("use 60 to 480 Hz and 100 frames to 20 seconds per case")
    paths = [ROOT / "orbit.milk"] + [p.resolve() for p in args.presets]
    names = ["orbit"] + [hashlib.sha256(p.read_bytes()).hexdigest()[:16] for p in paths[1:]]
    widths = [3840] if args.only_4k else [2560, 3840]
    projectm = [(name, w) for name in names for w in widths]
    shaders = [(name, w) for w in widths for name in ("orbit-port", "vault", "silk")]
    env = dict(os.environ, MV_BENCH_PACED="1", MV_BENCH_HZ=str(args.hz),
               MV_BENCH_FRAMES=str(args.frames))
    env.pop("MV_BENCH_4K_ONLY", None)
    if args.only_4k:
        env["MV_BENCH_4K_ONLY"] = "1"
    writer = csv.writer(sys.stdout, lineterminator="\n")
    writer.writerow(FIELDS)
    for method, script, files, cases in [
            ("direct", "direct/check.sh", paths, projectm),
            ("share", "share/run.sh", paths[1:], projectm),
            ("shader", "shader/run.sh", [], shaders)]:
        print(f"{method}: {len(cases)} cases", file=sys.stderr)
        run = subprocess.run(["bash", ROOT / script, *files], env=env, text=True,
                             stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        if run.returncode:
            sys.exit(f"{method} failed with status {run.returncode}. Check dependencies and input fixtures.")
        writer.writerows(summarize(run.stdout, method, cases, args.hz, args.frames))
        sys.stdout.flush()


if __name__ == "__main__":
    main()
