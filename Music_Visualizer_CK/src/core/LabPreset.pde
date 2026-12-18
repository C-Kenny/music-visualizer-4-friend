// A small, flat JSON dialect. No expression evaluation, external assets or nesting.
// Parse into scratch values so one bad field cannot partially change a live scene.
class LabPreset {
  SceneParam[] knobs = {
    new SceneParam("speed", "Travel", 0, 3, 1),
    new SceneParam("hue", "Hue", 0, 1, 0.58f),
    new SceneParam("density", "Density", 2, 24, 12),
    new SceneParam("twist", "Twist", -3, 3, 1),
    new SceneParam("glow", "Glow", 0, 2, 1)
  };
  boolean alternate;
  float blend;

  float silkAmount() {
    return alternate ? 1f - blend : blend;
  }

  void decode(String raw) {
    String body = raw.trim();
    if (raw.length() > 4096 || !body.startsWith("{") || !body.endsWith("}"))
      throw new IllegalArgumentException("Expected a small JSON object");
    java.util.HashMap<String,String> fields = new java.util.HashMap<String,String>();
    for (String part : body.substring(1, body.length()-1).split(",", -1)) {
      String[] pair = part.split(":", -1);
      if (pair.length != 2 || fields.put(pair[0].trim(), pair[1].trim()) != null)
        throw new IllegalArgumentException("Malformed or duplicate field");
    }
    String blendToken = fields.remove("\"blend\"");
    float nextBlend = 0;
    if (blendToken != null) {
      if (!blendToken.matches("-?(0|[1-9][0-9]*)(\\.[0-9]+)?([eE][+-]?[0-9]+)?"))
        throw new IllegalArgumentException("Expected a number for blend");
      double amount = Double.parseDouble(blendToken);
      if (!Double.isFinite(amount) || amount < 0 || amount > 1)
        throw new IllegalArgumentException("Out of range: blend");
      nextBlend = (float)amount;
    }
    if (fields.size() != knobs.length + 2 || !"1".equals(fields.get("\"version\"")))
      throw new IllegalArgumentException("Expected version 1 and seven fields");
    String mode = fields.get("\"mode\"");
    boolean nextMode = "\"alternate\"".equals(mode);
    if (!nextMode && !"\"tunnel\"".equals(mode))
      throw new IllegalArgumentException("Expected tunnel or alternate");
    float[] next = new float[knobs.length];
    for (int i = 0; i < knobs.length; i++) {
      SceneParam p = knobs[i];
      String token = fields.get("\"" + p.id + "\"");
      if (token == null || !token.matches("-?(0|[1-9][0-9]*)(\\.[0-9]+)?([eE][+-]?[0-9]+)?"))
        throw new IllegalArgumentException("Expected a number for " + p.id);
      double v = Double.parseDouble(token);
      if (!Double.isFinite(v) || v < p.min || v > p.max)
        throw new IllegalArgumentException("Out of range: " + p.id);
      next[i] = (float)v;
    }
    alternate = nextMode;
    blend = nextBlend;
    for (int i = 0; i < knobs.length; i++) knobs[i].value = knobs[i].deflt = next[i];
  }

  String encode() {
    String body = "{\n  \"version\": 1,\n  \"mode\": \"" + (alternate ? "alternate" : "tunnel") + "\"";
    for (SceneParam p : knobs) body += ",\n  \"" + p.id + "\": " + p.value;
    if (blend != 0) body += ",\n  \"blend\": " + blend;
    return body + "\n}\n";
  }
}
