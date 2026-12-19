// The music library: folders the user added, on any drive. Random song and
// auto-advance draw from all of them together, so music spread over several
// disks plays as one collection. A folder whose drive is not connected (an
// unplugged USB disk, a network share that is down) is skipped and shown as
// such; it comes back by itself when the drive does.
// Saved one path per line in <user data>/music_library.txt. Empty: Music.
class MusicLibrary {
  final String FILE_NAME = "music_library.txt";
  ArrayList<File> folders = new ArrayList<File>();
  volatile int songCount = -1;     // -1 while not counted yet
  volatile boolean scanning = false;
  boolean loaded = false;

  void load() {
    loaded = true;
    folders.clear();
    try {
      String[] lines = loadStrings(userDataPath(FILE_NAME));
      if (lines != null) for (String line : lines) if (!line.trim().isEmpty()) folders.add(new File(line.trim()));
    } catch (Exception none) { }
    if (folders.isEmpty()) folders.add(songBrowser.defaultMusicFolder());
  }

  void save() {
    String[] lines = new String[folders.size()];
    for (int i = 0; i < lines.length; i++) lines[i] = folders.get(i).getAbsolutePath();
    try { saveStrings(userDataPath(FILE_NAME), lines); }
    catch (Exception e) { println("[Library] not saved: " + e.getMessage()); }
  }

  ArrayList<File> folders() {
    if (!loaded) load();
    return folders;
  }

  boolean connected(File folder) { return folder.isDirectory(); }

  int connectedCount() {
    int n = 0;
    for (File f : folders()) if (connected(f)) n++;
    return n;
  }

  // A folder inside one already listed adds nothing; one that holds listed
  // folders replaces them (so no song is counted twice).
  String add(File folder) {
    if (folder == null || !folder.isDirectory()) return "Not a folder";
    String path = canonical(folder);
    for (File f : folders()) {
      String have = canonical(f);
      if (path.equals(have) || path.startsWith(have + File.separator)) return "Already in the library";
    }
    for (int i = folders.size() - 1; i >= 0; i--)
      if (canonical(folders.get(i)).startsWith(path + File.separator)) folders.remove(i);
    folders.add(folder);
    save();
    recount();
    return "Added " + folder.getName();
  }

  void remove(int i) {
    if (i < 0 || i >= folders().size()) return;
    folders.remove(i);
    save();
    recount();
  }

  String canonical(File f) {
    try { return f.getCanonicalPath(); } catch (IOException e) { return f.getAbsolutePath(); }
  }

  // Every song in the connected folders. Slow on a big library: never on
  // the draw thread.
  ArrayList<String> collectAll() {
    ArrayList<String> songs = new ArrayList<String>();
    for (File f : new ArrayList<File>(folders())) if (connected(f)) collectSongs(f, songs);
    return songs;
  }

  void recount() {
    if (scanning) return;
    scanning = true;
    new Thread(() -> {
      try { songCount = collectAll().size(); }
      finally { scanning = false; }
    }, "Library count").start();
  }

  // Random song from the whole library; later tracks shuffle across all of it.
  void playRandom() {
    new Thread(() -> {
      ArrayList<String> songs = collectAll();
      songCount = songs.size();
      if (songs.isEmpty()) { println("[Library] no songs in the connected library folders"); return; }
      config.songList.clear();
      config.songList.addAll(songs);
      config.currentSongIndex = (int) random(songs.size());
      String path = songs.get(config.currentSongIndex);
      config.SONG_TO_VISUALIZE = path;
      config.SONG_NAME = getSongNameFromFilePath(path, config.OS_TYPE);
      requestSongLoad(path);
    }, "Library random").start();
  }

  String describe() {
    int all = folders().size(), on = connectedCount();
    String folderText = all + (all == 1 ? " folder" : " folders") + (on < all ? " (" + (all - on) + " not connected)" : "");
    String songText = songCount < 0 ? "counting songs..." : songCount + (songCount == 1 ? " song" : " songs");
    return folderText + ", " + songText;
  }
}

MusicLibrary musicLibrary = new MusicLibrary();

// Drives and mounted disks, for the chooser's Places panel: C:\, D:\ ... on
// Windows; on Linux "/" and the disks really mounted under /media,
// /run/media and /mnt (read from /proc/mounts, so empty mount folders and
// unplugged disks are not listed); /Volumes/* on macOS.
ArrayList<File> connectedDrives() {
  ArrayList<File> drives = new ArrayList<File>();
  String os = System.getProperty("os.name").toLowerCase(java.util.Locale.ROOT);
  if (os.contains("win")) {
    for (File root : File.listRoots()) drives.add(root);
    return drives;
  }
  drives.add(new File("/"));
  if (os.contains("mac")) {
    File[] volumes = new File("/Volumes").listFiles();
    if (volumes != null) for (File v : volumes) if (v.isDirectory()) drives.add(v);
    return drives;
  }
  try {
    for (String line : java.nio.file.Files.readAllLines(new File("/proc/mounts").toPath())) {
      String[] cell = line.split(" ");
      if (cell.length < 2) continue;
      String where = unescapeMountPath(cell[1]);
      if (!(where.startsWith("/media/") || where.startsWith("/run/media/") || where.startsWith("/mnt/"))) continue;
      File mount = new File(where);
      if (mount.isDirectory() && !drives.contains(mount)) drives.add(mount);
    }
  } catch (Exception unreadable) {
    println("[Library] /proc/mounts not readable, only / is listed: " + unreadable.getMessage());
  }
  return drives;
}

// /proc/mounts writes a space as \040 (and tab, newline, backslash likewise).
String unescapeMountPath(String raw) {
  StringBuilder out = new StringBuilder();
  for (int i = 0; i < raw.length(); i++) {
    char c = raw.charAt(i);
    if (c == '\\' && i + 3 < raw.length()) {
      try { out.append((char) Integer.parseInt(raw.substring(i + 1, i + 4), 8)); i += 3; continue; }
      catch (NumberFormatException notOctal) { }
    }
    out.append(c);
  }
  return out.toString();
}

// What a drive is called in the Places panel: "Music (D:)" on Windows, the
// mount folder's name on Linux.
String driveLabel(File drive) {
  if (drive.getPath().equals("/")) return "This computer";
  try {
    String name = javax.swing.filechooser.FileSystemView.getFileSystemView().getSystemDisplayName(drive);
    if (name != null && !name.trim().isEmpty()) return name;
  } catch (Exception ignored) { }
  return drive.getPath().equals("/") ? "This computer (/)" : drive.getName();
}
