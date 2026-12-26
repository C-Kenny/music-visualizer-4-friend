import ddf.minim.*;
import ddf.minim.analysis.*;
import ddf.minim.spi.*;
import javax.sound.sampled.AudioSystem;
import javax.sound.sampled.Mixer;

// Serialize device opens and closes. Only the draw thread publishes a player
// or patches a live instrument graph. Never wait for I/O in draw().
final java.util.concurrent.ExecutorService audioIO =
  java.util.concurrent.Executors.newSingleThreadExecutor(task -> {
    Thread worker = new Thread(task, "AudioIO");
    worker.setDaemon(true);
    return worker;
  });

class Audio {
  Minim minim;
  AudioPlayer player;     // null if using device input
  AudioInput audioInput;  // null if using file input
  BeatDetect beat;
  FFT fft;

  // Input mode flags
  boolean isUsingDeviceInput = false;
  String inputMode = "FILE"; // "FILE" or "DEVICE"

  // Per-band rolling max for normalization (lazy-initialized after first forward())
  private float[] _bandMax;

  // DEVICE-mode input gain. PulseAudio monitor / Stereo Mix / BlackHole
  // capture is typically ~10-20× quieter than a decoded mp3, so FFT bands
  // and beat onsets stay flat without amplification. Auto-tuned each frame
  // toward a target peak; scenes can read `audio.deviceInputGain` to display.
  float deviceInputGain = 8.0f;
  boolean manualGainLock = false;  // true after +/- override; AGC stops moving
  private float _recentPeak = 0;
  private float[] _scaled; // reused per-frame scratch buffer
  // When set, analysis (FFT, beats, instruments, level) listens to this
  // buffer instead of the song or live input. InstrumentLabScene points it
  // at its own test-pad output, so what you hear is exactly what is analysed.
  AudioBuffer analysisOverride = null;
  float analysisOverrideSampleRate = FALLBACK_SAMPLE_RATE;
  private float[] _playerBlock; // one music player's own audio (PlayerAudioCapture), reused

  // ── Signal-loss fallback (DEVICE mode) ─────────────────────────────────
  // A dead cable, a muted desk channel or a capture device that never opened
  // would otherwise leave every FFT-driven scene frozen flat in front of the
  // audience. After SILENT_TICKS_BEFORE_IDLE_PULSE logic ticks of true
  // silence (or immediately when no capture line could be opened at all) we
  // feed the FFT and beat detector a gentle synthetic pulse so the visuals
  // keep breathing. Real signal returning switches it off on the same tick.
  // Opt in with MV_IDLE_PULSE=1. Otherwise silence stays silent.
  static final float SILENCE_PEAK_THRESHOLD         = 0.0005f; // same floor the AGC ignores
  static final int   SILENT_TICKS_BEFORE_IDLE_PULSE = 600;     // 10 s at the 60 Hz logic rate
  static final int   FALLBACK_BUFFER_SIZE           = 2048;    // used when no capture line opened
  static final float FALLBACK_SAMPLE_RATE           = 44100;
  static final float IDLE_PULSE_BEAT_SECONDS        = 0.5f;    // 120 BPM
  static final float IDLE_PULSE_KICK_HZ             = 55;
  static final float IDLE_PULSE_KICK_LEVEL          = 0.6f;
  static final float IDLE_PULSE_KICK_DECAY_PER_SEC  = 9;
  static final float IDLE_PULSE_TONE_LEVEL          = 0.12f;
  final float[] IDLE_PULSE_TONES_HZ        = { 220, 880, 3520 };   // one each for low-mid, mid, high bands
  final float[] IDLE_PULSE_TONE_SWELL_SECS = { 7, 11, 5 };         // slow, unrelated swell periods
  boolean idlePulseActive = false;  // read by the audio HUD badge + operator dashboard
  private int _silentTicks = 0;
  float rawPeak, rawRms, mixRms;
  boolean selectedPlayer;
  boolean liveQuiet() {
    return isUsingDeviceInput && analysisOverride == null && !idlePulseActive && _silentTicks > 0;
  }

