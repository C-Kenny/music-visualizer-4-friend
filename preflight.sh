#!/usr/bin/env bash
# preflight.sh - read-only checks to run at the venue before doors.
#
#   ./preflight.sh           check everything
#   ./preflight.sh device    also require a live audio capture source
#
# Changes nothing on the machine. Exit code 0 = no FAIL lines.
set -uo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/scripts/lib/python-env.sh" || exit 1

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$REPO_DIR"

ORIGIN_DIR="$REPO_DIR/Music_Visualizer_CK"
WANT_DEVICE=0
[[ "${1:-}" == "device" ]] && WANT_DEVICE=1

MIN_FREE_DISK_MB=2048        # logs, crash reports and any mp4 recording
MIN_FREE_MEMORY_MB=2048
WEB_PORTS=(8080 8081)        # control panel + phone-controller websocket
MAX_BUILD_AGE_HOURS=24
TARGET_REFRESH_HZ=144        # venue projectors and the dev monitor; scenes are tuned to hold this
MISSED_SHARE_WARN=0.01       # last session: more than 1% missed refreshes in a scene = visible judder

failures=0
warnings=0
ok()   { printf '  \e[32mOK\e[0m    %s\n' "$*"; }
warn() { printf '  \e[33mWARN\e[0m  %s\n' "$*"; warnings=$((warnings + 1)); }
fail() { printf '  \e[31mFAIL\e[0m  %s\n' "$*"; failures=$((failures + 1)); }
have() { command -v "$1" >/dev/null 2>&1; }

echo "Build"
LAUNCHER="$REPO_DIR/.show/app/Music_Visualizer_CK/Music_Visualizer_CK"
if [[ -x "$LAUNCHER" ]]; then
  build_age_hours=$(( ( $(date +%s) - $(stat -c %Y "$LAUNCHER") ) / 3600 ))
  if (( build_age_hours > MAX_BUILD_AGE_HOURS )); then
    warn "show build is ${build_age_hours}h old - run ./show.sh once to rebuild"
  else
    ok "show build present (${build_age_hours}h old)"
  fi
  newer_sources=$(find "$ORIGIN_DIR" -name '*.pde' -newer "$LAUNCHER" 2>/dev/null | wc -l)
  (( newer_sources > 0 )) && warn "$newer_sources source file(s) changed since the build - rebuild before the show"
else
  warn "no show build yet - ./show.sh will build one (needs Processing installed)"
fi
source "$(dirname "${BASH_SOURCE[0]}")/scripts/dev/processing.sh"   # processing_source (06_local_toolchain.md)
PROCESSING_IN_USE="$(processing_source)"
if [[ "$PROCESSING_IN_USE" != none ]]; then
  ok "Processing CLI available (needed only to rebuild): $PROCESSING_IN_USE"
else
  [[ -x "$LAUNCHER" ]] && warn "Processing CLI missing - cannot rebuild here, only --no-build" \
                       || fail "Processing CLI missing and no existing build"
fi

# The Processing snap updates itself in the background. Revision 45 (Nov 2026)
# shipped its Java process launcher without the execute bit, which stopped the
# sketch starting at all. run.sh / show.sh work around it, but a surprise
# update the day of a show is still a risk, so say whether updates are held.
SNAP_PROCESSING_DIR="/snap/processing/current/opt/processing/lib/app/resources/jdk/lib"
# Only when the snap is the one in use: the project copy never updates itself.
if [[ "$PROCESSING_IN_USE" == snap ]] && have snap && snap list processing >/dev/null 2>&1; then
  snap_revision=$(snap list processing 2>/dev/null | awk 'NR==2 {print $3}')
  if [[ -f "$SNAP_PROCESSING_DIR/jspawnhelper" && ! -x "$SNAP_PROCESSING_DIR/jspawnhelper" ]]; then
    warn "Processing snap rev $snap_revision: jspawnhelper not executable (known bad packaging) - launch scripts work around it with launchMechanism=FORK"
  else
    ok "Processing snap rev $snap_revision: Java process launcher OK"
  fi
  if snap list processing 2>/dev/null | awk 'NR==2' | grep -q "held"; then
    ok "Processing snap updates are held"
  else
    warn "Processing snap can auto-update before the show - hold with: sudo snap refresh --hold processing"
  fi
fi

