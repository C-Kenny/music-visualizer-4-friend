//! Audio in and out. Stands in for Minim's AudioPlayer (file playback) and
//! AudioInput (live capture), with the part the visualizer relies on: the
//! most recent COMPLETE block of samples (player.left / right / mix), one
//! block at a time, like Minim. BeatClock counts blocks, so handing it a
//! sliding window every tick would make every tempo read wrong.
//!
//! Linux: cpal talks to ALSA, which PipeWire and PulseAudio both serve.

use crate::decode::{Decoder, decode_all};
use anyhow::{Context, Result, anyhow};
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{FromSample, Sample, SampleFormat, SizedSample, StreamConfig};
use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::mpsc::{Receiver, Sender, channel};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

/// Minim's default buffer size for loadFile().
pub const FILE_BLOCK: usize = 1024;
/// Live input block size (Audio.pde FALLBACK_BUFFER_SIZE, used by getLineIn).
pub const LIVE_BLOCK: usize = 2048;

/// The latest complete block, shared between the audio thread and the app.
pub struct Tap {
    block_size: usize,
    build_l: Vec<f32>,
    build_r: Vec<f32>,
    pub left: Vec<f32>,
    pub right: Vec<f32>,
    pub serial: u64,
    /// Mono mixes of blocks completed since the app last looked. Audio
    /// servers hand over sound in bursts, so several blocks can complete
    /// within one 60 Hz tick; the beat clock wants every one of them.
    pending_mix: std::collections::VecDeque<Vec<f32>>,
}

impl Tap {
    pub fn new(block_size: usize) -> Self {
        Tap {
            block_size,
            build_l: Vec::with_capacity(block_size),
            build_r: Vec::with_capacity(block_size),
            left: vec![0.0; block_size],
            right: vec![0.0; block_size],
            serial: 0,
            pending_mix: std::collections::VecDeque::new(),
        }
    }

    pub fn push(&mut self, l: f32, r: f32) {
        self.build_l.push(l);
        self.build_r.push(r);
        if self.build_l.len() == self.block_size {
            std::mem::swap(&mut self.left, &mut self.build_l);
            std::mem::swap(&mut self.right, &mut self.build_r);
            self.build_l.clear();
            self.build_r.clear();
            self.serial += 1;
            if self.pending_mix.len() >= 16 {
                self.pending_mix.pop_front();
            }
            self.pending_mix.push_back(
                self.left
                    .iter()
                    .zip(&self.right)
                    .map(|(l, r)| (l + r) * 0.5)
                    .collect(),
            );
        }
    }
}

/// One tick's view of the audio, copied out of the tap.
#[derive(Clone)]
pub struct Block {
    pub left: Vec<f32>,
    pub right: Vec<f32>,
    pub mix: Vec<f32>,
    /// Every block completed since the last tick, oldest first (mono mix).
    pub new_blocks: Vec<Vec<f32>>,
}

impl Block {
    fn from_tap(tap: &mut Tap) -> Block {
        let mix = tap
            .left
            .iter()
            .zip(&tap.right)
            .map(|(l, r)| (l + r) * 0.5)
            .collect();
        let new_blocks = tap.pending_mix.drain(..).collect();
        Block {
            left: tap.left.clone(),
            right: tap.right.clone(),
            mix,
            new_blocks,
        }
    }
}

pub fn rms(samples: &[f32]) -> f32 {
    if samples.is_empty() {
        return 0.0;
    }
    (samples.iter().map(|v| v * v).sum::<f32>() / samples.len() as f32).sqrt()
}

// ── Sources ────────────────────────────────────────────────────────────────

pub enum Source {
    File(FilePlayer),
    Live(LiveInput),
    Offline(OfflinePlayer),
}

