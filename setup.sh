#!/usr/bin/env bash
# setup.sh - discover what this computer needs and install it with one command.
#
#   ./setup.sh                     check, then offer to install what is missing
#   ./setup.sh --install           install missing project-local pieces, no prompts
#   ./setup.sh --check             report only; exit 0 when ready, 1 when not
#   ./setup.sh --json              read-only report as JSON for scripts and agents
#   ./setup.sh --desktop-entry     also add "Music Visualizer (dev)" to the app menu
#   ./setup.sh --desktop           same, plus a desktop icon
#   ./setup.sh -h, --help          this text
#
# It checks the machine and prints OK / MISSING / WARN / INFO for each item,
# with the exact fix for anything missing. With --install (or at the prompt) it
# creates only things inside this checkout or your home folder:
#   - .venv                           Python virtualenv (uv or python3 -m venv)
#   - .tools/processing-4.5.2/        project Processing, about 500 MB download
#   - the project sketchbook libraries (bundled zips, checksummed)
#   - the app menu entry              only with --desktop-entry / --desktop
#
# It never runs sudo, installs system packages, edits system folders, changes
# audio or display settings, or launches the visualizer. Missing system
# packages are printed as commands for you to run yourself.
#
# Undo: rm -rf .venv .tools   (and bash scripts/install-desktop-entry.sh --uninstall)
# More: documentation/setup.md
set -uo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$REPO_DIR"

MODE="default"
WANT_DESKTOP_ENTRY=0
WANT_DESKTOP_ICON=0
MIN_FREE_DISK_MB=1500

usage() {
  sed -n '2,25p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
}

say() { echo "[setup] $*"; }
die_usage() { echo "[setup] $*" >&2; exit 2; }
have() { command -v "$1" >/dev/null 2>&1; }

while (( $# > 0 )); do
  case "$1" in
    --check|--dry-run) MODE="check" ;;
    --install|--fix)   MODE="install" ;;
    --json)            MODE="json" ;;
    --desktop-entry)   WANT_DESKTOP_ENTRY=1 ;;
    --desktop)         WANT_DESKTOP_ENTRY=1; WANT_DESKTOP_ICON=1 ;;
    -h|--help)         usage; exit 0 ;;
    *)                 die_usage "unknown option: $1 (try --help)" ;;
  esac
  shift
done

if [[ -t 1 && -z "${NO_COLOR:-}" && "${TERM:-dumb}" != "dumb" ]]; then
  C_OK=$'\e[32m'; C_MISSING=$'\e[31m'; C_WARN=$'\e[33m'; C_INFO=$'\e[36m'; C_RESET=$'\e[0m'
else
  C_OK=""; C_MISSING=""; C_WARN=""; C_INFO=""; C_RESET=""
fi

# ── system package hints (printed, never installed) ──────────────────────────
if have apt-get || have apt; then
  PKG_MANAGER="apt"
elif have dnf; then
  PKG_MANAGER="dnf"
elif have pacman; then
  PKG_MANAGER="pacman"
else
  PKG_MANAGER="generic"
fi

package_name() { # manager kind
  case "$1:$2" in
    apt:curl|dnf:curl|pacman:curl)        echo curl ;;
    apt:unzip|dnf:unzip|pacman:unzip)     echo unzip ;;
    apt:python3-venv)                     echo python3-venv ;;
    dnf:python3-venv)                     echo python3 ;;
    pacman:python3-venv)                  echo python ;;
    apt:python3|dnf:python3)              echo python3 ;;
    pacman:python3)                       echo python ;;
    apt:pactl)                            echo pulseaudio-utils ;;
    dnf:pactl)                            echo pulseaudio-utils ;;
    pacman:pactl)                         echo libpulse ;;
    apt:glxinfo)                          echo mesa-utils ;;
    dnf:glxinfo)                          echo mesa-demos ;;
    pacman:glxinfo)                       echo mesa-utils ;;
    apt:ffmpeg|dnf:ffmpeg|pacman:ffmpeg)  echo ffmpeg ;;
    *)                                    echo "$2" ;;
  esac
}