  // Master playback volume, linear 0..2.0 (1.0 = 100%, unchanged). Backed by
  // a persistent DevVolumeEffect in the player's effect chain rather than
  // player.setGain() - setGain() only works if the underlying JavaSound line
  // exposes a MASTER_GAIN FloatControl, which PulseAudio's JavaSound bridge
  // commonly doesn't expose, so setGain() silently no-ops on many Linux
  // machines. Read by the VOLUME HUD badge (toggle: V).
  //
  // Minim runs the effect chain BEFORE it fills player.left/right/mix (its
  // playback loop is read, process effects, write, broadcast), so those
  // buffers hold the song after this volume. At 5% volume every level
  // threshold in the scenes (analyzer.master > 0.05 and friends) never
  // fired. Analysis therefore reads the player through heardAtFullVolume(),
  // which divides the volume back out. The samples are still floats at that
  // point, so nothing is lost, and the visuals look the same at any volume.
  float volume = 1.0;
  DevVolumeEffect volumeEffect;
  static final float QUIETEST_UNDONE_VOLUME = 0.01; // below this the song is silent anyway
  private AudioPlayer playerSeenAtFullVolume;
  private ScaledAudioBuffer mixAtFullVolume, leftAtFullVolume, rightAtFullVolume;

  // One of the player's buffers with the playback volume undone.
  private AudioBuffer heardAtFullVolume(AudioBuffer playerBuffer) {
    if (player != playerSeenAtFullVolume) {
      playerSeenAtFullVolume = player;
      mixAtFullVolume   = new ScaledAudioBuffer(player.mix);
      leftAtFullVolume  = new ScaledAudioBuffer(player.left);
      rightAtFullVolume = new ScaledAudioBuffer(player.right);
    }
    float undoVolume = 1.0 / max(volume, QUIETEST_UNDONE_VOLUME);
    mixAtFullVolume.gain = leftAtFullVolume.gain = rightAtFullVolume.gain = undoVolume;
    if (playerBuffer == player.left)  return leftAtFullVolume;
    if (playerBuffer == player.right) return rightAtFullVolume;
    return mixAtFullVolume;
  }

  void setVolume(float v) {
    volume = constrain(v, 0.0, 2.0);
    if (volumeEffect != null) volumeEffect.gain = volume;
  }

  // Steps by a flat percentage-point amount (e.g. +5/-5), snapped to the
  // nearest whole percent so repeated presses land on clean numbers (5%,
  // 10%, 15%...) instead of drifting into decimals.
  void nudgeVolume(float deltaPercent) {
    float pct = round(volume * 100 + deltaPercent);
    setVolume(pct / 100.0);
    println("[Audio] volume -> " + nf(volume * 100, 0, 0) + "%");
  }

  // Quiet enough to go unnoticed, loud enough that beats still register.
  final float SMOKE_TEST_VOLUME_PERCENT = 1;

  // Dev shortcut: if .devvolume exists in the sketch dir, start playback at
  // that listening volume (0-100%) instead of full blast - handy for
  // running locally at ~5% while you keep working.
  //   echo 5 > Music_Visualizer_CK/.devvolume
  void applyDevVolume() {
    try {
      java.io.File devVol = new java.io.File(sketchPath(".devvolume"));
      if (!devVol.exists()) {
        // Smoke tests never need to be heard. A fresh checkout or git worktree
        // has no .devvolume (it is gitignored), and full volume nearly hurt
        // the user's ears on 2026-12-12. Not 0: the volume scales the samples
        // the FFT and beat detection read, so silence would skip every
        // beat-reaction path the smoke test is meant to exercise.
        if (SMOKE_TEST_MODE) {
          setVolume(SMOKE_TEST_VOLUME_PERCENT / 100.0);
          println("[Audio] smoke test volume: " + nf(SMOKE_TEST_VOLUME_PERCENT, 0, 1) + "%");
        }
        return;
      }
      String raw = join(loadStrings(devVol.getAbsolutePath()), "").trim();
      float pct = Float.parseFloat(raw);
      setVolume(pct / 100.0);
      println("[Audio] DEVVOLUME: " + nf(pct, 0, 1) + "%");
    } catch (Exception e) { /* ignore - missing or malformed file */ }
  }

  void nudgeDeviceGain(float factor) {
    deviceInputGain = constrain(deviceInputGain * factor, 1.0f, 200.0f);
    manualGainLock = true;
    System.out.println("[Audio] manual gain -> ×" + nf(deviceInputGain, 0, 1));
  }
  void unlockDeviceGain() {
    manualGainLock = false;
    System.out.println("[Audio] AGC re-enabled");
  }

  // Runtime switches own their Minim explicitly. Using its service provider
  // avoids registering a new Processing dispose callback on a worker thread.
  Audio(PApplet applet) {
    minim = new Minim(new ddf.minim.javasound.JSMinim(applet));
  }

