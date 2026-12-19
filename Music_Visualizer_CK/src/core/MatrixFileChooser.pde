// A file window in the visualizer's own look: black, green, monospace. It is
// Swing's file chooser with a Metal theme, so it is drawn by Java itself and
// looks the same on Linux and Windows (the system window looks different on
// each, and the default Java one is plain grey). The title bar is drawn in
// the theme too. A song goes to fileSelected(), a folder to folderSelected(),
// exactly like the old system pickers, so next/previous track keep working.
// If the window cannot open, the system picker opens instead.

final String MATRIX_CHOOSER_FOLDER_FILE = "music_folder.txt";   // last folder, in the user data folder
volatile boolean matrixChooserOpen = false;
boolean matrixThemeApplied = false;

// Colours: the HUD's terminal green on near-black.
final int MATRIX_BACKGROUND = 0x0A0F0B;   // lists, text fields
final int MATRIX_PANEL      = 0x101812;   // window and buttons
final int MATRIX_BORDER     = 0x1F5A30;
final int MATRIX_SELECTED   = 0x16502A;   // selected row
final int MATRIX_ACCENT     = 0x2FA352;
final int MATRIX_TEXT       = 0x4CFF7A;
final int MATRIX_FONT_PT    = 15;

class MatrixTheme extends javax.swing.plaf.metal.DefaultMetalTheme {
  javax.swing.plaf.FontUIResource font, bold;
  MatrixTheme(String family) {
    font = new javax.swing.plaf.FontUIResource(family, java.awt.Font.PLAIN, MATRIX_FONT_PT);
    bold = new javax.swing.plaf.FontUIResource(family, java.awt.Font.BOLD, MATRIX_FONT_PT);
  }
  public String getName() { return "Matrix"; }
  javax.swing.plaf.ColorUIResource c(int rgb) { return new javax.swing.plaf.ColorUIResource(rgb); }
  // Metal's palette: primary = highlights and focus, secondary = controls,
  // "white" = where content sits, "black" = text.
  protected javax.swing.plaf.ColorUIResource getPrimary1()   { return c(MATRIX_TEXT); }
  protected javax.swing.plaf.ColorUIResource getPrimary2()   { return c(MATRIX_ACCENT); }
  protected javax.swing.plaf.ColorUIResource getPrimary3()   { return c(MATRIX_SELECTED); }
  protected javax.swing.plaf.ColorUIResource getSecondary1() { return c(MATRIX_ACCENT); }
  protected javax.swing.plaf.ColorUIResource getSecondary2() { return c(MATRIX_BORDER); }
  protected javax.swing.plaf.ColorUIResource getSecondary3() { return c(MATRIX_PANEL); }
  protected javax.swing.plaf.ColorUIResource getBlack()      { return c(MATRIX_TEXT); }
  protected javax.swing.plaf.ColorUIResource getWhite()      { return c(MATRIX_BACKGROUND); }
  public javax.swing.plaf.FontUIResource getControlTextFont() { return font; }
  public javax.swing.plaf.FontUIResource getSystemTextFont()  { return font; }
  public javax.swing.plaf.FontUIResource getUserTextFont()    { return font; }
  public javax.swing.plaf.FontUIResource getMenuTextFont()    { return font; }
  public javax.swing.plaf.FontUIResource getWindowTitleFont() { return bold; }
  public javax.swing.plaf.FontUIResource getSubTextFont()     { return font; }
}

// A clean monospace that exists on this computer: Consolas on Windows,
// DejaVu Sans Mono or Liberation Mono on Linux, else Java's own.
String matrixFontFamily() {
  java.util.List<String> have = java.util.Arrays.asList(
    java.awt.GraphicsEnvironment.getLocalGraphicsEnvironment().getAvailableFontFamilyNames());
  for (String want : new String[] { "Consolas", "DejaVu Sans Mono", "Liberation Mono", "Noto Sans Mono", "Menlo" })
    if (have.contains(want)) return want;
  return java.awt.Font.MONOSPACED;
}

