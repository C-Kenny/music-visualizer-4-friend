// InstrumentIcons - small line-drawn icons for the instrument lab's pads.
//
// Drawn from plain shapes (no image files, nothing to license), so they stay
// sharp at any resolution and take the pad's colour. Each fits a square of
// side `size` centred on (cx, cy). Indexes follow InstrumentLabScene's pads:
// kick, snare, hi-hat, bass, vocal, guitar, piano, violin, flute, synth.
final int ICON_KICK = 0, ICON_SNARE = 1, ICON_HAT = 2, ICON_BASS = 3, ICON_VOCAL = 4;
final int ICON_GUITAR = 5, ICON_PIANO = 6, ICON_VIOLIN = 7, ICON_FLUTE = 8, ICON_SYNTH = 9;

void drawInstrumentIcon(PGraphics pg, int icon, float cx, float cy, float size, color c) {
  float s = size / 2;   // half size: shapes below are laid out in -1..1 units times s
  pg.pushStyle();
  pg.stroke(c);
  pg.strokeWeight(max(1.5, size * 0.05));
  pg.strokeJoin(ROUND);
  pg.strokeCap(ROUND);
  pg.noFill();
  switch (icon) {
    case ICON_KICK:     kickIcon(pg, cx, cy, s, c); break;
    case ICON_SNARE:    snareIcon(pg, cx, cy, s); break;
    case ICON_HAT:      hatIcon(pg, cx, cy, s); break;
    case ICON_BASS:     bassGuitarIcon(pg, cx, cy, s, c); break;
    case ICON_VOCAL:    microphoneIcon(pg, cx, cy, s); break;
    case ICON_GUITAR:   guitarIcon(pg, cx, cy, s, c); break;
    case ICON_PIANO:    pianoIcon(pg, cx, cy, s, c); break;
    case ICON_VIOLIN:   violinIcon(pg, cx, cy, s, c); break;
    case ICON_FLUTE:    fluteIcon(pg, cx, cy, s, c); break;
    default:            synthIcon(pg, cx, cy, s, c); break;
  }
  pg.popStyle();
}

// Bass drum seen from the front, with the pedal's beater.
void kickIcon(PGraphics pg, float cx, float cy, float s, color c) {
  pg.ellipse(cx, cy - s * 0.1, s * 1.5, s * 1.5);
  pg.ellipse(cx, cy - s * 0.1, s * 0.9, s * 0.9);
  pg.line(cx, cy + s * 0.65, cx + s * 0.25, cy + s * 0.95);   // beater shaft
  pg.fill(c);
  pg.ellipse(cx, cy + s * 0.5, s * 0.22, s * 0.22);           // beater head
  pg.noFill();
  pg.line(cx - s * 0.75, cy + s * 0.75, cx - s * 0.95, cy + s * 0.95);   // feet
  pg.line(cx + s * 0.75, cy + s * 0.75, cx + s * 0.95, cy + s * 0.95);
}

// Snare: a short drum from the side, two crossed sticks above.
void snareIcon(PGraphics pg, float cx, float cy, float s) {
  float top = cy - s * 0.05, bottom = cy + s * 0.55, half = s * 0.8;
  pg.ellipse(cx, top, half * 2, s * 0.4);
  pg.line(cx - half, top, cx - half, bottom);
  pg.line(cx + half, top, cx + half, bottom);
  pg.arc(cx, bottom, half * 2, s * 0.4, 0, PI);
  for (int i = -2; i <= 2; i++) pg.line(cx + i * half * 0.4, top + s * 0.2, cx + i * half * 0.4, bottom + s * 0.18);   // tension rods
  pg.line(cx - s * 0.7, cy - s * 0.95, cx + s * 0.15, cy - s * 0.25);   // sticks
  pg.line(cx + s * 0.7, cy - s * 0.95, cx - s * 0.15, cy - s * 0.25);
}

// Hi-hat: two cymbals on a stand.
void hatIcon(PGraphics pg, float cx, float cy, float s) {
  pg.line(cx, cy - s * 0.75, cx, cy + s * 0.85);   // stand
  pg.arc(cx, cy - s * 0.35, s * 1.7, s * 0.5, PI, TWO_PI);
  pg.line(cx - s * 0.85, cy - s * 0.35, cx + s * 0.85, cy - s * 0.35);
  pg.arc(cx, cy - s * 0.15, s * 1.7, s * 0.5, 0, PI);
  pg.line(cx - s * 0.85, cy - s * 0.15, cx + s * 0.85, cy - s * 0.15);
  pg.line(cx, cy + s * 0.85, cx - s * 0.5, cy + s * 0.95);   // tripod legs
  pg.line(cx, cy + s * 0.85, cx + s * 0.5, cy + s * 0.95);
}

// Bass guitar: long neck, small offset body, four strings.
void bassGuitarIcon(PGraphics pg, float cx, float cy, float s, color c) {
  pg.pushMatrix();
  pg.translate(cx, cy);
  pg.rotate(-QUARTER_PI);
  pg.ellipse(0, s * 0.55, s * 0.75, s * 0.7);
  pg.ellipse(s * 0.05, s * 0.2, s * 0.55, s * 0.45);
  pg.rect(-s * 0.07, -s * 1.05, s * 0.14, s * 1.1);   // neck
  pg.rect(-s * 0.14, -s * 1.2, s * 0.28, s * 0.18, s * 0.04);   // head
  pg.line(-s * 0.2, s * 0.6, s * 0.2, s * 0.6);   // bridge
  pg.popMatrix();
}

