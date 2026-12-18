"""Record a silent, synthetic-audio preview of trusted local presets."""
import argparse
import math
import os
from pathlib import Path
import struct
import subprocess
import threading


def render(helper, path, encoder):
    env = dict(os.environ, EGL_PLATFORM="surfaceless", MV_MILK_SIZE="960x540")
    with subprocess.Popen([helper, str(path.resolve()), "--stereo"], env=env, stdin=subprocess.PIPE,
                          stdout=subprocess.PIPE, stderr=subprocess.DEVNULL) as proc:
        watchdog = threading.Timer(30, proc.kill)
        watchdog.start()
        try:
            frame = bytearray(4 + 960 * 540 * 4)
            for index in range(240):
                # Four seconds at 60 Hz. Decaying bass pulses and a higher tone.
                gain = 0.75 * math.exp(-(index % 30) / 7)
                pcm = struct.pack("<512h", *(int(30000 * (gain * math.sin(i * math.tau / 256)
                                         + 0.1 * math.sin(i * math.tau / 32))) for i in range(512)))
                proc.stdin.write(pcm + pcm)
                proc.stdin.flush()
                if proc.stdout.readinto(frame) != len(frame) or frame[:4] != b"MLK1":
                    raise ValueError("Invalid response from renderer")
                encoder.stdin.write(memoryview(frame)[4:])
            proc.stdin.close()
            if proc.wait():
                raise RuntimeError("Renderer failed")
        finally:
            watchdog.cancel()
            if proc.poll() is None:
                proc.kill()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("helper")
    parser.add_argument("output", type=Path)
    parser.add_argument("presets", nargs="+", type=Path)
    args = parser.parse_args()
    if args.output.suffix != ".mp4" or args.output.exists():
        parser.error("use a new .mp4 output")
    cmd = ["ffmpeg", "-nostdin", "-n", "-loglevel", "error", "-f", "rawvideo",
           "-pix_fmt", "bgra", "-s", "960x540", "-r", "60", "-i", "-",
           "-vf", "vflip", "-c:v", "libx264", "-threads", "4", "-preset", "veryfast",
           "-crf", "18", "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(args.output)]
    with subprocess.Popen(cmd, stdin=subprocess.PIPE) as encoder:
        for preset in args.presets:
            render(args.helper, preset, encoder)
        encoder.stdin.close()
        if encoder.wait():
            raise RuntimeError("Encoder failed")


if __name__ == "__main__":
    main()
