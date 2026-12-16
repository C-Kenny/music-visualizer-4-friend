"""Tempo bench: build synthetic DJ transition mixes from the bench excerpts.

Usage: python3 transitions.py <data dir>      (normally via run.sh mixes)

Reads <data>/audio/NN.wav (60 s mono excerpts) and <data>/ref/NN.txt (their
reference beats), writes <data>/transitions/<mix>.wav, <mix>.ref (the beats of
whatever is playing) and <mix>.json (kind and the change window, seconds).
Everything stays in the gitignored data folder. Songs are index numbers only.

Mix kinds, the ways a DJ set changes tempo:
  fade     A plays, then a crossfade of N seconds into B, tempos NOT matched
           (the hardest case: two grids at once).
  matched  B is sped up/slowed to A's tempo and its beats laid on A's beats for
           the fade (what DJs do), then B's speed eases back to normal.
  cut      a hard cut from A to B (phase and maybe tempo jump at once).
  drift    one song whose speed slowly changes (pitch fader ride).
"""
import json
import os
import sys
import wave

import numpy as np

RATE = 44100
A_LENGTH = 50.0          # seconds of song A before B has fully taken over
PITCH_RETURN_SECONDS = 16.0

# (mix name, kind, song A, song B, fade seconds / drift end speed)
MIXES = [
    ("fade16_130_to_176", "fade", "10", "04", 16),
    ("fade32_128_to_125", "fade", "12", "13", 32),
    ("fade08_128_to_136", "fade", "34", "42", 8),
    ("fade16_88_to_103", "fade", "21", "19", 16),
    ("fade24_130_to_91", "fade", "30", "20", 24),
    ("matched16_128_to_136", "matched", "12", "42", 16),
    ("matched32_130_to_125", "matched", "36", "13", 32),
    ("cut_100_to_150", "cut", "40", "28", 0),
    ("cut_130_to_83", "cut", "36", "16", 0),
    ("cut_130_to_128_phase", "cut", "10", "12", 0),
    ("drift_up8pct", "drift", "10", None, 1.08),
    ("drift_down6pct", "drift", "21", None, 0.94),
]


def read_wav(path):
    with wave.open(path) as w:
        return np.frombuffer(w.readframes(w.getnframes()), np.int16).astype(np.float64) / 32768


def write_wav(path, samples):
    peak = max(1e-9, np.max(np.abs(samples)))
    if peak > 0.99:
        samples = samples * (0.99 / peak)
    with wave.open(path, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(RATE)
        w.writeframes((samples * 32767).astype(np.int16).tobytes())


def varispeed(source, speed):
    """Play `source` at a per-output-sample speed (1 = normal), like a turntable.
    Returns the audio and the source position (seconds) of every output sample."""
    position = np.concatenate([[0], np.cumsum(speed[:-1])]) / RATE
    position = position[position < len(source) / RATE - 1 / RATE]
    audio = np.interp(position * RATE, np.arange(len(source)), source)
    return audio, position


def beats_through(beats, position, start_time):
    """Source beat times -> output times, given the output->source position map."""
    beats = beats[(beats >= position[0]) & (beats <= position[-1])]
    return start_time + np.interp(beats, position, np.arange(len(position)) / RATE)


def tempo_of(beats):
    gaps = np.diff(beats)
    gaps = gaps[np.abs(gaps / np.median(gaps) - 1) < 0.3]
    return 60 / np.mean(gaps)


def build(data, name, kind, a, b, amount):
    song_a, beats_a = read_wav(f"{data}/audio/{a}.wav"), np.loadtxt(f"{data}/ref/{a}.txt")
    if kind == "drift":
        seconds = len(song_a) / RATE
        out_samples = int(seconds / max(1, amount) * RATE)
        speed = np.linspace(1, amount, out_samples)
        audio, position = varispeed(song_a, speed)
        info = {"kind": kind, "start": 5.0, "end": 5.0}
        return audio, beats_through(beats_a, position, 0), info

    song_b, beats_b = read_wav(f"{data}/audio/{b}.wav"), np.loadtxt(f"{data}/ref/{b}.txt")
    fade = float(amount)
    b_start = A_LENGTH - fade          # output time where B begins
    if kind == "matched":
        match = tempo_of(beats_a) / tempo_of(beats_b)
        b_out_seconds = 60.0 / ((match + 1) / 2)
        n = int(b_out_seconds * RATE)
        t = np.arange(n) / RATE
        speed = np.where(t < fade, match, match + (1 - match) * np.clip((t - fade) / PITCH_RETURN_SECONDS, 0, 1))
        audio_b, position_b = varispeed(song_b, speed)
        out_beats_b = beats_through(beats_b, position_b, 0)
        # Lay B's first beat on an A beat near where B starts (beatmatching).
        a_beat = beats_a[np.argmin(np.abs(beats_a - (b_start + out_beats_b[0])))]
        b_start = a_beat - out_beats_b[0]
        out_beats_b = out_beats_b + b_start
    else:
        audio_b, out_beats_b = song_b, beats_b + b_start
    start_sample = int(round(b_start * RATE))
    total = max(start_sample + len(audio_b), int(A_LENGTH * RATE))
    mix = np.zeros(total)
    a_part = song_a[:int(A_LENGTH * RATE)].copy()
    if fade > 0:
        # Equal-power crossfade: A fades out while B fades in.
        ramp = np.clip((np.arange(len(a_part)) / RATE - b_start) / fade, 0, 1)
        a_part *= np.cos(ramp * np.pi / 2)
        b_gain = np.sin(np.clip(np.arange(len(audio_b)) / RATE / fade, 0, 1) * np.pi / 2)
    else:
        a_part = a_part[:start_sample]
        b_gain = np.ones(len(audio_b))
    mix[:len(a_part)] += a_part
    mix[start_sample:start_sample + len(audio_b)] += audio_b * b_gain
    middle = b_start + fade / 2
    reference = np.sort(np.concatenate([beats_a[beats_a < middle], out_beats_b[out_beats_b >= middle]]))
    info = {"kind": kind, "start": round(b_start, 3), "end": round(b_start + fade, 3),
            "tempo_a": round(tempo_of(beats_a), 1), "tempo_b": round(tempo_of(beats_b), 1)}
    return mix, reference, info


def main():
    data = sys.argv[1]
    out = f"{data}/transitions"
    os.makedirs(out, exist_ok=True)
    for name, kind, a, b, amount in MIXES:
        audio, reference, info = build(data, name, kind, a, b, amount)
        write_wav(f"{out}/{name}.wav", audio)
        np.savetxt(f"{out}/{name}.ref", reference, fmt="%.4f")
        with open(f"{out}/{name}.json", "w") as info_file:
            json.dump(info, info_file)
        print(f"{name:24s} {len(audio) / RATE:6.1f} s  {info}")


if __name__ == "__main__":
    main()
