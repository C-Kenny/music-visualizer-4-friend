// SwitchLattice - the circuit behind Circuit Maze: a lattice of wires where
// every link is a switch. Current starts at the battery and spreads only
// through closed switches, so the letters appear because the right switches
// closed, not because they are painted.
//
// Two rails feed the letters: current enters along the bottom, climbs through
// a letter's strokes, leaves along the top and lights the lamp. From there a
// fixed wire takes it back to the battery.
//
// No drawing here. Units are lattice cells, x right, y down.

final int ROLE_IDLE = 0, ROLE_RAIL = 1, ROLE_MAZE = 2, ROLE_LETTER = 3;

class LatticeLink {
  int id, nodeA, nodeB;
  float cells;             // length
  boolean fixedWire;       // plain wire, no switch
  boolean wantClosed;
  float waitSeconds;       // before the blade starts moving
  float closed;            // 0 open .. 1 closed
  int role;                // what the current plan uses this link for
  int letter = -1;         // which letter of the text, when role is ROLE_LETTER
}

class SwitchLattice {
  static final int LETTER_W = 4, LETTER_H = 6, LETTER_GAP = 2;
  static final int LETTER_TOP = 2, BOTTOM_ROW = 10;
  static final int MIN_WIDTH = 18;                 // cells; keeps the lattice wide
  static final float CURRENT_CELLS_PER_SECOND = 42f;
  static final float MAZE_SECONDS = 1.5f;          // battery to lamp, however long the route
  static final float BLADE_SECONDS = 0.13f;
  static final float SWEEP_SECONDS = 0.30f;        // left to right, when a plan changes
  static final float CONDUCTS_ABOVE = 0.92f;

  String text;
  int columns, rows = BOTTOM_ROW + 1, textLeft;
  FloatList nodeX = new FloatList(), nodeY = new FloatList();
  ArrayList<LatticeLink> links = new ArrayList<LatticeLink>();
  ArrayList<ArrayList<LatticeLink>> linksAt = new ArrayList<ArrayList<LatticeLink>>();
  int batteryNode, lampNode;
  float currentSpeed = CURRENT_CELLS_PER_SECOND;

  // Per letter: its strokes, and the rail links that feed it.
  ArrayList<ArrayList<LatticeLink>> strokes = new ArrayList<ArrayList<LatticeLink>>();
  int[] feedColumn, feedRow, exitColumn, exitRow;

  // Per node.
  boolean[] live, planned;
  float[] liveSeconds, run, glow;                  // run = cells of wire from the battery

  SwitchLattice(String text) {
    this.text = text.toUpperCase();
    int letters = max(1, this.text.length());
    int textWidth = letters * LETTER_W + (letters - 1) * LETTER_GAP;
    columns = max(MIN_WIDTH, textWidth + 4) + 1;
    textLeft = (columns - 1 - textWidth) / 2;
    for (int y = 0; y < rows; y++) for (int x = 0; x < columns; x++) addNode(x, y);
    for (int y = 0; y < rows; y++) {
      for (int x = 0; x < columns; x++) {
        if (x < columns - 1) addLink(nodeAt(x, y), nodeAt(x + 1, y));
        if (y < rows - 1) addLink(nodeAt(x, y), nodeAt(x, y + 1));
      }
    }
    batteryNode = nodeAt(0, BOTTOM_ROW);
    feedColumn = new int[letters];
    feedRow = new int[letters];
    exitColumn = new int[letters];
    exitRow = new int[letters];
    for (int i = 0; i < this.text.length(); i++) traceLetter(i);

    // Lamp and the way home, ending at the battery's minus pin.
    lampNode = addNode(columns - 0.35f, 0);
    addLink(nodeAt(columns - 1, 0), lampNode).fixedWire = true;
    int cornerRight = addNode(columns - 0.35f, BOTTOM_ROW + 1.1f);
    int cornerLeft = addNode(-0.08f, BOTTOM_ROW + 1.1f);
    int minusPin = addNode(-0.08f, BOTTOM_ROW + 0.5f);
    addLink(lampNode, cornerRight).fixedWire = true;
    addLink(cornerRight, cornerLeft).fixedWire = true;
    addLink(cornerLeft, minusPin).fixedWire = true;

    int count = nodeX.size();
    live = new boolean[count];
    planned = new boolean[count];
    liveSeconds = new float[count];
    run = new float[count];
    glow = new float[count];
  }

