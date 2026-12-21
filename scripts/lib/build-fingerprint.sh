# shellcheck shell=bash
# build-fingerprint.sh - one hash of everything show.sh's build reads, so a
# launch can skip the half-minute rebuild when nothing changed.
#
# Sourced (not run) by show.sh:
#
#   source "<repo>/scripts/lib/build-fingerprint.sh"
#   fingerprint="$(build_fingerprint "$REPO_DIR" "extra text")" || fingerprint=""
#
# Prints the hash, or fails (prints nothing) when it cannot be sure: not a git
# checkout, git missing, or any git command failing. Callers treat a failure
# as "unknown, so build".
#
# What goes in, all limited to BUILD_INPUT_PATHS:
#   - committed content: the git tree ids at HEAD (a commit that only changes
#     docs does not force a rebuild, a branch switch that changes code does)
#   - uncommitted edits to tracked files, staged or not (by content, so
#     touching a file without changing it does not count)
#   - untracked files git does not ignore (by content)
#   - ignored files that the build still copies, such as BYO skyboxes and
#     data/images (by name, size and change time, which is cheap for big images)
#   - the caller's extra text (show.sh passes which Processing builds)
# Ignored files outside those paths (featureflags.json, .devsong, logs) never
# count: the build does not read them.
#
# Bash only. Uses no `set -e` so it is safe to source from any script.

# Every path build_app in show.sh reads. Keep in step with build_app.
BUILD_INPUT_PATHS=(
  Music_Visualizer_CK          # .pde files, data/, libraries/, code/
  web/remote                   # phone remote, copied into data/web/remote
  media/h3_emblem.jpg          # copied into data/media
  media/skyboxes               # copied into data/media/skyboxes (BYO, ignored)
  show.sh                      # the build steps themselves
  scripts/build                # flatten-sketch.sh
  scripts/dev/processing.sh    # how Processing is found and run
  scripts/lib                  # this file
)

# Ignored files the build still copies. The sketch folder's own runtime state
# (featureflags.json, .devsong, ...) sits beside these paths, not in them.
build_fingerprint_ignored_files() {
  git -C "$1" ls-files -z --others --ignored --exclude-standard -- \
    "Music_Visualizer_CK/data" "Music_Visualizer_CK/libraries" "Music_Visualizer_CK/code" \
    "Music_Visualizer_CK/*.pde" "Music_Visualizer_CK/src" \
    web/remote media/h3_emblem.jpg media/skyboxes
}

build_fingerprint() {
  local repo="$1" extra="${2:-}"
  local -                 # the pipefail below ends with this function
  set -o pipefail         # a failing git inside a pipe must fail the hash
  command -v git >/dev/null 2>&1 || return 1
  command -v sha256sum >/dev/null 2>&1 || return 1
  git -C "$repo" rev-parse --is-inside-work-tree >/dev/null 2>&1 || return 1
  # Paths are relative to the repo root, so run every git command there.
  [[ "$(git -C "$repo" rev-parse --show-toplevel 2>/dev/null)" == "$(cd "$repo" && pwd -P)" ]] || return 1

  local committed changed untracked ignored
  committed="$(git -C "$repo" ls-tree HEAD -- "${BUILD_INPUT_PATHS[@]}")" || return 1
  changed="$(git -C "$repo" diff HEAD --binary --no-ext-diff --no-textconv -- "${BUILD_INPUT_PATHS[@]}" | sha256sum)" || return 1
  untracked="$(cd "$repo" && git ls-files -z --others --exclude-standard -- "${BUILD_INPUT_PATHS[@]}" \
               | xargs -0 -r sha256sum --)" || return 1
  ignored="$(cd "$repo" && build_fingerprint_ignored_files . \
             | xargs -0 -r stat --format='%n %s %Z' --)" || return 1

  printf 'committed\n%s\nchanged\n%s\nuntracked\n%s\nignored\n%s\nextra\n%s\n' \
    "$committed" "$changed" "$untracked" "$ignored" "$extra" | sha256sum | cut -d' ' -f1
}