// Once, on the Swing thread. Applies to every Swing window of the app, so
// the startup dialog and any message box match too.
void applyMatrixSwingTheme() {
  if (matrixThemeApplied) return;
  matrixThemeApplied = true;
  try {
    javax.swing.plaf.metal.MetalLookAndFeel.setCurrentTheme(new MatrixTheme(matrixFontFamily()));
    javax.swing.UIManager.setLookAndFeel(new javax.swing.plaf.metal.MetalLookAndFeel());
    // Metal's gradients look dated: flat buttons and bars instead.
    for (String key : new String[] { "Button.gradient", "ToggleButton.gradient", "ScrollBar.gradient",
                                     "CheckBox.gradient", "RadioButton.gradient", "Slider.gradient" })
      javax.swing.UIManager.put(key, null);
    javax.swing.UIManager.put("FileChooser.listViewBackground", new javax.swing.plaf.ColorUIResource(MATRIX_BACKGROUND));
    javax.swing.UIManager.put("Button.select", new javax.swing.plaf.ColorUIResource(MATRIX_SELECTED));
    javax.swing.UIManager.put("Button.focus", new javax.swing.plaf.ColorUIResource(MATRIX_TEXT));
    javax.swing.JDialog.setDefaultLookAndFeelDecorated(true);   // title bar in the theme too
  } catch (Exception e) {
    println("[Chooser] theme not applied, using the default look: " + e);
  }
}

File matrixStartFolder() {
  String saved = readStartupText(MATRIX_CHOOSER_FOLDER_FILE);
  if (!saved.isEmpty() && new File(saved).isDirectory()) return new File(saved);
  return songBrowser.defaultMusicFolder();
}

// What the window is for.
final int CHOOSE_SONG = 0, CHOOSE_SHUFFLE_FOLDER = 1, CHOOSE_LIBRARY_FOLDER = 2;

// A themed window: Places on the left (library folders, then every drive),
// Swing's chooser on the right. Modal on the Swing thread; the visualizer
// keeps drawing and playing behind it.
void openMatrixChooser(final int mode) {
  if (matrixChooserOpen) return;
  matrixChooserOpen = true;
  final File start = matrixStartFolder();
  final ArrayList<File> libraryFolders = new ArrayList<File>(musicLibrary.folders());
  javax.swing.SwingUtilities.invokeLater(() -> {
    try {
      applyMatrixSwingTheme();
      final boolean folders = mode != CHOOSE_SONG;
      final javax.swing.JFileChooser chooser = new javax.swing.JFileChooser(start);
      if (folders) {
        chooser.setFileSelectionMode(javax.swing.JFileChooser.DIRECTORIES_ONLY);
      } else {
        chooser.setFileSelectionMode(javax.swing.JFileChooser.FILES_ONLY);
        chooser.setAcceptAllFileFilterUsed(false);
        chooser.setFileFilter(new javax.swing.filechooser.FileNameExtensionFilter(
          "Songs (mp3, wav, aiff)", "mp3", "wav", "aiff", "aif"));
      }
      String[] titles = { "Choose a song", "Choose a folder to shuffle", "Add a folder to your music library" };
      String[] approve = { "Play", "Shuffle this folder", "Add to library" };
      // With a pad, the folder windows say which button picks the folder.
      chooser.setApproveButtonText(folders && controller != null && controller.isConnected() ? approve[mode] + "  (Start)" : approve[mode]);
      chooser.setDialogType(javax.swing.JFileChooser.CUSTOM_DIALOG);

      final javax.swing.JDialog dialog = new javax.swing.JDialog((java.awt.Frame) null, titles[mode], true);
      dialog.setAlwaysOnTop(true);   // above the visualizer, also full screen
      final File[] picked = { null };
      chooser.addActionListener(e -> {
        if (javax.swing.JFileChooser.APPROVE_SELECTION.equals(e.getActionCommand())) picked[0] = chooser.getSelectedFile();
        dialog.dispose();
      });

      javax.swing.JPanel places = new javax.swing.JPanel();
      places.setLayout(new javax.swing.BoxLayout(places, javax.swing.BoxLayout.Y_AXIS));
      places.setBorder(javax.swing.BorderFactory.createEmptyBorder(10, 10, 10, 14));
      places.setBackground(new java.awt.Color(MATRIX_PANEL));
      addPlacesHeading(places, "YOUR MUSIC LIBRARY");
      for (File f : libraryFolders) addPlace(places, chooser, f.getName().isEmpty() ? f.getPath() : f.getName(), f);
      places.add(javax.swing.Box.createVerticalStrut(12));
      addPlacesHeading(places, "DRIVES");
      for (File d : connectedDrives()) addPlace(places, chooser, driveLabel(d), d);
      addPlace(places, chooser, "Home", new File(System.getProperty("user.home")));
      places.add(javax.swing.Box.createVerticalGlue());
      javax.swing.JScrollPane placesScroll = new javax.swing.JScrollPane(places);
      placesScroll.setBorder(javax.swing.BorderFactory.createMatteBorder(0, 0, 0, 1, new java.awt.Color(MATRIX_BORDER)));
      placesScroll.setPreferredSize(new java.awt.Dimension(250, 560));
      placesScroll.getVerticalScrollBar().setUnitIncrement(16);
      placesScroll.setHorizontalScrollBarPolicy(javax.swing.ScrollPaneConstants.HORIZONTAL_SCROLLBAR_NEVER);

      dialog.getContentPane().setLayout(new java.awt.BorderLayout());
      dialog.getContentPane().add(placesScroll, java.awt.BorderLayout.WEST);
      dialog.getContentPane().add(chooser, java.awt.BorderLayout.CENTER);
      dialog.setSize(1100, 640);
      dialog.setLocationRelativeTo(null);
      matrixChooser = chooser;
      matrixChooserFolders = folders;
      matrixPlaces.clear();
      for (File f : libraryFolders) if (f.isDirectory()) matrixPlaces.add(f);
      for (File d : connectedDrives()) if (d.isDirectory()) matrixPlaces.add(d);
      matrixPlaces.add(new File(System.getProperty("user.home")));
      matrixPlaceIndex = -1;
      dialog.setVisible(true);   // blocks here until the window closes

      File choice = picked[0];
      if (choice == null) return;
      File folder = folders ? choice : choice.getParentFile();
      if (folder != null) writeStartupText(MATRIX_CHOOSER_FOLDER_FILE, folder.getAbsolutePath());
      if (mode == CHOOSE_SONG) { fileSelected(choice); songBrowser.close(); }
      else if (mode == CHOOSE_SHUFFLE_FOLDER) { folderSelected(choice); songBrowser.close(); }
      else songBrowser.note = musicLibrary.add(choice);
    } catch (Throwable t) {
      println("[Chooser] could not open, using the system picker: " + t);
      if (mode == CHOOSE_SONG) selectInput("Select song to visualize", "fileSelected");
      else if (mode == CHOOSE_SHUFFLE_FOLDER) selectInput("Pick any song in the folder to shuffle", "folderSelected");
    } finally {
      matrixChooser = null;
      matrixChooserOpen = false;
    }
  });
}