  int nodeAt(int x, int y) { return y * columns + x; }

  int addNode(float x, float y) {
    nodeX.append(x);
    nodeY.append(y);
    linksAt.add(new ArrayList<LatticeLink>());
    return nodeX.size() - 1;
  }

  LatticeLink addLink(int a, int b) {
    LatticeLink link = new LatticeLink();
    link.id = links.size();
    link.nodeA = a;
    link.nodeB = b;
    link.cells = dist(nodeX.get(a), nodeY.get(a), nodeX.get(b), nodeY.get(b));
    links.add(link);
    linksAt.get(a).add(link);
    linksAt.get(b).add(link);
    return link;
  }

  LatticeLink linkBetween(int a, int b) {
    for (LatticeLink link : linksAt.get(a)) if (link.nodeA == b || link.nodeB == b) return link;
    return null;
  }

  // ── Letters ─────────────────────────────────────────────────────────────

  // Strokes on a 4 x 6 grid: each pair of digits is a point (x, y), | lifts
  // the pen. Every step runs straight or at 45 degrees, so it follows links.
  String glyph(char c) {
    switch (c) {
      case 'A': return "06 02 20 42 46|04 44";
      case 'B': return "00 06 36 45 44 33 03|33 42 41 30 00";
      case 'C': return "41 30 10 01 05 16 36 45";
      case 'D': return "00 06 26 44 42 20 00";
      case 'E': return "40 00 06 46|03 33";
      case 'F': return "40 00 06|03 33";
      case 'G': return "41 30 10 01 05 16 36 45 43 23";
      case 'H': return "00 06|40 46|03 43";
      case 'I': return "10 30|20 26|16 36";
      case 'J': return "40 45 36 16 05";
      case 'K': return "00 06|03 13 40|13 46";
      case 'L': return "00 06 46";
      case 'M': return "06 00 22 40 46";
      case 'N': return "06 00 44|40 46";
      case 'O': return "10 30 41 45 36 16 05 01 10";
      case 'P': return "06 00 30 41 42 33 03";
      case 'Q': return "10 30 41 45 36 16 05 01 10|24 46";
      case 'R': return "06 00 30 41 42 33 03|13 46";
      case 'S': return "41 30 10 01 02 13 33 44 45 36 16 05";
      case 'T': return "00 40|20 26";
      case 'U': return "00 05 16 36 45 40";
      case 'V': return "00 04 26 44 40";
      case 'W': return "00 06 24 46 40";
      case 'X': return "00 01 45 46|40 41 05 06";
      case 'Y': return "00 22 40|22 26";
      case 'Z': return "00 40 41 05 06 46";
      case '0': return "10 30 41 45 36 16 05 01 10|41 05";
      case '1': return "11 20 26|16 36";
      case '2': return "01 10 30 41 42 06 46";
      case '3': return "01 10 30 41 42 33 44 45 36 16 05|13 33";
      case '4': return "36 30 03 43";
      case '5': return "40 00 02 32 43 45 36 16 05";
      case '6': return "30 10 01 05 16 36 45 44 33 03";
      case '7': return "00 40 41 14 16";
      case '8': return "10 30 41 42 33 13 02 01 10|13 04 05 16 36 45 44 33";
      case '9': return "43 13 02 01 10 30 41 45 36 16";
      case '-': return "03 43";
      default:  return "";
    }
  }

