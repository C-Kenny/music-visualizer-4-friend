// The one MilkDrop scene. J/K or D-pad left/right steps through every .milk
// file in data/milkdrop plus the user's milkdrop folder (MV_MILK_DIR), R
// rescans. MV_MILK_PRESET=<number or part of a name> picks the starting
// preset, for testing one directly. Preset changes stay inside this scene and
// never touch the numbered JSON or MilkDrop slots used by Preset Lab. When
// <user milkdrop>/approved exists only it and the bundled presets are read
// (documentation/milkdrop_approved_presets.md).
// Presets the triage tool found broken for this engine are skipped; B shows
// them again (tools/milkplay/triage, documentation/handoff/milkdrop_triage.md).
class MilkDropScene extends PresetLabScene {
  ArrayList<File> library = new ArrayList<File>();   // what J/K step through
  ArrayList<File> everyPreset = new ArrayList<File>();
  // Canonical path -> file size of presets triage marked broken. A preset
  // whose size changed since triage is shown again: it may have been fixed.
  java.util.HashMap<String, Long> broken = new java.util.HashMap<String, Long>();
  volatile java.util.HashMap<String, Long> scannedBroken;
  boolean showBroken;
  int hiddenCount;
  File selected;
  int index;
  String title = "No presets";
  // Bottom-right HUD badge (IScene.hudBadgeLines), rebuilt only on a switch.
  String[] badgeLines = { "=== MILKDROP ===", "No presets" };
  // Internal up/down votes (+ and -), to track the good presets (MilkVotes.pde).
  MilkVotes votes;
  String selectedSha;      // SHA-256 of the preset on screen, for its votes
  // Every preset's SHA-256, hashed on the scan worker (9,000 files would
  // stall the draw thread for about a second).
  java.util.HashMap<File, String> shaByFile = new java.util.HashMap<File, String>();
  volatile java.util.HashMap<File, String> scannedShas;
  // U cycles which presets J/K step through, to vote through the library:
  // all, only those nobody reviewed yet (no vote, no diamond), only reviewed
  // ones, only diamonds. Keep review filters only until the scene closes.
  static final int VOTES_ALL = 0, VOTES_UNVOTED = 1, VOTES_VOTED = 2, VOTES_DIAMONDS = 3;
  final String[] VOTE_FILTER_NAMES = { "all", "unvoted", "voted", "diamonds" };
  // What the screen says. "Diamonds" (the D key, diamonds.tsv) are shown as
  // favourites: the word people expect. A filter is easy to forget, so while
  // one is on a small tag stays at the top of the picture (drawFilterTag).
  final String[] VOTE_FILTER_LABELS = { "All presets", "Not rated yet", "Rated", "Favourites" };
  int voteFilter = VOTES_ALL;
  int unvotedLeft;         // presets nobody has voted on, for the badge
  // Switch on the beat (idea from Geiss, which swapped warp maps only on a
  // strong beat): J/K and D-pad left/right presses add up, and the jump lands
  // on the next beat, never later than one beat. W turns it off for fast
  // browsing; saved in <user milkdrop>/switch-on-beat.txt.
  boolean switchOnBeat = true;
  // Auto-advance (issue #43 follow-up): the renderer never moves on by
  // itself (preset duration 1e9), so one preset played forever unless
  // someone pressed K. After AUTO_SECONDS on a preset the next one comes,
  // on the beat when that is on. Any move restarts the count. Z turns it
  // off for this session (not saved, so it can't silently stick).
  static final float AUTO_SECONDS = 30;
  boolean autoAdvance = true;
  float secondsOnPreset;
  String missingRendererLogged;
  int pendingSteps;        // presets to move once the beat comes, +ahead / -back
  int pendingJumpTo = NO_JUMP;   // a random pick waiting for the beat (library index)
  static final int NO_JUMP = -1;
  float secondsWaiting;
  final float NO_TEMPO_WAIT_SECONDS = 0.75f;   // longest wait before a tempo is known
  String selectedLabel = "", selectedPlace = "";
  // Small confirmation at the bottom after a vote: holds, then fades out.
  final float VOTE_NOTE_HOLD_SECONDS = 1.2f;
  final float VOTE_NOTE_FADE_SECONDS = 0.6f;
  String voteNote;
  boolean voteNoteIsUp;
  float secondsSinceVote = VOTE_NOTE_HOLD_SECONDS + VOTE_NOTE_FADE_SECONDS;
  String location = "";
  // Shuffle (Y key or button): J/K walk a random order instead of the folder
  // order, because neighbouring files are often near copies of one preset
  // (same author, "v2", "remix"). Each preset gets a random rank once per
  // run, so the order stays put while browsing back and forth, through
  // filter changes and rescans; turning shuffle on again deals a new order.
  // Saved in <user milkdrop>/shuffle.txt; MV_MILK_PRESET turns it off for
  // that run, so a numbered preset means the same file every time.
  boolean shuffled = true;
  java.util.Random dice = new java.util.Random();
  java.util.HashMap<File, Long> shuffleRank = new java.util.HashMap<File, Long>();
  // How far ahead to look for a preset that does not look like the one before.
  final int SPREAD_LOOKAHEAD = 40;
  // Names that start with the same letters count as alike: catches one
  // author's series and numbered variants without reading the files.
  final int ALIKE_LETTERS = 12;
  final int BIG_SKIP = 10;   // A and F, or hold B with D-pad left/right
  final String keyHelp = "J/K or D-pad left/right   A/F skip 10   X random   Y shuffle   Shift+J/K or up/down: folder   R rescan   E fx";
  MilkFx fx = new MilkFx();
  String controls = keyHelp;