void addPlacesHeading(javax.swing.JPanel places, String text) {
  javax.swing.JLabel label = new javax.swing.JLabel(text);
  label.setForeground(new java.awt.Color(MATRIX_ACCENT));
  label.setBorder(javax.swing.BorderFactory.createEmptyBorder(4, 4, 6, 4));
  label.setAlignmentX(java.awt.Component.LEFT_ALIGNMENT);
  places.add(label);
}

// One flat row; a place on a drive that is not connected stays listed, dimmed.
void addPlace(javax.swing.JPanel places, final javax.swing.JFileChooser chooser, String name, final File where) {
  final boolean here = where.isDirectory();
  javax.swing.JButton row = new javax.swing.JButton(here ? name : name + "  (not connected)");
  row.setHorizontalAlignment(javax.swing.SwingConstants.LEFT);
  row.setAlignmentX(java.awt.Component.LEFT_ALIGNMENT);
  row.setMaximumSize(new java.awt.Dimension(Integer.MAX_VALUE, 30));
  row.setBorderPainted(false);
  row.setFocusPainted(false);
  row.setContentAreaFilled(false);
  row.setForeground(new java.awt.Color(here ? MATRIX_TEXT : MATRIX_BORDER));
  row.setToolTipText(where.getAbsolutePath());
  row.setEnabled(here);
  row.addActionListener(e -> chooser.setCurrentDirectory(where));
  places.add(row);
}

// ── Controller in the chooser window ──────────────────────────────────────
// The window runs on Swing's thread; the visualizer keeps reading the pad
// every frame and hands each press to Swing. Like the music menu:
//   D-pad or left stick up/down     highlight a file or folder (hold to scroll)
//   A or right                      open the folder, or play the song
//   B or left                       up one folder (at the top: close)
//   LB / RB                         previous / next place (library, drives, home)
//   Start or Y                      pick (the highlighted folder, else this one)
//   Back                            close the window
volatile javax.swing.JFileChooser matrixChooser;   // null when no window is open
volatile boolean matrixChooserFolders;
final ArrayList<File> matrixPlaces = new ArrayList<File>();
int matrixPlaceIndex = -1;
final float PAD_REPEAT_DELAY_SECONDS = 0.4f, PAD_REPEAT_EVERY_SECONDS = 0.06f;
float padScrollHeldSeconds, padScrollRepeatIn;

