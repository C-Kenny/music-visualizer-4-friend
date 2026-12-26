# shellcheck shell=bash
# launch-progress.sh - a small "starting, please wait" window for show.sh, so
# a launch from the app menu (no terminal) never looks like nothing happened.
#
# Sourced (not run) by show.sh:
#
#   source "<repo>/scripts/lib/launch-progress.sh"
#   PROGRESS_ICON="<repo>/media/icon.png"        # optional
#   progress_open "Preparing..."
#   progress_step "Building (about half a minute)..." 1   # text, steps done so far
#   progress_close_when_ready "$ready_file" &   # the sketch creates the file once it is on screen
#   progress_close
#   progress_error "The build failed. Details: <log path>"
#
# Uses the first tool that works: kdialog (preferred on KDE), zenity, a
# notify-send toast, or nothing. Everything here is best effort: a missing or
# failing tool, or the user closing the window, never stops the launch, and
# Cancel never stops the visualizer (it is hidden where the tool allows).
#
# MV_PROGRESS chooses: auto (default), kdialog, zenity, notify, off.
# No window when there is no display (DISPLAY and WAYLAND_DISPLAY unset).
#
# Bash only. Uses no `set -e` so it is safe to source from any script.

PROGRESS_TITLE="Music Visualizer"
PROGRESS_ICON="${PROGRESS_ICON:-}"   # image file for the window / toast, optional
PROGRESS_TOTAL_STEPS=3                # Preparing, Building, Starting
# Close anyway if the sketch never says it is up (MV_PROGRESS_TIMEOUT_SECONDS overrides, for tests).
PROGRESS_READY_TIMEOUT_SECONDS="${MV_PROGRESS_TIMEOUT_SECONDS:-90}"
PROGRESS_READY_POLL_SECONDS=0.2
PROGRESS_DBUS_TIMEOUT_SECONDS=2       # a hung D-Bus call must not hold up the launch
PROGRESS_TOAST_MILLISECONDS=15000

progress_tool=""          # kdialog | zenity | notify | "" (none)
progress_kdialog_service=""
progress_kdialog_path=""
progress_dbus_tool=""
progress_zenity_fd=""
progress_zenity_pid=""

progress_have_display() { [[ -n "${DISPLAY:-}" || -n "${WAYLAND_DISPLAY:-}" ]]; }

# Tools in the order to try them, from MV_PROGRESS and the desktop in use.
progress_candidates() {
  case "${MV_PROGRESS:-auto}" in
    off|0|none) return 0 ;;
    kdialog)    echo kdialog ;;
    zenity)     echo zenity ;;
    notify)     echo notify ;;
    *)
      if [[ "${XDG_CURRENT_DESKTOP:-}" == *KDE* ]]; then echo kdialog zenity notify
      else echo zenity kdialog notify
      fi ;;
  esac
}

progress_find_dbus_tool() {
  local tool
  for tool in qdbus6 qdbus gdbus; do
    command -v "$tool" >/dev/null 2>&1 && { echo "$tool"; return 0; }
  done
  return 1
}

# Call one method on the kdialog progress window. Errors (window already
# closed by the user, no D-Bus tool) are ignored.
progress_kdialog_call() {
  local method="$1"; shift
  [[ -n "$progress_kdialog_service" && -n "$progress_dbus_tool" ]] || return 0
  if [[ "$progress_dbus_tool" == gdbus ]]; then
    timeout "$PROGRESS_DBUS_TIMEOUT_SECONDS" gdbus call --session --dest "$progress_kdialog_service" \
      --object-path "$progress_kdialog_path" --method "org.kde.kdialog.ProgressDialog.$method" "$@" \
      >/dev/null 2>&1 || true
  else
    timeout "$PROGRESS_DBUS_TIMEOUT_SECONDS" "$progress_dbus_tool" "$progress_kdialog_service" \
      "$progress_kdialog_path" "$method" "$@" >/dev/null 2>&1 || true
  fi
}

progress_kdialog_set_value() {
  local value="$1"
  [[ -n "$progress_kdialog_service" && -n "$progress_dbus_tool" ]] || return 0
  if [[ "$progress_dbus_tool" == gdbus ]]; then
    timeout "$PROGRESS_DBUS_TIMEOUT_SECONDS" gdbus call --session --dest "$progress_kdialog_service" \
      --object-path "$progress_kdialog_path" --method org.freedesktop.DBus.Properties.Set \
      org.kde.kdialog.ProgressDialog value "<int32 $value>" >/dev/null 2>&1 || true
  else
    timeout "$PROGRESS_DBUS_TIMEOUT_SECONDS" "$progress_dbus_tool" "$progress_kdialog_service" \
      "$progress_kdialog_path" Set "" value "$value" >/dev/null 2>&1 || true
  fi
}

progress_icon_options() {   # $1 = the tool's option name for a window icon
  [[ -n "$PROGRESS_ICON" && -f "$PROGRESS_ICON" ]] && printf '%s\n' "$1" "$PROGRESS_ICON"
  return 0
}

progress_try_kdialog() {
  local text="$1" reply icon_options=()
  command -v kdialog >/dev/null 2>&1 || return 1
  progress_dbus_tool="$(progress_find_dbus_tool)" || return 1   # no way to update or close it
  mapfile -t icon_options < <(progress_icon_options --icon)
  # kdialog --progressbar returns at once and prints "<service> <object path>".
  reply="$(timeout "$PROGRESS_DBUS_TIMEOUT_SECONDS" kdialog --title "$PROGRESS_TITLE" "${icon_options[@]}" \
           --progressbar "$text" "$PROGRESS_TOTAL_STEPS" 2>/dev/null)" || return 1
  read -r progress_kdialog_service progress_kdialog_path <<<"$reply"
  [[ -n "$progress_kdialog_service" && -n "$progress_kdialog_path" ]] || return 1
  progress_kdialog_call showCancelButton false
  return 0
}

