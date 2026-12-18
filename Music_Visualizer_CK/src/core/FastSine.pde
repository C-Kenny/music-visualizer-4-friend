// Sine and cosine from a lookup table, for loops that call them hundreds of
// thousands of times a frame (OctaveEarth: about 800,000). Java's Math.sin is
// already fast (about 13 ns), so only use these in such hot loops; anywhere
// else plain sin() is clearer and costs nothing you would notice.
//
// The table holds one full turn. Between two entries the value is blended in
// a straight line, which is off by at most about 0.0000003: far below a pixel.
// Idea from Ryan Geiss, who precomputed his warp maps instead of doing the
// maths per pixel each frame.

final int SINE_TABLE_STEPS = 4096;   // entries per turn; a power of two
final float[] SINE_TABLE = buildSineTable();
final double SINE_STEPS_PER_RADIAN = SINE_TABLE_STEPS / (2 * Math.PI);
final double QUARTER_TURN = Math.PI / 2;

float[] buildSineTable() {
  // One extra entry so blending past the last step needs no wrap-around.
  float[] table = new float[SINE_TABLE_STEPS + 1];
  for (int i = 0; i <= SINE_TABLE_STEPS; i++) table[i] = (float)Math.sin(i * 2 * Math.PI / SINE_TABLE_STEPS);
  return table;
}

// sin(radians) for any angle, negative or many turns.
float fastSin(double radians) {
  // In double: scene clocks grow all show long, and float would lose the
  // fraction that picks the spot between two entries.
  double position = radians * SINE_STEPS_PER_RADIAN;
  double whole = Math.floor(position);
  float between = (float)(position - whole);
  int entry = (int)((long)whole & (SINE_TABLE_STEPS - 1));
  float before = SINE_TABLE[entry];
  return before + (SINE_TABLE[entry + 1] - before) * between;
}

float fastCos(double radians) {
  return fastSin(radians + QUARTER_TURN);
}
