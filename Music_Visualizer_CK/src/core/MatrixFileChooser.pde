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

// folders: pick a folder to shuffle; otherwise pick one song.
void openMatrixChooser(final boolean folders) {
  if (matrixChooserOpen) return;
  matrixChooserOpen = true;
  final File start = matrixStartFolder();
  javax.swing.SwingUtilities.invokeLater(() -> {
    try {
      applyMatrixSwingTheme();
      javax.swing.JFileChooser chooser = new javax.swing.JFileChooser(start) {
        // Above the visualizer, also when it is full screen.
        protected javax.swing.JDialog createDialog(java.awt.Component parent) {
          javax.swing.JDialog dialog = super.createDialog(parent);
          dialog.setAlwaysOnTop(true);
          return dialog;
        }
      };
      chooser.setDialogTitle(folders ? "Choose a folder to shuffle" : "Choose a song");
      chooser.setApproveButtonText(folders ? "Shuffle this folder" : "Play");
      if (folders) {
        chooser.setFileSelectionMode(javax.swing.JFileChooser.DIRECTORIES_ONLY);
      } else {
        chooser.setFileSelectionMode(javax.swing.JFileChooser.FILES_ONLY);
        chooser.setAcceptAllFileFilterUsed(false);
        chooser.setFileFilter(new javax.swing.filechooser.FileNameExtensionFilter(
          "Songs (mp3, wav, aiff)", "mp3", "wav", "aiff", "aif"));
      }
      chooser.setPreferredSize(new java.awt.Dimension(920, 600));
      if (chooser.showOpenDialog(null) != javax.swing.JFileChooser.APPROVE_OPTION) return;
      File picked = chooser.getSelectedFile();
      if (picked == null) return;
      File folder = folders ? picked : picked.getParentFile();
      if (folder != null) writeStartupText(MATRIX_CHOOSER_FOLDER_FILE, folder.getAbsolutePath());
      if (folders) folderSelected(picked);
      else fileSelected(picked);
      songBrowser.close();   // back to the startup menu, the music already changing
    } catch (Throwable t) {
      println("[Chooser] could not open, using the system picker: " + t);
      if (folders) selectInput("Pick any song in the folder to shuffle", "folderSelected");
      else selectInput("Select song to visualize", "fileSelected");
    } finally {
      matrixChooserOpen = false;
      songBrowser.note = "";
    }
  });
}