  void configureFile(int bandsPerOctave) {
    volumeEffect = new DevVolumeEffect(volume);
    player.addEffect(volumeEffect);
    beat = makeBeatDetector(player.sampleRate());
    fft = new FFT(player.bufferSize(), player.sampleRate());
    fft.logAverages(22, bandsPerOctave);
  }

  // Constructor for FILE INPUT (original behavior)
  Audio(PApplet applet, String songToVisualize, int bandsPerOctave) {
    this(applet, songToVisualize, bandsPerOctave, false, -1);
  }

  // Constructor for DEVICE INPUT
  Audio(PApplet applet, String songToVisualize, int bandsPerOctave, boolean useDeviceInput, int deviceIndex) {
    minim = new Minim(applet);
    this.isUsingDeviceInput = useDeviceInput;
    this.audioInput = null;
    this.player = null;

    if (!useDeviceInput) {
      // FILE INPUT MODE
      inputMode = "FILE";
      try {
        player = minim.loadFile(songToVisualize);
      } catch (Throwable t) {
        System.err.println("[Audio] Minim threw loading " + songToVisualize + ": " + t.getMessage());
        player = null;
      }
      if (player == null) return;
      configureFile(bandsPerOctave);
      applyDevVolume();
      player.play();
    } else {
      // DEVICE INPUT MODE
      inputMode = "DEVICE";
      try {
        // Route Minim through chosen Mixer if selector has a pick; else fall
        // back to JVM default. Cross-platform: Linux=PulseAudio monitors,
        // Windows=Stereo Mix / VB-Cable, macOS=BlackHole.
        String chosenName = "system default";
        if (config != null && config.audioDeviceSelector != null) {
          Mixer.Info info = config.audioDeviceSelector.getSelectedMixerInfo();
          if (info != null) {
            try {
              minim.setInputMixer(AudioSystem.getMixer(info));
              chosenName = info.getName();
            } catch (Throwable t) {
              System.err.println("[Audio] setInputMixer failed for " + info.getName() + ": " + t.getMessage());
            }
          }
        }

        audioInput = minim.getLineIn(Minim.STEREO, FALLBACK_BUFFER_SIZE, FALLBACK_SAMPLE_RATE);

        // Analysis chain is built even when the line failed to open, so this
        // instance still works as a last-resort "idle pulse only" source
        // (see forward()). Callers detect the failure via audioInput == null.
        beat = makeBeatDetector(audioInput != null ? audioInput.sampleRate() : FALLBACK_SAMPLE_RATE);
        if (audioInput == null) {
          System.err.println("[Audio] Failed to open audio input device: " + chosenName);
          fft = new FFT(FALLBACK_BUFFER_SIZE, FALLBACK_SAMPLE_RATE);
        } else {
          System.out.println("[Audio] Opened device input: " + chosenName);
          fft = new FFT(audioInput.bufferSize(), audioInput.sampleRate());
        }
        fft.logAverages(22, bandsPerOctave);

        // Scene code reads `audio.player.left/right/mix/bufferSize/position`
        // directly. Load a silent stub so those calls return zero buffers
        // instead of NPE'ing in DEVICE mode. Stub stays paused + muted, so
        // no audible output and no FFT contention with device input.
        try {
          String stub = sketchPath("data/smoke-test.wav");
          player = minim.loadFile(stub);
          if (player != null) {
            player.mute();
            // Don't call play() - left/right buffers stay zero, position() = 0.
          }
        } catch (Throwable t) {
          System.err.println("[Audio] Could not load silent stub player: " + t.getMessage());
        }
      } catch (Throwable t) {
        System.err.println("[Audio] Error initializing device input: " + t.getMessage());
        t.printStackTrace();
      }
    }
  }

  /**
   * Get the appropriate audio buffer for FFT analysis.
   * Returns player.mix for file input, audioInput.mix for device input.
   */
  private AudioBuffer getAudioBuffer() {
    if (analysisOverride != null) return analysisOverride;
    if (!isUsingDeviceInput && player != null) {
      return heardAtFullVolume(player.mix);
    } else if (isUsingDeviceInput && audioInput != null) {
      return audioInput.mix;
    }
    return null;
  }

  // Public so callers can run beat detection on whichever buffer is active.
  AudioBuffer getActiveBuffer() {
    return getAudioBuffer();
  }

