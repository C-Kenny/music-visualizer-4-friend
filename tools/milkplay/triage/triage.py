#!/usr/bin/env python3
"""Run MilkDrop presets through the real helper and sort them into buckets.

    python3 tools/milkplay/triage/triage.py --helper /abs/renderer \
        --textures Music_Visualizer_CK/milkdrop/textures \
        [--jobs 4] [--size 960x540] [--sample 200] [--out .milk-triage] \
        [--seconds 8] [--recheck black,dim,static] FOLDER [FOLDER ...]

--recheck reruns only presets whose newest result (any length) is in the
listed buckets, for example at --seconds 30: some presets only draw after
their own beat counters build up (martin - the Dome ps2 is black for the
first 8 s). Thumbnails are taken at 1/8, 1/2 and the end of the clip.

Every preset hears the same generated reference track (reference_audio.py).
For each one we keep: bucket, shader errors, brightness, lit area, motion,
frame times and three thumbnails. Results append to <out>/results.jsonl, one
line per (preset SHA-256, engine id), so a rerun skips finished presets and a
different --engine rechecks everything. Build the contact sheet with
report.py. See documentation/handoff/milkdrop_triage.md.
"""
import argparse, concurrent.futures, hashlib, json, mmap, os, pathlib, random
import select, subprocess, sys, tempfile, threading, time

import numpy as np
from PIL import Image

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import reference_audio  # noqa: E402

FRAME_TIMEOUT_S = 5.0          # one frame; first frame includes preset load
FIRST_FRAME_TIMEOUT_S = 15.0
THUMB_FRAMES = (60, 240, 450)  # 1 s, 4 s, 7.5 s at 60 Hz (8 s default clip)
SAMPLE_EVERY = 15              # metric sample period in frames
THUMB_SIZE = (320, 180)
LIT_LUMA = 0.06                # a pixel counts as lit above this (0..1)
BLACK_LIT_SHARE = 0.01         # below this lit share everywhere after the intro: black
DIM_MEAN_LUMA = 0.035
DIM_LIT_SHARE = 0.08
STATIC_MOTION = 0.0015         # mean absolute change between samples, 0..1
SLOW_P95_MS = 1000 / 60        # cannot keep a 60 Hz preset clock
INTRO_FRAMES = int(reference_audio.INTRO_SECONDS * reference_audio.FRAMES_PER_SECOND)


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 16), b""):
            h.update(chunk)
    return h.hexdigest()


def find_presets(folders):
    """(collection label, absolute path) for every .milk, skipping .git and '!' folders."""
    found = []
    for folder in folders:
        root = pathlib.Path(folder).resolve()
        for path in sorted(root.rglob("*.milk")):
            rel = path.relative_to(root)
            if any(p.startswith(".") or p.startswith("!") for p in rel.parts[:-1]):
                continue
            found.append((root.name + "/" + "/".join(rel.parts[:-1]), path))
    return found


def read_exact(stream, n, timeout):
    """Read n bytes from a pipe or give up after timeout seconds."""
    data = b""
    deadline = time.monotonic() + timeout
    fd = stream.fileno()
    while len(data) < n:
        left = deadline - time.monotonic()
        if left <= 0 or not select.select([fd], [], [], left)[0]:
            return None
        chunk = os.read(fd, n - len(data))
        if not chunk:
            return b""
        data += chunk
    return data


def frame_rgb(shared, w, h):
    """Shared BGRA bottom-up bytes -> top-down RGB float array 0..1."""
    raw = np.frombuffer(shared, dtype=np.uint8, count=w * h * 4).reshape(h, w, 4)
    return raw[::-1, :, [2, 1, 0]].astype(np.float32) / 255.0