package_hint_many() { # kinds...
  local mgr="$PKG_MANAGER" names=() kind name seen
  for kind in "$@"; do
    name="$(package_name "$mgr" "$kind")"
    seen=0
    for existing in "${names[@]+"${names[@]}"}"; do
      [[ "$existing" == "$name" ]] && { seen=1; break; }
    done
    (( seen )) || names+=("$name")
  done
  case "$mgr" in
    apt)    echo "sudo apt install ${names[*]}" ;;
    dnf)    echo "sudo dnf install ${names[*]}" ;;
    pacman) echo "sudo pacman -S ${names[*]}" ;;
    *)      echo "install with your package manager: ${names[*]}" ;;
  esac
}
package_hint() { package_hint_many "$1"; }

PKG_REQUIRED_KINDS=(); PKG_REQUIRED_NAMES=()
PKG_OPTIONAL_KINDS=(); PKG_OPTIONAL_NAMES=()

add_required_pkg() {
  local kind="$1" name existing
  for existing in "${PKG_REQUIRED_KINDS[@]+"${PKG_REQUIRED_KINDS[@]}"}"; do
    [[ "$existing" == "$kind" ]] && return 0
  done
  name="$(package_name "$PKG_MANAGER" "$kind")"
  PKG_REQUIRED_KINDS+=("$kind")
  PKG_REQUIRED_NAMES+=("$name")
}

add_optional_pkg() {
  local kind="$1" name existing
  for existing in "${PKG_OPTIONAL_KINDS[@]+"${PKG_OPTIONAL_KINDS[@]}"}"; do
    [[ "$existing" == "$kind" ]] && return 0
  done
  name="$(package_name "$PKG_MANAGER" "$kind")"
  PKG_OPTIONAL_KINDS+=("$kind")
  PKG_OPTIONAL_NAMES+=("$name")
}

# ── check state ───────────────────────────────────────────────────────────────
CHECK_IDS=(); CHECK_STATUS=(); CHECK_SUMMARY=(); CHECK_DETAIL=(); CHECK_FIX=()

reset_results() {
  CHECK_IDS=(); CHECK_STATUS=(); CHECK_SUMMARY=(); CHECK_DETAIL=(); CHECK_FIX=()
  PKG_REQUIRED_KINDS=(); PKG_REQUIRED_NAMES=()
  PKG_OPTIONAL_KINDS=(); PKG_OPTIONAL_NAMES=()
  PLATFORM_DESC="unknown"
  PLATFORM_SUPPORTED=0
  NEED_VENV=0
  NEED_PROCESSING=0
  NEED_PROJECT_LIBS=0
  NEED_SNAP_LIBS=0
  DESKTOP_ENTRY_INSTALLED=0
  MISSING_COUNT=0
  WARN_COUNT=0
  VENV_CREATOR=""
  PROC_SOURCE="none"
}

record() { # id status summary [detail] [fix]
  CHECK_IDS+=("$1")
  CHECK_STATUS+=("$2")
  CHECK_SUMMARY+=("$3")
  CHECK_DETAIL+=("${4:-}")
  CHECK_FIX+=("${5:-}")
}

# ── checks ────────────────────────────────────────────────────────────────────
check_platform() {
  local os arch
  os="$(uname -s 2>/dev/null || echo unknown)"
  arch="$(uname -m 2>/dev/null || echo unknown)"
  PLATFORM_DESC="$os $arch"
  case "$os:$arch" in
    Linux:x86_64)
      PLATFORM_SUPPORTED=1
      record platform ok "Platform: Linux x86_64" "" "" ;;
    Linux:*)
      record platform missing "Platform: $os $arch" \
        "The local Processing toolchain and release builds target Linux x86_64." \
        "Use an x86_64 Linux computer, or a matching release build if one is published." ;;
    Darwin:*)
      record platform missing "Platform: $os $arch" \
        "No macOS build is supported (see documentation/roadmap.md)." \
        "Run on Linux x86_64." ;;
    MINGW*:*|MSYS*:*|CYGWIN*:*)
      record platform missing "Platform: Windows ($os $arch)" \
        "Source setup targets Linux; Windows builds come from Releases." \
        "Download MusicVisualizer-windows-amd64.zip from Releases and unzip it." ;;
    *)
      record platform missing "Platform: $os $arch" \
        "This setup supports Linux x86_64." \
        "Use Linux x86_64 or a published release build." ;;
  esac
}