// Microphone on a short stand.
void microphoneIcon(PGraphics pg, float cx, float cy, float s) {
  pg.rect(cx - s * 0.28, cy - s * 0.95, s * 0.56, s * 0.95, s * 0.28);
  for (int i = 1; i <= 3; i++) pg.line(cx - s * 0.28, cy - s * 0.95 + i * s * 0.2, cx + s * 0.28, cy - s * 0.95 + i * s * 0.2);
  pg.arc(cx, cy - s * 0.25, s * 0.95, s * 0.95, 0, PI);   // holder
  pg.line(cx, cy + s * 0.22, cx, cy + s * 0.75);
  pg.line(cx - s * 0.4, cy + s * 0.75, cx + s * 0.4, cy + s * 0.75);
}

// Acoustic guitar: figure-of-eight body, sound hole, neck.
void guitarIcon(PGraphics pg, float cx, float cy, float s, color c) {
  pg.pushMatrix();
  pg.translate(cx, cy);
  pg.rotate(-QUARTER_PI);
  pg.ellipse(0, s * 0.5, s * 0.95, s * 0.8);
  pg.ellipse(0, s * 0.02, s * 0.72, s * 0.62);
  pg.ellipse(0, s * 0.25, s * 0.26, s * 0.26);   // sound hole
  pg.rect(-s * 0.08, -s * 1.05, s * 0.16, s * 0.8);   // neck
  pg.rect(-s * 0.13, -s * 1.22, s * 0.26, s * 0.2, s * 0.04);
  pg.popMatrix();
}

// Piano: a short keyboard, black keys filled.
void pianoIcon(PGraphics pg, float cx, float cy, float s, color c) {
  final int WHITE_KEYS = 7;
  float left = cx - s * 0.95, top = cy - s * 0.6, w = s * 1.9, h = s * 1.2;
  float keyWidth = w / WHITE_KEYS;
  pg.rect(left, top, w, h, s * 0.06);
  for (int k = 1; k < WHITE_KEYS; k++) pg.line(left + k * keyWidth, top, left + k * keyWidth, top + h);
  pg.fill(c);
  int[] blackAfter = { 1, 2, 4, 5, 6 };   // C# D# - F# G# A#
  for (int k : blackAfter) pg.rect(left + k * keyWidth - keyWidth * 0.3, top, keyWidth * 0.6, h * 0.6);
  pg.noFill();
}

// Violin: waisted body, f-holes, neck and scroll, and a bow across it.
void violinIcon(PGraphics pg, float cx, float cy, float s, color c) {
  pg.pushMatrix();
  pg.translate(cx - s * 0.1, cy);
  pg.rotate(-QUARTER_PI * 0.6);
  pg.ellipse(0, s * 0.5, s * 0.75, s * 0.6);
  pg.ellipse(0, s * 0.02, s * 0.6, s * 0.5);
  pg.line(-s * 0.15, s * 0.12, -s * 0.15, s * 0.4);   // f-holes
  pg.line(s * 0.15, s * 0.12, s * 0.15, s * 0.4);
  pg.rect(-s * 0.05, -s * 0.95, s * 0.1, s * 0.75);
  pg.ellipse(0, -s * 1.02, s * 0.16, s * 0.16);   // scroll
  pg.popMatrix();
  pg.line(cx - s * 0.95, cy + s * 0.35, cx + s * 0.95, cy - s * 0.35);   // bow
}

// Flute: a long tube with finger holes, held across.
void fluteIcon(PGraphics pg, float cx, float cy, float s, color c) {
  pg.pushMatrix();
  pg.translate(cx, cy);
  pg.rotate(-PI / 8);
  pg.rect(-s * 1.0, -s * 0.1, s * 2.0, s * 0.2, s * 0.08);
  pg.fill(c);
  for (int h = 0; h < 6; h++) pg.ellipse(-s * 0.2 + h * s * 0.2, 0, s * 0.08, s * 0.08);
  pg.ellipse(-s * 0.7, 0, s * 0.11, s * 0.11);   // mouth hole
  pg.noFill();
  pg.popMatrix();
}

// Synth: a box with knobs and a sawtooth wave.
void synthIcon(PGraphics pg, float cx, float cy, float s, color c) {
  pg.rect(cx - s * 0.95, cy - s * 0.65, s * 1.9, s * 1.3, s * 0.1);
  for (int k = 0; k < 3; k++) pg.ellipse(cx - s * 0.55 + k * s * 0.55, cy - s * 0.3, s * 0.28, s * 0.28);
  pg.beginShape();
  for (int tooth = 0; tooth < 3; tooth++) {
    float tx = cx - s * 0.75 + tooth * s * 0.5;
    pg.vertex(tx, cy + s * 0.4);
    pg.vertex(tx + s * 0.5, cy + s * 0.05);
    pg.vertex(tx + s * 0.5, cy + s * 0.4);
  }
  pg.endShape();
}