  // PresetLabScene (the parent) stays out of LB/RB; this scene must not
  // inherit that, or the bumpers can never reach MilkDrop.
  boolean inRotation() { return true; }
  boolean needsWarmUp() { return false; }
  SceneParam[] getParams() { return fx.getParams(); }
  String milkFailure(String reason) { return reason + " - shader preview"; }
  String milkPlaying() { return "projectM"; }
  void report(String msg) { status = msg; }
  // Something the operator must act on (no presets, unreadable file, no
  // helper): show the full footer with the path and the fix.
  boolean statusNeedsAttention() {
    return !(status.equals(milkPlaying()) || status.equals("Shader preview") || status.equals("Opening..."));
  }

  boolean usable(File file) {
    return file.getName().toLowerCase(java.util.Locale.ROOT).endsWith(".milk")
      && java.nio.file.Files.isRegularFile(file.toPath(), java.nio.file.LinkOption.NOFOLLOW_LINKS)
      && file.canRead() && file.length() > 0 && file.length() <= 1048576;
  }

  // Scan on a disposable worker. Only the draw thread publishes a new library.
  java.util.concurrent.FutureTask<ArrayList<File>> scan;
  File userFolder;
  File approvedFolder;
  boolean approvedOnly;

  void collectPresets(File dir, ArrayList<File> found) {
    if (Thread.currentThread().isInterrupted() || java.nio.file.Files.isSymbolicLink(dir.toPath())) return;
    File[] files = dir.listFiles();
    if (files == null) return;
    java.util.Arrays.sort(files);
    for (File file : files) {
      if (Thread.currentThread().isInterrupted()) return;
      if (file.getName().startsWith(".")) continue;  // .git of a fetched pack: thousands of files, no presets
      // "! Transition" in Cream of the Crop: fades to black, meant only for
      // crossfades between presets, so they look broken when browsed.
      if (file.getName().startsWith("!") && file.isDirectory()) continue;
      // Reading everything: the approved folder holds copies of presets
      // already found in their original folders, so skip it.
      if (!approvedOnly && file.equals(approvedFolder)) continue;
      if (java.nio.file.Files.isDirectory(file.toPath(), java.nio.file.LinkOption.NOFOLLOW_LINKS))
        collectPresets(file, found);
      else if (usable(file)) found.add(file);
    }
  }

  // MV_MILK_DIR: one or more absolute folders, separated like PATH (":" on
  // Linux and macOS, ";" on Windows). Relative entries are ignored.
  ArrayList<File> extraFolders() {
    ArrayList<File> list = new ArrayList<File>();
    String custom = System.getenv("MV_MILK_DIR");
    if (custom == null) return list;
    for (String entry : custom.split(java.util.regex.Pattern.quote(File.pathSeparator))) {
      File folder = new File(entry.trim());
      if (!entry.trim().isEmpty() && folder.isAbsolute()) list.add(folder);
    }
    return list;
  }

  File realFolder(File dir) {
    try { return dir.getCanonicalFile(); }
    catch (IOException e) { return dir.getAbsoluteFile(); }
  }

  void rescan() {
    if (scan != null) return;
    final File bundled = new File(dataPath("milkdrop"));
    final File local = new File(userDataDir(), "milkdrop");
    userFolder = local;
    if (votes == null) votes = new MilkVotes(local);
    votes.load();
    switchOnBeat = readSwitchOnBeat();
    shuffled = readShuffle();
    if (SMOKE_TEST_MODE || frameClock.isFixed()) dice = new java.util.Random(1);   // same order every test run
    cancelPendingMove();
    // Bundled first, then the user folder, then every MV_MILK_DIR folder.
    // Presets are read where they are, never copied, so the footer always
    // names the original file. Each folder is scanned once.
    final ArrayList<File> folders = new ArrayList<File>();
    folders.add(bundled);
    // Approved presets only, when <user milkdrop>/approved exists: presets
    // that drew a picture in triage, built by tools/milkplay/triage/approve.py.
    // Why: documentation/milkdrop_approved_presets.md. MV_MILK_LIBRARY=all
    // reads every folder as before (for debugging and triage).
    approvedFolder = new File(local, "approved");
    approvedOnly = approvedFolder.isDirectory() && !"all".equals(System.getenv("MV_MILK_LIBRARY"));
    if (approvedOnly) {
      folders.add(approvedFolder);
    } else {
      folders.add(local);
      folders.addAll(extraFolders());
    }
    final File triage = triageFile(local);
    scan = new java.util.concurrent.FutureTask<ArrayList<File>>(() -> {
      scannedBroken = readTriage(triage);
      ArrayList<File> found = new ArrayList<File>();
      java.util.HashSet<File> seen = new java.util.HashSet<File>();
      for (File folder : folders)
        if (seen.add(realFolder(folder))) collectPresets(folder, found);
      java.util.HashMap<File, String> shas = new java.util.HashMap<File, String>();
      for (File file : found) {
        if (Thread.currentThread().isInterrupted()) break;
        String sha = votes.sha256Of(file);
        if (sha != null) shas.put(file, sha);
      }
      scannedShas = shas;
      return found;
    });
    Thread worker = new Thread(scan, "MilkDrop library");
    worker.setDaemon(true);
    worker.start();
  }

