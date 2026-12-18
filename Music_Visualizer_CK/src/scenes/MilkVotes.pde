// MilkVotes - internal up/down votes on MilkDrop presets, to track the good
// ones among thousands. In the MilkDrop scene: + (or =) votes up, - (or _)
// votes down. Every press counts, so several people can vote on one preset.
//
// Stored in <user data>/milkdrop/votes.tsv (gitignored), one line per press:
//   time <tab> +1 or -1 <tab> SHA-256 of the preset file <tab> its path
// Append-only: a crash, a restart or a second voter never loses an earlier
// vote, and the totals are summed again when the scene loads. The SHA-256 is
// the one the triage tool records (.milk-triage/results.jsonl), so votes can
// be joined with its thumbnails and numbers, and a copy of the same preset in
// another folder shares its votes. Leaderboard: tools/milkplay/votes.py.
//
// Diamonds (D): the stand-out presets, a short special list kept apart from
// the votes in <user milkdrop>/diamonds.tsv (SHA-256 <tab> path). Unlike a
// vote, a diamond can be taken back, so the list is rewritten on each change:
// into a temp file first, then renamed over the old one, so a crash mid-save
// leaves the previous list whole. `votes.py --diamonds` lists them.
class MilkVotes {
  final File logFile;
  final File diamondsFile;
  // SHA-256 -> path, in the order they were added
  java.util.LinkedHashMap<String, String> diamonds = new java.util.LinkedHashMap<String, String>();
  // SHA-256 -> { up votes, down votes }
  final java.util.HashMap<String, int[]> tally = new java.util.HashMap<String, int[]>();
  boolean loaded;

  MilkVotes(File milkdropFolder) {
    logFile = new File(milkdropFolder, "votes.tsv");
    diamondsFile = new File(milkdropFolder, "diamonds.tsv");
  }

  void load() {
    if (loaded) return;
    loaded = true;
    loadDiamonds();
    if (!logFile.isFile()) return;
    try (java.io.BufferedReader in = new java.io.BufferedReader(new java.io.FileReader(logFile))) {
      String line;
      while ((line = in.readLine()) != null) {
        if (line.startsWith("#")) continue;
        String[] parts = line.split("\t");
        if (parts.length < 3) continue;
        count(parts[2], voteValue(parts[1]));
      }
    } catch (java.io.IOException unreadable) {
      println("[MilkDrop] votes not read: " + unreadable.getMessage());
    }
  }

  void loadDiamonds() {
    if (!diamondsFile.isFile()) return;
    try (java.io.BufferedReader in = new java.io.BufferedReader(new java.io.FileReader(diamondsFile))) {
      String line;
      while ((line = in.readLine()) != null) {
        if (line.startsWith("#")) continue;
        String[] parts = line.split("\t", 2);
        if (parts.length == 2 && parts[0].length() == 64) diamonds.put(parts[0], parts[1]);
      }
    } catch (java.io.IOException unreadable) {
      println("[MilkDrop] diamonds not read: " + unreadable.getMessage());
    }
  }

  boolean isDiamond(String sha) { return sha != null && diamonds.containsKey(sha); }

  // Adds or removes one diamond. Returns false if the list could not be
  // saved; the list in memory then stays as it was.
  boolean toggleDiamond(File preset, String sha) {
    if (sha == null) return false;
    java.util.LinkedHashMap<String, String> changed = new java.util.LinkedHashMap<String, String>(diamonds);
    if (changed.containsKey(sha)) changed.remove(sha);
    else changed.put(sha, cleanPath(preset));
    try {
      File folder = diamondsFile.getParentFile();
      if (folder != null) folder.mkdirs();
      File temp = new File(diamondsFile.getPath() + ".tmp");
      StringBuilder text = new StringBuilder("# sha256\tpath\n");
      for (java.util.Map.Entry<String, String> entry : changed.entrySet())
        text.append(entry.getKey()).append('\t').append(entry.getValue()).append('\n');
      java.nio.file.Files.write(temp.toPath(), text.toString().getBytes("UTF-8"));
      java.nio.file.Files.move(temp.toPath(), diamondsFile.toPath(),
        java.nio.file.StandardCopyOption.REPLACE_EXISTING, java.nio.file.StandardCopyOption.ATOMIC_MOVE);
    } catch (Exception notSaved) {
      println("[MilkDrop] diamonds not saved: " + notSaved.getMessage());
      return false;
    }
    diamonds = changed;
    return true;
  }

  // A tab or line break in a file name would split the line.
  String cleanPath(File preset) {
    return preset.getPath().replace('\t', ' ').replace('\n', ' ').replace('\r', ' ');
  }

  int voteValue(String text) {
    if (text.equals("+1")) return 1;
    if (text.equals("-1")) return -1;
    return 0;   // anything else (a hand edit gone wrong) counts as no vote
  }

  void count(String sha, int vote) {
    if (vote == 0 || sha == null) return;
    int[] votes = tally.get(sha);
    if (votes == null) {
      votes = new int[2];
      tally.put(sha, votes);
    }
    if (vote > 0) votes[0]++;
    else votes[1]++;
  }

  // Saves first, counts only once saved, so the HUD never shows a vote that
  // would be gone after a restart. Returns false if it could not be saved.
  boolean cast(File preset, String sha, int vote) {
    if (sha == null || vote == 0) return false;
    try {
      File folder = logFile.getParentFile();
      if (folder != null) folder.mkdirs();
      boolean isNew = !logFile.exists();
      try (java.io.FileWriter out = new java.io.FileWriter(logFile, true)) {
        if (isNew) out.write("# time\tvote\tsha256\tpath\n");
        String path = cleanPath(preset);
        out.write(java.time.OffsetDateTime.now().withNano(0) + "\t" + (vote > 0 ? "+1" : "-1")
          + "\t" + sha + "\t" + path + "\n");
      }
    } catch (Exception notSaved) {
      println("[MilkDrop] vote not saved: " + notSaved.getMessage());
      return false;
    }
    count(sha, vote);
    return true;
  }

  boolean hasVotes(String sha) { return sha != null && tally.containsKey(sha); }

  // Up votes minus down votes; 0 when there are none.
  int score(String sha) {
    int[] votes = sha == null ? null : tally.get(sha);
    return votes == null ? 0 : votes[0] - votes[1];
  }

  // One HUD line: "votes +3 (4 up, 1 down)", or a hint when there are none.
  String describe(String sha) {
    int[] votes = sha == null ? null : tally.get(sha);
    if (votes == null) return "votes: none yet   + up  - down";
    int score = votes[0] - votes[1];
    return "votes: " + (score > 0 ? "+" : "") + score + "  (" + votes[0] + " up, " + votes[1] + " down)";
  }

  // Same digest as tools/milkplay/triage/triage.py, as lowercase hex. Presets
  // are a few kilobytes, so reading one on a switch costs well under a frame.
  String sha256Of(File preset) {
    try {
      java.security.MessageDigest digest = java.security.MessageDigest.getInstance("SHA-256");
      byte[] hash = digest.digest(java.nio.file.Files.readAllBytes(preset.toPath()));
      StringBuilder hex = new StringBuilder();
      for (byte b : hash) hex.append(String.format("%02x", b));
      return hex.toString();
    } catch (Exception unreadable) {
      return null;
    }
  }
}