impl Source {
    pub fn block(&self) -> Block {
        match self {
            Source::File(p) => Block::from_tap(&mut p.tap.lock().unwrap()),
            Source::Live(p) => Block::from_tap(&mut p.tap.lock().unwrap()),
            Source::Offline(p) => p.block(),
        }
    }
    pub fn sample_rate(&self) -> f32 {
        match self {
            Source::File(p) => p.sample_rate as f32,
            Source::Live(p) => p.sample_rate as f32,
            Source::Offline(p) => p.sample_rate as f32,
        }
    }
    pub fn block_size(&self) -> usize {
        match self {
            Source::Live(_) => LIVE_BLOCK,
            _ => FILE_BLOCK,
        }
    }
    pub fn is_live(&self) -> bool {
        matches!(self, Source::Live(_))
    }
    /// (position, length) in milliseconds, like player.position()/length().
    pub fn position_ms(&self) -> Option<(f64, f64)> {
        match self {
            Source::File(p) => p.position_ms(),
            Source::Offline(p) => Some(p.position_ms()),
            Source::Live(_) => None,
        }
    }
    pub fn finished(&self) -> bool {
        match self {
            Source::File(p) => p.finished(),
            Source::Offline(p) => p.finished(),
            Source::Live(_) => false,
        }
    }
    pub fn toggle_pause(&self) {
        if let Source::File(p) = self {
            p.toggle_pause();
        }
    }
    pub fn skip_ms(&self, ms: f64) {
        if let Source::File(p) = self {
            p.skip_ms(ms);
        }
    }
    pub fn nudge_volume(&self, percent: f32) {
        if let Source::File(p) = self {
            p.nudge_volume(percent);
        }
    }
    pub fn path(&self) -> String {
        match self {
            Source::File(p) => p.path.display().to_string(),
            Source::Offline(p) => p.path.display().to_string(),
            Source::Live(p) => p.device_name.clone(),
        }
    }
}

pub fn song_title(path: &Path) -> String {
    path.file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_default()
}

// ── File playback ──────────────────────────────────────────────────────────

enum Command {
    Seek(f64),
    Stop,
}

pub struct FilePlayer {
    pub path: PathBuf,
    pub sample_rate: u32,
    total_frames: Option<u64>,
    tap: Arc<Mutex<Tap>>,
    frames_played: Arc<AtomicU64>,
    paused: Arc<AtomicBool>,
    decoder_done: Arc<AtomicBool>,
    queue: Arc<Mutex<VecDeque<f32>>>,
    volume_bits: Arc<AtomicU32>,
    commands: Sender<Command>,
    _stream: cpal::Stream,
}

impl FilePlayer {
    pub fn open(path: &Path, device_hint: Option<&str>) -> Result<FilePlayer> {
        let decoder = Decoder::open(path)?;
        let sample_rate = decoder.sample_rate;
        let total_frames = decoder.total_frames;

        let tap = Arc::new(Mutex::new(Tap::new(FILE_BLOCK)));
        let queue = Arc::new(Mutex::new(VecDeque::<f32>::new()));
        let decoder_done = Arc::new(AtomicBool::new(false));
        let frames_played = Arc::new(AtomicU64::new(0));
        let paused = Arc::new(AtomicBool::new(false));
        let volume_bits = Arc::new(AtomicU32::new(1.0f32.to_bits()));
        let (tx, rx) = channel();

        spawn_decoder(
            decoder,
            rx,
            queue.clone(),
            decoder_done.clone(),
            frames_played.clone(),
            tap.clone(),
        );

        let host = cpal::default_host();
        let device = pick_device(&host, device_hint, false)?;
        let (config, format) = output_config(&device, sample_rate)?;
        let shared = OutputShared {
            queue: queue.clone(),
            tap: tap.clone(),
            frames_played: frames_played.clone(),
            paused: paused.clone(),
            volume_bits: volume_bits.clone(),
            src_rate: sample_rate as f64,
        };
        let stream = match format {
            SampleFormat::F32 => build_output::<f32>(&device, config, shared)?,
            SampleFormat::I16 => build_output::<i16>(&device, config, shared)?,
            SampleFormat::I32 => build_output::<i32>(&device, config, shared)?,
            SampleFormat::U16 => build_output::<u16>(&device, config, shared)?,
            other => return Err(anyhow!("unsupported output sample format {other}")),
        };
        stream.play().context("starting audio output")?;
        Ok(FilePlayer {
            path: path.to_path_buf(),
            sample_rate,
            total_frames,
            tap,
            frames_played,
            paused,
            decoder_done,
            queue,
            volume_bits,
            commands: tx,
            _stream: stream,
        })
    }

    fn position_ms(&self) -> Option<(f64, f64)> {
        let total = self.total_frames? as f64;
        let pos = self.frames_played.load(Ordering::Relaxed) as f64;
        let sr = self.sample_rate as f64;
        Some((pos / sr * 1000.0, total / sr * 1000.0))
    }

    fn finished(&self) -> bool {
        self.decoder_done.load(Ordering::Relaxed) && self.queue.lock().unwrap().is_empty()
    }

    fn toggle_pause(&self) {
        let now = !self.paused.load(Ordering::Relaxed);
        self.paused.store(now, Ordering::Relaxed);
    }

    fn skip_ms(&self, ms: f64) {
        let pos = self.frames_played.load(Ordering::Relaxed) as f64 / self.sample_rate as f64;
        let _ = self.commands.send(Command::Seek(pos + ms / 1000.0));
    }

