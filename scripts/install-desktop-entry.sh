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
# Works from two kinds of copy, found next to this script (or given by --app):
#   - a source checkout (has show.sh): the menu runs ./show.sh, which builds
#     the app from this checkout and opens it with the song / audio picker.
#   - an extracted release tar.gz (has the Music_Visualizer_CK program; this
#     script ships in its data/ folder): the menu runs that program.
#
# What it writes, all inside your home folder:
#   $XDG_DATA_HOME/applications/music-visualizer-local.desktop  (menu entry)
#   $XDG_DATA_HOME/icons/hicolor/256x256/apps/music-visualizer-local.png
#   <your Desktop folder>/music-visualizer-local.desktop  (only with --desktop)
# ($XDG_DATA_HOME is ~/.local/share unless you set it.) Running it again just
# rewrites the same files. It never touches system folders or settings.
#
# The id is "music-visualizer-local", not the .deb's "music-visualizer", so
# this entry and an installed .deb never overwrite or hide each other.
set -euo pipefail

ENTRY_ID="music-visualizer-local"
SKETCH_NAME="Music_Visualizer_CK"
ICON_SIZE_FOLDER="256x256"   # media/icon.png is 256 x 256 (tools/emblem_icon.py)
# Written into every file we create, so --uninstall only removes our own files.
OWNER_MARK_KEY="X-Music-Visualizer-Installed-By"
OWNER_MARK_VALUE="install-desktop-entry.sh"

say()  { echo "[desktop-entry] $*"; }
warn() { echo "[desktop-entry] warning: $*" >&2; }
fail() { echo "[desktop-entry] error: $*" >&2; exit 1; }

usage() { sed -n '2,26p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; }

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
menu_entry="$applications_dir/$ENTRY_ID.desktop"
icon_file="$icon_dir/$ENTRY_ID.png"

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
  for file in "$menu_entry" ${desktop_dir:+"$desktop_dir/$ENTRY_ID.desktop"}; do
    if is_ours "$file"; then
      rm -f "$file"; say "removed $file"; removed=1
    elif [[ -e "$file" ]]; then
      warn "left $file alone: this script did not write it"
    fi
  done
  # The icon has no room for a mark; its id is ours alone.
  if [[ -f "$icon_file" ]]; then
    rm -f "$icon_file"; say "removed $icon_file"; removed=1
  fi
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
# A line break cannot be written into a .desktop file at all, and GLib (GNOME,
# Xfce, ...) cannot start a program whose path holds a % even when escaped.
[[ "$app_dir" == *$'\n'* ]] && fail "the folder path contains a line break; move the folder somewhere plainer"
[[ "$app_dir" == *%* ]] && fail "the folder path contains a %, which app menus cannot start; move the folder somewhere plainer"

if [[ -x "$app_dir/show.sh" ]]; then
  kind="source checkout"
  program="$app_dir/show.sh"
  live_command=("$program" live)
  source_icon="$app_dir/media/icon.png"
elif [[ -x "$app_dir/$SKETCH_NAME" ]]; then
  kind="release build"
  program="$app_dir/$SKETCH_NAME"
  # Same settings show.sh live passes; the app finds the speaker monitor itself.
  live_command=(env MV_AUDIO_MODE=DEVICE MV_LISTEN_TO=speakers "$program")
  source_icon="$app_dir/data/icon.png"
else
  fail "$app_dir has neither show.sh nor the $SKETCH_NAME program"
fi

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

# Name, categories and keywords match the .deb (scripts/build/build-deb.sh).
write_entry() {
  cat <<EOF
[Desktop Entry]
Type=Application
Name=Music Visualizer
GenericName=Audio Visualizer
Comment=Audio-reactive visualizer with 40+ scenes
Exec=$(exec_line "$program")
TryExec=$(escape_string "$program")
Path=$(escape_string "$app_dir")
Icon=$ENTRY_ID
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
  temporary="$(mktemp "$(dirname "$target")/.$ENTRY_ID.XXXXXX")"
  write_entry >"$temporary"
  chmod "$mode" "$temporary"
  mv -f "$temporary" "$target"
}

# ── install ───────────────────────────────────────────────────────────────────
mkdir -p "$applications_dir"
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
    desktop_copy="$desktop_dir/$ENTRY_ID.desktop"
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
  say "first launch builds the app (about half a minute) before the window opens."
fi
say "done. Look for 'Music Visualizer' under Multimedia / Sound & Video."
say "undo with: bash \"$script_dir/install-desktop-entry.sh\" --uninstall"
