#!/usr/bin/env bash
# setup-test.sh - stubbed checks for ./setup.sh (no downloads, no real system).
#
# Runs setup.sh in a temporary fake checkout with a fake HOME and a restricted
# PATH of stub commands, so it can prove the report, JSON, install plan and
# read-only guarantees without touching the real machine or the network.
#
#   bash scripts/test/setup-test.sh
set -uo pipefail

REAL_REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
REAL_BASH="$(command -v bash)"
PYTHON="$(command -v python3 || true)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

PASS=0
FAIL=0
ok()   { PASS=$((PASS + 1)); printf '  ok  %s\n' "$1"; }
bad()  { FAIL=$((FAIL + 1)); printf '  FAIL %s\n' "$1"; }
assert_eq() {
  if [[ "$1" == "$2" ]]; then ok "$3"; else bad "$3 (got '$1', want '$2')"; fi
}
assert_contains() {
  if [[ "$1" == *"$2"* ]]; then ok "$3"; else bad "$3 (missing '$2')"; fi
}
assert_not_contains() {
  if [[ "$1" != *"$2"* ]]; then ok "$3"; else bad "$3 (unexpected '$2')"; fi
}

# Core commands the real setup.sh and the stubs need from a real PATH.
CORE_COMMANDS=(bash ls find wc tr sed head cut cat awk mkdir rm cp mv chmod dirname basename timeout touch grep sort)

write_stub() { # path
  local path="$1"
  cat > "$path"
  chmod +x "$path"
}

STUB_LOG=""
add_logging_stub() { # name [body]
  local name="$1" body="${2:-exit 0}"
  write_stub "$BIN/$name" <<STUB
#!/bin/sh
echo "$name \$*" >> "$STUB_LOG"
$body
STUB
}

add_uv() {
  write_stub "$BIN/uv" <<STUB
#!/bin/sh
echo "uv \$*" >> "$STUB_LOG"
if [ "\$1" = "venv" ]; then
  mkdir -p "$REPO/.venv/bin"
  echo "home = fake" > "$REPO/.venv/pyvenv.cfg"
  printf '#!/bin/sh\\nexit 0\\n' > "$REPO/.venv/bin/python3"
  chmod +x "$REPO/.venv/bin/python3"
fi
exit 0
STUB
}

add_python_stub() { # can_create_venv: 1 or 0
  local can_create="$1"
  write_stub "$BIN/python3" <<STUB
#!/bin/sh
if [ "\$1" = "-c" ]; then
  [ "$can_create" = 1 ] && exit 0 || exit 1
fi
if [ "\$1" = "-m" ] && [ "\$2" = "venv" ]; then
  echo "python3 -m venv \$*" >> "$STUB_LOG"
  mkdir -p "$REPO/.venv/bin"
  echo "home = fake" > "$REPO/.venv/pyvenv.cfg"
  printf '#!/bin/sh\\nexit 0\\n' > "$REPO/.venv/bin/python3"
  chmod +x "$REPO/.venv/bin/python3"
  exit 0
fi
exit 0
STUB
}

new_sandbox() {
  local case_name="$1" os="${2:-Linux}" arch="${3:-x86_64}"
  SANDBOX="$TMP/$case_name"
  REPO="$SANDBOX/repo"
  HOME_DIR="$SANDBOX/home"
  BIN="$SANDBOX/bin"
  STATE="$SANDBOX/state"
  STUB_LOG="$REPO/.fake-calls"
  ATTEMPTS="$SANDBOX/fake-attempts.log"
  mkdir -p "$REPO/scripts/dev" "$REPO/scripts/build" "$HOME_DIR/.local/share/applications" "$BIN" "$STATE"
  cp "$REAL_REPO/setup.sh" "$REPO/setup.sh"
  chmod +x "$REPO/setup.sh"
  local cmd src
  for cmd in "${CORE_COMMANDS[@]}"; do
    src="$(command -v "$cmd" 2>/dev/null || true)"
    [[ -n "$src" ]] && ln -sf "$src" "$BIN/$cmd"
  done

  write_stub "$BIN/uname" <<STUB
#!/bin/sh
case "\$1" in
  -s) echo "$os" ;;
  -m) echo "$arch" ;;
  *) echo "$os" ;;