  void traceLetter(int index) {
    ArrayList<LatticeLink> own = new ArrayList<LatticeLink>();
    strokes.add(own);
    feedColumn[index] = -1;
    int left = textLeft + index * (LETTER_W + LETTER_GAP);
    int lowest = -1, highest = rows;
    for (String stroke : split(glyph(text.charAt(index)), '|')) {
      String[] points = splitTokens(stroke);
      for (int i = 0; i + 1 < points.length; i++) {
        int x = points[i].charAt(0) - '0', y = points[i].charAt(1) - '0';
        int endX = points[i + 1].charAt(0) - '0', endY = points[i + 1].charAt(1) - '0';
        while (x != endX || y != endY) {
          int nextX = x + Integer.signum(endX - x), nextY = y + Integer.signum(endY - y);
          int a = nodeAt(left + x, LETTER_TOP + y), b = nodeAt(left + nextX, LETTER_TOP + nextY);
          LatticeLink link = linkBetween(a, b);
          if (link == null) link = addLink(a, b);     // a diagonal, only where a letter needs it
          if (!own.contains(link)) own.add(link);
          x = nextX;
          y = nextY;
        }
      }
    }
    // Feed from the leftmost lowest point, leave from the rightmost highest.
    for (LatticeLink link : own) {
      for (int node : new int[] { link.nodeA, link.nodeB }) {
        int x = node % columns, y = node / columns;
        if (y > lowest || (y == lowest && x < feedColumn[index])) {
          lowest = y;
          feedColumn[index] = x;
          feedRow[index] = y;
        }
        if (y < highest || (y == highest && x > exitColumn[index])) {
          highest = y;
          exitColumn[index] = x;
          exitRow[index] = y;
        }
      }
    }
  }

  // ── Plans: which switches should close ──────────────────────────────────

  void clearPlan() {
    java.util.Arrays.fill(planned, false);
    for (LatticeLink link : links) {
      link.role = link.fixedWire ? ROLE_RAIL : ROLE_IDLE;
      link.letter = -1;
    }
  }

  void use(LatticeLink link, int role, int letter) {
    if (link.role != ROLE_LETTER) {
      link.role = role;
      link.letter = letter;
    }
    planned[link.nodeA] = true;
    planned[link.nodeB] = true;
  }

  void useStraight(int x1, int y1, int x2, int y2) {
    while (x1 != x2 || y1 != y2) {
      int nextX = x1 + Integer.signum(x2 - x1), nextY = y1 + Integer.signum(y2 - y1);
      use(linkBetween(nodeAt(x1, y1), nodeAt(nextX, nextY)), ROLE_RAIL, -1);
      x1 = nextX;
      y1 = nextY;
    }
  }

  // Light one letter, or the whole text when only is -1.
  void planLetters(int only) {
    clearPlan();
    currentSpeed = CURRENT_CELLS_PER_SECOND;
    for (int i = 0; i < strokes.size(); i++) {
      if (feedColumn[i] < 0 || (only >= 0 && only != i)) continue;
      for (LatticeLink link : strokes.get(i)) use(link, ROLE_LETTER, i);
      useStraight(0, BOTTOM_ROW, feedColumn[i], BOTTOM_ROW);
      useStraight(feedColumn[i], BOTTOM_ROW, feedColumn[i], feedRow[i]);
      useStraight(exitColumn[i], exitRow[i], exitColumn[i], 0);
      useStraight(exitColumn[i], 0, columns - 1, 0);
    }
    applyPlan();
  }

  // A random maze route from the battery to the lamp, with a few dead ends.
  void planMaze() {
    clearPlan();
    int total = columns * rows;
    LatticeLink[] cameBy = new LatticeLink[total];
    boolean[] seen = new boolean[total];
    IntList stack = new IntList();
    stack.append(batteryNode);
    seen[batteryNode] = true;
    ArrayList<LatticeLink> tree = new ArrayList<LatticeLink>();
    while (stack.size() > 0) {
      int node = stack.get(stack.size() - 1);
      ArrayList<LatticeLink> choices = new ArrayList<LatticeLink>();
      for (LatticeLink link : linksAt.get(node)) {
        int other = link.nodeA == node ? link.nodeB : link.nodeA;
        if (!link.fixedWire && link.cells < 1.1f && !seen[other]) choices.add(link);
      }
      if (choices.isEmpty()) {
        stack.remove(stack.size() - 1);
        continue;
      }
      LatticeLink link = choices.get((int) random(choices.size()));
      int other = link.nodeA == node ? link.nodeB : link.nodeA;
      seen[other] = true;
      cameBy[other] = link;
      tree.add(link);
      stack.append(other);
    }
    int node = nodeAt(columns - 1, 0);
    int routeCells = 0;
    while (node != batteryNode) {
      LatticeLink link = cameBy[node];
      routeCells++;
      use(link, ROLE_MAZE, -1);
      node = link.nodeA == node ? link.nodeB : link.nodeA;
    }
    currentSpeed = max(CURRENT_CELLS_PER_SECOND, routeCells / MAZE_SECONDS);
    for (LatticeLink link : tree) {
      if (link.role == ROLE_IDLE && planned[link.nodeA] != planned[link.nodeB] && random(1) < 0.12f) {
        use(link, ROLE_MAZE, -1);
      }
    }
    applyPlan();
  }

