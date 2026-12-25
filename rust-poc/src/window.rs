//! The window: winit for events, softbuffer to show the CPU-drawn picture
//! (stands in for Processing's NEWT window). Keyboard, mouse, F11 /
//! Alt+Enter fullscreen and frame pacing live here.

use crate::sim::{Key, Sim};
use std::num::NonZeroU32;
use std::rc::Rc;
use std::time::{Duration, Instant};
use winit::application::ApplicationHandler;
use winit::event::{ElementState, MouseButton, WindowEvent};
use winit::event_loop::{ActiveEventLoop, ControlFlow, EventLoop};
use winit::keyboard::{Key as WKey, ModifiersState, NamedKey};
use winit::window::{Fullscreen, Window, WindowId};

struct App {
    sim: Sim,
    window: Option<Rc<Window>>,
    surface: Option<softbuffer::Surface<Rc<Window>, Rc<Window>>>,
    start: Instant,
    frame_interval: Duration,
    next_frame: Instant,
    modifiers: ModifiersState,
    fullscreen: bool,
    fps_frames: u32,
    fps_since: Instant,
    show_fps: bool,
}

pub fn run(sim: Sim, fps: f32, fullscreen: bool, show_fps: bool) -> anyhow::Result<()> {
    let event_loop = EventLoop::new()?;
    event_loop.set_control_flow(ControlFlow::Poll);
    let now = Instant::now();
    let mut app = App {
        sim,
        window: None,
        surface: None,
        start: now,
        frame_interval: Duration::from_secs_f32(1.0 / fps.max(1.0)),
        next_frame: now,
        modifiers: ModifiersState::empty(),
        fullscreen,
        fps_frames: 0,
        fps_since: now,
        show_fps,
    };
    event_loop.run_app(&mut app)?;
    Ok(())
}

impl App {
    fn toggle_fullscreen(&mut self) {
        self.fullscreen = !self.fullscreen;
        if let Some(w) = &self.window {
            w.set_fullscreen(if self.fullscreen {
                Some(Fullscreen::Borderless(None))
            } else {
                None
            });
        }
    }

    fn redraw(&mut self) {
        let (Some(window), Some(surface)) = (self.window.as_ref(), self.surface.as_mut()) else {
            return;
        };
        let size = window.inner_size();
        let (Some(w), Some(h)) = (NonZeroU32::new(size.width), NonZeroU32::new(size.height)) else {
            return;
        };
        self.sim.resize(w.get(), h.get());
        let now = self.start.elapsed().as_secs_f64();
        self.sim.frame(now);
        if surface.resize(w, h).is_err() {
            return;
        }
        let Ok(mut buffer) = surface.buffer_mut() else {
            return;
        };
        let data = self.sim.canvas.pix.data();
        for (dst, px) in buffer.iter_mut().zip(data.chunks_exact(4)) {
            *dst = ((px[0] as u32) << 16) | ((px[1] as u32) << 8) | px[2] as u32;
        }
        let _ = buffer.present();
        if self.show_fps {
            self.fps_frames += 1;
            let since = self.fps_since.elapsed().as_secs_f32();
            if since >= 2.0 {
                let a = self.sim.analysis();
                println!(
                    "[FPS] {:.0}  bass {:.2} mid {:.2} high {:.2} level {:.3}  bpm {:.1}{}",
                    self.fps_frames as f32 / since,
                    a.bass,
                    a.mid,
                    a.high,
                    a.master,
                    a.bpm,
                    if a.tempo_locked { " (locked)" } else { "" }
                );
                self.fps_frames = 0;
                self.fps_since = Instant::now();
            }
        }
        if self.sim.quit {
            std::process::exit(0);
        }
    }
}

impl ApplicationHandler for App {
    fn resumed(&mut self, el: &ActiveEventLoop) {
        if self.window.is_some() {
            return;
        }
        let attrs = Window::default_attributes()
            .with_title("Music Visualizer (Rust PoC)")
            .with_inner_size(winit::dpi::LogicalSize::new(1280.0, 720.0));
        let window = Rc::new(el.create_window(attrs).expect("create window"));
        if self.fullscreen {
            window.set_fullscreen(Some(Fullscreen::Borderless(None)));
        }
        let context = softbuffer::Context::new(window.clone()).expect("softbuffer context");
        let surface =
            softbuffer::Surface::new(&context, window.clone()).expect("softbuffer surface");
        self.window = Some(window);
        self.surface = Some(surface);
    }

    fn window_event(&mut self, el: &ActiveEventLoop, _id: WindowId, event: WindowEvent) {
        match event {
            WindowEvent::CloseRequested => el.exit(),
            WindowEvent::RedrawRequested => self.redraw(),
            WindowEvent::ModifiersChanged(m) => self.modifiers = m.state(),
            WindowEvent::MouseInput {
                state: ElementState::Pressed,
                button: MouseButton::Left,
                ..
            } => self.sim.click(),
            WindowEvent::KeyboardInput { event, .. } if event.state == ElementState::Pressed => {
                match &event.logical_key {
                    WKey::Named(NamedKey::F11) => self.toggle_fullscreen(),
                    WKey::Named(NamedKey::Enter) if self.modifiers.alt_key() => {
                        self.toggle_fullscreen()
                    }
                    WKey::Named(NamedKey::Escape) => self.sim.key(Key::Escape),
                    WKey::Named(NamedKey::ArrowLeft) => self.sim.key(Key::Left),
                    WKey::Named(NamedKey::ArrowRight) => self.sim.key(Key::Right),
                    WKey::Named(NamedKey::ArrowUp) => self.sim.key(Key::Up),
                    WKey::Named(NamedKey::ArrowDown) => self.sim.key(Key::Down),
                    WKey::Character(s) => {
                        for c in s.chars() {
                            self.sim.key(Key::Char(c));
                        }
                    }
                    _ => {}
                }
                if self.sim.quit {
                    el.exit();
                }
            }
            _ => {}
        }
    }

    fn about_to_wait(&mut self, el: &ActiveEventLoop) {
        let now = Instant::now();
        if now >= self.next_frame {
            self.next_frame = (self.next_frame + self.frame_interval).max(now);
            if let Some(w) = &self.window {
                w.request_redraw();
            }
        }
        el.set_control_flow(ControlFlow::WaitUntil(self.next_frame));
    }
}
