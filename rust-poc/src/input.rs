//! Controller input (Controller.pde / Game Control Plus -> gilrs).
//! Sticks are mapped to 0..width / 0..height like the Java, with the same
//! 0.08 dead zone; buttons have held state plus rising/falling edges that
//! last exactly one 60 Hz logic tick (aJustPressed, dpadUpJustReleased, ...).

use gilrs::{Axis, Button, Gilrs};

#[derive(Default, Clone, Copy)]
pub struct Btn {
    pub held: bool,
    pub pressed: bool,
    pub released: bool,
    /// Another button went down while this one was held (lbWasChorded):
    /// it was a modifier, so its release does nothing on its own.
    pub chorded: bool,
}

impl Btn {
    fn set(&mut self, now: bool) {
        self.pressed = now && !self.held;
        self.released = !now && self.held;
        self.held = now;
        if self.pressed {
            self.chorded = false;
        }
    }
}

#[derive(Default, Clone)]
pub struct Pad {
    pub connected: bool,
    pub name: String,
    pub lx: f32,
    pub ly: f32,
    pub rx: f32,
    pub ry: f32,
    pub lt: f32,
    pub rt: f32,
    pub a: Btn,
    pub b: Btn,
    pub x: Btn,
    pub y: Btn,
    pub lb: Btn,
    pub rb: Btn,
    pub back: Btn,
    pub start: Btn,
    pub left_stick: Btn,
    pub right_stick: Btn,
    pub dpad_up: Btn,
    pub dpad_down: Btn,
    pub dpad_left: Btn,
    pub dpad_right: Btn,
}

pub struct Controller {
    gilrs: Option<Gilrs>,
    pub pad: Pad,
    announced: Option<String>,
}

const DEADZONE: f32 = 0.08;

impl Controller {
    pub fn new() -> Self {
        let gilrs = match Gilrs::new() {
            Ok(g) => Some(g),
            Err(e) => {
                eprintln!("[Controller] gamepad support unavailable: {e}");
                None
            }
        };
        Controller {
            gilrs,
            pad: Pad::default(),
            announced: None,
        }
    }

    /// controller.read(): once per logic tick.
    pub fn read(&mut self, width: f32, height: f32) {
        let pad = &mut self.pad;
        pad.lx = width * 0.5;
        pad.ly = height * 0.5;
        pad.rx = width * 0.5;
        pad.ry = height * 0.5;
        pad.lt = 0.0;
        pad.rt = 0.0;
        let Some(g) = self.gilrs.as_mut() else {
            pad.connected = false;
            return;
        };
        while g.next_event().is_some() {}
        let first = g.gamepads().next().map(|(id, _)| id);
        let Some(id) = first else {
            pad.connected = false;
            for b in pad_buttons(pad) {
                b.set(false);
            }
            return;
        };
        let gp = g.gamepad(id);
        pad.connected = true;
        pad.name = gp.name().to_string();
        if self.announced.as_deref() != Some(pad.name.as_str()) {
            println!("[Controller] using {}", pad.name);
            self.announced = Some(pad.name.clone());
        }
        let dz = |v: f32| if v.abs() < DEADZONE { 0.0 } else { v };
        let map = |v: f32, size: f32| (v + 1.0) / 2.0 * size;
        // gilrs: up is +y; GameControlPlus: down is +y.
        pad.lx = map(dz(gp.value(Axis::LeftStickX)), width);
        pad.ly = map(dz(-gp.value(Axis::LeftStickY)), height);
        pad.rx = map(dz(gp.value(Axis::RightStickX)), width);
        pad.ry = map(dz(-gp.value(Axis::RightStickY)), height);
        let trig = |b: Button, axis: Axis| {
            let v = gp
                .button_data(b)
                .map(|d| d.value())
                .unwrap_or(0.0)
                .max(gp.value(axis).max(0.0));
            dz(v).clamp(0.0, 1.0)
        };
        pad.lt = trig(Button::LeftTrigger2, Axis::LeftZ);
        pad.rt = trig(Button::RightTrigger2, Axis::RightZ);
        let held = |b: Button| gp.is_pressed(b);
        let states = [
            held(Button::South),
            held(Button::East),
            held(Button::West),
            held(Button::North),
            held(Button::LeftTrigger),
            held(Button::RightTrigger),
            held(Button::Select),
            held(Button::Start),
            held(Button::LeftThumb),
            held(Button::RightThumb),
            held(Button::DPadUp),
            held(Button::DPadDown),
            held(Button::DPadLeft),
            held(Button::DPadRight),
        ];
        for (b, s) in pad_buttons(pad).into_iter().zip(states) {
            b.set(s);
        }
        let mut buttons = pad_buttons(pad);
        let pressed: Vec<bool> = buttons.iter().map(|b| b.pressed).collect();
        for (i, b) in buttons.iter_mut().enumerate() {
            if b.held && pressed.iter().enumerate().any(|(j, p)| *p && j != i) {
                b.chorded = true;
            }
        }
    }
}

fn pad_buttons(p: &mut Pad) -> [&mut Btn; 14] {
    [
        &mut p.a,
        &mut p.b,
        &mut p.x,
        &mut p.y,
        &mut p.lb,
        &mut p.rb,
        &mut p.back,
        &mut p.start,
        &mut p.left_stick,
        &mut p.right_stick,
        &mut p.dpad_up,
        &mut p.dpad_down,
        &mut p.dpad_left,
        &mut p.dpad_right,
    ]
}
