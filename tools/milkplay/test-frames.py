"""Exercise a trusted preset in the offscreen helper using synthetic PCM."""
import math
from pathlib import Path
import struct
import subprocess
import sys


def check(renderer, preset):
    frames = 60
    stride = 640 * 360 * 4 + 4
    quiet = bytes(1024)
    pulse = struct.pack("<512h", *(int(20000 * math.sin(i * math.tau / 128)) for i in range(512)))
    output = subprocess.run([renderer, str(preset.resolve())], check=True, timeout=15,
                            input=(quiet * 15 + pulse * 15) * 2, stdout=subprocess.PIPE,
                            stderr=subprocess.DEVNULL).stdout
    if len(output) != frames * stride:
        raise ValueError("short or oversized output")
    lit = changed = 0
    previous = None
    for offset in range(0, len(output), stride):
        if output[offset:offset+4] != b"MLK1":
            raise ValueError("frame sync lost")
        # Sample a sparse grid, excluding alpha.
        frame = output[offset+4:offset+stride]
        samples = b"".join(frame[c::124] for c in range(3))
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