echo "Audio"
if have pactl; then
  capture_sources=$(pactl list short sources 2>/dev/null | wc -l)
  default_source=$(pactl get-default-source 2>/dev/null || echo "?")
  if (( capture_sources > 0 )); then
    ok "$capture_sources capture source(s), default: $default_source"
  elif (( WANT_DEVICE )); then
    fail "no audio capture sources - live input will run on the idle pulse only"
  else
    warn "no audio capture sources (fine for file playback)"
  fi
else
  warn "pactl not found - cannot list audio sources"
fi
song_count=$(find "$HOME/Music" -type f \( -iname '*.mp3' -o -iname '*.wav' -o -iname '*.aiff' \) 2>/dev/null | wc -l)
if (( song_count > 0 )); then
  ok "$song_count playable file(s) in ~/Music (file-mode fallback)"
elif (( WANT_DEVICE )); then
  warn "no songs in ~/Music - no file fallback if the live input fails to open"
else
  fail "no songs in ~/Music"
fi
[[ -f "$ORIGIN_DIR/data/smoke-test.wav" ]] && ok "silent stub track present" \
                                           || fail "data/smoke-test.wav missing - live-input mode needs it"

echo "Display"
if have xrandr; then
  connected_displays=$(xrandr --query 2>/dev/null | grep -c ' connected')
  if (( connected_displays >= 2 )); then
    ok "$connected_displays displays connected"
  else
    warn "only $connected_displays display connected - projector / LED wall not detected"
  fi
else
  warn "xrandr not found - cannot count displays"
