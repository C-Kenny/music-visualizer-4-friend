//! Music Visualizer for a Friend: Rust proof of concept of the first scene
//! (Original / "Mandala"). See README.md in this folder.

// Processing-style calls (quad, bezier) take many coordinates by design.
#![allow(clippy::too_many_arguments)]

mod analysis;
mod audio_io;
mod autopilot;
mod beat_clock;
mod clock;
mod config;
mod decode;
mod fft;
mod gfx;
mod headless;
mod hud;
mod input;
mod lanes;
mod library;
mod noise;
mod present;
mod rng;
mod scenes;
mod shader;
mod sim;
mod user_paths;
mod window;

use sim::{Key, Mode, Options, Sim};
use std::path::PathBuf;

const USAGE: &str = "\
music-visualizer-rs: Music Visualizer for a Friend, in Rust

USAGE
  music-visualizer-rs [OPTIONS] [SONG_OR_FOLDER ...]

With no song, plays a random song from ~/Music (or $MV_MUSIC_DIR).

OPTIONS
  --live               react to an audio input instead of a song file
                       (run with PULSE_SOURCE=<sink>.monitor to hear what
                       the computer plays; see README)
  --device NAME        audio device to use (part of its name; see --list-devices)
  --list-devices       print audio devices and exit
  --fullscreen         start fullscreen (F11 or Alt+Enter toggles)
  --fps N              frame rate cap (default 60)
  --show-fps           print frame rate and audio levels every 2 s
  --seed N             fixed random seed
  --scene NAME         start on this scene (e.g. Fractal); --list-scenes lists them
  --quality Q          low | medium | high (default: high on a graphics card,
                       medium on integrated graphics, low on a software GPU)
  --render-scale S     draw at S x the window size (0.25 to 1), then scale up
  --no-vsync           don't wait for the display between frames

HEADLESS (no window, no sound card)
  --headless           render frames to PNG instead of a window (uses the GPU,
                       or a software one such as Mesa's llvmpipe)
  --frames N           frames to render (default 600)
  --size WxH           picture size (default 1280x720)
  --out DIR            where PNGs go (default: none saved)
  --every N            save every Nth frame (default 60)
  --keys F:K,F:K       press key K before frame F (e.g. 120:t,240:p)
  Song 'test-signal': the Java smoke test's synthetic pulse (120 BPM kick
  and three swelling tones), no audio file needed.
";

fn main() {
    if let Err(e) = real_main() {
        eprintln!("error: {e:#}");
        std::process::exit(1);
    }
}

fn real_main() -> anyhow::Result<()> {
    let mut args = std::env::args().skip(1).peekable();
    let mut songs = Vec::new();
    let mut live = false;
    let mut device = None;
    let mut fullscreen = false;
    let mut fps = 60.0f32;
    let mut show_fps = false;
    let mut seed = None;
    let mut scene = None;
    let mut quality = None;
    let mut render_scale = None;
    let mut vsync = true;
    let mut headless = false;
    let mut frames = 600u32;
    let mut size = (1280u32, 720u32);
    let mut out = None;
    let mut every = 60u32;
    let mut keys = Vec::new();

    let value = |args: &mut std::iter::Peekable<std::iter::Skip<std::env::Args>>, name: &str| {
        args.next()
            .ok_or_else(|| anyhow::anyhow!("{name} needs a value"))
    };
    while let Some(a) = args.next() {
        match a.as_str() {
            "-h" | "--help" => {
                print!("{USAGE}");
                return Ok(());
            }
            "--list-devices" => {
                audio_io::list_devices();
                return Ok(());
            }
            "--live" => live = true,
            "--device" => device = Some(value(&mut args, "--device")?),
            "--fullscreen" => fullscreen = true,
            "--fps" => fps = value(&mut args, "--fps")?.parse()?,
            "--show-fps" => show_fps = true,
            "--seed" => seed = Some(value(&mut args, "--seed")?.parse()?),
            "--scene" => scene = Some(value(&mut args, "--scene")?),
            "--list-scenes" => {
                let mut rng = rng::Rng::new(1);
                for (i, s) in scenes::registry(&mut rng, 1280.0, 720.0).iter().enumerate() {
                    println!("{:>2}  {}", i + 1, s.name());
                }
                return Ok(());
            }
            "--quality" => {
                let v = value(&mut args, "--quality")?;
                quality = Some(
                    gfx::Quality::parse(&v)
                        .ok_or_else(|| anyhow::anyhow!("--quality is low, medium or high"))?,
                );
            }
            "--render-scale" => {
                render_scale = Some(
                    value(&mut args, "--render-scale")?
                        .parse::<f32>()?
                        .clamp(0.25, 1.0),
                )
            }
            "--no-vsync" => vsync = false,
            "--headless" => headless = true,
            "--frames" => frames = value(&mut args, "--frames")?.parse()?,
            "--size" => {
                let v = value(&mut args, "--size")?;
                let (w, h) = v
                    .split_once('x')
                    .ok_or_else(|| anyhow::anyhow!("--size wants WxH"))?;
                size = (w.parse()?, h.parse()?);
            }
            "--out" => out = Some(PathBuf::from(value(&mut args, "--out")?)),
            "--every" => every = value(&mut args, "--every")?.parse()?,
            "--keys" => {
                for part in value(&mut args, "--keys")?.split(',') {
                    let (f, k) = part
                        .split_once(':')
                        .ok_or_else(|| anyhow::anyhow!("--keys wants FRAME:KEY"))?;
                    let key = match k {
                        "esc" => Key::Escape,
                        "left" => Key::Left,
                        "right" => Key::Right,
                        "up" => Key::Up,
                        "down" => Key::Down,
                        other => Key::Char(
                            other
                                .chars()
                                .next()
                                .ok_or_else(|| anyhow::anyhow!("empty key"))?,
                        ),
                    };
                    keys.push((f.parse()?, key));
                }
            }
            s if s.starts_with("--") => anyhow::bail!("unknown option {s} (see --help)"),
            s => songs.push(PathBuf::from(s)),
        }
    }
    let songs = if headless && songs.len() == 1 && songs[0].as_os_str() == sim::TEST_SIGNAL {
        songs
    } else {
        library::expand(&songs)
    };
    let mode = if headless {
        Mode::Headless
    } else {
        Mode::Window
    };
    if headless && live {
        anyhow::bail!("--headless needs a song file, not --live");
    }
    let opts = Options {
        songs,
        live,
        device,
        mode,
        seed,
        scene,
    };
    if headless {
        let sim = Sim::new(opts, size.0, size.1)?;
        headless::run(
            sim,
            headless::HeadlessOptions {
                frames,
                fps,
                size,
                out,
                every,
                quality,
                render_scale,
                keys,
            },
        )
    } else {
        let sim = Sim::new(opts, 1280, 720)?;
        window::run(
            sim,
            window::WindowOptions {
                fps,
                fullscreen,
                show_fps,
                quality,
                render_scale,
                vsync,
            },
        )
    }
}
