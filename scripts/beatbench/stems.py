"""Beat bench: split each excerpt into stems with Demucs (htdemucs_6s).

Reads /data/audio/NN.wav, writes /data/stems/NN/{drums,bass,vocals,guitar,
piano,other}.wav: one track per instrument, like a producer's stem files.
Skips excerpts already split. Pass ids to split only those (e.g. 05 12).
"""
import os
import shutil
import subprocess
import sys

DATA = "/data"
MODEL = "htdemucs_6s"


def main():
    wanted = set(sys.argv[1:])
    ids = sorted(name[:-4] for name in os.listdir(f"{DATA}/audio") if name.endswith(".wav"))
    for song_id in ids:
        if wanted and song_id not in wanted:
            continue
        target = f"{DATA}/stems/{song_id}"
        if os.path.isdir(target) and len(os.listdir(target)) >= 6:
            continue
        work = f"/tmp/demucs_{song_id}"
        subprocess.run(["python", "-m", "demucs.separate", "-n", MODEL, "-d", "cpu", "-o", work,
                        f"{DATA}/audio/{song_id}.wav"], check=True, stdout=subprocess.DEVNULL)
        os.makedirs(target, exist_ok=True)
        produced = f"{work}/{MODEL}/{song_id}"
        for stem in os.listdir(produced):
            shutil.move(f"{produced}/{stem}", f"{target}/{stem}")
        shutil.rmtree(work, ignore_errors=True)
        print(f"[stems] {song_id}: {', '.join(sorted(os.listdir(target)))}", flush=True)


if __name__ == "__main__":
    main()