esac
STUB

  write_stub "$BIN/apt-get" <<STUB
#!/bin/sh
echo "apt-get \$*" >> "$ATTEMPTS"
exit 99
STUB
  write_stub "$BIN/sudo" <<STUB
#!/bin/sh
echo "sudo \$*" >> "$ATTEMPTS"
exit 99
STUB

  write_stub "$BIN/df" <<STUB
#!/bin/sh
free=99999
[ -f "$STATE/df_free" ] && free="\$(cat "$STATE/df_free")"
printf 'Filesystem 1M-blocks Used Available Capacity Mounted\\n'
printf 'fakedisk 200000 1000 %s 1%% /\\n' "\$free"
STUB

  write_stub "$BIN/pactl" <<STUB
#!/bin/sh
[ -f "$STATE/pactl_ok" ] || exit 1
if [ "\$1" = "list" ]; then
  printf '0\\talsa_output.fake.monitor\\n1\\talsa_input.fake\\n'
fi
exit 0
STUB
  : > "$STATE/pactl_ok"

  write_stub "$BIN/glxinfo" <<STUB
#!/bin/sh
if [ -f "$STATE/glxinfo_software" ]; then
  echo "OpenGL renderer string: llvmpipe (LLVM 19.1.7, 256 bits)"
elif [ -f "$STATE/glxinfo_ok" ]; then
  echo "OpenGL renderer string: Fake Hardware GPU"
else
  exit 1
fi
STUB
  : > "$STATE/glxinfo_ok"

  write_stub "$BIN/snap" <<STUB
#!/bin/sh
exit 1
STUB

  # Fake Processing helpers: same interface as scripts/dev/processing.sh.
  cat > "$REPO/scripts/dev/processing.sh" <<STUB
MV_LOCAL_PROCESSING="$REPO/.tools/processing-4.5.2"
MV_LOCAL_PROCESSING_BIN="\$MV_LOCAL_PROCESSING/Processing/bin/Processing"
MV_LOCAL_SKETCHBOOK="\$MV_LOCAL_PROCESSING/sketchbook"
have_local_processing() { [[ -x "\$MV_LOCAL_PROCESSING_BIN" ]]; }
processing_source() {
  if [[ -n "\${MV_PROCESSING:-}" ]]; then echo "MV_PROCESSING (\$MV_PROCESSING)"
  elif have_local_processing; then echo "project copy 4.5.2 (.tools/)"
  elif [[ -f "$REPO/.fake-snap" ]]; then echo "snap"
  elif [[ -f "$REPO/.fake-path-processing" ]]; then echo "processing on PATH"
  else echo "none"; fi
}
mv_libraries_fingerprint() { echo "fakehash"; }
mv_refresh_local_libraries() {
  echo "mv_refresh_local_libraries" >> "$STUB_LOG"
  mkdir -p "\$MV_LOCAL_SKETCHBOOK/libraries/minim"
  echo "fakehash" > "\$MV_LOCAL_SKETCHBOOK/.libraries-stamp"
}
process_launch_options() { echo ""; }
STUB

  write_stub "$REPO/scripts/dev/install-processing.sh" <<STUB
#!/usr/bin/env bash
echo "install-processing \$*" >> "$STUB_LOG"
mkdir -p "$REPO/.tools/processing-4.5.2/Processing/bin"
: > "$REPO/.tools/processing-4.5.2/Processing/bin/Processing"
chmod +x "$REPO/.tools/processing-4.5.2/Processing/bin/Processing"
mkdir -p "$REPO/.tools/processing-4.5.2/sketchbook/libraries/minim"
echo "fakehash" > "$REPO/.tools/processing-4.5.2/sketchbook/.libraries-stamp"
STUB

  write_stub "$REPO/scripts/build/ci-install-libs.sh" <<STUB
#!/usr/bin/env bash
echo "ci-install-libs \$*" >> "$STUB_LOG"
for lib in minim GameControlPlus handy peasycam dashedlines dbusjava; do
  mkdir -p "\$HOME/sketchbook/libraries/\$lib"
done
STUB

  write_stub "$REPO/scripts/install-desktop-entry.sh" <<STUB
