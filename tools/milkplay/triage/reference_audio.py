"""Fixed reference track for MilkDrop triage.

Every preset, and every engine we compare, hears exactly the same audio, so
differences come from the renderer and not the music. Generated in code:
no copyright, no files, identical on every machine.

Shape (8 s at 124 BPM): 1 s quiet pad intro, then kick on every beat, an
off-beat bass line, 16th hi-hats, a snare on beats 2 and 4, and the pad.
MilkDrop presets read bass, mid and treble energy and beats, so all three
bands move and there is a clear quiet-to-loud change.

blocks() returns the helper's input: per 60 Hz frame, 512 left then 512
right signed 16-bit little-endian samples (2048 bytes), the MLK protocol.
"""
import numpy as np

SAMPLE_RATE = 44100
FRAMES_PER_SECOND = 60
SAMPLES_PER_FRAME = 512          # what the helper takes per request
BPM = 124
SECONDS = 8.0
INTRO_SECONDS = 1.0
SEED = 20261218                  # fixed noise for hats and snare


def track(seconds=SECONDS):
    """Stereo float track, shape (2, n), values in -1..1."""
    n = int(seconds * SAMPLE_RATE)
    t = np.arange(n) / SAMPLE_RATE
    beat = 60.0 / BPM
    rng = np.random.default_rng(SEED)
    noise = rng.uniform(-1, 1, n)
    playing = t >= INTRO_SECONDS
    since_beat = np.mod(t, beat)

    # Kick: falling sine sweep with a fast decay on every beat.
    kick_phase = 2 * np.pi * (45 * since_beat + 120 * (1 - np.exp(-since_beat * 30)) / 30)
    kick = np.sin(kick_phase) * np.exp(-since_beat * 9) * playing

    # Bass line: off-beat notes cycling A1, C2, D2, E2.
    notes = np.array([55.0, 65.41, 73.42, 82.41])
    note = notes[(np.floor(t / beat).astype(int)) % 4]
    off_beat = np.mod(t + beat / 2, beat)
    bass = 0.6 * np.sign(np.sin(2 * np.pi * note * t)) * np.exp(-off_beat * 5) * playing

    # Hats: high-passed noise bursts on 16ths.
    since_16th = np.mod(t, beat / 4)
    hats = np.diff(noise, prepend=0) * 0.35 * np.exp(-since_16th * 60) * playing

    # Snare: noise plus a tone on beats 2 and 4.
    bar_beat = np.floor(t / beat).astype(int) % 4
    on_snare = (bar_beat == 1) | (bar_beat == 3)
    snare = (0.5 * noise + 0.3 * np.sin(2 * np.pi * 190 * t)) * np.exp(-since_beat * 14) * on_snare * playing

    # Pad: a soft chord that is there from the start.
    pad = 0.12 * sum(np.sin(2 * np.pi * f * t) for f in (220.0, 277.18, 329.63))

    left = kick + bass + hats + snare + pad
    right = kick + bass + 0.8 * hats + snare + pad * 0.9
    stereo = np.stack([left, right])
    return np.clip(stereo / max(1e-9, np.abs(stereo).max()) * 0.9, -1, 1)


def blocks(seconds=SECONDS):
    """One 2048-byte request per 60 Hz frame, consecutive slices of the track."""
    audio = track(seconds)
    step = SAMPLE_RATE / FRAMES_PER_SECOND        # 735 samples of music per frame
    count = int(seconds * FRAMES_PER_SECOND)
    out = []
    for i in range(count):
        start = int(i * step)
        window = audio[:, start:start + SAMPLES_PER_FRAME]
        if window.shape[1] < SAMPLES_PER_FRAME:
            window = np.pad(window, ((0, 0), (0, SAMPLES_PER_FRAME - window.shape[1])))
        pcm = (window * 32767).astype("<i2")
        out.append(pcm[0].tobytes() + pcm[1].tobytes())
    return out


def write_wav(path, seconds=SECONDS):
    """The same track as a 16-bit stereo WAV, so scene captures
    (scripts/docker.sh capture --song) hear exactly what presets hear."""
    import wave
    pcm = (track(seconds).T * 32767).astype("<i2")
    with wave.open(str(path), "wb") as out:
        out.setnchannels(2)
        out.setsampwidth(2)
        out.setframerate(SAMPLE_RATE)
        out.writeframes(pcm.tobytes())


if __name__ == "__main__":
    import sys
    if len(sys.argv) == 3 and sys.argv[1] == "--wav":
        write_wav(sys.argv[2])
        print("wrote", sys.argv[2])
    else:
        b = blocks()
        print(len(b), "blocks of", len(b[0]), "bytes")
