//! The window: winit for events, wgpu to draw and present (stands in for
//! Processing's NEWT/JOGL window). Keyboard, mouse, F11 / Alt+Enter
//! fullscreen and frame pacing live here.

use crate::gfx::{Gpu, Painter, Quality};
use crate::present::Presenter;
use crate::sim::{Key, Sim};
use std::sync::Arc;
use std::time::{Duration, Instant};
use winit::application::ApplicationHandler;
use winit::event::{ElementState, MouseButton, WindowEvent};
use winit::event_loop::{ActiveEventLoop, ControlFlow, EventLoop};
use winit::keyboard::{Key as WKey, ModifiersState, NamedKey};
use winit::window::{Fullscreen, Window, WindowId};

pub struct WindowOptions {
    pub fps: f32,
    pub fullscreen: bool,
    pub show_fps: bool,
    pub quality: Option<Quality>,
    pub render_scale: Option<f32>,
    pub vsync: bool,
}

struct Gfx {
    window: Arc<Window>,
    surface: wgpu::Surface<'static>,
    config: wgpu::SurfaceConfiguration,
    view_format: wgpu::TextureFormat,
    painter: Painter,
    presenter: Presenter,
    render_scale: f32,
}

struct App {
    sim: Sim,
    opts: WindowOptions,
    gfx: Option<Gfx>,
    start: Instant,
    frame_interval: Duration,
    next_frame: Instant,
    modifiers: ModifiersState,
    fullscreen: bool,
    fps_frames: u32,
    fps_since: Instant,
    error: Option<anyhow::Error>,
}

pub fn run(sim: Sim, opts: WindowOptions) -> anyhow::Result<()> {
    let event_loop = EventLoop::new()?;
    event_loop.set_control_flow(ControlFlow::Poll);
    let now = Instant::now();
    let mut app = App {
        sim,
        frame_interval: Duration::from_secs_f32(1.0 / opts.fps.max(1.0)),
        fullscreen: opts.fullscreen,
        opts,
        gfx: None,
        start: now,
        next_frame: now,
        modifiers: ModifiersState::empty(),
        fps_frames: 0,
        fps_since: now,
        error: None,
    };
    event_loop.run_app(&mut app)?;
    match app.error {
        Some(e) => Err(e),
        None => Ok(()),
    }
}

fn open_gfx(window: Arc<Window>, opts: &WindowOptions) -> anyhow::Result<Gfx> {
    let instance = Gpu::new_instance();
    let surface = instance.create_surface(window.clone())?;
    let gpu = Gpu::new(instance, Some(&surface), false)?;
    let quality = opts.quality.unwrap_or_else(|| gpu.suggested_quality());
    let render_scale = opts.render_scale.unwrap_or(quality.render_scale());
    let caps = surface.get_capabilities(&gpu.adapter);
    // Processing blends in gamma space: draw to a non-sRGB view of the surface.
    let format = caps
        .formats
        .iter()
        .copied()
        .find(|f| f.remove_srgb_suffix() == *f)
        .unwrap_or(caps.formats[0]);
    let view_format = format.remove_srgb_suffix();
    let size = window.inner_size();
    let present_mode = if opts.vsync {
        wgpu::PresentMode::AutoVsync
    } else {
        wgpu::PresentMode::AutoNoVsync
    };
    let config = wgpu::SurfaceConfiguration {
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT,
        format,
        color_space: Default::default(),
        width: size.width.max(1),
        height: size.height.max(1),
        present_mode,
        desired_maximum_frame_latency: 2,
        alpha_mode: caps.alpha_modes[0],
        view_formats: if view_format != format {
            vec![view_format]
        } else {
            vec![]
        },
    };
    surface.configure(&gpu.device, &config);
    println!(
        "[GPU] {} - quality {:?} (render scale {:.2})",
        gpu.describe(),
        quality,
        render_scale
    );
    let presenter = Presenter::new(&gpu.device, view_format);
    let painter = Painter::new(gpu, quality);
    if painter.msaa() == 1 && quality != Quality::Low {
        println!("[GPU] this GPU has no 4x anti-aliasing for the scene format; drawing without it");
    }
    Ok(Gfx {
        window,
        surface,
        config,
        view_format,
        painter,
        presenter,
        render_scale,
    })
}

impl App {
    fn toggle_fullscreen(&mut self) {
        self.fullscreen = !self.fullscreen;
        if let Some(g) = &self.gfx {
            g.window.set_fullscreen(if self.fullscreen {
                Some(Fullscreen::Borderless(None))
            } else {
                None
            });
        }
    }