  // Active buffers - file player when in FILE mode, audioInput when capturing
  // from a device. Use these in scenes instead of `audio.player.left` so
  // oscilloscope/waveform scenes work in both modes.
  AudioBuffer left() {
    if (analysisOverride != null) return analysisOverride;
    if (isUsingDeviceInput && audioInput != null) return audioInput.left;
    return player != null ? heardAtFullVolume(player.left) : null;
  }
  AudioBuffer right() {
    if (analysisOverride != null) return analysisOverride;
    if (isUsingDeviceInput && audioInput != null) return audioInput.right;
    return player != null ? heardAtFullVolume(player.right) : null;
  }
  AudioBuffer mix() {
    return getAudioBuffer();
  }
  int bufferSize() {
    if (isUsingDeviceInput && audioInput != null) return audioInput.bufferSize();
    return player != null ? player.bufferSize() : 0;
  }
  // Per-sample value - applies device gain so waveform scenes pop with quiet
  // monitor sources too.
  float leftSample(int i) {
    AudioBuffer b = left();
    if (b == null) return 0;
    float v = b.get(i);
    return isUsingDeviceInput ? v * deviceInputGain : v;
  }
  float rightSample(int i) {
    AudioBuffer b = right();
    if (b == null) return 0;
    float v = b.get(i);
    return isUsingDeviceInput ? v * deviceInputGain : v;
  }

  // The samples beat detection sees this tick (device input: gain-scaled),
  // for debug views that analyse the same audio. May be null.
  float[] analysisSamples() {
    if (isUsingDeviceInput && analysisOverride == null && _scaled != null) return _scaled;
    AudioBuffer buffer = getAudioBuffer();
    return buffer != null ? buffer.toArray() : null;
  }

  float analysisSampleRate() {
    if (analysisOverride != null) return analysisOverrideSampleRate;
    if (isUsingDeviceInput) return audioInput != null ? audioInput.sampleRate() : FALLBACK_SAMPLE_RATE;
    return player != null ? player.sampleRate() : FALLBACK_SAMPLE_RATE;
  }

  // Run another detector on exactly the audio the main one sees (BeatDebugScene
  // compares the old Minim detector with the beat clock this way).
  void detectBeatWith(BeatDetect other) {
    if (other == null) return;
    if (isUsingDeviceInput && analysisOverride == null && _scaled != null) { other.detect(_scaled); return; }
    AudioBuffer buffer = getAudioBuffer();
    if (buffer != null) other.detect(buffer);
  }

  void detectBeat() {
    if (beat == null) return;
    if (isUsingDeviceInput && analysisOverride == null && _scaled != null) {
      beat.detect(_scaled);   // also covers the idle pulse when no line is open
      return;
    }
    AudioBuffer buffer = getAudioBuffer();
    if (buffer != null) beat.detect(buffer);
  }

  // True when audio is "playing" - file is mid-track, or device input is open
  // and listening. Lets callers skip the player.isPlaying() NPE in DEVICE mode.
  boolean isPlaying() {
    if (isUsingDeviceInput) return audioInput != null;
    return player != null && player.isPlaying();
  }

  // Minim's AudioPlayer.isPlaying() is unreliable at EOF - has been observed to
  // keep returning true after the last sample drained. Auto-advance polling
  // isPlaying() alone misses the end-of-track and the show goes silent.
  // This combines both signals: true when track ran out OR was paused at end.
  boolean isPlaybackComplete() {
    if (isUsingDeviceInput) return false;       // device input never ends
    if (player == null) return true;            // closed/torn-down counts as done
    int len = player.length();
    int pos = player.position();
    // Unknown duration disables only the position check. A stopped decoder
    // still signals EOF when the caller expects playback.
    // 250ms tolerance for Minim's per-buffer position jitter at EOF.
    if (len > 0 && pos >= len - 250) return true;
    return !player.isPlaying();
  }

