//! The HUD pieces scenes share (Music_Visualizer_CK.pde): sceneHUD(), the
//! code overlay and drawSongNameOnScreen().

use crate::gfx::{Painter as Canvas, Rgba};

pub fn draw_song_name(pg: &mut Canvas, name: &str, sub: &str, x: f32, y: f32, ui: f32) {
    let size = 24.0 * ui;
    pg.text(name, x + 2.0, y + 2.0, size, 1, Rgba::gray(0.0));
    pg.text(name, x, y, size, 1, Rgba::gray(255.0));
    let small = 11.0 * ui;
    pg.text(sub, x + 1.0, y + 18.0 * ui + 1.0, small, 1, Rgba::gray(0.0));
    pg.text(
        sub,
        x,
        y + 18.0 * ui,
        small,
        1,
        Rgba::rgba(180.0, 180.0, 180.0, 180.0),
    );
}

const HUD_TEXT_W: f32 = 460.0;
const HUD_TEXT_SIZE: f32 = 15.0;
const HUD_SCENE_MIN_ROWS: usize = 6;

pub fn wrap_lines(pg: &mut Canvas, lines: &[String], max_w: f32, size: f32) -> Vec<String> {
    let mut out = Vec::new();
    for raw in lines {
        if pg.text_width(raw, size) <= max_w {
            out.push(raw.clone());
            continue;
        }
        let mut cur = String::new();
        for w in raw.split(' ') {
            let candidate = if cur.is_empty() {
                w.to_string()
            } else {
                format!("{cur} {w}")
            };
            if pg.text_width(&candidate, size) <= max_w {
                cur = candidate;
            } else if cur.is_empty() {
                out.push(w.to_string());
            } else {
                out.push(cur);
                cur = w.to_string();
            }
        }
        if !cur.is_empty() {
            out.push(cur);
        }
    }
    out
}

/// Draws a rounded panel: fill + 2 px stroke.
pub fn panel(
    pg: &mut Canvas,
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    r: f32,
    fill: Rgba,
    stroke: Option<Rgba>,
) {
    pg.push_style();
    pg.fill(fill);
    match stroke {
        Some(s) => {
            pg.stroke(s);
            pg.stroke_weight(2.0);
        }
        None => pg.no_stroke(),
    }
    pg.round_rect(x, y, w, h, r);
    pg.pop_style();
}

/// sceneHUD(): the top-left matrix-green panel every scene shows.
pub fn scene_hud(pg: &mut Canvas, title: &str, lines: &[String], ui: f32) {
    let mut composed = vec![format!("=== {} ===", title.to_uppercase())];
    composed.extend(lines.iter().cloned());
    let size = HUD_TEXT_SIZE * ui;
    let line_h = 18.0 * ui;
    let pad = 14.0 * ui;
    let text_w = HUD_TEXT_W * ui;
    let wrapped = wrap_lines(pg, &composed, text_w, size);
    let box_w = text_w + pad * 2.0;
    let box_h = pad * 2.0 + wrapped.len().max(HUD_SCENE_MIN_ROWS) as f32 * line_h;
    let (bx, by) = (12.0 * ui, 12.0 * ui);
    panel(
        pg,
        bx,
        by,
        box_w,
        box_h,
        8.0,
        Rgba::rgba(0.0, 0.0, 0.0, 200.0),
        Some(Rgba::rgb(0.0, 255.0, 0.0)),
    );
    let mut ty = by + pad + line_h * 0.8;
    for l in &wrapped {
        pg.text(l, bx + pad, ty, size, 0, Rgba::rgb(0.0, 255.0, 0.0));
        ty += line_h;
    }
}

/// drawCodeOverlay(): left panel, vertically centred, toggled with `.
pub fn code_overlay(pg: &mut Canvas, lines: &[String], ui: f32) {
    let size = HUD_TEXT_SIZE * ui;
    let line_h = 18.0 * ui;
    let pad = 14.0 * ui;
    let text_w = HUD_TEXT_W * ui;
    let wrapped = wrap_lines(pg, lines, text_w, size);
    let box_w = text_w + pad * 2.0;
    let box_h = pad * 2.0 + wrapped.len() as f32 * line_h;
    let bx = 12.0 * ui;
    let by = (pg.height() - box_h) / 2.0;
    panel(
        pg,
        bx,
        by,
        box_w,
        box_h,
        8.0,
        Rgba::rgba(0.0, 0.0, 0.0, 200.0),
        Some(Rgba::rgb(0.0, 255.0, 0.0)),
    );
    let mut ty = by + pad + line_h * 0.8;
    for l in &wrapped {
        pg.text(l, bx + pad, ty, size, 0, Rgba::rgb(0.0, 255.0, 0.0));
        ty += line_h;
    }
}
