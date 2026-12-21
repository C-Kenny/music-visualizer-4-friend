#!/usr/bin/env bash
# install-desktop-entry.sh - put Music Visualizer in your app menu (and,
# if you like, on your desktop), so it starts with a click instead of a
# terminal. Linux only, for your user only: no sudo needed.
#
# Usage:
#   bash scripts/install-desktop-entry.sh              add to the app menu
#   bash scripts/install-desktop-entry.sh --desktop    also put an icon on the desktop
#   bash scripts/install-desktop-entry.sh --uninstall  remove everything it added
#   bash scripts/install-desktop-entry.sh --app DIR    use the copy in DIR
#
# Two modes, picked from the copy next to this script (or given by --app):
#   - release (an extracted tar.gz, which ships this script in its data/
#     folder): "Music Visualizer", runs that fixed build. For normal users.
#   - developer (a source checkout, has show.sh): "Music Visualizer (dev)",
#     runs ./show.sh of the MAIN checkout, so it follows whatever branch is
#     checked out there and rebuilds only after changes. Run from a git
#     worktree it still points at the main checkout: worktrees come and go,
#     so in a worktree run ./show.sh from a terminal instead.
#
# What it writes, all inside your home folder (<id> below):
#   $XDG_DATA_HOME/applications/<id>.desktop          (menu entry)
#   $XDG_DATA_HOME/icons/hicolor/256x256/apps/<id>.png
#   <your Desktop folder>/<id>.desktop                (only with --desktop)
# ($XDG_DATA_HOME is ~/.local/share unless you set it.) Running it again just
# rewrites the same files. It never touches system folders or settings.
#
# <id> is music-visualizer-local (release) or music-visualizer-dev
# (developer), never the .deb's "music-visualizer", so no entry overwrites or
# hides another. --uninstall removes both.
set -euo pipefail

RELEASE_ENTRY_ID="music-visualizer-local"
DEV_ENTRY_ID="music-visualizer-dev"
ALL_ENTRY_IDS=("$RELEASE_ENTRY_ID" "$DEV_ENTRY_ID")
SKETCH_NAME="Music_Visualizer_CK"
ICON_SIZE_FOLDER="256x256"   # media/icon.png is 256 x 256 (tools/emblem_icon.py)
# Written into every file we create, so --uninstall only removes our own files.
OWNER_MARK_KEY="X-Music-Visualizer-Installed-By"
OWNER_MARK_VALUE="install-desktop-entry.sh"

say()  { echo "[desktop-entry] $*"; }
warn() { echo "[desktop-entry] warning: $*" >&2; }
fail() { echo "[desktop-entry] error: $*" >&2; exit 1; }

usage() { sed -n '2,30p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; }

# ── arguments ─────────────────────────────────────────────────────────────────
want_desktop_icon=0
uninstall=0
app_dir=""
while (( $# > 0 )); do
  case "$1" in
    --desktop)   want_desktop_icon=1 ;;
    --uninstall) uninstall=1 ;;
    --app)       [[ $# -ge 2 ]] || fail "--app needs a folder"; app_dir="$2"; shift ;;
    --app=*)     app_dir="${1#--app=}" ;;
    -h|--help)   usage; exit 0 ;;
    *)           usage >&2; fail "unknown option: $1" ;;
  esac
  shift
done

[[ -n "${HOME:-}" ]] || fail "HOME is not set"
data_home="${XDG_DATA_HOME:-$HOME/.local/share}"
applications_dir="$data_home/applications"
icon_dir="$data_home/icons/hicolor/$ICON_SIZE_FOLDER/apps"

# The desktop folder can be renamed or translated ("Schreibtisch"), so ask
# xdg-user-dir. Prints nothing when there is no desktop folder.
desktop_folder() {
  local folder=""
  if command -v xdg-user-dir >/dev/null 2>&1; then
    folder="$(xdg-user-dir DESKTOP 2>/dev/null || true)"
  fi
  [[ -z "$folder" ]] && folder="$HOME/Desktop"
  # xdg-user-dir answers $HOME itself when no desktop folder is configured:
  # never drop launchers straight into the home folder.
  [[ "$folder" == "$HOME" || "$folder" == "$HOME/" ]] && return 0
  [[ -d "$folder" ]] && echo "$folder"
  return 0
}

