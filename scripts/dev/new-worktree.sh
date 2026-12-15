#!/usr/bin/env bash
# Create a worktree for one agent: .worktrees/<name> on a new branch <type>/<name>
# from develop, with the gitignored dev settings copied in. See AGENTS.md.
#
#   scripts/dev/new-worktree.sh <name> <type> [base]
#   scripts/dev/new-worktree.sh astra scene
#
# type: scene, feat, fix, perf, docs or tool. base defaults to develop.
set -euo pipefail

NAME="${1:-}"
TYPE="${2:-}"
BASE="${3:-develop}"
VALID_TYPES="scene feat fix perf docs tool"

if [[ -z "$NAME" || -z "$TYPE" ]]; then
  echo "usage: $0 <name> <type> [base]   (type: $VALID_TYPES)" >&2
  exit 2
fi
if [[ ! " $VALID_TYPES " =~ " $TYPE " ]]; then
  echo "unknown type '$TYPE' (use one of: $VALID_TYPES)" >&2
  exit 2
fi
if [[ ! "$NAME" =~ ^[a-z0-9][a-z0-9-]*$ ]]; then
  echo "name must be lowercase letters, digits and hyphens: '$NAME'" >&2
  exit 2
fi

# The main folder is the first entry of `git worktree list`, even when this runs
# from inside another worktree.
MAIN_DIR="$(git worktree list --porcelain | sed -n '1s/^worktree //p')"
TREE_DIR="$MAIN_DIR/.worktrees/$NAME"
BRANCH="$TYPE/$NAME"

if [[ -e "$TREE_DIR" ]]; then
  echo "$TREE_DIR already exists" >&2
  exit 1
fi
if git show-ref --verify --quiet "refs/heads/$BRANCH"; then
  echo "branch $BRANCH already exists; to reuse it: git worktree add $TREE_DIR $BRANCH" >&2
  exit 1
fi

git worktree add -b "$BRANCH" "$TREE_DIR" "$BASE"

# Gitignored per-machine settings. A missing .devvolume means full volume.
DEV_SETTINGS=(.devvolume .devsong .devscene .devmode .resolution .devadmintoken)
for setting in "${DEV_SETTINGS[@]}"; do
  if [[ -f "$MAIN_DIR/Music_Visualizer_CK/$setting" ]]; then
    cp "$MAIN_DIR/Music_Visualizer_CK/$setting" "$TREE_DIR/Music_Visualizer_CK/"
  fi
done

echo
echo "Ready: $TREE_DIR on branch $BRANCH (from $BASE)"
echo "Process: $TREE_DIR/AGENTS.md"
