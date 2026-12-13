#!/usr/bin/env bash
# install-git-hooks.sh - use the repo's own hooks (scripts/git-hooks/).
#
# Sets core.hooksPath for THIS clone only (it never touches global git config),
# so hook changes arrive with `git pull` instead of living untracked in
# .git/hooks. Undo with: git config --unset core.hooksPath
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
chmod +x scripts/git-hooks/*
git config core.hooksPath scripts/git-hooks
echo "[hooks] this clone now uses scripts/git-hooks/ ($(ls scripts/git-hooks | tr '\n' ' '))"
if ! docker image inspect music-visualizer-toolchain:4.5.2 >/dev/null 2>&1; then
  echo "[hooks] tip: run 'scripts/docker.sh build' once so pre-push checks run headless in Docker"
fi