  void finishScan() {
    if (scan == null || !scan.isDone()) return;
    try {
      everyPreset = scan.get();
      broken = scannedBroken != null ? scannedBroken : new java.util.HashMap<String, Long>();
      shaByFile = scannedShas != null ? scannedShas : new java.util.HashMap<File, String>();
      applyFilter();
      // A filter that now matches nothing (every preset voted, say)
      // must not leave an empty scene: fall back to all.
      if (library.isEmpty() && voteFilter != VOTES_ALL) {
        voteFilter = VOTES_ALL;
        applyFilter();
      }
    } catch (InterruptedException e) {
      Thread.currentThread().interrupt();
      return;
    } catch (java.util.concurrent.ExecutionException e) {
      report("Cannot read library - R to retry");
      return;
    } finally {
      scan = null;
    }
    index = Math.max(0, library.indexOf(selected));
    if (selected == null) index = startingIndex();
    loadPlayback();
    selectPreset(0);
  }

  // Triage verdicts: MV_MILK_TRIAGE, else <user milkdrop>/triage.tsv, written
  // by tools/milkplay/triage/export.py. Lines: engine, bucket, bytes, path
  // (tab separated). Only rows for this engine (MV_MILK_ENGINE, default the
  // projectM 3.1.12 helper) and buckets that draw nothing are kept.
  static final String DEFAULT_MILK_ENGINE = "projectm-3.1.12";
  final java.util.List<String> hiddenBuckets =
    java.util.Arrays.asList("black", "shader_error", "load_error", "crash", "timeout");

  File triageFile(File local) {
    String custom = System.getenv("MV_MILK_TRIAGE");
    if (custom != null && new File(custom).isAbsolute()) return new File(custom);
    return new File(local, "triage.tsv");
  }

  java.util.HashMap<String, Long> readTriage(File file) {
    java.util.HashMap<String, Long> found = new java.util.HashMap<String, Long>();
    String engine = System.getenv("MV_MILK_ENGINE");
    if (engine == null || engine.trim().isEmpty()) engine = DEFAULT_MILK_ENGINE;
    if (!file.isFile()) return found;
    try (java.io.BufferedReader in = java.nio.file.Files.newBufferedReader(file.toPath(),
           java.nio.charset.StandardCharsets.UTF_8)) {
      String line;
      while ((line = in.readLine()) != null) {
        String[] cell = line.split("\t", 4);
        if (cell.length < 4 || !cell[0].equals(engine.trim()) || !hiddenBuckets.contains(cell[1])) continue;
        try { found.put(cell[3], Long.parseLong(cell[2])); }
        catch (NumberFormatException e) { }
      }
    } catch (IOException e) {
      // No verdicts is safe: every preset stays visible.
    }
    return found;
  }

  boolean knownBroken(File file) {
    Long bytes = broken.get(realFolder(file).getPath());
    return bytes != null && bytes == file.length();
  }

  // Rebuild what J/K step through, keeping the current preset when it stays.
  void applyFilter() {
    ArrayList<File> shown = new ArrayList<File>();
    int brokenHidden = 0;
    unvotedLeft = 0;
    for (File file : everyPreset) {
      if (!showBroken && knownBroken(file)) { brokenHidden++; continue; }
      boolean voted = hasVotes(file);
      if (!voted) unvotedLeft++;
      if (voteFilter == VOTES_UNVOTED && voted) continue;
      if (voteFilter == VOTES_VOTED && !voted) continue;
      if (voteFilter == VOTES_DIAMONDS && !isDiamond(file)) continue;
      shown.add(file);
    }
    hiddenCount = brokenHidden;
    if (shuffled) shuffleInto(shown);
    library = shown;
    controls = hiddenCount == 0 && !showBroken ? keyHelp
      : keyHelp + (showBroken ? "   B hide broken" : "   B show " + hiddenCount + " broken");
  }

  // "Reviewed": voted on, or made a diamond without a vote.
  boolean hasVotes(File file) {
    if (votes == null) return false;
    String sha = shaByFile.get(file);
    return votes.hasVotes(sha) || votes.isDiamond(sha);
  }

  boolean isDiamond(File file) {
    return votes != null && votes.isDiamond(shaByFile.get(file));
  }

  // all -> unvoted -> voted -> diamonds -> all, skipping a filter that matches nothing.
  void cycleVoteFilter() {
    if (everyPreset.isEmpty()) return;
    cancelPendingMove();   // the list changes: a waiting jump would land somewhere else
    for (int tries = 0; tries < VOTE_FILTER_NAMES.length; tries++) {
      voteFilter = (voteFilter + 1) % VOTE_FILTER_NAMES.length;
      applyFilter();
      if (!library.isEmpty()) break;
    }
    println("[MilkDrop] showing " + VOTE_FILTER_NAMES[voteFilter] + ": " + library.size() + " presets");
    index = Math.max(0, library.indexOf(selected));
    selectPreset(0);
    voteNote = voteFilter == VOTES_ALL ? "Showing all presets   " + library.size()
      : "Showing " + VOTE_FILTER_LABELS[voteFilter].toLowerCase() + " only   " + library.size() + " of " + everyPreset.size();
    voteNoteIsUp = true;
    secondsSinceVote = 0;
  }