  void forward() {
    AudioBuffer buffer = getAudioBuffer();
    if (fft == null) return;
    boolean captureLineMissing = isUsingDeviceInput && buffer == null;
    if (buffer == null && !captureLineMissing) return;

    if (isUsingDeviceInput && analysisOverride == null) {
      // Live mode following one music player: its own stream replaces the
      // full mix (PlayerAudioCapture.pde); the mix line stays open as fallback.
      boolean followingPlayer = playerCapture != null && playerCapture.isFollowing();
      if (followingPlayer) captureLineMissing = false;
      int n = (captureLineMissing || buffer == null) ? FALLBACK_BUFFER_SIZE : buffer.size();
      if (_scaled == null || _scaled.length != n) _scaled = new float[n];
      if (followingPlayer) {
        if (_playerBlock == null || _playerBlock.length != n) _playerBlock = new float[n];
        playerCapture.copyLatestBlock(_playerBlock);
      }
      selectedPlayer = followingPlayer;
      float energy = 0;
      float framePeak = 0;
      for (int i = 0; i < n && !captureLineMissing; i++) {
        float v = followingPlayer ? _playerBlock[i] : buffer.get(i);
        _scaled[i] = v;
        energy += v*v;
        if (v < 0) v = -v;
        if (v > framePeak) framePeak = v;
      }

      rawPeak = framePeak;
      rawRms = sqrt(energy / n);
      mixRms = followingPlayer && buffer != null ? buffer.level() : rawRms;
      if (framePeak < SILENCE_PEAK_THRESHOLD) _silentTicks++;
      else _silentTicks = 0;
      boolean fallbackAllowed = config != null && config.IDLE_PULSE_ON_SIGNAL_LOSS;
      boolean wasIdlePulseActive = idlePulseActive;
      idlePulseActive = fallbackAllowed
                        && (captureLineMissing || _silentTicks > SILENT_TICKS_BEFORE_IDLE_PULSE);
      if (idlePulseActive != wasIdlePulseActive) {
        System.out.println(idlePulseActive
          ? "[Audio] NO SIGNAL on live input - idle pulse engaged so visuals keep moving"
          : "[Audio] live input signal is back - idle pulse off");
      }
      if (idlePulseActive || liveQuiet()) {
        if (idlePulseActive) fillIdlePulse(_scaled, fft.timeSize(), captureLineMissing ? FALLBACK_SAMPLE_RATE : audioInput.sampleRate());
        else java.util.Arrays.fill(_scaled, 0);
        fft.forward(_scaled);
        updateBandMax();
        return;
      }
      // AGC: track recent peak (slow attack/release), aim its scaled value
      // at ~0.6. Clamp gain so silence doesn't blow up to noise-amp.
      _recentPeak = max(framePeak, _recentPeak * 0.995f);
      if (_recentPeak > 0.0005f && !manualGainLock) {
        float target = 0.85f / _recentPeak;
        deviceInputGain += (target - deviceInputGain) * 0.2f;
      }
      deviceInputGain = constrain(deviceInputGain, 1.0f, 200.0f);
      for (int i = 0; i < n; i++) _scaled[i] *= deviceInputGain;
      fft.forward(_scaled);
    } else {
      fft.forward(buffer);
    }
    updateBandMax();
  }

  private void updateBandMax() {
    if (_bandMax == null) _bandMax = new float[fft.avgSize()];
    // Faster decay (0.99 ≈ 1.1s halflife) lets quiet sources reach 1.0
    // normalized within a couple seconds instead of staying flat.
    float decay = isUsingDeviceInput ? 0.99f : 0.997f;
    for (int i = 0; i < fft.avgSize(); i++) {
      _bandMax[i] = max(_bandMax[i] * decay, fft.getAvg(i));
    }
  }

  // Synthetic stand-in signal for when the live input is dead: a soft kick
  // on every beat plus three quiet tones that swell in and out at unrelated
  // speeds, so bass, mid and high bands all keep moving without looking like
  // a loop. Driven by wall-clock time so the beat stays steady at any FPS.
  private void fillIdlePulse(float[] out, int sampleCount, float sampleRate) {
    fillIdlePulseAt(out, sampleCount, sampleRate, System.nanoTime() / 1_000_000_000.0);
  }

  // Same pulse starting at a given time. The speed test (SpeedTestMode.pde)
  // feeds it pretend time so every run hears exactly the same audio.
  void fillIdlePulseAt(float[] out, int sampleCount, float sampleRate, double bufferStartSeconds) {
    for (int i = 0; i < out.length; i++) {
      if (i >= sampleCount) { out[i] = 0; continue; }
      double seconds          = bufferStartSeconds + i / (double) sampleRate;
      double secondsIntoBeat  = seconds % IDLE_PULSE_BEAT_SECONDS;
      double kickLoudness     = IDLE_PULSE_KICK_LEVEL * Math.exp(-secondsIntoBeat * IDLE_PULSE_KICK_DECAY_PER_SEC);
      double sample           = kickLoudness * Math.sin(TWO_PI * IDLE_PULSE_KICK_HZ * secondsIntoBeat);
      for (int tone = 0; tone < IDLE_PULSE_TONES_HZ.length; tone++) {
        double swell = 0.5 + 0.5 * Math.sin(TWO_PI * seconds / IDLE_PULSE_TONE_SWELL_SECS[tone]);
        sample += IDLE_PULSE_TONE_LEVEL * swell * Math.sin(TWO_PI * IDLE_PULSE_TONES_HZ[tone] * seconds);
      }
      out[i] = (float) sample;
    }
  }