#!/usr/bin/env bash
echo "install-desktop-entry \$*" >> "$STUB_LOG"
mkdir -p "\${XDG_DATA_HOME:-\$HOME/.local/share}/applications"
: > "\${XDG_DATA_HOME:-\$HOME/.local/share}/applications/music-visualizer-dev.desktop"
STUB

  # A normal Linux desktop has python3, but not the optional download tools.
  # curl/unzip only appear in this PATH when add_tool adds them, so the test
  # can prove setup never calls them itself.
  add_python_stub 1
}

make_venv() {
  mkdir -p "$REPO/.venv/bin"
  echo "home = fake" > "$REPO/.venv/pyvenv.cfg"
  printf '#!/bin/sh\nexit 0\n' > "$REPO/.venv/bin/python3"
  chmod +x "$REPO/.venv/bin/python3"
}

add_tool() { # name
  add_logging_stub "$1" "exit 0"
}

add_fake_song() {
  mkdir -p "$HOME_DIR/Music"
  : > "$HOME_DIR/Music/song.mp3"
}

# Run setup.sh in the sandbox. Never inherits a display, MV_PROCESSING or host PATH.
run_setup() { # output_file args...
  local out="$1"; shift
  (
    unset DISPLAY WAYLAND_DISPLAY MV_PROCESSING
    export HOME="$HOME_DIR" XDG_DATA_HOME="$HOME_DIR/.local/share" XDG_CONFIG_HOME="$HOME_DIR/.config"
    export PATH="$BIN" NO_COLOR=1 TERM=dumb
    [[ -n "${SETUP_DISPLAY-:0}" ]] && export DISPLAY="${SETUP_DISPLAY-:0}"
    "$REAL_BASH" "$REPO/setup.sh" "$@"
  ) >"$out" 2>&1
}

json_assert() { # file python snippet
  local file="$1" snippet="$2" label="$3"
  if [[ -z "$PYTHON" ]]; then
    bad "$label (python3 not found for JSON validation)"
    return
  fi
  if "$PYTHON" -I - "$file" "$snippet" <<'PY'
import json, sys
data = json.load(open(sys.argv[1]))
checks = {c["id"]: c for c in data["checks"]}
exec(sys.argv[2])
PY
  then ok "$label"; else bad "$label (JSON assertion failed)"; fi
}

# ── 1. help ───────────────────────────────────────────────────────────────────
new_sandbox help
run_setup "$SANDBOX/out" --help
rc=$?
assert_eq "$rc" 0 "--help exits 0"
assert_contains "$(cat "$SANDBOX/out")" "--install" "--help lists --install"
assert_contains "$(cat "$SANDBOX/out")" "never runs sudo" "--help says setup never runs sudo"
assert_not_contains "$(cat "$SANDBOX/out")" "REPO_DIR" "--help prints usage, not source code"

# ── 2. bare --check is read-only and names what is missing ───────────────────
new_sandbox bare-check
run_setup "$SANDBOX/out" --check
rc=$?
out="$(cat "$SANDBOX/out")"
assert_eq "$rc" 1 "bare --check exits 1"
assert_contains "$out" "MISSING" "bare --check shows MISSING"
assert_contains "$out" "Python: .venv missing" "bare --check reports missing venv"
assert_contains "$out" "Processing: not found" "bare --check reports missing Processing"
assert_contains "$out" "sudo apt install curl unzip" "bare --check prints the curl/unzip install command"
assert_contains "$out" "fix: Run ./setup.sh --install" "bare --check prints the venv fix"
[[ ! -e "$REPO/.venv" ]] && ok "bare --check did not create .venv" || bad "bare --check created .venv"
[[ ! -e "$REPO/.tools" ]] && ok "bare --check did not create .tools" || bad "bare --check created .tools"
[[ ! -e "$REPO/.fake-calls" ]] && ok "bare --check ran no installers" || bad "bare --check ran installers"
[[ ! -e "$ATTEMPTS" ]] && ok "bare --check ran no sudo/apt/curl" || bad "bare --check ran sudo/apt/curl"