is_ours() { [[ -f "$1" ]] && grep -qx "$OWNER_MARK_KEY=$OWNER_MARK_VALUE" "$1"; }

refresh_menu_cache() {
  # Optional: most menus notice new files by themselves.
  if command -v update-desktop-database >/dev/null 2>&1; then
    update-desktop-database -q "$applications_dir" 2>/dev/null || true
  fi
}

# ── uninstall ─────────────────────────────────────────────────────────────────
if (( uninstall )); then
  removed=0
  desktop_dir="$(desktop_folder)"
  for entry_id in "${ALL_ENTRY_IDS[@]}"; do
    for file in "$applications_dir/$entry_id.desktop" ${desktop_dir:+"$desktop_dir/$entry_id.desktop"}; do
      if is_ours "$file"; then
        rm -f "$file"; say "removed $file"; removed=1
      elif [[ -e "$file" ]]; then
        warn "left $file alone: this script did not write it"
      fi
    done
    # The icon has no room for a mark; its id is ours alone.
    if [[ -f "$icon_dir/$entry_id.png" ]]; then
      rm -f "$icon_dir/$entry_id.png"; say "removed $icon_dir/$entry_id.png"; removed=1
    fi
  done
  [[ -d "$applications_dir" ]] && refresh_menu_cache
  (( removed )) || say "nothing to remove"
  exit 0
fi

# ── which copy are we installing? ─────────────────────────────────────────────
script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [[ -z "$app_dir" ]]; then
  if [[ -x "$script_dir/../show.sh" ]]; then
    app_dir="$script_dir/.."                     # scripts/ in a source checkout
  elif [[ -x "$script_dir/../$SKETCH_NAME" ]]; then
    app_dir="$script_dir/.."                     # data/ in an extracted release
  else
    fail "no visualizer found next to this script; pass --app <folder>"
  fi
fi
[[ -d "$app_dir" ]] || fail "not a folder: $app_dir"
app_dir="$(cd "$app_dir" && pwd)"
# Developer mode always means the main checkout, never a worktree.
if [[ -x "$app_dir/show.sh" ]] && command -v git >/dev/null 2>&1; then
  git_common_dir="$(git -C "$app_dir" rev-parse --path-format=absolute --git-common-dir 2>/dev/null || true)"
  if [[ -n "$git_common_dir" && -x "$(dirname "$git_common_dir")/show.sh" \
        && "$(dirname "$git_common_dir")" != "$app_dir" ]]; then
    say "this is a git worktree; the dev entry points at the main checkout instead:"
    app_dir="$(dirname "$git_common_dir")"
    say "  $app_dir"
    say "  (in this worktree, run ./show.sh from a terminal)"
  fi
fi
# A line break cannot be written into a .desktop file at all, and GLib (GNOME,
# Xfce, ...) cannot start a program whose path holds a % even when escaped.
[[ "$app_dir" == *$'\n'* ]] && fail "the folder path contains a line break; move the folder somewhere plainer"
[[ "$app_dir" == *%* ]] && fail "the folder path contains a %, which app menus cannot start; move the folder somewhere plainer"

if [[ -x "$app_dir/show.sh" ]]; then
  kind="source checkout"
  entry_id="$DEV_ENTRY_ID"
  entry_name="Music Visualizer (dev)"
  program="$app_dir/show.sh"
  live_command=("$program" live)
  source_icon="$app_dir/media/icon.png"
elif [[ -x "$app_dir/$SKETCH_NAME" ]]; then
  kind="release build"
  entry_id="$RELEASE_ENTRY_ID"
  entry_name="Music Visualizer"
  program="$app_dir/$SKETCH_NAME"
  # Same settings show.sh live passes; the app finds the speaker monitor itself.
  live_command=(env MV_AUDIO_MODE=DEVICE MV_LISTEN_TO=speakers "$program")
  source_icon="$app_dir/data/icon.png"
else
  fail "$app_dir has neither show.sh nor the $SKETCH_NAME program"
fi
menu_entry="$applications_dir/$entry_id.desktop"
icon_file="$icon_dir/$entry_id.png"

# ── .desktop escaping (freedesktop Desktop Entry spec) ────────────────────────
# A plain string value: only backslashes need escaping.
escape_string() { local value="$1"; printf '%s' "${value//\\/\\\\}"; }