  void toggleBroken() {
    if (broken.isEmpty()) return;
    showBroken = !showBroken;
    cancelPendingMove();
    applyFilter();
    index = Math.max(0, library.indexOf(selected));
    selectPreset(0);
  }

  // The fetched texture pack (scripts/milkdrop/fetch-presets.sh) puts images in
  // <user milkdrop>/textures/textures; projectM wants the folder above that.
  String milkDataDir() {
    if (userFolder == null) return null;
    File pack = new File(userFolder, "textures");
    return new File(pack, "textures").isDirectory() ? pack.getAbsolutePath() : null;
  }

  // Step to the next (+1) or previous (-1) folder, so a pack sorted into
  // themes (Fractal, Hypnotic, ...) is quick to browse. Folders keep the scan
  // order even when shuffled; it lands on the folder's first preset in the
  // order J/K walk (its first file, unless shuffled).
  void jumpFolder(int direction) {
    if (library.isEmpty()) return;
    java.util.LinkedHashSet<File> shownFolders = new java.util.LinkedHashSet<File>();
    for (File file : everyPreset) shownFolders.add(file.getParentFile());
    java.util.HashSet<File> inLibrary = new java.util.HashSet<File>();
    for (File file : library) inLibrary.add(file.getParentFile());
    shownFolders.retainAll(inLibrary);
    ArrayList<File> folders = new ArrayList<File>(shownFolders);
    int here = folders.indexOf(library.get(index).getParentFile());
    if (folders.size() < 2 || here < 0) return;
    File wanted = folders.get(Math.floorMod(here + direction, folders.size()));
    for (int i = 0; i < library.size(); i++) {
      if (library.get(i).getParentFile().equals(wanted)) { selectPreset(i - index); return; }
    }
  }

  // MV_MILK_PRESET: a 1-based number, or text found in a file name.
  int startingIndex() { return startingIndex(System.getenv("MV_MILK_PRESET")); }
  int startingIndex(String wanted) {
    if (wanted == null || wanted.trim().isEmpty() || library.isEmpty()) return 0;
    wanted = wanted.trim();
    if (wanted.matches("[0-9]{1,4}")) return Math.min(library.size(), Math.max(1, Integer.parseInt(wanted))) - 1;
    String needle = wanted.toLowerCase(java.util.Locale.ROOT);
    for (int i = 0; i < library.size(); i++)
      if (library.get(i).getName().toLowerCase(java.util.Locale.ROOT).contains(needle)) return i;
    return 0;
  }

  void selectPreset(int step) {
    if (library.isEmpty()) {
      if (scan != null) return;
      stopMilk();
      milkFrame = null;
      selected = null;
      title = "No presets";
      badgeLines = new String[] { "=== MILKDROP ===", "No presets", "Add a .milk file and press R" };
      location = realFolder(userFolder).getPath();
      report("Add a .milk file and press R");
      return;
    }
    index = stepIndex(index, step);
    showIndex(step == 0);
  }

  int stepIndex(int from, int step) {
    int next = Math.floorMod(from + step, library.size());
    // Voting through "unvoted": a preset voted on since the filter was set
    // stays in the list (it is not yanked off screen), but stepping skips it.
    if (voteFilter == VOTES_UNVOTED && step != 0) {
      for (int tries = 1; tries < library.size() && hasVotes(library.get(next)); tries++)
        next = Math.floorMod(next + step, library.size());
    }
    return next;
  }

  // X key or button: any other preset, on the beat like a step. Voting through
  // "unvoted", it picks one nobody has voted on yet when it finds one.
  void requestRandom() {
    if (library.size() < 2) return;
    int from = pendingJumpTo != NO_JUMP ? pendingJumpTo : index;
    int target = from;
    for (int tries = 0; tries < SPREAD_LOOKAHEAD; tries++) {
      target = Math.floorMod(from + 1 + dice.nextInt(library.size() - 1), library.size());
      if (voteFilter != VOTES_UNVOTED || !hasVotes(library.get(target))) break;
    }
    if (!switchOnBeat) {
      index = target;
      showIndex(false);
      return;
    }
    if (pendingSteps == 0 && pendingJumpTo == NO_JUMP) secondsWaiting = 0;
    pendingSteps = 0;   // the random pick replaces steps asked for before it
    pendingJumpTo = target;
    rebuildBadge();
  }

  void cancelPendingMove() {
    pendingSteps = 0;
    pendingJumpTo = NO_JUMP;
  }

  // Random rank per preset, then a pass that moves a preset which looks
  // like the one before it further down, so alike presets rarely meet.
  void shuffleInto(ArrayList<File> list) {
    for (File file : list) if (!shuffleRank.containsKey(file)) shuffleRank.put(file, dice.nextLong());
    java.util.Collections.sort(list, (a, b) -> Long.compare(shuffleRank.get(a), shuffleRank.get(b)));
    for (int i = 1; i < list.size(); i++) {
      if (!alike(list.get(i - 1), list.get(i))) continue;
      int last = Math.min(list.size() - 1, i + SPREAD_LOOKAHEAD);
      for (int j = i + 1; j <= last; j++) {
        if (!alike(list.get(i - 1), list.get(j))) { java.util.Collections.swap(list, i, j); break; }
      }
    }
  }