# ── 3. bare --json is read-only and valid JSON ───────────────────────────────
new_sandbox bare-json
run_setup "$SANDBOX/out.json" --json
rc=$?
assert_eq "$rc" 1 "bare --json exits 1"
assert_eq "$(head -c 1 "$SANDBOX/out.json")" "{" "bare --json prints only JSON"
json_assert "$SANDBOX/out.json" '
assert data["ready"] is False
assert checks["platform"]["status"] == "ok"
assert checks["venv"]["status"] == "missing"
assert checks["processing"]["status"] == "missing"
assert checks["tools"]["status"] == "missing"
sp = data["system_packages"]
assert sp["manager"] == "apt"
assert "curl" in sp["required"] and "unzip" in sp["required"]
assert "sudo apt install" in sp["required_command"]
assert "ffmpeg" in sp["optional"]
' "bare --json has ready/missing/system package fields"
[[ ! -e "$REPO/.venv" && ! -e "$REPO/.tools" && ! -e "$REPO/.fake-calls" ]] \
  && ok "bare --json wrote nothing" || bad "bare --json wrote something"

# ── 4. non-interactive default only reports ──────────────────────────────────
new_sandbox bare-default
run_setup "$SANDBOX/out"
rc=$?
out="$(cat "$SANDBOX/out")"
assert_eq "$rc" 1 "bare default exits 1 without a TTY"
assert_contains "$out" "Non-interactive shell: run ./setup.sh --install" "bare default suggests --install"
[[ ! -e "$REPO/.venv" ]] && ok "bare default did not install" || bad "bare default installed without a prompt"

# ── 5. --install fails cleanly without download tools, then succeeds ─────────
new_sandbox install
add_uv
run_setup "$SANDBOX/out1" --install
rc=$?
out="$(cat "$SANDBOX/out1")"
assert_eq "$rc" 1 "--install without curl/unzip exits 1"
assert_contains "$out" "cannot install Processing: missing curl unzip" "--install names missing curl/unzip"
[[ -x "$REPO/.venv/bin/python3" ]] && ok "--install still created .venv" || bad "--install did not create .venv"
[[ ! -e "$REPO/.tools" ]] && ok "no Processing installed without curl/unzip" || bad "Processing installed without curl/unzip"

add_tool curl
add_tool unzip
add_fake_song
calls1="$(cat "$REPO/.fake-calls" 2>/dev/null || true)"
assert_contains "$calls1" "uv venv .venv" "used uv to create .venv"
rm -f "$REPO/.fake-calls"
run_setup "$SANDBOX/out2" --install
rc=$?
out="$(cat "$SANDBOX/out2")"
assert_eq "$rc" 0 "--install with curl/unzip exits 0"
assert_contains "$out" "Ready to run" "--install reports Ready to run"
assert_contains "$out" "OK      Processing: project copy 4.5.2" "final report shows project Processing"
assert_contains "$out" "OK      Bundled libraries: installed" "final report shows project libraries"
[[ -x "$REPO/.tools/processing-4.5.2/Processing/bin/Processing" ]] && ok "fake project Processing installed" || bad "project Processing missing"
calls="$(cat "$REPO/.fake-calls")"
assert_contains "$calls" "install-processing" "called install-processing.sh"
assert_not_contains "$calls" "curl " "setup did not run curl directly"
[[ ! -e "$ATTEMPTS" ]] && ok "setup never ran apt-get or sudo" || bad "setup attempted sudo/apt-get"

# ── 6. check and idempotent --install after setup ────────────────────────────
run_setup "$SANDBOX/check-after" --check
rc=$?
assert_eq "$rc" 0 "--check exits 0 after install"
assert_contains "$(cat "$SANDBOX/check-after")" "Ready to run" "post-install check is ready"
rm -f "$REPO/.fake-calls"
run_setup "$SANDBOX/again" --install
rc=$?
assert_eq "$rc" 0 "second --install exits 0"
[[ ! -e "$REPO/.fake-calls" ]] && ok "second --install did nothing" || bad "second --install ran installers: $(cat "$REPO/.fake-calls")"

