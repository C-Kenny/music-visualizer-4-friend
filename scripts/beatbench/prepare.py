"""Beat bench, step 1: cut excerpts and compute reference beats.

Reads  /data/songs.tsv          label <TAB> absolute host path (inside the library folder)
Writes /data/audio/NN.wav       mono 44.1 kHz excerpt, EXCERPT_SECONDS long
       /data/ref/NN.txt         reference beat times in seconds, one per line
       /data/index.tsv          id, genre, reference tempo, song file name

Reference beats come from librosa's dynamic-programming beat tracker on the
whole excerpt (offline: it sees the future, which a live detector cannot).
It is a strong baseline for steady 4/4 music, weaker on rubato/a cappella, so
the report flags songs whose reference looks unreliable.
"""
import os
import subprocess
import sys

import librosa
import numpy as np

DATA = "/data"
SAMPLE_RATE = 44100
EXCERPT_SECONDS = 60
# Start this far into the song, so intros and outros (often beatless) are skipped.
EXCERPT_START_FRACTION = 0.30
# The host's song folder is mounted at /library; this maps host paths onto it.
LIBRARY_HOST_PREFIX = os.environ.get("LIBRARY_HOST_PREFIX", "")


def duration_seconds(path):
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path],
        capture_output=True, text=True, check=True)
    return float(out.stdout.strip())


def main():
    os.makedirs(f"{DATA}/audio", exist_ok=True)
    os.makedirs(f"{DATA}/ref", exist_ok=True)
    rows = [line.rstrip("\n").split("\t") for line in open(f"{DATA}/songs.tsv") if line.strip()]
    index_lines = []
    for number, (genre, host_path) in enumerate(rows):
        song_id = f"{number:02d}"
        path = "/library" + host_path[len(LIBRARY_HOST_PREFIX):] if LIBRARY_HOST_PREFIX else host_path
        wav = f"{DATA}/audio/{song_id}.wav"
        try:
            if not os.path.exists(wav):
                total = duration_seconds(path)
                start = max(0.0, min(total * EXCERPT_START_FRACTION, total - EXCERPT_SECONDS))
                subprocess.run(
                    ["ffmpeg", "-v", "error", "-y", "-ss", f"{start:.2f}", "-t", str(EXCERPT_SECONDS),
                     "-i", path, "-ac", "1", "-ar", str(SAMPLE_RATE), "-sample_fmt", "s16", wav],
                    check=True)
            samples, _ = librosa.load(wav, sr=SAMPLE_RATE, mono=True)
            tempo, frames = librosa.beat.beat_track(y=samples, sr=SAMPLE_RATE, units="frames")
            beats = librosa.frames_to_time(frames, sr=SAMPLE_RATE)
            np.savetxt(f"{DATA}/ref/{song_id}.txt", beats, fmt="%.4f")
            tempo_value = float(np.atleast_1d(tempo)[0])
            index_lines.append(f"{song_id}\t{genre}\t{tempo_value:.1f}\t{os.path.basename(host_path)}")
            print(f"[prepare] {song_id} {genre:18s} {tempo_value:6.1f} BPM  {len(beats):3d} beats  {os.path.basename(host_path)[:60]}")
        except Exception as error:  # one bad file must not stop the bench
            print(f"[prepare] {song_id} SKIPPED ({error}): {host_path}", file=sys.stderr)
    with open(f"{DATA}/index.tsv", "w") as index_file:
        index_file.write("\n".join(index_lines) + "\n")


if __name__ == "__main__":
    main()
