// CircuitBoard - the wiring behind the Circuit Board scene: which parts are on the
// board, which pins are connected, where the copper runs, and what has power.
// No drawing here; CircuitBoardScene turns the result into meshes.
//
// Everything lit traces back to one battery:
//
//   battery -> regulator -> main chip -> data bus to the display and memory
//                                     -> five instrument channels, each a
//                                        transistor, a resistor and five LEDs
//                                     -> speaker
//                                     -> the maze: three stages of three
//                                        switches, then the goal lamp
//
// The lamp only gets power while every stage has at least one closed switch.
//
// Units are routing cells: one cell is the spacing of two neighbouring
// traces. The origin is the board centre, x right, y down the screen. Pin
// offsets must match the parts in tools/circuit_assets.py.
//
// Router: each connection is a cheapest-path search over the cell grid in
// eight directions, like the autorouter of a board design program. Bends
// cost extra, copper never crosses other copper, and a connection with no
// way through goes to the back of the board through two vias.

final int COPPER_TRACE = 0, COPPER_PAD = 1, COPPER_VIA = 2, COPPER_SILK = 3,
          COPPER_BACK = 4, COPPER_SHADOW = 5;

class CircuitNet {
  int stateId;                 // index in CircuitBoard.power / pulse / level
  int tint;                    // glow colour
  boolean ground;              // return copper: drawn, never glows
  IntList pinX = new IntList(), pinY = new IntList();
  float copperLength = 1;      // longest run from the first pin, in cells

  CircuitNet pin(int x, int y) { pinX.append(x); pinY.append(y); return this; }
}

// One straight piece of copper or silkscreen.
class CopperPiece {
  float x1, y1, x2, y2, halfWidth, startDistance;
  int kind;
  CircuitNet net;              // null for silkscreen, shadows and bare pads
}

class CircuitPart {
  String kind;
  float x, y;
  int stateId;                 // whose power lights this part (-1 = never)
  int tint;
}

class CircuitSwitch {
  int stateId, stage;
  boolean closed;
}

class CircuitBoard {
  static final int GRID_W = 107, GRID_H = 69;
  static final int HALF_GRID_W = 53, HALF_GRID_H = 34;
  static final int FREE = -1, BLOCKED = -2;
  static final int CHANNELS = 5, LEDS_PER_CHANNEL = 5;
  static final int STAGES = 3, SWITCHES_PER_STAGE = 3;
  static final float TRACE_HALF_WIDTH = 0.17f, POWER_HALF_WIDTH = 0.27f;
  static final float PULSE_CELLS_PER_SECOND = 110f;
  static final float PULSE_TAIL_CELLS = 14f;   // same number in trace.frag
  static final float PULSE_DONE = 1e6f;        // no pulse on this copper

  ArrayList<CircuitPart> parts = new ArrayList<CircuitPart>();
  ArrayList<CopperPiece> copper = new ArrayList<CopperPiece>();
  ArrayList<CircuitNet> nets = new ArrayList<CircuitNet>();
  ArrayList<CircuitSwitch> switches = new ArrayList<CircuitSwitch>();

  CircuitNet batteryNet, railNet, speakerNet;
  CircuitNet[] channelNets = new CircuitNet[CHANNELS];   // chip to transistor
  CircuitNet[] feedNets = new CircuitNet[CHANNELS];      // transistor to resistor
  CircuitNet[] displayNets = new CircuitNet[11];
  CircuitNet[] memoryNets = new CircuitNet[5];
  CircuitNet[] headerNets = new CircuitNet[6];
  CircuitNet[] mazeNets = new CircuitNet[STAGES + 1];   // before, between and after the stages
  int[][] ledState = new int[CHANNELS][LEDS_PER_CHANNEL];
  CircuitNet[][] ledNets = new CircuitNet[CHANNELS][LEDS_PER_CHANNEL + 1];
  int lampState, chipState;

  // Per state id: power 0..1 (eased), signal pulse position in cells, level.
  int stateCount = 0;
  FloatList power = new FloatList(), pulse = new FloatList(), level = new FloatList(),
            target = new FloatList();
  boolean lampLit = false;
  int unroutedCount = 0, backLayerCount = 0;