# One Exec argument: quote it, backslash the four characters that are special
# inside Exec quotes, then apply the string escaping on top, then double any %
# (a % starts a field code like %f; paths with % are refused above, this is
# for any other argument).
quote_exec_argument() {
  local value="$1"
  value="${value//\\/\\\\}"
  value="${value//\"/\\\"}"
  value="${value//\`/\\\`}"
  value="${value//\$/\\\$}"
  value="${value//\\/\\\\}"
  value="${value//%/%%}"
  printf '"%s"' "$value"
}

exec_line() {
  local words=() word
  for word in "$@"; do words+=("$(quote_exec_argument "$word")"); done
  printf '%s' "${words[*]}"
}

# Categories and keywords match the .deb (scripts/build/build-deb.sh).
write_entry() {
  cat <<EOF
[Desktop Entry]
Type=Application
Name=$entry_name
GenericName=Audio Visualizer
Comment=Audio-reactive visualizer with 40+ scenes
Exec=$(exec_line "$program")
TryExec=$(escape_string "$program")
Path=$(escape_string "$app_dir")
Icon=$entry_id
Terminal=false
Categories=AudioVideo;Audio;Player;
Keywords=music;audio;visualizer;fft;
Actions=live;
$OWNER_MARK_KEY=$OWNER_MARK_VALUE

[Desktop Action live]
Name=React to what this computer plays
Exec=$(exec_line "${live_command[@]}")
EOF
}

# Write to a temporary file in the same folder, then rename: a reader never
# sees half a file, and running twice gives the same result.
install_text() {
  local target="$1" mode="$2" temporary
  temporary="$(mktemp "$(dirname "$target")/.$entry_id.XXXXXX")"
  write_entry >"$temporary"
  chmod "$mode" "$temporary"
  mv -f "$temporary" "$target"
}

# ── install ───────────────────────────────────────────────────────────────────
mkdir -p "$applications_dir"
# Before the dev entry had its own id, a source checkout was installed under
# the release id. Remove such a leftover so the menu shows one dev entry.
if [[ "$entry_id" == "$DEV_ENTRY_ID" ]]; then
  for old_file in "$applications_dir/$RELEASE_ENTRY_ID.desktop" "$(desktop_folder)/$RELEASE_ENTRY_ID.desktop"; do
    if is_ours "$old_file" && grep -q '^Exec=.*show\.sh"' "$old_file"; then
      rm -f "$old_file" "$icon_dir/$RELEASE_ENTRY_ID.png"; say "removed old-style entry $old_file"
    fi
  done
fi
install_text "$menu_entry" 644
say "menu entry: $menu_entry"
say "  runs $program ($kind)"

if [[ -f "$source_icon" ]]; then
  mkdir -p "$icon_dir"
  cp -f "$source_icon" "$icon_file"
  chmod 644 "$icon_file"
  say "icon: $icon_file"
else
  warn "no icon at $source_icon; the menu shows a generic one"
fi

if command -v desktop-file-validate >/dev/null 2>&1; then
  desktop-file-validate "$menu_entry" || warn "desktop-file-validate complained (see above)"
fi
refresh_menu_cache

if (( want_desktop_icon )); then
  desktop_dir="$(desktop_folder)"
  if [[ -z "$desktop_dir" ]]; then
    warn "no desktop folder found; skipped the desktop icon"
  else
    desktop_copy="$desktop_dir/$entry_id.desktop"
    # Desktops only launch icons that are executable (and, on GNOME, trusted).
    install_text "$desktop_copy" 755
    if command -v gio >/dev/null 2>&1 && gio set "$desktop_copy" metadata::trusted true 2>/dev/null; then
      say "desktop icon: $desktop_copy"
    else
      say "desktop icon: $desktop_copy"
      say "  if it shows as untrusted, right-click it and choose 'Allow Launching'"
    fi
  fi
fi

if [[ "$kind" == "source checkout" ]]; then
  say "it follows the branch checked out in $app_dir: a launch after a code"
  say "change builds first (about half a minute), otherwise it starts at once."
fi
say "done. Look for '$entry_name' under Multimedia / Sound & Video."
say "undo with: bash \"$script_dir/install-desktop-entry.sh\" --uninstall"
