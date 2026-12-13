"""Beat bench: reference beats from Beat This! (more reliable than librosa).

Reads /data/audio/NN.wav, writes /data/ref/NN.txt (beat times, seconds) and
updates the tempo column of /data/index.tsv. The librosa beats prepare.py
wrote first are kept in /data/ref_librosa/ for comparison.
"""
import os
import shutil

import numpy as np
from beat_this.inference import File2Beats

DATA = "/data"


def main():
    if not os.path.isdir(f"{DATA}/ref_librosa"):
        shutil.copytree(f"{DATA}/ref", f"{DATA}/ref_librosa")
    tracker = File2Beats(checkpoint_path="final0", device="cpu", dbn=False)
    rows = [line.rstrip("\n").split("\t") for line in open(f"{DATA}/index.tsv") if line.strip()]
    for row in rows:
        song_id = row[0]
        beats, _downbeats = tracker(f"{DATA}/audio/{song_id}.wav")
        np.savetxt(f"{DATA}/ref/{song_id}.txt", beats, fmt="%.4f")
        tempo = 60 / np.median(np.diff(beats)) if len(beats) > 1 else 0
        row[2] = f"{tempo:.1f}"
        print(f"[reference] {song_id} {row[1]:18s} {tempo:6.1f} BPM  {len(beats):3d} beats")
    with open(f"{DATA}/index.tsv", "w") as index_file:
        index_file.write("\n".join("\t".join(row) for row in rows) + "\n")


if __name__ == "__main__":
    main()