    /// Audio.nudgeVolume: percent steps, 0..200 %. Analysis hears full volume.
    fn nudge_volume(&self, percent: f32) {
        let v = f32::from_bits(self.volume_bits.load(Ordering::Relaxed));
        let pct = (v * 100.0 + percent).round().clamp(0.0, 200.0);
        self.volume_bits
            .store((pct / 100.0).to_bits(), Ordering::Relaxed);
        println!("[Audio] volume -> {pct}%");
    }
}

impl Drop for FilePlayer {
    fn drop(&mut self) {
        let _ = self.commands.send(Command::Stop);
    }
}

fn spawn_decoder(
    mut decoder: Decoder,
    rx: Receiver<Command>,
    queue: Arc<Mutex<VecDeque<f32>>>,
    done: Arc<AtomicBool>,
    frames_played: Arc<AtomicU64>,
    tap: Arc<Mutex<Tap>>,
) {
    // Keep about half a second decoded ahead of the speakers.
    let ahead = decoder.sample_rate as usize; // samples (stereo) = 0.5 s
    thread::spawn(move || {
        loop {
            while let Ok(cmd) = rx.try_recv() {
                match cmd {
                    Command::Stop => return,
                    Command::Seek(seconds) => {
                        if let Some(frame) = decoder.seek(seconds) {
                            let mut q = queue.lock().unwrap();
                            q.clear();
                            frames_played.store(frame, Ordering::Relaxed);
                            done.store(false, Ordering::Relaxed);
                            drop(q);
                            let _ = &tap;
                        }
                    }
                }
            }
            let queued = queue.lock().unwrap().len();
            if queued >= ahead || done.load(Ordering::Relaxed) {
                thread::sleep(Duration::from_millis(5));
                continue;
            }
            match decoder.next_chunk() {
                Some(chunk) => queue.lock().unwrap().extend(chunk),
                None => done.store(true, Ordering::Relaxed),
            }
        }
    });
}

struct OutputShared {
    queue: Arc<Mutex<VecDeque<f32>>>,
    tap: Arc<Mutex<Tap>>,
    frames_played: Arc<AtomicU64>,
    paused: Arc<AtomicBool>,
    volume_bits: Arc<AtomicU32>,
    src_rate: f64,
}

fn build_output<T>(
    device: &cpal::Device,
    config: StreamConfig,
    s: OutputShared,
) -> Result<cpal::Stream>
where
    T: SizedSample + FromSample<f32>,
{
    let channels = config.channels as usize;
    let ratio = s.src_rate / config.sample_rate as f64; // source frames per output frame
    // Linear resampler state: the two source frames we sit between.
    let mut prev = (0.0f32, 0.0f32);
    let mut next = (0.0f32, 0.0f32);
    let mut frac = 1.0f64; // start by pulling a frame
    let stream = device.build_output_stream(
        config,
        move |out: &mut [T], _| {
            let volume = f32::from_bits(s.volume_bits.load(Ordering::Relaxed));
            if s.paused.load(Ordering::Relaxed) {
                for v in out.iter_mut() {
                    *v = T::EQUILIBRIUM;
                }
                return;
            }
            let mut q = s.queue.lock().unwrap();
            let mut tap = s.tap.lock().unwrap();
            let mut pulled = 0u64;
            for frame in out.chunks_mut(channels) {
                while frac >= 1.0 {
                    frac -= 1.0;
                    prev = next;
                    if q.len() >= 2 {
                        let l = q.pop_front().unwrap();
                        let r = q.pop_front().unwrap();
                        next = (l, r);
                        tap.push(l, r);
                        pulled += 1;
                    } else {
                        next = (0.0, 0.0);
                    }
                }
                let t = frac as f32;
                let l = (prev.0 + (next.0 - prev.0) * t) * volume;
                let r = (prev.1 + (next.1 - prev.1) * t) * volume;
                frac += ratio;
                for (c, v) in frame.iter_mut().enumerate() {
                    let x = if c % 2 == 0 { l } else { r };
                    *v = T::from_sample(x.clamp(-1.0, 1.0));
                }
            }
            s.frames_played.fetch_add(pulled, Ordering::Relaxed);
        },
        |e| eprintln!("[Audio] output error: {e}"),
        None,
    )?;
    Ok(stream)
}

