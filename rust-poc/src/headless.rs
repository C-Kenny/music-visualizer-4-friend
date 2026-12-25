//! Headless run: no window, no sound card. Plays a song at a pretend clock,
//! renders every frame on the GPU (or a software GPU such as llvmpipe) and
//! saves PNGs, then prints what the audio analysis saw. For CI and for
//! checking a change without a screen.

use crate::gfx::{Gpu, Painter, Quality, save_png};
use crate::sim::{Key, Sim};
use std::path::PathBuf;
use std::time::Instant;

pub struct HeadlessOptions {
    pub frames: u32,
    pub fps: f32,
    pub size: (u32, u32),
    pub out: Option<PathBuf>,
    pub every: u32,
    pub quality: Option<Quality>,
    pub render_scale: Option<f32>,
    /// (frame, key) pairs pressed before that frame draws.
    pub keys: Vec<(u32, Key)>,
}

pub fn painter(quality: Option<Quality>) -> anyhow::Result<(Painter, Quality)> {
    let gpu = Gpu::new(Gpu::new_instance(), None, true)?;
    let q = quality.unwrap_or(Quality::High);
    println!("[GPU] {} - quality {:?}", gpu.describe(), q);
    Ok((Painter::new(gpu, q), q))
}

pub fn run(mut sim: Sim, o: HeadlessOptions) -> anyhow::Result<()> {
    if let Some(dir) = &o.out {
        std::fs::create_dir_all(dir)?;
    }
    let (mut pg, q) = painter(o.quality)?;
    let scale = o.render_scale.unwrap_or(q.render_scale());
    let started = Instant::now();
    let mut render_secs = 0.0f64;
    let mut worst = 0.0f64;
    let mut cpu_secs = 0.0f64;
    let (mut bass, mut mid, mut high, mut level) = (0.0f64, 0.0f64, 0.0f64, 0.0f64);
    for frame in 0..o.frames {
        for (_, k) in o.keys.iter().filter(|(f, _)| *f == frame) {
            sim.key(*k, o.size.0 as f32);
        }
        let t0 = Instant::now();
        pg.begin(o.size.0, o.size.1, scale);
        sim.frame(frame as f64 / o.fps as f64, &mut pg);
        cpu_secs += t0.elapsed().as_secs_f64();
        let mut enc = pg.gpu.device.create_command_encoder(&Default::default());
        pg.finish(&mut enc);
        pg.gpu.queue.submit([enc.finish()]);
        let _ = pg.gpu.device.poll(wgpu::PollType::wait_indefinitely());
        let dt = t0.elapsed().as_secs_f64();
        render_secs += dt;
        worst = worst.max(dt);
        let a = sim.analysis();
        bass += a.bass as f64;
        mid += a.mid as f64;
        high += a.high as f64;
        level += a.master as f64;
        if let Some(dir) = &o.out {
            if o.every > 0 && (frame + 1) % o.every == 0 {
                let (w, h) = pg.output_size();
                save_png(
                    &dir.join(format!("frame_{:05}.png", frame + 1)),
                    w,
                    h,
                    &pg.read_output(),
                )?;
            }
        }
    }
    let n = o.frames.max(1) as f64;
    let a = sim.analysis();
    let (w, h) = pg.output_size();
    println!("frames        {}", o.frames);
    println!("logic ticks   {}", sim.ticks);
    println!("beats         {}", sim.beats);
    println!(
        "tempo         {:.1} BPM{}",
        a.bpm,
        if a.tempo_locked { " (locked)" } else { "" }
    );
    println!(
        "avg bands     bass {:.3}  mid {:.3}  high {:.3}  level {:.4}",
        bass / n,
        mid / n,
        high / n,
        level / n
    );
    for (k, v) in sim.scene().stats() {
        println!("{k:<13} {v:.2}");
    }
    println!(
        "render        {:.2} ms/frame average, {:.2} ms worst ({w}x{h}, CPU + GPU, waits for each frame)",
        render_secs / n * 1000.0,
        worst * 1000.0
    );
    println!(
        "  of which     {:.2} ms/frame building the frame on the CPU",
        cpu_secs / n * 1000.0
    );
    println!("wall time     {:.2} s", started.elapsed().as_secs_f64());
    Ok(())
}

#[cfg(test)]
mod tests {
    use crate::sim::{Key, Mode, Options, Sim};

    /// A 16-bit stereo WAV with a kick on every beat at `bpm`.
    fn write_click_track(path: &std::path::Path, bpm: f64, seconds: f64) {
        let sr = 44100u32;
        let n = (seconds * sr as f64) as usize;
        let mut data = Vec::with_capacity(n * 4);
        let beat = 60.0 / bpm;
        for i in 0..n {
            let t = i as f64 / sr as f64;
            let ib = t % beat;
            let kick = (-ib * 18.0).exp()
                * (std::f64::consts::TAU * (50.0 + 80.0 * (-ib * 30.0).exp()) * ib).sin();
            let tone = 0.1 * (std::f64::consts::TAU * 440.0 * t).sin();
            let v = ((kick * 0.7 + tone) * 30000.0) as i16;
            data.extend_from_slice(&v.to_le_bytes());
            data.extend_from_slice(&v.to_le_bytes());
        }
        let mut f = Vec::new();
        f.extend_from_slice(b"RIFF");
        f.extend_from_slice(&(36 + data.len() as u32).to_le_bytes());
        f.extend_from_slice(b"WAVEfmt ");
        f.extend_from_slice(&16u32.to_le_bytes());
        f.extend_from_slice(&1u16.to_le_bytes());
        f.extend_from_slice(&2u16.to_le_bytes());
        f.extend_from_slice(&sr.to_le_bytes());
        f.extend_from_slice(&(sr * 4).to_le_bytes());
        f.extend_from_slice(&4u16.to_le_bytes());
        f.extend_from_slice(&16u16.to_le_bytes());
        f.extend_from_slice(b"data");
        f.extend_from_slice(&(data.len() as u32).to_le_bytes());
        f.extend_from_slice(&data);
        std::fs::write(path, f).unwrap();
    }