  boolean alike(File a, File b) {
    return a.getParentFile().equals(b.getParentFile()) && nameStart(a).equals(nameStart(b));
  }

  // Letters only, lower case: "Geiss - Reaction Diffusion 2.milk" -> "geissreactio".
  String nameStart(File file) {
    String letters = file.getName().toLowerCase(java.util.Locale.ROOT).replaceAll("[^a-z]", "");
    if (letters.endsWith("milk")) letters = letters.substring(0, letters.length() - 4);
    return letters.substring(0, Math.min(ALIKE_LETTERS, letters.length()));
  }

  // Y key or button: shuffle on (a new order) or back to folder order.
  void toggleShuffle() {
    shuffled = !shuffled;
    if (shuffled) shuffleRank.clear();
    cancelPendingMove();
    applyFilter();
    index = Math.max(0, library.indexOf(selected));
    try {
      userFolder.mkdirs();
      java.nio.file.Files.write(new File(userFolder, "shuffle.txt").toPath(), (shuffled ? "on" : "off").getBytes("UTF-8"));
    } catch (Exception notSaved) {
      println("[MilkDrop] shuffle not saved: " + notSaved.getMessage());
    }
    voteNote = shuffled ? "Shuffled: a new random order" : "Folder order";
    voteNoteIsUp = true;
    secondsSinceVote = 0;
    if (!library.isEmpty()) showIndex(false);   // same preset, new place number
  }

  boolean readShuffle() {
    String forced = System.getenv("MV_MILK_PRESET");
    if (forced != null && !forced.trim().isEmpty()) return false;
    try {
      return !new String(java.nio.file.Files.readAllBytes(new File(userFolder, "shuffle.txt").toPath()), "UTF-8").trim().equals("off");
    } catch (Exception none) {
      return true;   // default: shuffled
    }
  }

  // J/K and D-pad left/right: now, or added up until the next beat.
  void requestStep(int step) {
    if (!switchOnBeat || library.isEmpty()) {
      selectPreset(step);
      return;
    }
    if (pendingSteps == 0 && pendingJumpTo == NO_JUMP) secondsWaiting = 0;
    pendingSteps += step;
    rebuildBadge();
  }

  // Each frame: land a waiting jump on the beat, or after one beat at most.
  void landPendingStep() {
    if (pendingSteps == 0 && pendingJumpTo == NO_JUMP) return;
    secondsWaiting += frameClock.frameSeconds;
    float longestWait = analyzer.hasTempo && analyzer.bpm > 0 ? 60f / analyzer.bpm : NO_TEMPO_WAIT_SECONDS;
    if (beatOnce() || secondsWaiting >= longestWait) landPendingStepNow();
  }

  // Each frame: ask for the next preset once this one has had its time.
  void autoAdvanceStep() {
    if (!autoAdvance || library.size() < 2 || scan != null) return;
    if (pendingSteps != 0 || pendingJumpTo != NO_JUMP) return;
    secondsOnPreset += frameClock.frameSeconds;
    if (secondsOnPreset < AUTO_SECONDS) return;
    secondsOnPreset = 0;
    requestStep(1);
  }

  void toggleAutoAdvance() {
    autoAdvance = !autoAdvance;
    secondsOnPreset = 0;
    voteNote = autoAdvance ? "Next preset every " + (int) AUTO_SECONDS + " s" : "Auto-advance off   K for next";
    voteNoteIsUp = true;
    secondsSinceVote = 0;
    rebuildBadge();
  }

  void toggleSwitchOnBeat() {
    switchOnBeat = !switchOnBeat;
    if (!switchOnBeat) landPendingStepNow();   // turning it off: a waiting jump lands now
    try {
      userFolder.mkdirs();
      java.nio.file.Files.write(new File(userFolder, "switch-on-beat.txt").toPath(), (switchOnBeat ? "on" : "off").getBytes("UTF-8"));
    } catch (Exception notSaved) {
      println("[MilkDrop] switch-on-beat not saved: " + notSaved.getMessage());
    }
    voteNote = switchOnBeat ? "Presets change on the beat" : "Presets change at once";
    voteNoteIsUp = true;
    secondsSinceVote = 0;
    rebuildBadge();
  }

  // Walks the waiting steps (skipping voted presets as stepping does) and
  // loads only the preset it lands on, through the in-place helper switch.
  void landPendingStepNow() {
    int steps = pendingSteps;
    int jumpTo = pendingJumpTo;
    cancelPendingMove();
    if (library.isEmpty() || (steps == 0 && jumpTo == NO_JUMP)) return;
    // A random pick first, then any steps asked for after it.
    int target = jumpTo != NO_JUMP && jumpTo < library.size() ? jumpTo : index;
    int direction = Integer.signum(steps);
    for (int n = 0; n < Math.abs(steps); n++) target = stepIndex(target, direction);
    index = target;
    showIndex(false);
  }

  boolean readSwitchOnBeat() {
    try {
      return !new String(java.nio.file.Files.readAllBytes(new File(userFolder, "switch-on-beat.txt").toPath()), "UTF-8").trim().equals("off");
    } catch (Exception none) {
      return true;   // default: on the beat
    }
  }

