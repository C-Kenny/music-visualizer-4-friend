//! Audio file decoding with symphonia (stands in for Minim's loadFile /
//! JavaZoom MP3 decoding). Yields interleaved stereo f32 chunks.

use anyhow::{Context, Result, anyhow};
use std::fs::File;
use std::path::Path;
use symphonia::core::audio::sample::Sample;
use symphonia::core::codecs::audio::{AudioDecoder, AudioDecoderOptions};
use symphonia::core::errors::Error as SymError;
use symphonia::core::formats::probe::Hint;
use symphonia::core::formats::{FormatOptions, FormatReader, SeekMode, SeekTo, TrackType};
use symphonia::core::io::MediaSourceStream;
use symphonia::core::meta::MetadataOptions;
use symphonia::core::units::Time;

pub struct Decoder {
    format: Box<dyn FormatReader>,
    decoder: Box<dyn AudioDecoder>,
    track_id: u32,
    pub sample_rate: u32,
    pub total_frames: Option<u64>,
    scratch: Vec<f32>,
}

impl Decoder {
    pub fn open(path: &Path) -> Result<Decoder> {
        let file = File::open(path).with_context(|| format!("opening {}", path.display()))?;
        let mss = MediaSourceStream::new(Box::new(file), Default::default());
        let mut hint = Hint::new();
        if let Some(ext) = path.extension().and_then(|e| e.to_str()) {
            hint.with_extension(ext);
        }
        let format = symphonia::default::get_probe()
            .probe(
                &hint,
                mss,
                FormatOptions::default(),
                MetadataOptions::default(),
            )
            .with_context(|| format!("unsupported audio file {}", path.display()))?;
        let track = format
            .default_track(TrackType::Audio)
            .ok_or_else(|| anyhow!("no audio track in {}", path.display()))?;
        let params = track
            .codec_params
            .as_ref()
            .and_then(|p| p.audio())
            .ok_or_else(|| anyhow!("no audio codec parameters"))?
            .clone();
        let decoder = symphonia::default::get_codecs()
            .make_audio_decoder(&params, &AudioDecoderOptions::default())
            .context("no decoder for this audio codec")?;
        let sample_rate = params.sample_rate.unwrap_or(44100);
        let total_frames = track.num_frames;
        let track_id = track.id;
        Ok(Decoder {
            format,
            decoder,
            track_id,
            sample_rate,
            total_frames,
            scratch: Vec::new(),
        })
    }

    /// Next decoded chunk as interleaved stereo, or None at the end.
    pub fn next_chunk(&mut self) -> Option<Vec<f32>> {
        loop {
            let packet = match self.format.next_packet() {
                Ok(Some(p)) => p,
                Ok(None) => return None,
                Err(SymError::ResetRequired) => {
                    self.decoder.reset();
                    continue;
                }
                Err(_) => return None,
            };
            if packet.track_id != self.track_id {
                continue;
            }
            match self.decoder.decode(&packet) {
                Ok(buf) => {
                    let channels = buf.spec().channels().count().max(1);
                    let frames = buf.frames();
                    if self.sample_rate == 0 {
                        self.sample_rate = buf.spec().rate();
                    }
                    self.scratch.resize(buf.samples_interleaved(), f32::MID);
                    buf.copy_to_slice_interleaved(&mut self.scratch);
                    let mut out = Vec::with_capacity(frames * 2);
                    for f in 0..frames {
                        let l = self.scratch[f * channels];
                        let r = if channels > 1 {
                            self.scratch[f * channels + 1]
                        } else {
                            l
                        };
                        out.push(l);
                        out.push(r);
                    }
                    return Some(out);
                }
                Err(SymError::DecodeError(_)) => continue,
                Err(_) => return None,
            }
        }
    }

    /// Seek to `seconds` from the start. Returns the frame it landed on.
    pub fn seek(&mut self, seconds: f64) -> Option<u64> {
        let seconds = seconds.max(0.0);
        let time = Time::from_millis((seconds * 1000.0) as i64);
        match self.format.seek(
            SeekMode::Coarse,
            SeekTo::Time {
                time,
                track_id: Some(self.track_id),
            },
        ) {
            Ok(_) => {
                self.decoder.reset();
                Some((seconds * self.sample_rate as f64) as u64)
            }
            Err(_) => None,
        }
    }
}

/// Whole file in memory (headless runs).
pub fn decode_all(path: &Path) -> Result<(Vec<f32>, u32)> {
    let mut d = Decoder::open(path)?;
    let mut all = Vec::new();
    while let Some(chunk) = d.next_chunk() {
        all.extend_from_slice(&chunk);
    }
    Ok((all, d.sample_rate))
}