    /// The whole scene end to end at 144 fps: it reacts to the beat, every
    /// background draws, and the picture is not blank.
    #[test]
    fn scene_reacts_to_music_at_144_fps() {
        let dir = std::env::temp_dir().join(format!("mvrs-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let song = dir.join("click_120.wav");
        write_click_track(&song, 120.0, 12.0);
        let opts = Options {
            songs: vec![song],
            live: false,
            device: None,
            mode: Mode::Headless,
            seed: Some(5),
            scene: None,
        };
        let mut sim = Sim::new(opts, 640, 360).unwrap();
        let (mut pg, _) = super::painter(Some(crate::gfx::Quality::Medium)).unwrap();
        let fps = 144.0;
        let stat = |sim: &Sim, k: &str| {
            sim.scene()
                .stats()
                .into_iter()
                .find(|s| s.0 == k)
                .unwrap()
                .1
        };
        let zoom_at_start = stat(&sim, "tunnel zoom");
        for frame in 0..(12.0 * fps) as u32 {
            match frame {
                300 => sim.key(Key::Char('t'), 640.0),
                600 => sim.key(Key::Char('p'), 640.0),
                900 => sim.key(Key::Char('P'), 640.0),
                1200 => sim.key(Key::Char('F'), 640.0),
                _ => {}
            }
            pg.begin(640, 360, 1.0);
            sim.frame(frame as f64 / fps, &mut pg);
            let mut enc = pg.gpu.device.create_command_encoder(&Default::default());
            pg.finish(&mut enc);
            pg.gpu.queue.submit([enc.finish()]);
        }
        // 120 BPM for 12 s: about 24 beats, whatever the frame rate.
        assert!((20..=26).contains(&sim.beats), "beats {}", sim.beats);
        assert!(
            (sim.analysis().bpm - 120.0).abs() < 3.0,
            "bpm {}",
            sim.analysis().bpm
        );
        // Beats push the tunnel zoom forward.
        assert_ne!(stat(&sim, "tunnel zoom"), zoom_at_start);
        // Fins grow by elapsed time (8 + 0.02 per 60 fps frame).
        let fins = stat(&sim, "fins now");
        assert!(fins > 8.5, "fins {fins}");
        // Something other than black and grey is on screen.
        let picture = pg.read_output();
        let colourful = picture
            .chunks_exact(4)
            .filter(|p| p[0] != p[1] || p[1] != p[2])
            .count();
        assert!(colourful > 1000, "colourful pixels {colourful}");
        std::fs::remove_dir_all(&dir).ok();
    }

    fn render(sim: &mut Sim, pg: &mut crate::gfx::Painter, frame: u32, fps: f64) {
        pg.begin(320, 180, 1.0);
        sim.frame(frame as f64 / fps, pg);
        let mut enc = pg.gpu.device.create_command_encoder(&Default::default());
        pg.finish(&mut enc);
        pg.gpu.queue.submit([enc.finish()]);
    }

    /// Every ported scene draws something, and the scene keys step through
    /// them all: `>` waits for the beat (or a second), then crossfades.
    #[test]
    fn every_scene_draws_and_switches() {
        let opts = Options {
            songs: vec![std::path::PathBuf::from(crate::sim::TEST_SIGNAL)],
            live: false,
            device: None,
            mode: Mode::Headless,
            seed: Some(7),
            scene: None,
        };
        let mut sim = Sim::new(opts, 320, 180).unwrap();
        let (mut pg, _) = super::painter(Some(crate::gfx::Quality::Low)).unwrap();
        // '>' steps through the rotation; Museum and the like stay out of it
        let count = crate::scenes::registry(&mut crate::rng::Rng::new(1), 320.0, 180.0)
            .iter()
            .filter(|s| s.in_rotation())
            .count();
        let mut seen = vec![sim.scene().name()];
        let mut frame = 0;
        for _ in 0..count {
            // let the scene run for a moment, then check the picture
            for _ in 0..40 {
                render(&mut sim, &mut pg, frame, 60.0);
                frame += 1;
            }
            let picture = pg.read_output();
            let lit = picture
                .chunks_exact(4)
                .filter(|p| p[0] as u32 + p[1] as u32 + p[2] as u32 > 60)
                .count();
            assert!(
                lit > 100,
                "{} drew almost nothing ({lit} lit pixels)",
                sim.scene().name()
            );
            sim.key(Key::Char('>'), 320.0);
            for _ in 0..70 {
                render(&mut sim, &mut pg, frame, 60.0);
                frame += 1;
            }
            seen.push(sim.scene().name());
        }
        // back where it started, having visited every scene once
        assert_eq!(seen.first(), seen.last());
        let mut distinct = seen.clone();
        distinct.sort();
        distinct.dedup();
        assert_eq!(distinct.len(), count, "visited {seen:?}");
    }
}