  // Shows library[index]. restart: a fresh helper (first preset, rescans);
  // otherwise the running helper switches in place.
  void showIndex(boolean restart) {
    selected = library.get(index);
    location = realFolder(selected).getPath();
    String name = selected.getName();
    String label = name.substring(0, name.length()-5);
    if (index < 10 && label.matches("[0-9]{2} .+")) label = label.substring(3);
    String folder = selected.getParentFile().getName();
    title = (index+1) + "/" + library.size() + "   " + (folder.equals("milkdrop") ? "" : folder + " / ") + label;
    println("[MilkDrop] preset " + title);
    selectedLabel = label;
    selectedPlace = (index+1) + " of " + library.size() + (shuffled ? " shuffled" : "") + (folder.equals("milkdrop") ? "" : "   " + folder);
    cancelPendingMove();
    secondsOnPreset = 0;
    selectedSha = shaByFile.get(selected);
    if (selectedSha == null && votes != null) selectedSha = votes.sha256Of(selected);
    rebuildBadge();
    preset.alternate = index % 2 == 1;
    preset.blend = (index % 3) * 0.18f;
    knobs[1].value = ((index+1) * 0.37f) % 1f;
    knobs[2].value = 6 + index % 10;
    String renderer = System.getenv("MV_MILK_RENDERER");
    if (!usable(selected)) report("File unavailable - R to rescan");
    else if (SMOKE_TEST_MODE || frameClock.isFixed()) report("Shader preview");
    else if (renderer == null || renderer.trim().isEmpty())
      report("Shader preview - set MV_MILK_RENDERER");
    // Set but gone (e.g. built inside a worktree that was removed): say so,
    // or every preset quietly becomes a rough preview.
    else if (!new File(renderer).isAbsolute() || !new File(renderer).canExecute()) {
      if (!renderer.equals(missingRendererLogged)) {
        println("[MilkDrop] MV_MILK_RENDERER not runnable: " + renderer + "  (bash tools/milkplay/build.sh)");
        missingRendererLogged = renderer;
      }
      report("Renderer missing - run tools/milkplay/build.sh (shader preview)");
    }
    else {
      // Keep the old image during startup unless the new size could differ.
      if (restart) { stopMilk(); milkFrame = null; }
      // Same helper, next preset: no restart, the picture changes in ~20 ms.
      else if (pipe != null && !pipe.unhealthy() && pipe.switchTo(selected.toPath())) {
        report(milkPlaying());
        return;
      }
      openMilk(renderer, selected.toPath());
      report("Opening...");
      return;
    }
    stopMilk();
    milkFrame = null;
  }

  void onEnter() {
    voteFilter = VOTES_ALL;
    travel = linePulse = 0;
    surfaceLab.restartClock();
    surfaceLab.smoothBass = surfaceLab.smoothMid = surfaceLab.smoothHigh = 0;
    rescan();
  }

  void onExit() {
    if (scan != null) scan.cancel(true);
    scan = null;
    stopMilk();
    milkFrame = null;
  }
  // + and = (same key without Shift) vote up, - and _ vote down. In live
  // mode these keys nudge input gain everywhere else; here voting wins.
  boolean claimsKey(char k) { return "jJkKrRbBeE+=-_uUdDWaAfFxXyYZ".indexOf(k) >= 0; }
  void handleKey(char k) {
    if (k == 'j') requestStep(-1);
    if (k == 'k') requestStep(1);
    if (k == 'a' || k == 'A') requestStep(-BIG_SKIP);
    if (k == 'f' || k == 'F') requestStep(BIG_SKIP);
    if (k == 'x' || k == 'X') requestRandom();
    if (k == 'y' || k == 'Y') toggleShuffle();
    if (k == 'W') toggleSwitchOnBeat();
    if (k == 'Z') toggleAutoAdvance();
    if (k == 'J') jumpFolder(-1);
    if (k == 'K') jumpFolder(1);
    if (k == 'r' || k == 'R') rescan();
    if (k == 'b' || k == 'B') toggleBroken();
    if (k == 'e') fx.nextLook();
    if (k == 'E') fx.reset();
    if (k == 'u' || k == 'U') cycleVoteFilter();
    if (k == 'd' || k == 'D') toggleDiamond();
    if (k == '+' || k == '=') castVote(1);
    if (k == '-' || k == '_') castVote(-1);
  }
  boolean claimsDpad() { return true; }
  void applyController(Controller c) {
    // Hold B: D-pad left/right skip 10. The press marks the chord, so its
    // release does not also step one, and B's own release stays unused.
    if (c.bButton && c.dpadLeftJustPressed)  { requestStep(-BIG_SKIP); c.dLeftWasChorded = true;  c.bWasChorded = true; }
    if (c.bButton && c.dpadRightJustPressed) { requestStep(BIG_SKIP);  c.dRightWasChorded = true; c.bWasChorded = true; }
    if (c.xJustPressed && !c.lbButton) requestRandom();     // LB+X belongs to PostFX
    if (c.yJustPressed && !c.lbButton) toggleShuffle();     // LB+Y belongs to PostFX
    if (c.dpadLeftJustReleased && !c.dLeftWasChorded) requestStep(-1);
    else if (c.dpadRightJustReleased && !c.dRightWasChorded) requestStep(1);
    else if (c.dpadUpJustReleased && !c.dUpWasChorded) jumpFolder(-1);
    else if (c.dpadDownJustReleased && !c.dDownWasChorded) jumpFolder(1);
    fx.applyController(c);
  }
  ControllerLayout[] getControllerLayout() {
    return new ControllerLayout[] { new ControllerLayout("D-pad left/right", "Previous / next preset"),
                                    new ControllerLayout("D-pad up/down", "Previous / next folder"),
                                    new ControllerLayout("B + D-pad left/right", "Skip 10 back / ahead"),
                                    new ControllerLayout("X", "Random preset"),
                                    new ControllerLayout("Y", "Shuffle on / off"),
                                    new ControllerLayout("LStick", "Spin / zoom (stays)"),
                                    new ControllerLayout("RStick", "Swirl / fisheye (springs back)"),
                                    new ControllerLayout("LT", "Kaleidoscope"),
                                    new ControllerLayout("RT", "Colour cycle"),
                                    new ControllerLayout("A", "Reset effects") };
  }
  String[] getCodeLines() {
    String playback = status;
    if (pipe != null && status.equals(milkPlaying()) && samplePeriod > 0) {
      playback += "   " + pipe.cols + "x" + pipe.rows + "   " + Math.round(1000000000.0d / samplePeriod) + " fps cap";
    }
    return new String[] { title, location, playback, controls, fx.describe() };
  }

