# Remember which exact code already passed a slow check, so it is not run
# twice. Sourced by scripts/docker.sh (writes stamps) and the pre-push hook
# (reads them).
#
# Why: a release runs smoke + export by hand (CLAUDE.md step 3), then
# `git flow release finish` makes merge commits and the push hook used to
# run both again on identical code. A merge commit whose tree equals the
# tested one is the same code, so its stamp still counts.
#
# A stamp names the git tree that was tested plus the Docker image it ran in
# (a rebuilt toolchain must re-check). Files live in .docker-out/stamps/.

STAMP_DIR="${REPO_ROOT:?}/.docker-out/stamps"

# Image ID of the toolchain, short. Empty when the image is missing.
stamp_image_id() {
  docker image inspect --format '{{.Id}}' "${IMAGE_NAME:?}" 2>/dev/null | sed 's/^sha256://' | cut -c1-12
}

# True when the folder Docker mounts equals HEAD: no tracked file changed,
# and no untracked file where code lives (gitignored dev settings are fine).
stamp_worktree_is_head() {
  [[ -z "$(git -C "$REPO_ROOT" status --porcelain --untracked-files=no)" ]] || return 1
  [[ -z "$(git -C "$REPO_ROOT" status --porcelain --untracked-files=all -- \
      Music_Visualizer_CK/src Music_Visualizer_CK/Music_Visualizer_CK.pde docker scripts)" ]]
}

# stamp_path <check> [<commit>]: the stamp file for that check on that commit's
# tree (default HEAD). Prints nothing if the image is missing.
stamp_path() {
  local check="$1" commit="${2:-HEAD}" tree image
  tree="$(git -C "$REPO_ROOT" rev-parse "$commit^{tree}" 2>/dev/null)" || return 0
  image="$(stamp_image_id)"
  [[ -n "$image" ]] || return 0
  echo "$STAMP_DIR/$check-$tree-$image"
}

# stamp_write <check>: record a pass for HEAD's tree.
stamp_write() {
  local path
  path="$(stamp_path "$1")"
  [[ -n "$path" ]] || return 0
  mkdir -p "$STAMP_DIR"
  date '+%Y-%m-%d %H:%M:%S' > "$path"
}

# stamp_passed <check> [<commit>]: true when that tree already passed.
stamp_passed() {
  local path
  path="$(stamp_path "$1" "${2:-HEAD}")"
  [[ -n "$path" && -f "$path" ]]
}