  final int GOLD_GLOW = color(255, 176, 70);
  final int DATA_GLOW = color(40, 215, 205);
  final int MAZE_GLOW = color(120, 225, 110);
  final int[] CHANNEL_GLOW = {
    color(255, 78, 58), color(255, 150, 40), color(255, 225, 120),
    color(120, 235, 120), color(80, 190, 255)
  };

  // ── Building ────────────────────────────────────────────────────────────

  int newState() {
    power.append(0f);
    pulse.append(PULSE_DONE);
    level.append(0f);
    target.append(0f);
    return stateCount++;
  }

  CircuitNet newNet(int tint) {
    CircuitNet net = new CircuitNet();
    net.stateId = newState();
    net.tint = tint;
    nets.add(net);
    return net;
  }

  CircuitNet groundNet(int x1, int y1, int x2, int y2) {
    CircuitNet net = newNet(DATA_GLOW).pin(x1, y1).pin(x2, y2);
    net.ground = true;
    addPad(x2, y2, COPPER_VIA, 0.42f);
    return net;
  }

  void place(String kind, float x, float y, int stateId, int tint,
             int halfX, int halfY, String label, float labelX, float labelY) {
    CircuitPart part = new CircuitPart();
    part.kind = kind;
    part.x = x;
    part.y = y;
    part.stateId = stateId;
    part.tint = tint;
    parts.add(part);
    for (int cx = round(x) - halfX; cx <= round(x) + halfX; cx++) {
      for (int cy = round(y) - halfY; cy <= round(y) + halfY; cy++) setOwner(0, cx, cy, BLOCKED);
    }
    // Soft contact shadow, a little to the lower right of the key light.
    addPiece(COPPER_SHADOW, x + 0.5f, y + 0.6f, halfX + 0.2f, halfY + 0.2f, 0f, null, 0f);
    if (label != null) addText(label, labelX, labelY, 1.5f);
  }

  // openBias: chance that a switch starts closed (letting power through).
  void build(float openBias) {
    java.util.Arrays.fill(owner[0], FREE);
    java.util.Arrays.fill(owner[1], FREE);
    chipState = newState();
    lampState = newState();

    // Power corner.
    place("battery", -41, -20, -1, 0, 7, 7, "BT1", -33, -27);
    place("regulator", -41, -2, -1, 0, 5, 3, "U1", -49, -3);
    place("capacitor", -30, -8, -1, 0, 2, 2, "C1", -37, -11);
    place("capacitor", -30, -1, -1, 0, 2, 2, "C2", -29, 2.2f);
    batteryNet = newNet(GOLD_GLOW).pin(-40, -12).pin(-40, -7);
    railNet = newNet(GOLD_GLOW).pin(-38, 3).pin(-33, -1).pin(-33, -8).pin(-19, 7);
    groundNet(-44, -12, -44, -7);
    groundNet(-27, -8, -27, -5);
    groundNet(-27, -1, -24, -1);
    groundNet(-44, 3, -44, 6);
    groundNet(-42, 3, -42, 6);

    // The brain, its clock, memory and the plug.
    place("mcu", -10, 12, chipState, DATA_GLOW, 8, 8, "U2", -18, 1);
    place("crystal", -25, 19, -1, 0, 2, 1, "Y1", -21, 20);
    place("memory", -36, 26, -1, 0, 4, 6, "U3", -40, 18);
    place("header", -49, 15, -1, 0, 2, 6, "J1", -51, 6);
    newNet(DATA_GLOW).pin(-19, 16).pin(-27, 17);
    newNet(DATA_GLOW).pin(-19, 17).pin(-23, 17);
    for (int i = 0; i < memoryNets.length; i++) {
      memoryNets[i] = newNet(DATA_GLOW).pin(-15 + i, 21).pin(-31, 22 + 2 * i);
      groundNet(-41, 22 + 2 * i, -44 - (i % 2) * 2, 22 + 2 * i);
    }
    for (int i = 0; i < headerNets.length; i++) {
      headerNets[i] = newNet(DATA_GLOW).pin(-19, 8 + i).pin(-46, 10 + 2 * i);
    }
    groundNet(-9, 21, -9, 25);
    groundNet(-7, 21, -7, 24);

    // Display and its data bus.
    place("display", 2, -19, chipState, DATA_GLOW, 28, 11, "DS1", 26, -7.4f);
    for (int i = 0; i < displayNets.length; i++) {
      displayNets[i] = newNet(DATA_GLOW).pin(-15 + i, 3).pin(-20 + 2 * i, -6);
    }

    buildChannels();
    speakerNet = newNet(CHANNEL_GLOW[1]).pin(-1, 7).pin(41, -10);
    place("speaker", 42, -19, speakerNet.stateId, 0, 7, 7, "LS1", 34, -29);
    groundNet(43, -10, 45, -8);
    buildMaze(openBias);

    int[] screwX = { -50, 50, -50, 50 }, screwY = { -31, -31, 31, 31 };
    for (int i = 0; i < 4; i++) place("screw", screwX[i], screwY[i], -1, 0, 2, 2, null, 0, 0);

    reservePins();
    for (CircuitNet net : nets) routeNet(net);
  }