  void drawScene(PGraphics pg) {
    finishScan();
    landPendingStep();
    autoAdvanceStep();
    // Keep the Lab shader for unavailable renderers, never for startup.
    if (!drawMilk(pg)) {
      if (scan != null || pipe != null) pg.background(0);
      else drawPreset(pg);
    }
    fx.apply(pg);
    // The preset name lives in the bottom-right HUD badge, like the song
    // (hudBadgeLines). The footer only shows a scan or a problem; the full
    // path is in the ` code overlay.
    secondsSinceVote += frameClock.frameSeconds;
    if (scan != null || statusNeedsAttention()) drawFooter(pg);
    else drawVoteNote(pg);
    drawFilterTag(pg);
  }

  // Top centre, small and steady while a filter hides presets, so playing
  // only a few favourites is never a mystery. Nothing with all presets.
  void drawFilterTag(PGraphics pg) {
    if (!hudAllowed()) return;   // screenshots: scene picture only (hudAllowed, SpeedTestMode.pde)
    if (voteFilter == VOTES_ALL || everyPreset.isEmpty()) return;
    String tag = VOTE_FILTER_LABELS[voteFilter] + " only  \u00b7  " + library.size() + " of " + everyPreset.size()
      + " presets  \u00b7  U: next filter";
    float size = Math.max(11f, pg.height / 80f);
    float pad = size * 0.5f;
    pg.pushStyle();
    pg.textSize(size);
    float w = pg.textWidth(tag);
    float x = (pg.width - w) / 2;
    float y = pad * 2;
    pg.rectMode(CORNER);
    pg.noStroke();
    pg.fill(4, 9, 18, 150);
    pg.rect(x - pad, y, w + 2 * pad, size * 1.4f + pad, pad);
    pg.textAlign(LEFT, TOP);
    pg.fill(255, 214, 102, 220);
    pg.text(tag, x, y + pad * 0.5f);
    pg.popStyle();
  }

  // Bottom centre, small and brief: confirms a vote was saved without
  // covering the picture. Green for up, amber for down (or not saved).
  void drawVoteNote(PGraphics pg) {
    if (!hudAllowed()) return;   // screenshots: scene picture only (hudAllowed, SpeedTestMode.pde)
    if (voteNote == null) return;
    float fade = constrain((VOTE_NOTE_HOLD_SECONDS + VOTE_NOTE_FADE_SECONDS - secondsSinceVote) / VOTE_NOTE_FADE_SECONDS, 0, 1);
    if (fade <= 0) return;
    float size = Math.max(12f, pg.height / 70f);
    float pad = size * 0.6f;
    pg.pushStyle();
    pg.textSize(size);
    float w = pg.textWidth(voteNote);
    float x = (pg.width - w) / 2;
    float y = pg.height - size * 1.4f - pad * 3;
    pg.rectMode(CORNER);
    pg.noStroke();
    pg.fill(4, 9, 18, 170 * fade);
    pg.rect(x - pad, y, w + 2 * pad, size * 1.4f + pad, pad);
    pg.textAlign(LEFT, TOP);
    if (voteNoteIsUp) pg.fill(0, 255, 0, 230 * fade);
    else pg.fill(255, 176, 64, 230 * fade);
    pg.text(voteNote, x, y + pad * 0.5f);
    pg.popStyle();
  }

  String[] hudBadgeLines() { return badgeLines; }

  void rebuildBadge() {
    boolean diamond = votes != null && votes.isDiamond(selectedSha);
    String waiting = pendingJumpTo != NO_JUMP ? "   next: random on the beat"
      : pendingSteps == 0 ? "" : "   next: " + (pendingSteps > 0 ? "+" : "") + pendingSteps + " on the beat";
    badgeLines = new String[] { "=== MILKDROP ===", (diamond ? "*** FAVOURITE ***  " : "") + selectedLabel, selectedPlace + waiting,
      votes != null ? votes.describe(selectedSha) : "",
      // Short lines: a wrapped hint pushes the badge out of line with AUDIO.
      "showing " + VOTE_FILTER_LABELS[voteFilter].toLowerCase() + "   " + unvotedLeft + " not rated   "
        + (votes != null ? votes.diamonds.size() : 0) + " favourites",
      "+/- vote   D favourite   U filter   W beat " + (switchOnBeat ? "on" : "off")
        + "   Z auto " + (autoAdvance ? (int) AUTO_SECONDS + "s" : "off"),
      "J/K preset   A/F skip 10   X random   Y " + (shuffled ? "unshuffle" : "shuffle"),
      "Pad: left/right preset   up/down folder   B+left/right 10" };
  }