fn output_config(device: &cpal::Device, want_rate: u32) -> Result<(StreamConfig, SampleFormat)> {
    // Prefer a stereo f32 config at the file's own rate (no resampling).
    let mut best = None;
    if let Ok(configs) = device.supported_output_configs() {
        for range in configs {
            if let Some(c) = range.try_with_sample_rate(want_rate) {
                let score = (c.channels() == 2) as i32 * 2
                    + (c.sample_format() == SampleFormat::F32) as i32;
                if best.as_ref().map(|(s, _)| score > *s).unwrap_or(true) {
                    best = Some((score, c));
                }
            }
        }
    }
    let supported = match best {
        Some((_, c)) => c,
        None => device.default_output_config().context("no output config")?,
    };
    let format = supported.sample_format();
    Ok((supported.config(), format))
}

/// A device by name (substring of its id or description), else the default.
/// With PULSE_SOURCE set (run.sh live does that), prefer the ALSA "pulse"
/// device so the PipeWire/PulseAudio monitor of the speakers is captured.
fn pick_device(host: &cpal::Host, hint: Option<&str>, input: bool) -> Result<cpal::Device> {
    let wanted = hint.map(|h| h.to_string()).or_else(|| {
        if input && std::env::var("PULSE_SOURCE").is_ok() {
            Some("pulse".to_string())
        } else {
            None
        }
    });
    if let Some(name) = wanted {
        let name_l = name.to_lowercase();
        if let Ok(devices) = host.devices() {
            for d in devices {
                let id = d.id().map(|i| i.to_string()).unwrap_or_default();
                let desc = d.description().map(|x| x.to_string()).unwrap_or_default();
                let usable = if input {
                    d.default_input_config().is_ok()
                } else {
                    d.default_output_config().is_ok()
                };
                if usable
                    && (id.to_lowercase().contains(&name_l)
                        || desc.to_lowercase().contains(&name_l))
                {
                    return Ok(d);
                }
            }
        }
        eprintln!("[Audio] no device matching '{name}', using the default");
    }
    let d = if input {
        host.default_input_device()
    } else {
        host.default_output_device()
    };
    d.ok_or_else(|| {
        anyhow!(
            "no default {} audio device",
            if input { "input" } else { "output" }
        )
    })
}

pub fn list_devices() {
    let host = cpal::default_host();
    match host.devices() {
        Ok(devices) => {
            for d in devices {
                let id = d.id().map(|i| i.to_string()).unwrap_or_default();
                let desc = d.description().map(|x| x.to_string()).unwrap_or_default();
                let dir = match (
                    d.default_input_config().is_ok(),
                    d.default_output_config().is_ok(),
                ) {
                    (true, true) => "in+out",
                    (true, false) => "in",
                    (false, true) => "out",
                    _ => "-",
                };
                println!("{dir:7} {id}  ({desc})");
            }
        }
        Err(e) => eprintln!("cannot list audio devices: {e}"),
    }
}

// ── Live input ─────────────────────────────────────────────────────────────

pub struct LiveInput {
    pub sample_rate: u32,
    pub device_name: String,
    tap: Arc<Mutex<Tap>>,
    _stream: cpal::Stream,
}

impl LiveInput {
    pub fn open(device_hint: Option<&str>) -> Result<LiveInput> {
        let host = cpal::default_host();
        let device = pick_device(&host, device_hint, true)?;
        let device_name = device
            .description()
            .map(|d| d.to_string())
            .unwrap_or_else(|_| "input".into());
        let supported = device.default_input_config().context("no input config")?;
        let format = supported.sample_format();
        let config: StreamConfig = supported.config();
        let sample_rate = config.sample_rate;
        let tap = Arc::new(Mutex::new(Tap::new(LIVE_BLOCK)));
        let stream = match format {
            SampleFormat::F32 => build_input::<f32>(&device, config, tap.clone())?,
            SampleFormat::I16 => build_input::<i16>(&device, config, tap.clone())?,
            SampleFormat::I32 => build_input::<i32>(&device, config, tap.clone())?,
            SampleFormat::U16 => build_input::<u16>(&device, config, tap.clone())?,
            other => return Err(anyhow!("unsupported input sample format {other}")),
        };
        stream.play().context("starting audio capture")?;
        println!("[Audio] listening to {device_name} at {sample_rate} Hz");
        Ok(LiveInput {
            sample_rate,
            device_name,
            tap,
            _stream: stream,
        })
    }
}

fn build_input<T>(
    device: &cpal::Device,
    config: StreamConfig,
    tap: Arc<Mutex<Tap>>,
) -> Result<cpal::Stream>
where
    T: SizedSample,
    f32: FromSample<T>,
{
    let channels = config.channels as usize;
    let stream = device.build_input_stream(
        config,
        move |data: &[T], _| {
            let mut tap = tap.lock().unwrap();
            for frame in data.chunks(channels) {
                let l = f32::from_sample(frame[0]);
                let r = if channels > 1 {
                    f32::from_sample(frame[1])
                } else {
                    l
                };
                tap.push(l, r);
            }
        },
        |e| eprintln!("[Audio] input error: {e}"),
        None,
    )?;
    Ok(stream)
}

