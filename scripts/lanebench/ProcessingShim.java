// ProcessingShim - the few Processing helpers InstrumentLanes.pde calls, so the
// bench can compile the real lane code without the Processing library.
// Same behaviour as processing.core.PApplet for these calls.
public class ProcessingShim {
  static float max(float a, float b) { return Math.max(a, b); }
  static int max(int a, int b) { return Math.max(a, b); }
  static float min(float a, float b) { return Math.min(a, b); }
  static int min(int a, int b) { return Math.min(a, b); }
  static float abs(float a) { return Math.abs(a); }
  static int abs(int a) { return Math.abs(a); }
  static float log(float a) { return (float) Math.log(a); }
  static float exp(float a) { return (float) Math.exp(a); }
  static float sqrt(float a) { return (float) Math.sqrt(a); }
  static float pow(float a, float b) { return (float) Math.pow(a, b); }
  static int round(float a) { return Math.round(a); }
  static int floor(float a) { return (int) Math.floor(a); }
  static int ceil(float a) { return (int) Math.ceil(a); }
  static float constrain(float value, float low, float high) { return value < low ? low : (value > high ? high : value); }
  static int constrain(int value, int low, int high) { return value < low ? low : (value > high ? high : value); }
  static float lerp(float start, float stop, float amount) { return start + (stop - start) * amount; }
  static float map(float value, float start1, float stop1, float start2, float stop2) {
    return start2 + (stop2 - start2) * ((value - start1) / (stop1 - start1));
  }
  static int parseInt(float a) { return (int) a; }
  static String nf(float number, int left, int right) { return String.format("%." + right + "f", number); }
}