void driveMatrixChooser(Controller c) {
  // These buttons do other things in the show; the window has them now.
  c.lbWasChorded = c.rbWasChorded = c.backWasChorded = c.startWasChorded = true;
  c.l3WasChorded = c.r3WasChorded = true;

  int step = menuUp(c) ? -1 : menuDown(c) ? 1 : 0;   // D-pad or left stick (MenuStick.pde)
  if (c.dpadUpHeld || c.dpadDownHeld) {
    padScrollHeldSeconds += frameClock.frameSeconds;
    if (step == 0 && padScrollHeldSeconds > PAD_REPEAT_DELAY_SECONDS) {
      padScrollRepeatIn -= frameClock.frameSeconds;
      if (padScrollRepeatIn <= 0) { step = c.dpadUpHeld ? -1 : 1; padScrollRepeatIn = PAD_REPEAT_EVERY_SECONDS; }
    }
  } else {
    padScrollHeldSeconds = 0;
    padScrollRepeatIn = 0;
  }
  final int move = step;
  final boolean enter = c.aJustPressed || menuRight(c);
  final boolean up = c.bJustPressed || menuLeft(c);
  final boolean pick = c.startJustPressed || c.yJustPressed;
  final boolean close = c.backJustPressed;
  final int place = c.lbJustPressed ? -1 : c.rbJustPressed ? 1 : 0;
  if (move == 0 && !enter && !up && !pick && !close && place == 0) return;
  javax.swing.SwingUtilities.invokeLater(() -> padInChooser(move, enter, up, pick, close, place));
}

// On Swing's thread.
void padInChooser(int move, boolean enter, boolean up, boolean pick, boolean close, int place) {
  javax.swing.JFileChooser chooser = matrixChooser;
  if (chooser == null) return;
  if (close) { chooser.cancelSelection(); return; }
  if (place != 0 && !matrixPlaces.isEmpty()) {
    matrixPlaceIndex = Math.floorMod(matrixPlaceIndex + place, matrixPlaces.size());
    chooser.setCurrentDirectory(matrixPlaces.get(matrixPlaceIndex));
    return;
  }
  javax.swing.JList list = findFileList(chooser);
  Object value = list != null ? list.getSelectedValue() : null;
  File highlighted = value instanceof File ? (File) value : null;
  if (move != 0 && list != null) {
    int count = list.getModel().getSize();
    if (count == 0) return;
    int i = list.getSelectedIndex();
    i = i < 0 ? 0 : Math.max(0, Math.min(count - 1, i + move));
    list.setSelectedIndex(i);
    list.ensureIndexIsVisible(i);
    return;
  }
  if (up) {
    File parent = chooser.getFileSystemView().getParentDirectory(chooser.getCurrentDirectory());
    if (parent == null) chooser.cancelSelection();
    else chooser.setCurrentDirectory(parent);
    return;
  }
  if (enter && highlighted != null) {
    if (highlighted.isDirectory()) chooser.setCurrentDirectory(highlighted);
    else if (!matrixChooserFolders) { chooser.setSelectedFile(highlighted); chooser.approveSelection(); }
    return;
  }
  if (pick) {
    if (matrixChooserFolders) {
      chooser.setSelectedFile(highlighted != null && highlighted.isDirectory() ? highlighted : chooser.getCurrentDirectory());
      chooser.approveSelection();
    } else if (highlighted != null && highlighted.isFile()) {
      chooser.setSelectedFile(highlighted);
      chooser.approveSelection();
    }
  }
}

// The chooser's file list (Swing builds it inside the chooser).
javax.swing.JList findFileList(java.awt.Container root) {
  for (java.awt.Component child : root.getComponents()) {
    if (child instanceof javax.swing.JList) return (javax.swing.JList) child;
    if (child instanceof java.awt.Container) {
      javax.swing.JList inside = findFileList((java.awt.Container) child);
      if (inside != null) return inside;
    }
  }
  return null;
}