fi
# Each connected output's current refresh rate against the fastest it offers.
# A 144 Hz projector left at 60 Hz looks fine but judders on every pan.
if have xrandr; then
  while read -r output current fastest; do
    [[ -n "$output" ]] || continue
    if awk -v now="$current" -v best="$fastest" 'BEGIN { exit !(best - now > 1) }'; then
      warn "$output runs at ${current} Hz but supports ${fastest} Hz - raise it in display settings (xrandr --output $output --rate ${fastest%.*})"
    elif awk -v now="$current" -v want="$TARGET_REFRESH_HZ" 'BEGIN { exit !(now < want - 1) }'; then
      warn "$output runs at ${current} Hz (its fastest) - below the ${TARGET_REFRESH_HZ} Hz venue target"
    else
      ok "$output at ${current} Hz"
    fi
  done < <(xrandr --query 2>/dev/null | awk '
    / connected/ { output = $1; next }
    /^[^ ]/      { output = "" }
    output != "" && /^   / {
      for (i = 2; i <= NF; i++) {
        rate = $i; gsub(/[*+]/, "", rate)
        if (rate !~ /^[0-9.]+$/) continue
        if (rate + 0 > fastest[output]) fastest[output] = rate + 0
        if ($i ~ /\*/) current[output] = rate
      }
    }
    END { for (o in current) print o, current[o], fastest[o] }')
fi
# Software OpenGL (llvmpipe) means no graphics driver: a slideshow, not a show.
if have glxinfo; then
  renderer=$(glxinfo -B 2>/dev/null | sed -n 's/^OpenGL renderer string: //p' | head -n 1)
  if [[ -z "$renderer" ]]; then
    warn "glxinfo could not read the graphics driver"
  elif [[ "$renderer" == *llvmpipe* || "$renderer" == *softpipe* || "$renderer" == *"Software Rasterizer"* ]]; then
    fail "software rendering ($renderer) - the graphics driver is not loaded"
  else
    ok "graphics: $renderer"
  fi
else
  warn "glxinfo not found (package mesa-utils) - cannot check the graphics driver"
fi
if [[ -f "$ORIGIN_DIR/.display" ]]; then
  ok "saved output: $(tr '\n' ' ' < "$ORIGIN_DIR/.display")"
else
  warn "no saved display choice - set it once with Ctrl+<n> and F11"
fi
if [[ -f "$ORIGIN_DIR/.strobe" ]]; then ok "strobe safety pref: $(tr '\n' ' ' < "$ORIGIN_DIR/.strobe")"
else warn "no saved strobe-safety setting (Ctrl+Enter turns it on)"; fi

echo "Machine"
free_disk_mb=$(df -Pm "$REPO_DIR" | awk 'NR==2 {print $4}')
(( free_disk_mb >= MIN_FREE_DISK_MB )) && ok "${free_disk_mb} MB disk free" \
                                       || fail "only ${free_disk_mb} MB disk free (want ${MIN_FREE_DISK_MB})"
free_memory_mb=$(awk '/MemAvailable/ {print int($2 / 1024)}' /proc/meminfo)
(( free_memory_mb >= MIN_FREE_MEMORY_MB )) && ok "${free_memory_mb} MB memory available" \
                                           || warn "only ${free_memory_mb} MB memory available - close other apps"
on_battery=0
for supply in /sys/class/power_supply/*/; do
  [[ -f "$supply/type" && "$(cat "$supply/type")" == "Battery" && -f "$supply/status" \
     && "$(cat "$supply/status")" == "Discharging" ]] && on_battery=1
done
(( on_battery )) && fail "running on battery - plug in the charger" || ok "on mains power"
# Power-saver mode caps the CPU and integrated graphics clocks: 144 Hz scenes drop frames.
if have powerprofilesctl; then
  power_profile=$(powerprofilesctl get 2>/dev/null)
  if [[ "$power_profile" == "power-saver" ]]; then
    warn "power profile is power-saver - switch with: powerprofilesctl set performance"
  elif [[ -n "$power_profile" ]]; then
    ok "power profile: $power_profile"
  fi
fi
for port in "${WEB_PORTS[@]}"; do
  if have ss && ss -ltn 2>/dev/null | awk '{print $4}' | grep -q ":$port\$"; then
    warn "port $port already in use - is another visualizer still running?"
  else
    ok "port $port free"
  fi
done
if pgrep -f "java.* Music_Visualizer_CK" >/dev/null 2>&1; then
  warn "a visualizer process is already running"
fi

echo "Last session"
# Frame metrics from the newest session (rehearsal or last show): which scenes
# could not hold the display's rate on this machine.
newest_metrics=""
for metrics_dir in "$ORIGIN_DIR/metrics" "${XDG_CONFIG_HOME:-$HOME/.config}/music-visualizer/metrics"; do
  for candidate in "$metrics_dir"/frames-*.json; do
    [[ -f "$candidate" ]] || continue
    [[ -z "$newest_metrics" || "$candidate" -nt "$newest_metrics" ]] && newest_metrics="$candidate"
  done
done
if [[ -z "$newest_metrics" ]]; then
  warn "no frame metrics yet - rehearse every scene in the set on this machine first"
elif have python3; then
  judder_scenes=$(python3 -I - "$newest_metrics" "$MISSED_SHARE_WARN" <<'PYEOF'
import json, sys
data = json.load(open(sys.argv[1]))
limit = float(sys.argv[2])
scenes = data.get("scenes", [])
if not any("missed" in s for s in scenes):
    print("OLD_FORMAT")   # recorded before missed-frame tracking existed
else:
    flagged = [s["name"] for s in scenes
               if s.get("frames") and s.get("missed") is not None and s["missed"] / s["frames"] > limit]
    print(", ".join(flagged))
PYEOF
)
  session_name=$(basename "$newest_metrics" .json)
  if [[ "$judder_scenes" == "OLD_FORMAT" ]]; then
    warn "${session_name#frames-}: recorded by an older build without dropped-frame counts - rehearse again"
  elif [[ -n "$judder_scenes" ]]; then
    warn "${session_name#frames-}: dropped frames in $judder_scenes (details: python3 scripts/frame_report.py)"
  else
    ok "${session_name#frames-}: no scene dropped more than 1% of frames"
  fi
fi

echo "Optional gear"
ls /dev/input/js* >/dev/null 2>&1 && ok "game controller detected" || warn "no game controller (keyboard still works)"
have ffmpeg && ok "ffmpeg present (recording / streaming)" || warn "ffmpeg missing - F5 recording and LAN stream unavailable"
if have mediamtx || [[ -x "$ORIGIN_DIR/mediamtx" ]]; then ok "MediaMTX present (LAN stream)"
else warn "MediaMTX not found - LAN stream unavailable"; fi
if [[ -f "$ORIGIN_DIR/setlist.txt" ]]; then ok "setlist.txt present"; else warn "no setlist.txt"; fi
if [[ -s "$ORIGIN_DIR/crash_log.txt" ]]; then
  warn "crash_log.txt has entries from earlier runs (last: $(grep '^===' "$ORIGIN_DIR/crash_log.txt" | tail -n 1 | cut -c1-90))"
fi

echo
if (( failures > 0 )); then
  printf '\e[31m%d FAIL\e[0m, %d WARN - fix the FAIL lines before doors.\n' "$failures" "$warnings"
  exit 1
fi
printf '\e[32mNo failures\e[0m, %d WARN.\n' "$warnings"