# ── 7. JSON after install ────────────────────────────────────────────────────
run_setup "$SANDBOX/out.ready.json" --json
rc=$?
assert_eq "$rc" 0 "ready --json exits 0"
json_assert "$SANDBOX/out.ready.json" '
assert data["ready"] is True
assert checks["venv"]["status"] == "ok"
assert checks["processing"]["status"] == "ok"
assert checks["libraries"]["status"] == "ok"
assert checks["tools"]["status"] == "ok"
assert data["system_packages"]["required"] == []
' "ready --json marks required checks ok"

# ── 8. snap fallback: warning, snap libraries, project copy on --install ─────
new_sandbox snap
: > "$REPO/.fake-snap"
make_venv
add_fake_song
run_setup "$SANDBOX/check-snap" --check
rc=$?
out="$(cat "$SANDBOX/check-snap")"
assert_eq "$rc" 1 "snap without libraries exits 1"
assert_contains "$out" "WARN    Processing: system snap (fallback)" "snap is reported as a warning"
assert_contains "$out" "missing from ~/sketchbook/libraries" "missing snap libraries are named"
for lib in minim GameControlPlus handy peasycam dashedlines dbusjava; do
  mkdir -p "$HOME_DIR/sketchbook/libraries/$lib"
done
run_setup "$SANDBOX/check-snap2" --check
rc=$?
out="$(cat "$SANDBOX/check-snap2")"
assert_eq "$rc" 0 "snap with libraries is ready (warning only)"
assert_contains "$out" "Ready to run" "snap with libraries reports Ready to run"
add_uv; add_tool curl; add_tool unzip
run_setup "$SANDBOX/install-snap" --install
rc=$?
assert_eq "$rc" 0 "snap --install installs the project copy"
[[ -x "$REPO/.tools/processing-4.5.2/Processing/bin/Processing" ]] && ok "project Processing installed over snap" || bad "project Processing not installed"
assert_contains "$(cat "$REPO/.fake-calls")" "install-processing" "snap --install called install-processing.sh"

# ── 8b. snap fallback still gets its libraries when the project copy fails ──
new_sandbox snap-libs-only
: > "$REPO/.fake-snap"
make_venv
add_fake_song
run_setup "$SANDBOX/install" --install
rc=$?
assert_eq "$rc" 1 "snap --install without download tools exits 1"
assert_contains "$(cat "$REPO/.fake-calls")" "ci-install-libs" "snap libraries installed even when Processing install fails"
[[ -d "$HOME_DIR/sketchbook/libraries/minim" ]] \
  && ok "snap sketchbook has the bundled libraries" || bad "snap sketchbook has no libraries"
run_setup "$SANDBOX/check" --check
rc=$?
assert_eq "$rc" 0 "snap is ready after its libraries are installed"

# ── 9. python3 -m venv fallback (no uv) ──────────────────────────────────────
new_sandbox python-venv
add_python_stub 1
run_setup "$SANDBOX/out" --check
rc=$?
out="$(cat "$SANDBOX/out")"
assert_eq "$rc" 1 "no-uv check still exits 1 (missing Processing)"
assert_contains "$out" "creates .venv with python3 -m venv" "venv fix suggests python3 -m venv"
assert_not_contains "$out" "python3-venv" "working python3 venv needs no package"
run_setup "$SANDBOX/install" --install
rc=$?
assert_contains "$out" "" "placeholder"
assert_eq "$rc" 1 "install without Processing tools exits 1"
[[ -x "$REPO/.venv/bin/python3" ]] && ok "python3 -m venv created .venv" || bad "python3 -m venv did not run"
assert_contains "$(cat "$REPO/.fake-calls")" "python3 -m venv" "used python3 -m venv"

# ── 10. python3 without venv support suggests python3-venv ───────────────────
new_sandbox python-missing-venv
add_python_stub 0
run_setup "$SANDBOX/out" --check
rc=$?
out="$(cat "$SANDBOX/out")"
assert_eq "$rc" 1 "python without venv exits 1"
assert_contains "$out" "python3 -m venv is unavailable" "explains python3 venv is unavailable"
assert_contains "$out" "sudo apt install python3-venv" "suggests python3-venv"
run_setup "$SANDBOX/install" --install
rc=$?
assert_eq "$rc" 1 "install cannot create venv without creator"
assert_contains "$(cat "$SANDBOX/install")" "cannot create .venv" "install explains the venv failure"
[[ ! -e "$REPO/.venv" ]] && ok "no broken .venv created" || bad "created .venv without creator"

