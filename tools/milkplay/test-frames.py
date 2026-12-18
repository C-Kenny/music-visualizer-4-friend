"""Exercise a trusted preset in the offscreen helper using synthetic PCM."""
import math
import os
import threading
import time
from pathlib import Path
import struct
import subprocess
import sys


def check(renderer, preset):
    frames = 60
    size = os.getenv("MV_MILK_SIZE")
    width = {"960x540": 960, "1280x720": 1280, "1920x1080": 1920,
             "2560x1440": 2560, "3840x2160": 3840}.get(size, 640)
    height = width * 9 // 16
    stride = width * height * 4 + 4
    quiet = bytes(2048)
    pulse = struct.pack("<512h", *(int(20000 * math.sin(i * math.tau / 128)) for i in range(512)))
    start = time.perf_counter()
    timings = []
    grids = []
    with subprocess.Popen([renderer, str(preset.resolve()), "--stereo"], stdin=subprocess.PIPE,
                          stdout=subprocess.PIPE, stderr=subprocess.DEVNULL) as proc:
        watchdog = threading.Timer(15, proc.kill)
        watchdog.start()
        try:
            frame = bytearray(stride)
            for i in range(frames):
                tick = time.perf_counter()
                proc.stdin.write(quiet if i % 30 < 15 else pulse + pulse)
                proc.stdin.flush()
                if proc.stdout.readinto(frame) != stride or frame[:4] != b"MLK1":
                    raise ValueError("short frame or sync lost")
                timings.append((time.perf_counter() - (tick if i else start)) * 1000)
                grids.append(b"".join(frame[4+c::(124 * max(1, width // 640)**2)] for c in range(3)))
            proc.stdin.close()
            if proc.stdout.read(1) or proc.wait():
                raise ValueError("extra output or renderer failure")
        finally:
            watchdog.cancel()
            if proc.poll() is None:
                proc.kill()
    warm = sorted(timings[10:])
    late = sum(t > 1000 / 60 for t in warm)
    print(f"{width}x{height} ms first={timings[0]:.2f} p50={warm[24]:.2f} "
          f"p95={warm[47]:.2f} max={warm[-1]:.2f} over-budget={late}/50")
    lit = changed = 0
    previous = None
    for samples in grids:
        lit += sum(v > 16 for v in samples) > 30
        if previous is not None:
            changed += sum(abs(a-b) > 4 for a, b in zip(previous, samples)) > 20
        previous = samples
    print(f"{lit}/{frames} lit, {changed}/{frames-1} changing")
    if not lit or not changed:
        raise ValueError("no detectable animation")


if __name__ == "__main__":
    if len(sys.argv) < 3:
        sys.exit("usage: test-frames.py RENDERER TRUSTED.milk ...")
    for path in sys.argv[2:]:
        check(sys.argv[1], Path(path))