  // Returns FFT band value normalised to ~0..1 relative to that band's recent peak.
  // Use this instead of fft.getAvg(band) to make scenes song-loudness-agnostic.
  float normalisedAvg(int band) {
    float raw = fft.getAvg(band);
    if (_bandMax == null || _bandMax[band] < 0.0001) return 0;
    return constrain(raw / _bandMax[band], 0, 1);
  }

  void play() {
    if (!isUsingDeviceInput && player != null) {
      player.play();
    }
    // Device input is always "playing" (listening)
  }

  void pause() {
    if (!isUsingDeviceInput && player != null) {
      player.pause();
    }
    // Cannot pause device input
  }

  void skip(int time) {
    if (!isUsingDeviceInput && player != null) {
      player.skip(time);
    }
    // Cannot skip device input
  }

  // NOTE: getPosition() only works for file input
  int getPosition() {
    if (!isUsingDeviceInput && player != null) {
      return player.position();
    }
    return 0; // Return 0 for device input (real-time, no position concept)
  }

  // NOTE: getLength() only works for file input
  int getLength() {
    if (!isUsingDeviceInput && player != null) {
      return player.length();
    }
    return 0; // Return 0 for device input (infinite/unknown length)
  }

  float getGain() {
    if (!isUsingDeviceInput && player != null) {
      return player.getGain();
    }
    return 1.0;
  }

  void setGain(float gain) {
    if (!isUsingDeviceInput && player != null) {
      player.setGain(gain);
    }
  }

  /**
   * Returns true if currently using device input instead of file input.
   */
  boolean isDeviceInput() {
    return isUsingDeviceInput;
  }

  /**
   * Returns the input mode string ("FILE" or "DEVICE")
   */
  String getInputMode() {
    return inputMode;
  }

  void stop() {
    // Explicit per-resource teardown before minim.stop(). minim.stop() alone
    // has been observed to leave file-mode AudioPlayer streams alive long
    // enough that a follow-up new Audio() overlaps two songs on output.
    if (player != null) {
      try { player.pause(); } catch (Throwable ignored) {}
      try { player.close(); } catch (Throwable ignored) {}
      player = null;
    }
    if (audioInput != null) {
      try { audioInput.close(); } catch (Throwable ignored) {}
      audioInput = null;
    }
    try { minim.stop(); } catch (Throwable ignored) {}
  }
}

// Linear sample-scale gain effect backing Audio.volume. Plugs into
// AudioSource's effect chain (which feeds the actual output line) rather
// than player.setGain() (which requires JavaSound MASTER_GAIN line support
// that PulseAudio's JavaSound bridge commonly doesn't expose). `gain` is
// mutated live by Audio.setVolume() - one instance lives for the player's
// whole lifetime.
class DevVolumeEffect implements AudioEffect {
  float gain;
  DevVolumeEffect(float gain) { this.gain = gain; }

  void process(float[] signal) {
    for (int i = 0; i < signal.length; i++) signal[i] *= gain;
  }

  void process(float[] signalLeft, float[] signalRight) {
    for (int i = 0; i < signalLeft.length; i++) {
      signalLeft[i]  *= gain;
      signalRight[i] *= gain;
    }
  }
}
// An audio buffer read through a gain: the instrument lab plays at the
// listening volume (quiet), but the analysis must see the sound at full
// level, exactly like the song player (see heardAtFullVolume). This undoes
// a volume for the analysis only.
class ScaledAudioBuffer implements AudioBuffer {
  final AudioBuffer source;
  float gain = 1;

  ScaledAudioBuffer(AudioBuffer source) { this.source = source; }

  int size() { return source.size(); }
  float get(int i) { return source.get(i) * gain; }
  float level() { return source.level() * gain; }
  float[] toArray() {
    float[] samples = source.toArray();
    for (int i = 0; i < samples.length; i++) samples[i] *= gain;
    return samples;
  }
}