def run_preset(helper, preset, textures, size, blocks, thumb_dir, key):
    w, h = size
    nbytes = w * h * 4
    fd, shm_path = tempfile.mkstemp(dir="/dev/shm" if os.path.isdir("/dev/shm") else None, prefix="mv-triage-")
    os.ftruncate(fd, nbytes)
    shared = mmap.mmap(fd, nbytes)
    env = dict(os.environ, MV_MILK_SHM=shm_path, MV_MILK_SIZE=f"{w}x{h}", EGL_PLATFORM="surfaceless")
    if textures:
        env["MV_MILK_DATA"] = str(textures)
    stderr_file = tempfile.TemporaryFile()
    result = {"frames": 0, "thumbs": []}
    times, lit, luma, motion, spread = [], [], [], [], []
    previous = None
    status = None
    started = time.monotonic()
    proc = subprocess.Popen([str(helper), str(preset), "--stereo"], stdin=subprocess.PIPE,
                            stdout=subprocess.PIPE, stderr=stderr_file, env=env)
    try:
        for i, block in enumerate(blocks):
            t0 = time.perf_counter()
            try:
                proc.stdin.write(block)
                proc.stdin.flush()
            except BrokenPipeError:
                status = "crash"
                break
            reply = read_exact(proc.stdout, 4, FIRST_FRAME_TIMEOUT_S if i == 0 else FRAME_TIMEOUT_S)
            if reply is None:
                status = "timeout"
                break
            if reply != b"MLK2":
                status = "crash"
                break
            times.append((time.perf_counter() - t0) * 1000)
            result["frames"] = i + 1
            if i % SAMPLE_EVERY == SAMPLE_EVERY - 1 or i + 1 in THUMB_FRAMES:
                rgb = frame_rgb(shared, w, h)
                small = rgb[::4, ::4]
                y = small @ np.array([0.2126, 0.7152, 0.0722], dtype=np.float32)
                if i >= INTRO_FRAMES:
                    lit.append(float((y > LIT_LUMA).mean()))
                    luma.append(float(y.mean()))
                    spread.append(float(small.std(axis=(0, 1)).mean()))
                    if previous is not None:
                        motion.append(float(np.abs(small - previous).mean()))
                previous = small
                if i + 1 in THUMB_FRAMES:
                    name = f"{key}_{i + 1}.jpg"
                    Image.fromarray((rgb * 255).astype(np.uint8)).resize(THUMB_SIZE, Image.BILINEAR) \
                        .save(thumb_dir / name, quality=80)
                    result["thumbs"].append(name)
    finally:
        try:
            proc.stdin.close()
        except OSError:
            pass
        try:
            proc.wait(timeout=3)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait()
        shared.close()
        os.close(fd)
        os.unlink(shm_path)
    stderr_file.seek(0)
    errors = stderr_file.read().decode("utf-8", "replace")
    shader_errors = [line.split("'")[1] for line in errors.splitlines()
                     if "Failed to compile shader" in line and line.count("'") >= 2]
    result.update({
        "exit": proc.returncode,
        "seconds": round(time.monotonic() - started, 2),
        "shader_errors": sorted(set(shader_errors)),
        "error_text": "\n".join(l for l in errors.splitlines()
                                if "scan error" not in l and l.strip())[:1500],
        "ms_p50": round(float(np.percentile(times, 50)), 2) if times else None,
        "ms_p95": round(float(np.percentile(times, 95)), 2) if times else None,
        "lit_max": round(max(lit), 4) if lit else 0.0,
        "lit_mean": round(float(np.mean(lit)), 4) if lit else 0.0,
        "luma_mean": round(float(np.mean(luma)), 4) if luma else 0.0,
        "motion_max": round(max(motion), 5) if motion else 0.0,
        "colour_spread": round(float(np.mean(spread)), 4) if spread else 0.0,
    })
    if status is None and result["frames"] < len(blocks):
        status = "crash"
    # Rejected at load (v3: "problem allocating target preset", v4 helper:
    # "milkplay4: preset failed"): the parser refused the file, not a crash.
    if status == "crash" and ("problem allocating target preset" in errors or "preset failed:" in errors):
        status = "load_error"
    if status is None:
        if result["lit_max"] < BLACK_LIT_SHARE:
            status = "shader_error" if shader_errors else "black"
        elif result["luma_mean"] < DIM_MEAN_LUMA and result["lit_mean"] < DIM_LIT_SHARE:
            status = "shader_error" if shader_errors else "dim"
        elif result["motion_max"] < STATIC_MOTION:
            status = "static"
        elif result["ms_p95"] and result["ms_p95"] > SLOW_P95_MS:
            status = "slow"
        else:
            status = "ok"
    result["bucket"] = status
    return result


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("folders", nargs="+")
    ap.add_argument("--helper", required=True)
    ap.add_argument("--engine", default="projectm-3.1.12", help="engine id stored with every result")
    ap.add_argument("--textures", help="folder holding textures/ (MV_MILK_DATA)")
    ap.add_argument("--out", default=".milk-triage")
    ap.add_argument("--size", default="960x540")
    ap.add_argument("--jobs", type=int, default=4)
    ap.add_argument("--sample", type=int, help="random subset of this many presets")
    ap.add_argument("--seed", type=int, default=7)
    ap.add_argument("--seconds", type=float, default=reference_audio.SECONDS)
    ap.add_argument("--recheck", help="comma list of buckets: rerun only presets whose newest result is one")
    args = ap.parse_args()

    helper = pathlib.Path(args.helper).resolve()
    if not os.access(helper, os.X_OK):
        sys.exit(f"helper not executable: {helper}")
    w, h = (int(v) for v in args.size.split("x"))
    out = pathlib.Path(args.out)
    thumbs = out / "thumbs"
    thumbs.mkdir(parents=True, exist_ok=True)
    results_path = out / "results.jsonl"
    done = set()
    newest = {}                       # (sha, engine, size) -> newest bucket
    if results_path.exists():
        for line in results_path.read_text().splitlines():
            try:
                r = json.loads(line)
                base = (r["sha256"], r["engine"], r["size"])
                done.add(base + (r.get("seconds_clip", reference_audio.SECONDS),))
                newest[base] = r["bucket"]
            except (ValueError, KeyError):
                continue
    recheck = set(args.recheck.split(",")) if args.recheck else None
    if args.seconds != reference_audio.SECONDS:
        global THUMB_FRAMES
        frames = int(args.seconds * reference_audio.FRAMES_PER_SECOND)
        THUMB_FRAMES = (frames // 8, frames // 2, frames)

    presets = find_presets(args.folders)
    if args.sample:
        presets = random.Random(args.seed).sample(presets, min(args.sample, len(presets)))
    blocks = reference_audio.blocks(args.seconds)
    size_id = f"{w}x{h}"
    todo = []
    for collection, path in presets:
        digest = sha256(path)
        if (digest, args.engine, size_id, args.seconds) in done:
            continue
        if recheck is not None and newest.get((digest, args.engine, size_id)) not in recheck:
            continue
        todo.append((collection, path, digest))
    print(f"[triage] {len(presets)} presets, {len(presets) - len(todo)} already done, {len(todo)} to run, "
          f"{args.jobs} jobs, {size_id}, engine {args.engine}", flush=True)

    lock = threading.Lock()
    counts = {}
    start = time.monotonic()

    def work(item):
        collection, path, digest = item
        key = f"{digest[:16]}_{args.engine}_{size_id}_{args.seconds:g}s".replace("/", "-")
        r = run_preset(helper, path, args.textures and pathlib.Path(args.textures).resolve(),
                       (w, h), blocks, thumbs, key)
        r.update({"sha256": digest, "engine": args.engine, "size": size_id, "seconds_clip": args.seconds,
                  "path": str(path),
                  "collection": collection, "name": path.name, "when": time.strftime("%Y-%m-%dT%H:%M:%S")})
        with lock:
            with open(results_path, "a") as f:
                f.write(json.dumps(r) + "\n")
            counts[r["bucket"]] = counts.get(r["bucket"], 0) + 1
            n = sum(counts.values())
            if n % 25 == 0 or n == len(todo):
                rate = n / max(1e-6, time.monotonic() - start)
                eta = (len(todo) - n) / max(rate, 1e-6) / 60
                print(f"[triage] {n}/{len(todo)}  {dict(sorted(counts.items()))}  eta {eta:.0f} min", flush=True)
        return r

    with concurrent.futures.ThreadPoolExecutor(max_workers=args.jobs) as pool:
        list(pool.map(work, todo))
    print(f"[triage] done: {dict(sorted(counts.items()))} -> {results_path}", flush=True)


if __name__ == "__main__":
    main()