  // One row per instrument: transistor, resistor, five LEDs in series.
  void buildChannels() {
    for (int c = 0; c < CHANNELS; c++) {
      int y = -2 + 4 * c;
      int glow = CHANNEL_GLOW[c];
      channelNets[c] = newNet(glow).pin(-1, 8 + 2 * c).pin(8, y);
      place("transistor", 10, y, -1, 0, 1, 1, "Q" + (c + 1), 11.6f, y - 1.9f);
      feedNets[c] = newNet(glow).pin(12, y).pin(15, y);
      place("resistor", 17, y, -1, 0, 1, 1, null, 0, 0);
      ledNets[c][0] = newNet(glow).pin(19, y).pin(21, y);
      for (int i = 0; i < LEDS_PER_CHANNEL; i++) {
        int x = 23 + 5 * i;
        ledState[c][i] = newState();
        place("led", x, y, ledState[c][i], glow, 1, 1, null, 0, 0);
        boolean last = i == LEDS_PER_CHANNEL - 1;
        ledNets[c][i + 1] = newNet(glow).pin(x + 2, y).pin(last ? x + 5 : x + 3, y);
        if (last) addPad(x + 5, y, COPPER_VIA, 0.42f);
      }
    }
  }

  // Three stages of three switches side by side. Any closed switch in a
  // stage carries power to the next one.
  void buildMaze(float openBias) {
    int lampX = 46, lampY = 25;
    int[] stageX = { 9, 22, 35 };
    for (int s = 0; s <= STAGES; s++) mazeNets[s] = newNet(MAZE_GLOW);
    mazeNets[0].pin(-5, 21);
    for (int s = 0; s < STAGES; s++) {
      int x = stageX[s] + (int) random(-1, 2);
      for (int r = 0; r < SWITCHES_PER_STAGE; r++) {
        int y = 20 + 5 * r;
        CircuitSwitch sw = new CircuitSwitch();
        sw.stateId = newState();
        sw.stage = s;
        sw.closed = random(1) < openBias;
        switches.add(sw);
        place("switch", x, y, sw.stateId, MAZE_GLOW, 3, 1, "S" + switches.size(), x - 1, y - 2.9f);
        mazeNets[s].pin(x - 4, y);
        mazeNets[s + 1].pin(x + 4, y);
      }
    }
    mazeNets[STAGES].pin(lampX - 3, lampY);
    lampCellX = lampX;
    lampCellY = lampY;
    for (int cx = lampX - 3; cx <= lampX + 3; cx++) {
      for (int cy = lampY - 3; cy <= lampY + 3; cy++) setOwner(0, cx, cy, BLOCKED);
    }
    addPiece(COPPER_SHADOW, lampX + 0.6f, lampY + 0.8f, 2.8f, 2.8f, 0f, null, 0f);
    addText("L1", lampX - 1, lampY - 5.2f, 1.5f);
  }
  float lampCellX, lampCellY;