    fn width(&self) -> f32 {
        self.gfx
            .as_ref()
            .map(|g| g.config.width as f32)
            .unwrap_or(1280.0)
    }

    fn redraw(&mut self) {
        let Some(g) = self.gfx.as_mut() else { return };
        let size = g.window.inner_size();
        if size.width == 0 || size.height == 0 {
            return;
        }
        if size.width != g.config.width || size.height != g.config.height {
            g.config.width = size.width;
            g.config.height = size.height;
            g.surface.configure(&g.painter.gpu.device, &g.config);
            g.presenter.invalidate();
        }
        let frame = match g.surface.get_current_texture() {
            wgpu::CurrentSurfaceTexture::Success(t)
            | wgpu::CurrentSurfaceTexture::Suboptimal(t) => t,
            wgpu::CurrentSurfaceTexture::Outdated | wgpu::CurrentSurfaceTexture::Lost => {
                g.surface.configure(&g.painter.gpu.device, &g.config);
                return;
            }
            _ => return,
        };
        let now = self.start.elapsed().as_secs_f64();
        let before = g.painter.output_size();
        g.painter.begin(size.width, size.height, g.render_scale);
        if g.painter.output_size() != before {
            g.presenter.invalidate();
        }
        self.sim.frame(now, &mut g.painter);
        let device = g.painter.gpu.device.clone();
        let mut encoder = device.create_command_encoder(&Default::default());
        g.painter.finish(&mut encoder);
        let view = frame.texture.create_view(&wgpu::TextureViewDescriptor {
            format: Some(g.view_format),
            ..Default::default()
        });
        g.presenter
            .draw(&device, &mut encoder, g.painter.output_texture(), &view);
        g.painter.gpu.queue.submit([encoder.finish()]);
        g.painter.gpu.queue.present(frame);

        if self.opts.show_fps {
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
    }
}

impl ApplicationHandler for App {
    fn resumed(&mut self, el: &ActiveEventLoop) {
        if self.gfx.is_some() {
            return;
        }
        let attrs = Window::default_attributes()
            .with_title("Music Visualizer (Rust)")
            .with_inner_size(winit::dpi::LogicalSize::new(1280.0, 720.0));
        let window = match el.create_window(attrs) {
            Ok(w) => Arc::new(w),
            Err(e) => {
                self.error = Some(e.into());
                el.exit();
                return;
            }
        };
        if self.fullscreen {
            window.set_fullscreen(Some(Fullscreen::Borderless(None)));
        }
        match open_gfx(window, &self.opts) {
            Ok(g) => self.gfx = Some(g),
            Err(e) => {
                self.error = Some(e);
                el.exit();
            }
        }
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
            } => {
                let w = self.width();
                self.sim.click(w)
            }
            WindowEvent::KeyboardInput { event, .. } if event.state == ElementState::Pressed => {
                let w = self.width();
                match &event.logical_key {
                    WKey::Named(NamedKey::F11) => self.toggle_fullscreen(),
                    WKey::Named(NamedKey::Enter) if self.modifiers.alt_key() => {
                        self.toggle_fullscreen()
                    }
                    WKey::Named(NamedKey::Escape) => self.sim.key(Key::Escape, w),
                    WKey::Named(NamedKey::Enter) => self.sim.key(Key::Char('\n'), w),
                    WKey::Named(NamedKey::Backspace) => self.sim.key(Key::Char('\u{8}'), w),
                    WKey::Named(NamedKey::Tab) => self.sim.key(Key::Char('\t'), w),
                    WKey::Named(NamedKey::Space) => self.sim.key(Key::Char(' '), w),
                    WKey::Named(NamedKey::ArrowLeft) => self.sim.key(Key::Left, w),
                    WKey::Named(NamedKey::ArrowRight) => self.sim.key(Key::Right, w),
                    WKey::Named(NamedKey::ArrowUp) => self.sim.key(Key::Up, w),
                    WKey::Named(NamedKey::ArrowDown) => self.sim.key(Key::Down, w),
                    WKey::Character(s) => {
                        for c in s.chars() {
                            self.sim.key(Key::Char(c), w);
                        }
                    }
                    _ => {}
                }
            }
            _ => {}
        }
        if self.sim.quit {
            el.exit();
        }
    }

    fn about_to_wait(&mut self, el: &ActiveEventLoop) {
        let now = Instant::now();
        if now >= self.next_frame {
            self.next_frame = (self.next_frame + self.frame_interval).max(now);
            if let Some(g) = &self.gfx {
                g.window.request_redraw();
            }
        }
        el.set_control_flow(ControlFlow::WaitUntil(self.next_frame));
    }
}