# ── 11. desktop entry flags ──────────────────────────────────────────────────
new_sandbox desktop
add_uv; add_tool curl; add_tool unzip; add_fake_song
run_setup "$SANDBOX/install" --install --desktop-entry
rc=$?
assert_eq "$rc" 0 "--install --desktop-entry exits 0"
assert_contains "$(cat "$REPO/.fake-calls")" "install-desktop-entry" "ran install-desktop-entry"
[[ -f "$HOME_DIR/.local/share/applications/music-visualizer-dev.desktop" ]] && ok "fake desktop entry written" || bad "desktop entry missing"
run_setup "$SANDBOX/check" --check
assert_contains "$(cat "$SANDBOX/check")" "OK      App menu entry:" "check sees the desktop entry"
rm -f "$REPO/.fake-calls"
run_setup "$SANDBOX/desktop-icon" --install --desktop
rc=$?
assert_eq "$rc" 0 "--install --desktop exits 0"
assert_contains "$(cat "$REPO/.fake-calls")" "install-desktop-entry --desktop" "--desktop passes --desktop to installer"

# ── 12. unsupported platform ─────────────────────────────────────────────────
new_sandbox darwin Darwin arm64
add_uv; add_tool curl; add_tool unzip
run_setup "$SANDBOX/check" --check
rc=$?
out="$(cat "$SANDBOX/check")"
assert_eq "$rc" 1 "macOS check exits 1"
assert_contains "$out" "No macOS build is supported" "macOS check explains no build"
run_setup "$SANDBOX/install" --install
rc=$?
out="$(cat "$SANDBOX/install")"
assert_eq "$rc" 1 "macOS install exits 1"
assert_contains "$out" "cannot install the local toolchain on Darwin arm64" "macOS install refuses"
[[ ! -e "$REPO/.venv" && ! -e "$REPO/.tools" && ! -e "$REPO/.fake-calls" ]] \
  && ok "macOS install wrote nothing" || bad "macOS install wrote something"

# ── 13. software rendering fails check ───────────────────────────────────────
new_sandbox software-gl
: > "$STATE/glxinfo_software"
add_fake_song
run_setup "$SANDBOX/check" --check
rc=$?
out="$(cat "$SANDBOX/check")"
assert_eq "$rc" 1 "llvmpipe check exits 1"
assert_contains "$out" "Graphics: software rendering" "llvmpipe is reported"

# ── 14. low disk refuses Processing install ──────────────────────────────────
new_sandbox low-disk
add_uv; add_tool curl; add_tool unzip; add_fake_song
echo 100 > "$STATE/df_free"
run_setup "$SANDBOX/install" --install
rc=$?
out="$(cat "$SANDBOX/install")"
assert_eq "$rc" 1 "low disk install exits 1"
assert_contains "$out" "not enough free disk space for Processing" "low disk is explained"
[[ ! -e "$REPO/.tools" ]] && ok "low disk installed no Processing" || bad "low disk installed Processing"
assert_not_contains "$(cat "$REPO/.fake-calls" 2>/dev/null || true)" "install-processing" "low disk did not call install-processing"

# ── 15. no display is only a warning ─────────────────────────────────────────
new_sandbox no-display
add_fake_song
SETUP_DISPLAY="" run_setup "$SANDBOX/check" --check
rc=$?
out="$(cat "$SANDBOX/check")"
assert_contains "$out" "WARN    Display: no X11/Wayland session" "headless shell gets a display warning"
assert_contains "$out" "MISSING Processing" "check still fails only on real missing pieces"

# ── 16. unknown option ───────────────────────────────────────────────────────
new_sandbox bad-option
run_setup "$SANDBOX/out" --bogus
rc=$?
assert_eq "$rc" 2 "unknown option exits 2"
assert_contains "$(cat "$SANDBOX/out")" "unknown option: --bogus" "unknown option is explained"

echo
if (( FAIL > 0 )); then
  echo "$FAIL failed, $PASS passed"
  exit 1
fi
echo "All $PASS setup checks passed"