  // Switches that must open go first; the closing ones follow in a sweep.
  void applyPlan() {
    for (LatticeLink link : links) {
      boolean close = link.role != ROLE_IDLE;
      if (close == link.wantClosed) continue;
      link.wantClosed = close;
      float across = nodeX.get(link.nodeA) / columns;
      link.waitSeconds = random(0.06f) + (close ? 0.10f + SWEEP_SECONDS * across : 0f);
    }
  }

  // Idle switches flick with the music. Links that touch planned wire stay
  // open, or current would leak out of the letters.
  void flickIdle(int tries) {
    for (int i = 0; i < tries; i++) {
      LatticeLink link = links.get((int) random(links.size()));
      if (link.role != ROLE_IDLE || planned[link.nodeA] || planned[link.nodeB]) continue;
      link.wantClosed = !link.wantClosed;
      link.waitSeconds = 0f;
    }
  }

  // ── Current ─────────────────────────────────────────────────────────────

  boolean conducts(LatticeLink link) { return link.fixedWire || link.closed > CONDUCTS_ABOVE; }

  void update(float dt) {
    for (LatticeLink link : links) {
      if (link.fixedWire) {
        link.closed = 1f;
        continue;
      }
      link.waitSeconds -= dt;
      if (link.waitSeconds > 0f) continue;
      float move = dt / BLADE_SECONDS;
      link.closed = constrain(link.closed + (link.wantClosed ? move : -move), 0f, 1f);
    }
    cutUnreachable();
    spread(dt);
    float rise = ease(0.45f), fall = ease(0.16f);
    for (int i = 0; i < glow.length; i++) {
      glow[i] = lerp(glow[i], live[i] ? 1f : 0f, live[i] ? rise : fall);
    }
  }

  // Wire that lost its connection to the battery goes dark at once.
  boolean[] connected;
  int[] queue;
  void cutUnreachable() {
    if (connected == null) {
      connected = new boolean[live.length];
      queue = new int[live.length];
    }
    java.util.Arrays.fill(connected, false);
    int head = 0, tail = 0;
    queue[tail++] = batteryNode;
    connected[batteryNode] = true;
    while (head < tail) {
      int node = queue[head++];
      ArrayList<LatticeLink> around = linksAt.get(node);
      for (int i = 0; i < around.size(); i++) {
        LatticeLink link = around.get(i);
        int other = link.nodeA == node ? link.nodeB : link.nodeA;
        if (connected[other] || !live[other] || !conducts(link)) continue;
        connected[other] = true;
        queue[tail++] = other;
      }
    }
    for (int i = 0; i < live.length; i++) if (!connected[i]) live[i] = false;
    if (!live[batteryNode]) liveSeconds[batteryNode] = 0f;
    live[batteryNode] = true;
    run[batteryNode] = 0f;
  }

  // Current moves on from a live node once it has had time to cross the link.
  // Time left over is handed on, so the speed is the same at any frame rate.
  void spread(float dt) {
    int count = 0;
    for (int i = 0; i < live.length; i++) {
      if (!live[i]) continue;
      liveSeconds[i] += dt;
      queue[count++] = i;
    }
    for (int head = 0; head < count; head++) {
      int node = queue[head];
      ArrayList<LatticeLink> around = linksAt.get(node);
      for (int i = 0; i < around.size(); i++) {
        LatticeLink link = around.get(i);
        int other = link.nodeA == node ? link.nodeB : link.nodeA;
        float crossing = link.cells / currentSpeed;
        if (live[other] || !conducts(link) || liveSeconds[node] < crossing) continue;
        live[other] = true;
        // A switch that just closed on old current starts from now.
        liveSeconds[other] = min(dt, liveSeconds[node] - crossing);
        run[other] = run[node] + link.cells;
        queue[count++] = other;
      }
    }
  }

  float lampGlow() { return glow[lampNode]; }
}