  // ── Copper ──────────────────────────────────────────────────────────────

  CopperPiece addPiece(int kind, float x1, float y1, float x2, float y2,
                       float halfWidth, CircuitNet net, float startDistance) {
    CopperPiece piece = new CopperPiece();
    piece.kind = kind;
    piece.x1 = x1;
    piece.y1 = y1;
    piece.x2 = x2;
    piece.y2 = y2;
    piece.halfWidth = halfWidth;
    piece.net = net;
    piece.startDistance = startDistance;
    copper.add(piece);
    return piece;
  }

  void addPad(float x, float y, int kind, float radius) {
    addPiece(kind, x, y, x, y, radius, null, 0f);
  }

  // ── Router ──────────────────────────────────────────────────────────────

  final int[] STEP_X = { 1, 1, 0, -1, -1, -1, 0, 1 };
  final int[] STEP_Y = { 0, 1, 1, 1, 0, -1, -1, -1 };
  static final int STRAIGHT_COST = 10, DIAGONAL_COST = 14, BEND_COST = 7;
  static final int BUCKETS = 32;               // more than the dearest single step

  int[][] owner = new int[2][GRID_W * GRID_H]; // front and back layer
  int[] pinOwner = new int[GRID_W * GRID_H];
  float[][] runLength = new float[2][GRID_W * GRID_H];  // cells from the net's first pin
  int[] cost = new int[GRID_W * GRID_H];
  int[] cameBy = new int[GRID_W * GRID_H];     // step direction into the cell, -1 at a start

  int cellAt(int x, int y) { return (y + HALF_GRID_H) * GRID_W + x + HALF_GRID_W; }

  boolean onGrid(int x, int y) {
    return abs(x) < HALF_GRID_W && abs(y) < HALF_GRID_H;
  }

  void setOwner(int layer, int x, int y, int who) {
    if (onGrid(x, y)) owner[layer][cellAt(x, y)] = who;
  }

  void reservePins() {
    java.util.Arrays.fill(pinOwner, FREE);
    for (CircuitNet net : nets) {
      for (int i = 0; i < net.pinX.size(); i++) {
        int cell = cellAt(net.pinX.get(i), net.pinY.get(i));
        pinOwner[cell] = net.stateId;
        owner[0][cell] = FREE;
        addPad(net.pinX.get(i), net.pinY.get(i), COPPER_PAD, 0.36f);
      }
    }
  }

  void routeNet(CircuitNet net) {
    int first = cellAt(net.pinX.get(0), net.pinY.get(0));
    for (int layer = 0; layer < 2; layer++) {
      owner[layer][first] = net.stateId;
      runLength[layer][first] = 0f;
    }
    for (int i = 1; i < net.pinX.size(); i++) {
      if (connect(net, 0, net.pinX.get(i), net.pinY.get(i))) continue;
      if (connect(net, 1, net.pinX.get(i), net.pinY.get(i))) backLayerCount++;
      else unroutedCount++;
    }
  }

  boolean mayEnter(CircuitNet net, int layer, int cell) {
    if (pinOwner[cell] != FREE && pinOwner[cell] != net.stateId) return false;
    int who = owner[layer][cell];
    if (layer == 1 && who == BLOCKED) return true;   // copper may pass under parts
    return who == FREE || who == net.stateId;
  }

