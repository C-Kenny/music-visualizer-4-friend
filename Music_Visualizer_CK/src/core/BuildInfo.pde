// BuildInfo - which git branch, tag and worktree this window was started from.
//
// For development only: run.sh reads git and passes one line in the
// MV_GIT_INFO environment variable, e.g.
//   refactor/folder-layout | 2.10.1-14-ge493bb2-dirty | worktree: refactor
// With several worktrees (or agents) running copies side by side, the window
// title says which is which.
//
// Installed builds and show.sh never set the variable, so audiences never
// see it. Nothing here touches git itself.

final String GIT_INFO_ENV = "MV_GIT_INFO";

String cachedDevBuildLabel = null;
boolean devBuildLabelRead = false;

// The git line from run.sh, or null when not started from a git checkout.
String devBuildLabel() {
  if (!devBuildLabelRead) {
    devBuildLabelRead = true;
    String fromRunScript = System.getenv(GIT_INFO_ENV);
    if (fromRunScript != null && fromRunScript.trim().length() > 0) cachedDevBuildLabel = fromRunScript.trim();
  }
  return cachedDevBuildLabel;
}