check_venv() {
  if [[ -f "$REPO_DIR/.venv/pyvenv.cfg" && -x "$REPO_DIR/.venv/bin/python3" ]]; then
    record venv ok "Python: .venv present" "" ""
    return
  fi
  NEED_VENV=1
  if have uv; then
    VENV_CREATOR="uv"
  elif have python3 && python3 -c 'import venv, ensurepip' >/dev/null 2>&1; then
    VENV_CREATOR="python3 -m venv"
  fi
  if [[ -n "$VENV_CREATOR" ]]; then
    record venv missing "Python: .venv missing" \
      "run.sh, show.sh and the tools in scripts/ run from the checkout's virtualenv." \
      "Run ./setup.sh --install (creates .venv with $VENV_CREATOR)"
  elif have python3; then
    add_required_pkg python3-venv
    record venv missing "Python: .venv missing and python3 -m venv is unavailable" \
      "python3 is present but its venv module or ensurepip is missing." \
      "$(package_hint python3-venv), then rerun ./setup.sh --install"
  else
    add_required_pkg python3
    record venv missing "Python: .venv missing and python3 not found" \
      "run.sh and show.sh need the checkout's virtualenv." \
      "$(package_hint python3) (or install uv: https://docs.astral.sh/uv/), then rerun ./setup.sh --install"
  fi
}

check_processing() {
  if [[ -f "$REPO_DIR/scripts/dev/processing.sh" ]]; then
    # shellcheck source=scripts/dev/processing.sh
    source "$REPO_DIR/scripts/dev/processing.sh"
  fi
  PROC_SOURCE="$(processing_source 2>/dev/null || echo none)"
  case "$PROC_SOURCE" in
    none)
      NEED_PROCESSING=1
      record processing missing "Processing: not found" \
        "run.sh, show.sh and the tests need Processing 4.5.2." \
        "Run ./setup.sh --install (downloads Processing 4.5.2, about 500 MB, into .tools/)" ;;
    "project copy"*)
      record processing ok "Processing: project copy 4.5.2 (.tools/)" "" "" ;;
    snap)
      record processing warn "Processing: system snap (fallback)" \
        "The snap updates itself and has shipped broken launchers; the project copy is the same 4.5.2 CI and Docker use." \
        "Install the project copy: ./setup.sh --install (about 500 MB)"
      if [[ "$PLATFORM_SUPPORTED" == 1 ]]; then
        NEED_PROCESSING=1
      fi ;;
    *)
      record processing ok "Processing: $PROC_SOURCE" "" "" ;;
  esac
  if [[ "$PROC_SOURCE" != "none" ]] && declare -F process_launch_options >/dev/null 2>&1; then
    if [[ -n "$(process_launch_options 2>/dev/null)" ]]; then
      record processing_launcher warn "Processing launcher: fork() workaround active" \
        "jspawnhelper is missing its execute bit; run.sh and show.sh add -Djdk.lang.Process.launchMechanism=FORK for this JDK (slower child processes)." \
        "Prefer the project Processing copy: ./setup.sh --install"
    fi
  fi
}