# zenity reads its text from stdin: "# text" changes the label. Never use
# --auto-kill, which would kill show.sh on Cancel.
progress_try_zenity() {
  local text="$1" icon_options=()
  command -v zenity >/dev/null 2>&1 || return 1
  [[ -n "$PROGRESS_ICON" && -f "$PROGRESS_ICON" ]] && icon_options=(--window-icon="$PROGRESS_ICON")
  exec {progress_zenity_fd}> >(exec zenity --progress --pulsate --no-cancel "${icon_options[@]}" \
    --title="$PROGRESS_TITLE" --text="$text" >/dev/null 2>&1)
  progress_zenity_pid=$!
  return 0
}

progress_zenity_write() {
  [[ -n "$progress_zenity_fd" ]] || return 0
  # In a subshell that ignores SIGPIPE: if the user closed the window, the
  # write fails quietly instead of killing show.sh.
  ( trap '' PIPE; printf '%s\n' "$1" >&"$progress_zenity_fd" ) 2>/dev/null || true
}

progress_try_notify() {
  local text="$1" icon_options=()
  command -v notify-send >/dev/null 2>&1 || return 1
  [[ -n "$PROGRESS_ICON" && -f "$PROGRESS_ICON" ]] && icon_options=(--icon="$PROGRESS_ICON")
  timeout "$PROGRESS_DBUS_TIMEOUT_SECONDS" notify-send --app-name="$PROGRESS_TITLE" \
    "${icon_options[@]}" --expire-time="$PROGRESS_TOAST_MILLISECONDS" \
    "$PROGRESS_TITLE" "$text" >/dev/null 2>&1 || return 1
  return 0
}

progress_open() {
  local text="$1" tool
  [[ -z "$progress_tool" ]] || return 0
  progress_have_display || return 0
  for tool in $(progress_candidates); do
    if "progress_try_$tool" "$text"; then progress_tool="$tool"; return 0; fi
  done
  return 0
}

# Next step: new label, bar one step further (kdialog) or new text (zenity).
# A toast shows once only, so later steps add nothing.
progress_step() {
  local text="$1" steps_done="$2"
  case "$progress_tool" in
    kdialog) progress_kdialog_call setLabelText "$text"
             progress_kdialog_set_value "$steps_done" ;;
    zenity)  progress_zenity_write "# $text" ;;
  esac
}

progress_close() {
  case "$progress_tool" in
    kdialog) progress_kdialog_call close ;;
    zenity)  if [[ -n "$progress_zenity_fd" ]]; then
               exec {progress_zenity_fd}>&- 2>/dev/null || true
               progress_zenity_fd=""
             fi
             # Only if that process is still our zenity: hours later the
             # number may belong to something else.
             if [[ -n "$progress_zenity_pid" \
                   && "$(ps -o comm= -p "$progress_zenity_pid" 2>/dev/null)" == zenity ]]; then
               kill "$progress_zenity_pid" 2>/dev/null
             fi
             progress_zenity_pid="" ;;
  esac
  progress_tool=""
  return 0
}

# Run in the background: closes the window once the sketch has created
# ready_file, or after the timeout. The caller kills this when the
# visualizer exits first.
progress_close_when_ready() {
  local ready_file="$1" waited_polls=0 max_polls
  [[ -n "$progress_tool" ]] || return 0
  max_polls=$(awk -v total="$PROGRESS_READY_TIMEOUT_SECONDS" -v poll="$PROGRESS_READY_POLL_SECONDS" \
              'BEGIN { printf "%d", total / poll }')
  while [[ ! -e "$ready_file" ]] && (( waited_polls < max_polls )); do
    sleep "$PROGRESS_READY_POLL_SECONDS"
    waited_polls=$(( waited_polls + 1 ))
  done
  progress_close
}

# A message that must be seen even without a terminal. Never waits for the
# user: the dialog runs on its own and show.sh carries on (or exits).
progress_error() {
  local text="$1"
  progress_have_display || return 0
  [[ "${MV_PROGRESS:-auto}" == off || "${MV_PROGRESS:-auto}" == 0 || "${MV_PROGRESS:-auto}" == none ]] && return 0
  if [[ "${XDG_CURRENT_DESKTOP:-}" == *KDE* ]] && command -v kdialog >/dev/null 2>&1; then
    ( kdialog --title "$PROGRESS_TITLE" --error "$text" >/dev/null 2>&1 & )
  elif command -v zenity >/dev/null 2>&1; then
    ( zenity --error --title="$PROGRESS_TITLE" --text="$text" >/dev/null 2>&1 & )
  elif command -v kdialog >/dev/null 2>&1; then
    ( kdialog --title "$PROGRESS_TITLE" --error "$text" >/dev/null 2>&1 & )
  elif command -v notify-send >/dev/null 2>&1; then
    timeout "$PROGRESS_DBUS_TIMEOUT_SECONDS" notify-send --app-name="$PROGRESS_TITLE" --urgency=critical \
      "$PROGRESS_TITLE" "$text" >/dev/null 2>&1 || true
  fi
  return 0
}