  // Cheapest path from any copper this net already has to the target pin.
  // Costs are small whole numbers, so a ring of buckets replaces a heap.
  boolean connect(CircuitNet net, int layer, int targetX, int targetY) {
    int target = cellAt(targetX, targetY);
    java.util.Arrays.fill(cost, Integer.MAX_VALUE);
    IntList[] ring = new IntList[BUCKETS];
    for (int i = 0; i < BUCKETS; i++) ring[i] = new IntList();
    int waiting = 0;
    for (int cell = 0; cell < cost.length; cell++) {
      if (owner[layer][cell] != net.stateId) continue;
      cost[cell] = 0;
      cameBy[cell] = -1;
      ring[0].append(cell);
      waiting++;
    }
    for (int now = 0; waiting > 0 && cost[target] > now; now++) {
      IntList bucket = ring[now % BUCKETS];
      for (int b = 0; b < bucket.size(); b++) {
        int cell = bucket.get(b);
        waiting--;
        if (cost[cell] != now) continue;       // a cheaper way was found since
        int x = cell % GRID_W - HALF_GRID_W;
        int y = cell / GRID_W - HALF_GRID_H;
        for (int d = 0; d < 8; d++) {
          int nx = x + STEP_X[d], ny = y + STEP_Y[d];
          if (!onGrid(nx, ny)) continue;
          int next = cellAt(nx, ny);
          if (!mayEnter(net, layer, next)) continue;
          boolean diagonal = d % 2 == 1;
          if (diagonal && cutsAcross(net, layer, cellAt(nx, y), cellAt(x, ny))) continue;
          int bend = 0;
          if (cameBy[cell] >= 0) {
            int turn = abs(cameBy[cell] - d);
            turn = min(turn, 8 - turn);
            if (turn > 2) continue;            // no hairpins
            bend = turn * BEND_COST;
          }
          int total = now + (diagonal ? DIAGONAL_COST : STRAIGHT_COST) + bend;
          if (total >= cost[next]) continue;
          cost[next] = total;
          cameBy[next] = d;
          ring[total % BUCKETS].append(next);
          waiting++;
        }
      }
      bucket.clear();
    }
    if (cost[target] == Integer.MAX_VALUE) return false;
    layCopper(net, layer, target);
    return true;
  }

  // A diagonal step between two cells of one other net would cross its copper.
  boolean cutsAcross(CircuitNet net, int layer, int cellA, int cellB) {
    int a = owner[layer][cellA], b = owner[layer][cellB];
    return a == b && a != FREE && a != net.stateId && !(layer == 1 && a == BLOCKED);
  }

  void layCopper(CircuitNet net, int layer, int target) {
    IntList path = new IntList();
    int cell = target;
    path.append(cell);
    while (cameBy[cell] >= 0) {
      int d = cameBy[cell];
      cell -= STEP_X[d] + STEP_Y[d] * GRID_W;
      path.append(cell);
    }
    path.reverse();
    float distance = runLength[layer][path.get(0)];
    int kind = layer == 0 ? COPPER_TRACE : COPPER_BACK;
    boolean thick = net == batteryNet || net == railNet;
    float halfWidth = thick ? POWER_HALF_WIDTH : TRACE_HALF_WIDTH;
    int i = 0;
    while (i < path.size() - 1) {
      int j = i + 1;
      int step = path.get(j) - path.get(i);
      while (j < path.size() - 1 && path.get(j + 1) - path.get(j) == step) j++;
      int a = path.get(i), b = path.get(j);
      float ax = a % GRID_W - HALF_GRID_W, ay = a / GRID_W - HALF_GRID_H;
      float bx = b % GRID_W - HALF_GRID_W, by = b / GRID_W - HALF_GRID_H;
      addPiece(kind, ax, ay, bx, by, halfWidth, net, distance);
      float cellLength = dist(ax, ay, bx, by) / (j - i);
      for (int k = i + 1; k <= j; k++) {
        distance += cellLength;
        owner[layer][path.get(k)] = net.stateId;
        runLength[layer][path.get(k)] = distance;
      }
      i = j;
    }
    // Both ends of a back layer run come through the board.
    owner[1 - layer][target] = net.stateId;
    runLength[1 - layer][target] = distance;
    if (layer == 1) {
      int start = path.get(0);
      addPad(start % GRID_W - HALF_GRID_W, start / GRID_W - HALF_GRID_H, COPPER_VIA, 0.42f);
      addPad(target % GRID_W - HALF_GRID_W, target / GRID_W - HALF_GRID_H, COPPER_VIA, 0.42f);
    }
    net.copperLength = max(net.copperLength, distance);
  }

  // ── Silkscreen lettering ────────────────────────────────────────────────