// ── Offline (headless) ─────────────────────────────────────────────────────

/// The whole song in memory, read at a pretend time: headless runs need no
/// sound card and land on the same blocks every run.
pub struct OfflinePlayer {
    pub path: PathBuf,
    pub sample_rate: u32,
    samples: Vec<f32>,
    now_seconds: f64,
    last_block: std::cell::Cell<usize>,
}

impl OfflinePlayer {
    /// Audio.pde's idle pulse as a song: a soft kick at 120 BPM plus three
    /// tones that swell at unrelated speeds, so bass, mid and high all move.
    /// What the Java smoke test plays; needs no audio file.
    pub fn test_signal(seconds: f64) -> OfflinePlayer {
        const SR: u32 = 44100;
        const BEAT: f64 = 0.5;
        const KICK_HZ: f64 = 55.0;
        const KICK_LEVEL: f64 = 0.6;
        const KICK_DECAY: f64 = 9.0;
        const TONE_LEVEL: f64 = 0.12;
        const TONES: [f64; 3] = [220.0, 880.0, 3520.0];
        const SWELLS: [f64; 3] = [7.0, 11.0, 5.0];
        let n = (seconds * SR as f64) as usize;
        let mut samples = Vec::with_capacity(n * 2);
        for i in 0..n {
            let t = i as f64 / SR as f64;
            let into = t % BEAT;
            let mut v = KICK_LEVEL
                * (-into * KICK_DECAY).exp()
                * (std::f64::consts::TAU * KICK_HZ * into).sin();
            for k in 0..3 {
                let swell = 0.5 + 0.5 * (std::f64::consts::TAU * t / SWELLS[k]).sin();
                v += TONE_LEVEL * swell * (std::f64::consts::TAU * TONES[k] * t).sin();
            }
            samples.push(v as f32);
            samples.push(v as f32);
        }
        OfflinePlayer {
            path: PathBuf::from("test signal"),
            sample_rate: SR,
            samples,
            now_seconds: 0.0,
            last_block: std::cell::Cell::new(0),
        }
    }

    pub fn open(path: &Path) -> Result<OfflinePlayer> {
        let (samples, sample_rate) = decode_all(path)?;
        if samples.is_empty() {
            return Err(anyhow!("{} decoded to no samples", path.display()));
        }
        Ok(OfflinePlayer {
            path: path.to_path_buf(),
            sample_rate,
            samples,
            now_seconds: 0.0,
            last_block: std::cell::Cell::new(0),
        })
    }

    pub fn set_time(&mut self, seconds: f64) {
        self.now_seconds = seconds;
    }

    fn frames(&self) -> usize {
        self.samples.len() / 2
    }

    fn block(&self) -> Block {
        // The newest block that has fully "played" by now.
        let played = (self.now_seconds * self.sample_rate as f64) as usize;
        let complete = played / FILE_BLOCK;
        let mut left = vec![0.0; FILE_BLOCK];
        let mut right = vec![0.0; FILE_BLOCK];
        if complete > 0 {
            let start = (complete - 1) * FILE_BLOCK;
            for i in 0..FILE_BLOCK {
                let f = start + i;
                if f < self.frames() {
                    left[i] = self.samples[f * 2];
                    right[i] = self.samples[f * 2 + 1];
                }
            }
        }
        let mix: Vec<f32> = left
            .iter()
            .zip(&right)
            .map(|(l, r)| (l + r) * 0.5)
            .collect();
        let mut new_blocks = Vec::new();
        for b in self.last_block.get() + 1..=complete {
            let start = (b - 1) * FILE_BLOCK;
            new_blocks.push(
                (0..FILE_BLOCK)
                    .map(|i| {
                        let f = start + i;
                        if f < self.frames() {
                            (self.samples[f * 2] + self.samples[f * 2 + 1]) * 0.5
                        } else {
                            0.0
                        }
                    })
                    .collect(),
            );
        }
        self.last_block.set(complete.max(self.last_block.get()));
        Block {
            left,
            right,
            mix,
            new_blocks,
        }
    }

    fn position_ms(&self) -> (f64, f64) {
        let len = self.frames() as f64 / self.sample_rate as f64 * 1000.0;
        ((self.now_seconds * 1000.0).min(len), len)
    }

    fn finished(&self) -> bool {
        self.now_seconds * self.sample_rate as f64 >= self.frames() as f64
    }
}