  // + up, - down. Logged with the preset's path so the log reads on its own.
  // D: in or out of the diamonds list, the stand-out presets.
  void toggleDiamond() {
    if (selected == null || votes == null) return;
    boolean wasReviewed = votes.hasVotes(selectedSha) || votes.isDiamond(selectedSha);
    if (votes.toggleDiamond(selected, selectedSha)) {
      boolean nowDiamond = votes.isDiamond(selectedSha);
      boolean nowReviewed = votes.hasVotes(selectedSha) || nowDiamond;
      if (!wasReviewed && nowReviewed) unvotedLeft--;
      if (wasReviewed && !nowReviewed) unvotedLeft++;
      voteNote = (nowDiamond ? "Added to favourites" : "Removed from favourites") + "   " + votes.diamonds.size() + " in the list";
      voteNoteIsUp = nowDiamond;
      println("[MilkDrop] " + (nowDiamond ? "diamond + " : "diamond - ") + selectedLabel);
    } else {
      report("Favourites not saved - see log");
      voteNote = "Favourite not saved";
      voteNoteIsUp = false;
    }
    secondsSinceVote = 0;
    rebuildBadge();
  }

  void castVote(int vote) {
    if (selected == null || votes == null) return;
    boolean wasUnvoted = !votes.hasVotes(selectedSha) && !votes.isDiamond(selectedSha);
    if (votes.cast(selected, selectedSha, vote)) {
      if (wasUnvoted) unvotedLeft--;
      println("[MilkDrop] vote " + (vote > 0 ? "+1 " : "-1 ") + selectedLabel + "   " + votes.describe(selectedSha));
      int score = votes.score(selectedSha);
      voteNote = (vote > 0 ? "Voted up" : "Voted down") + "   score " + (score > 0 ? "+" : "") + score;
    } else {
      report("Vote not saved - see log");
      voteNote = "Vote not saved";
    }
    voteNoteIsUp = vote > 0;
    secondsSinceVote = 0;
    rebuildBadge();
  }

  // Reflow only on selection or resize, never shorten the path or split a
  // surrogate pair. Prefer directory boundaries when they fit.
  ArrayList<String> pathLines = new ArrayList<String>();
  String laidOutPath;
  float lastWidth, lastSize;

  void wrapPath(PGraphics pg, float w, float size) {
    if (location.equals(laidOutPath) && w == lastWidth && size == lastSize) return;
    laidOutPath = location;
    lastWidth = w;
    lastSize = size;
    pathLines.clear();
    int start = 0;
    while (start < location.length()) {
      int end = start, slash = start;
      float used = 0;
      while (end < location.length()) {
        int next = location.offsetByCodePoints(end, 1);
        used += pg.textWidth(location.substring(end, next));
        if (used > w && end > start) break;
        if (location.charAt(end) == File.separatorChar) slash = next;
        end = next;
      }
      if (end < location.length() && slash > start+1) end = slash;
      pathLines.add(location.substring(start, end));
      start = end;
    }
  }

  void drawFooter(PGraphics pg) {
    if (!hudAllowed()) return;   // screenshots: scene picture only (hudAllowed, SpeedTestMode.pde)
    float size = Math.max(12f, pg.height / 60f);
    float pad = size * 0.8f;
    float w = Math.min(pg.width - 4*pad, size * 56);
    float x = (pg.width - w) / 2;

    pg.pushStyle();
    pg.textSize(size);
    wrapPath(pg, w, size);
    float lineHeight = size * 1.4f;
    float boxHeight = (pathLines.size()+1)*lineHeight + 2*pad;
    float y = pg.height - boxHeight - pad;
    pg.textAlign(LEFT, TOP);
    pg.rectMode(CORNER);
    pg.noStroke();
    pg.fill(4, 9, 18, 200);
    pg.rect(x-pad, y, w+2*pad, boxHeight, pad);
    pg.fill(125, 241, 211);
    String heading = "MilkDrop   " + title + "   |   " + (scan == null ? status : "Scanning...");
    pg.text(fitText(pg, heading, w), x, y+pad);
    pg.fill(235);
    for (int i=0; i<pathLines.size(); i++)
      pg.text(pathLines.get(i), x, y+pad+(i+1)*lineHeight);
    pg.fill(178, 200, 220);
    float spare = w - pg.textWidth(heading) - pad;
    String hint = pg.textWidth(controls) < spare ? controls : "J/K   D-pad   R rescan";
    if (pg.textWidth(hint) < spare) pg.text(hint, x+w-pg.textWidth(hint), y+pad);
    pg.popStyle();
  }

  String fitText(PGraphics pg, String line, float width) {
    if (pg.textWidth(line) <= width) return line;
    int lo = 0, hi = line.length();
    while (lo+1 < hi) {
      int n = (lo+hi)/2;
      String shortened = line.substring(0,n/3) + "..." + line.substring(line.length()-n+n/3);
      if (pg.textWidth(shortened) <= width) lo = n;
      else hi = n;
    }
    return line.substring(0,lo/3) + "..." + line.substring(line.length()-lo+lo/3);
  }
}