  // Strokes on a 2 x 4 grid, two digits per point (x then y).
  String glyph(char c) {
    switch (c) {
      case '1': return "0111 1014 0424";
      case '2': return "0020 2022 2202 0204 0424";
      case '3': return "0020 2024 0424 0222";
      case '4': return "0002 0222 2024";
      case '5': return "2000 0002 0222 2224 2404";
      case '6': return "2000 0004 0424 2422 2202";
      case '7': return "0020 2014";
      case '8': return "0020 2024 2404 0400 0222";
      case '9': return "2202 0200 0020 2024 2404";
      case 'B': return "0004 0010 1021 2112 0212 1223 2314 1404";
      case 'C': return "2000 0004 0424";
      case 'D': return "0004 0010 1021 2123 2314 1404";
      case 'J': return "2023 2314 1403";
      case 'L': return "0004 0424";
      case 'Q': return "0020 2024 2404 0400 1324";
      case 'S': return "2000 0002 0222 2224 2404";
      case 'T': return "0020 1014";
      case 'U': return "0004 0424 2420";
      case 'Y': return "0012 2012 1214";
      default:  return "";
    }
  }

  void addText(String label, float x, float y, float glyphHeight) {
    float unit = glyphHeight / 4f;
    for (int i = 0; i < label.length(); i++) {
      for (String stroke : splitTokens(glyph(label.charAt(i)))) {
        addPiece(COPPER_SILK, x + (stroke.charAt(0) - '0') * unit, y + (stroke.charAt(1) - '0') * unit,
                 x + (stroke.charAt(2) - '0') * unit, y + (stroke.charAt(3) - '0') * unit, 0.09f, null, 0f);
      }
      x += unit * 3.2f;
    }
  }

  // ── Electricity ─────────────────────────────────────────────────────────

  void startPulse(CircuitNet net) { pulse.set(net.stateId, 0f); }

  void startPulses(CircuitNet[] group) {
    for (CircuitNet net : group) startPulse(net);
  }

  void toggleRandomSwitch() {
    CircuitSwitch sw = switches.get((int) random(switches.size()));
    sw.closed = !sw.closed;
  }

  // laneLevel: loudness 0..1 per instrument channel.
  void update(float dt, float[] laneLevel, boolean forceClosed) {
    for (int i = 0; i < stateCount; i++) target.set(i, 1f);

    // The maze: power reaches a stage only through closed switches before it.
    boolean live = true;
    for (int s = 0; s <= STAGES; s++) {
      target.set(mazeNets[s].stateId, live ? 1f : 0f);
      if (s == STAGES) break;
      boolean through = false;
      for (CircuitSwitch sw : switches) {
        if (sw.stage != s) continue;
        boolean closed = sw.closed || forceClosed;
        target.set(sw.stateId, closed ? 1f : 0f);
        level.set(sw.stateId, closed && live ? 1f : 0f);
        through |= closed;
      }
      live = live && through;
    }
    lampLit = live;
    target.set(lampState, live ? 1f : 0f);

    // LED meters: each LED needs a louder signal than the one before it.
    for (int c = 0; c < CHANNELS; c++) {
      float loud = laneLevel[c];
      level.set(channelNets[c].stateId, loud);
      float throughTransistor = constrain(0.15f + loud * 1.5f, 0f, 1f);
      target.set(feedNets[c].stateId, throughTransistor);
      target.set(ledNets[c][0].stateId, throughTransistor);
      for (int i = 0; i < LEDS_PER_CHANNEL; i++) {
        float lit = constrain(loud * (LEDS_PER_CHANNEL + 0.4f) - i, 0f, 1f);
        target.set(ledState[c][i], lit);
        target.set(ledNets[c][i + 1].stateId, lit);
      }
    }
    level.set(speakerNet.stateId, laneLevel[1]);

    float rate = ease(0.25f);
    for (int i = 0; i < stateCount; i++) {
      power.set(i, lerp(power.get(i), target.get(i), rate));
      pulse.set(i, min(PULSE_DONE, pulse.get(i) + dt * PULSE_CELLS_PER_SECOND));
    }
  }
}