check_download_tools() {
  local missing=() tool
  have curl || missing+=(curl)
  have unzip || missing+=(unzip)
  if (( ${#missing[@]} == 0 )); then
    record tools ok "Download tools: curl, unzip present" "" ""
    return
  fi
  # A working snap fallback can already run the sketch, so the download tools
  # are only missing when there is no Processing at all. In the snap case they
  # are optional: --install needs them for the recommended project copy, but
  # leaving them out must not make an otherwise usable machine "not ready".
  if [[ "$PROC_SOURCE" == "none" ]]; then
    for tool in "${missing[@]}"; do add_required_pkg "$tool"; done
    record tools missing "Download tools: missing ${missing[*]}" \
      "curl and unzip are needed to download and unpack Processing." \
      "$(package_hint_many "${missing[@]}")"
  else
    for tool in "${missing[@]}"; do add_optional_pkg "$tool"; done
    record tools warn "Download tools: missing ${missing[*]}" \
      "Only needed if setup has to reinstall Processing later." \
      "$(package_hint_many "${missing[@]}")"
  fi
}

check_libraries() {
  local libs_dir stamp wanted
  if [[ "$PROC_SOURCE" == "project copy"* ]]; then
    libs_dir="${MV_LOCAL_SKETCHBOOK:-}/libraries"
    stamp="${MV_LOCAL_SKETCHBOOK:-}/.libraries-stamp"
    if declare -F mv_libraries_fingerprint >/dev/null 2>&1; then
      wanted="$(mv_libraries_fingerprint 2>/dev/null || echo unknown)"
    else
      wanted="unknown"
    fi
    if [[ -d "$libs_dir" && -n "$(ls -A "$libs_dir" 2>/dev/null)" \
          && -f "$stamp" && "$(cat "$stamp" 2>/dev/null)" == "$wanted" ]]; then
      record libraries ok "Bundled libraries: installed in the project sketchbook" "" ""
    else
      NEED_PROJECT_LIBS=1
      record libraries missing "Bundled libraries: not installed in the project sketchbook" \
        "Minim, Game Control Plus, Handy, PeasyCam, DashedLines and dbusjava ship as bundled zips." \
        "Run ./setup.sh --install (or ./run.sh once, which installs them automatically)"
    fi
  elif [[ "$PROC_SOURCE" == "snap" ]]; then
    libs_dir="$HOME/sketchbook/libraries"
    local missing_libs=() lib
    for lib in minim GameControlPlus handy peasycam dashedlines dbusjava; do
      [[ -d "$libs_dir/$lib" ]] || missing_libs+=("$lib")
    done
    if (( ${#missing_libs[@]} == 0 )); then
      record libraries ok "Bundled libraries: installed in ~/sketchbook/libraries" "" ""
    else
      NEED_SNAP_LIBS=1
      record libraries missing "Bundled libraries: missing from ~/sketchbook/libraries (${missing_libs[*]})" \
        "The snap fallback reads ~/sketchbook; without the bundled libraries the sketch does not compile." \
        "Run ./setup.sh --install (installs the project copy, or the libraries for the snap)"
    fi
  elif [[ "$PROC_SOURCE" == "MV_PROCESSING"* ]]; then
    record libraries info "Bundled libraries: not checked for MV_PROCESSING" \
      "Your custom Processing launcher manages its own sketchbook." ""
  elif [[ "$PROC_SOURCE" == "processing on PATH"* ]]; then
    record libraries info "Bundled libraries: managed by this environment (Docker/CI)" "" ""
  else
    record libraries info "Bundled libraries: checked once Processing is installed" "" ""
  fi
}

check_audio() {
  if have pactl && timeout 2 pactl info >/dev/null 2>&1; then
    local sources=0
    sources="$(timeout 2 pactl list short sources 2>/dev/null | wc -l | tr -d ' ')"
    if [[ "${sources:-0}" -gt 0 ]]; then
      record audio ok "Audio: PulseAudio/PipeWire reachable ($sources capture source(s))" "" ""
    else
      record audio warn "Audio: PulseAudio/PipeWire reachable, no capture sources" \
        "Live input (./run.sh live and ./show.sh live) needs a monitor or source to listen to." \
        "Check your audio devices in the desktop sound settings."
    fi
  elif have pactl; then
    record audio warn "Audio: PulseAudio/PipeWire not responding" \
      "File playback may still work through ALSA; live input needs a running audio server." \
      "Start PipeWire or PulseAudio (log out and back in, or check systemctl --user)."
  else
    add_optional_pkg pactl
    record audio warn "Audio: pactl not found" \
      "pactl is how live input finds the speaker monitor; file playback may still work." \
      "$(package_hint pactl), or install PulseAudio/PipeWire."
  fi
}

check_music() {
  local song=""
  if [[ -d "$HOME/Music" ]]; then
    song="$(timeout 3 find "$HOME/Music" -type f \( -iname '*.mp3' -o -iname '*.wav' -o -iname '*.aiff' -o -iname '*.aif' -o -iname '*.ogg' -o -iname '*.flac' -o -iname '*.m4a' \) -print -quit 2>/dev/null)"
  fi
  if [[ -n "$song" ]]; then
    record music ok "Music: songs found in ~/Music" "" ""
  else
    record music warn "Music: no songs in ~/Music" \
      "The app opens a file picker when ~/Music has none; ./run.sh asks for a file too." \
      "Put .mp3/.wav/.ogg/.flac files in ~/Music, or pick a song when the app asks."
  fi
}

check_display() {
  if [[ -n "${DISPLAY:-}" || -n "${WAYLAND_DISPLAY:-}" ]]; then
    local where=""
    [[ -n "${DISPLAY:-}" ]] && where="X11 $DISPLAY"
    if [[ -n "${WAYLAND_DISPLAY:-}" ]]; then
      where="${where:+$where / }Wayland $WAYLAND_DISPLAY"
    fi
    record display ok "Display: $where" "" ""
  else
    record display warn "Display: no X11/Wayland session in this shell" \
      "The visualizer needs a desktop session; over SSH only these read-only checks work." \
      "Run from your desktop terminal (or set DISPLAY)."
  fi
  if have glxinfo; then
    local renderer=""
    renderer="$(timeout 3 glxinfo -B 2>/dev/null | sed -n 's/^OpenGL renderer string: //p' | head -n 1)"
    if [[ -z "$renderer" ]]; then
      record graphics warn "Graphics: could not read the OpenGL renderer" \
        "glxinfo gave no answer (no display session, or a graphics driver problem)." ""
    elif [[ "$renderer" == *llvmpipe* || "$renderer" == *softpipe* || "$renderer" == *"Software Rasterizer"* ]]; then
      record graphics missing "Graphics: software rendering ($renderer)" \
        "Without a hardware graphics driver the visuals run like a slideshow." \
        "Install your GPU driver (Mesa for AMD/Intel, the NVIDIA driver for NVIDIA), then check glxinfo -B."
    else
      record graphics ok "Graphics: $renderer" "" ""
    fi
  else
    add_optional_pkg glxinfo
    record graphics info "Graphics: glxinfo not found (optional)" \
      "glxinfo reports whether hardware OpenGL is in use." \
      "$(package_hint glxinfo)"
  fi
}

check_controller_gear() {
  if ls /dev/input/js* >/dev/null 2>&1; then
    record controller ok "Controller: game controller detected" "" ""
  else
    record controller info "Controller: none detected (optional)" \
      "Keyboard and the phone controller work without one." ""
  fi
  if have ffmpeg; then
    record ffmpeg ok "ffmpeg: present (recording and LAN streaming)" "" ""
  else
    add_optional_pkg ffmpeg
    record ffmpeg info "ffmpeg: not found (optional)" \
      "Only needed for F5 recording and LAN streaming." \
      "$(package_hint ffmpeg)"
  fi
}

check_desktop_entry() {
  local data_home entry found=""
  data_home="${XDG_DATA_HOME:-$HOME/.local/share}"
  for entry in "$data_home/applications/music-visualizer-dev.desktop" \
               "$data_home/applications/music-visualizer-local.desktop"; do
    [[ -f "$entry" ]] && found="$entry"
  done
  if [[ -n "$found" ]]; then
    DESKTOP_ENTRY_INSTALLED=1
    record desktop_entry ok "App menu entry: $found" "" ""
  else
    DESKTOP_ENTRY_INSTALLED=0
    record desktop_entry info "App menu entry: not installed (optional)" \
      "A menu shortcut starts the visualizer without a terminal." \
      "bash scripts/install-desktop-entry.sh (or ./setup.sh --install --desktop-entry)"
  fi
}

run_checks() {
  reset_results
  check_platform
  check_venv
  check_processing
  check_download_tools
  check_libraries
  check_audio
  check_music
  check_display
  check_controller_gear
  check_desktop_entry
  local i
  for i in "${!CHECK_STATUS[@]}"; do
    case "${CHECK_STATUS[$i]}" in
      missing) MISSING_COUNT=$((MISSING_COUNT + 1)) ;;
      warn)    WARN_COUNT=$((WARN_COUNT + 1)) ;;
    esac
  done
}

# ── output ────────────────────────────────────────────────────────────────────
print_system_packages() {
  if (( ${#PKG_REQUIRED_NAMES[@]} > 0 )); then
    echo
    echo "System packages (not installed by setup; run this yourself):"
    echo "  $(package_hint_many "${PKG_REQUIRED_KINDS[@]}")"
  fi
  if (( ${#PKG_OPTIONAL_NAMES[@]} > 0 )); then
    echo
    echo "Optional system packages:"
    echo "  $(package_hint_many "${PKG_OPTIONAL_KINDS[@]}")"
  fi
}

print_report() {
  echo "Music Visualizer setup - $REPO_DIR"
  local i status label color
  for i in "${!CHECK_IDS[@]}"; do
    status="${CHECK_STATUS[$i]}"
    case "$status" in
      ok)      label="OK";      color="$C_OK" ;;
      missing) label="MISSING"; color="$C_MISSING" ;;
      warn)    label="WARN";    color="$C_WARN" ;;
      *)       label="INFO";    color="$C_INFO" ;;
    esac
    printf '  %s%-7s%s %s\n' "$color" "$label" "$C_RESET" "${CHECK_SUMMARY[$i]}"
    if [[ "$status" != "ok" && -n "${CHECK_DETAIL[$i]}" ]]; then
      printf '          %s\n' "${CHECK_DETAIL[$i]}"
    fi
    if [[ -n "${CHECK_FIX[$i]}" ]]; then
      printf '          fix: %s\n' "${CHECK_FIX[$i]}"
    fi
  done
  echo
  if (( MISSING_COUNT == 0 )); then
    if (( WARN_COUNT == 0 )); then
      echo "${C_OK}Ready to run.${C_RESET}"
    else
      echo "${C_OK}Ready to run${C_RESET} ($WARN_COUNT warning(s) above)."
    fi
  else
    echo "${C_MISSING}Not ready${C_RESET}: $MISSING_COUNT item(s) missing, $WARN_COUNT warning(s)."
  fi
  print_system_packages
}

json_escape() {
  local s="$1"
  s="${s//\\/\\\\}"
  s="${s//\"/\\\"}"
  s="${s//$'\n'/\\n}"
  s="${s//$'\r'/\\r}"
  s="${s//$'\t'/\\t}"
  printf '%s' "$s"
}

json_string_array() {
  local first=1 item
  for item in "$@"; do
    (( first )) && first=0 || printf ', '
    printf '"%s"' "$(json_escape "$item")"
  done
}

print_json() {
  local ready="false" ifirst=1 i
  (( MISSING_COUNT == 0 )) && ready="true"
  printf '{\n'
  printf '  "ready": %s,\n' "$ready"
  printf '  "repo": "%s",\n' "$(json_escape "$REPO_DIR")"
  printf '  "platform": "%s",\n' "$(json_escape "$PLATFORM_DESC")"
  printf '  "checks": [\n'
  for i in "${!CHECK_IDS[@]}"; do
    (( ifirst )) && ifirst=0 || printf ',\n'
    printf '    {"id": "%s", "status": "%s", "summary": "%s", "detail": "%s", "fix": "%s"}' \
      "$(json_escape "${CHECK_IDS[$i]}")" \
      "$(json_escape "${CHECK_STATUS[$i]}")" \
      "$(json_escape "${CHECK_SUMMARY[$i]}")" \
      "$(json_escape "${CHECK_DETAIL[$i]}")" \
      "$(json_escape "${CHECK_FIX[$i]}")"
  done
  printf '\n  ],\n'
  printf '  "system_packages": {\n'
  printf '    "manager": "%s",\n' "$(json_escape "$PKG_MANAGER")"
  printf '    "required": [%s],\n' "$(json_string_array "${PKG_REQUIRED_NAMES[@]+"${PKG_REQUIRED_NAMES[@]}"}")"
  printf '    "optional": [%s],\n' "$(json_string_array "${PKG_OPTIONAL_NAMES[@]+"${PKG_OPTIONAL_NAMES[@]}"}")"
  printf '    "required_command": "%s",\n' "$(json_escape "$( (( ${#PKG_REQUIRED_KINDS[@]} > 0 )) && package_hint_many "${PKG_REQUIRED_KINDS[@]}" || true )")"
  printf '    "optional_command": "%s"\n' "$(json_escape "$( (( ${#PKG_OPTIONAL_KINDS[@]} > 0 )) && package_hint_many "${PKG_OPTIONAL_KINDS[@]}" || true )")"
  printf '  }\n'
  printf '}\n'
}

print_next_steps() {
  echo
  echo "Next:"
  echo "  ./run.sh            try it: a random song from ~/Music (asks if none)"
  echo "  ./show.sh           app build + song / audio picker"
  echo "  ./run.sh live       react to what this computer plays"
  echo "  ./setup.sh --check  verify again (--json for scripts)"
}

# ── install ───────────────────────────────────────────────────────────────────
install_desktop_entry() {
  local args=()
  (( WANT_DESKTOP_ICON )) && args+=(--desktop)
  say "adding the app menu entry"
  ( cd "$REPO_DIR" && bash scripts/install-desktop-entry.sh ${args[@]+"${args[@]}"} ) || return 1
}

do_install() {
  local failed=0
  if [[ "$PLATFORM_SUPPORTED" != 1 ]]; then
    echo "[setup] cannot install the local toolchain on $PLATFORM_DESC - only Linux x86_64 is supported." >&2
    return 1
  fi

  if [[ "$NEED_VENV" == 1 ]]; then
    if have uv; then
      say "creating .venv with uv..."
      ( cd "$REPO_DIR" && uv venv .venv ) || { echo "[setup] uv venv failed" >&2; failed=1; }
    elif have python3 && python3 -c 'import venv, ensurepip' >/dev/null 2>&1; then
      say "creating .venv with python3 -m venv..."
      ( cd "$REPO_DIR" && python3 -m venv .venv ) || { echo "[setup] python3 -m venv failed" >&2; failed=1; }
    else
      echo "[setup] cannot create .venv: install uv or $(package_hint python3-venv)" >&2
      failed=1
    fi
  fi

  if [[ "$NEED_PROCESSING" == 1 ]]; then
    local missing_tools=() tool
    have curl || missing_tools+=(curl)
    have unzip || missing_tools+=(unzip)
    if (( ${#missing_tools[@]} > 0 )); then
      echo "[setup] cannot install Processing: missing ${missing_tools[*]}; install with: $(package_hint_many "${missing_tools[@]}")" >&2
      failed=1
    else
      local free_mb=""
      free_mb="$(df -Pm "$REPO_DIR" 2>/dev/null | awk 'NR==2 {print $4}')"
      if [[ "$free_mb" =~ ^[0-9]+$ ]] && (( free_mb < MIN_FREE_DISK_MB )); then
        echo "[setup] not enough free disk space for Processing: ${free_mb} MB free, need about $((MIN_FREE_DISK_MB / 1024)) GB." >&2
        failed=1
      else
        say "installing project Processing 4.5.2 (about 500 MB download) into .tools/ ..."
        ( cd "$REPO_DIR" && bash scripts/dev/install-processing.sh ) \
          || { echo "[setup] install-processing.sh failed" >&2; failed=1; }
      fi
    fi
  fi

  if have_local_processing 2>/dev/null; then
    if [[ "$NEED_PROJECT_LIBS" == 1 || "$NEED_PROCESSING" == 1 ]]; then
      if [[ "$failed" == 0 ]]; then
        say "installing bundled libraries into the project sketchbook..."
        ( cd "$REPO_DIR" && mv_refresh_local_libraries ) \
          || { echo "[setup] could not install the bundled libraries" >&2; failed=1; }
      fi
    fi
  elif [[ "$NEED_SNAP_LIBS" == 1 && "$(processing_source 2>/dev/null)" == "snap" ]]; then
    # The snap stays usable even if installing the recommended project copy
    # failed (for example no download tools), so give it its libraries anyway.
    say "installing bundled libraries into ~/sketchbook/libraries..."
    ( cd "$REPO_DIR" && bash scripts/build/ci-install-libs.sh ) \
      || { echo "[setup] ci-install-libs.sh failed" >&2; failed=1; }
  fi

  if (( WANT_DESKTOP_ENTRY )); then
    install_desktop_entry || failed=1
  fi
  return "$failed"
}

has_installable_work() {
  [[ "$NEED_VENV" == 1 || "$NEED_PROCESSING" == 1 || "$NEED_PROJECT_LIBS" == 1 \
     || "$NEED_SNAP_LIBS" == 1 || "$WANT_DESKTOP_ENTRY" == 1 ]]
}

print_install_plan() {
  echo
  echo "This will change only files in this checkout or your home folder:"
  [[ "$NEED_VENV" == 1 ]] && echo "  - create .venv (${VENV_CREATOR:-needs uv or python3-venv})"
  [[ "$NEED_PROCESSING" == 1 ]] && echo "  - install Processing 4.5.2 into .tools/ (downloads about 500 MB, SHA-256 checked)"
  [[ "$NEED_PROJECT_LIBS" == 1 && "$NEED_PROCESSING" != 1 ]] && echo "  - install the bundled libraries into the project sketchbook"
  [[ "$NEED_SNAP_LIBS" == 1 && "$NEED_PROCESSING" != 1 ]] && echo "  - install the bundled libraries into ~/sketchbook/libraries"
  (( WANT_DESKTOP_ENTRY )) && echo "  - add the Music Visualizer (dev) app menu entry"
  echo "  (no sudo, no system packages, no settings changed)"
}

ask_desktop_entry() {
  local answer=""
  if [[ "$DESKTOP_ENTRY_INSTALLED" == 1 || "$WANT_DESKTOP_ENTRY" == 1 ]]; then
    return 0
  fi
  [[ -t 0 ]] || return 0
  read -r -p 'Add "Music Visualizer (dev)" to your app menu? [y/N] ' answer || answer=""
  case "$answer" in
    [Yy]*) WANT_DESKTOP_ENTRY=1; install_desktop_entry || true ;;
    *) return 0 ;;
  esac
}

# ── main ──────────────────────────────────────────────────────────────────────
run_checks

if [[ "$MODE" == "json" ]]; then
  print_json
  (( MISSING_COUNT == 0 )) && exit 0 || exit 1
fi

print_report

if [[ "$MODE" == "check" ]]; then
  (( MISSING_COUNT == 0 )) && exit 0 || exit 1
fi

if [[ "$MODE" == "install" ]]; then
  if has_installable_work; then
    do_install
    install_status=$?
    run_checks
    echo
    print_report
    if (( install_status != 0 )) || (( MISSING_COUNT > 0 )); then
      exit 1
    fi
  fi
  if (( MISSING_COUNT == 0 )); then
    print_next_steps
    exit 0
  fi
  exit 1
fi

# Default interactive mode: report, then offer to install what is missing.
if (( MISSING_COUNT == 0 )); then
  if [[ "$WANT_DESKTOP_ENTRY" == 1 && "$DESKTOP_ENTRY_INSTALLED" == 0 ]]; then
    install_desktop_entry || true
    run_checks
    echo
    print_report
  else
    ask_desktop_entry
  fi
  print_next_steps
  exit 0
fi

if ! has_installable_work; then
  echo
  echo "Fix the missing items above (they need a system package or a supported platform), then run ./setup.sh again."
  exit 1
fi

print_install_plan
if [[ ! -t 0 ]]; then
  echo
  echo "Non-interactive shell: run ./setup.sh --install to install these."
  exit 1
fi

read -r -p "Install these now? [Y/n] " answer || answer=""
case "${answer:-Y}" in
  [Yy]*|"")
    do_install
    install_status=$?
    if (( install_status == 0 )); then
      ask_desktop_entry
    fi
    run_checks
    echo
    print_report
    if (( install_status == 0 && MISSING_COUNT == 0 )); then
      print_next_steps
      exit 0
    fi
    exit 1 ;;
  *)
    echo "Nothing installed."
    exit 1 ;;
esac
