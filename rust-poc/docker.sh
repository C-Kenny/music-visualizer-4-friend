#!/usr/bin/env bash
# rust-poc/docker.sh - build and test the Rust proof of concept in Docker.
#
#   rust-poc/docker.sh build          build the toolchain image (once, or when
#                                     rust-toolchain.toml or docker/Dockerfile change)
#   rust-poc/docker.sh test           cargo test (unit tests + a 12 s end-to-end run)
#   rust-poc/docker.sh clippy         cargo clippy, warnings allowed, errors fail
#   rust-poc/docker.sh fmt            cargo fmt --check
#   rust-poc/docker.sh smoke [SONG]   headless run on a song (default: the built-in
#                                     test pulse), pictures in .docker-out/rust-poc/frames
#   rust-poc/docker.sh check          test + clippy + smoke, the full headless check
#   rust-poc/docker.sh shell          bash inside the toolchain, the repo at /src (read-only;
#                                     the shaders come from Music_Visualizer_CK/data)
#
# No window, no sound card: everything runs headless. The source is mounted
# read-only; build output and the crate cache stay in .docker-out/rust-poc/
# (gitignored), so later runs are fast. Exit status is the container's: 0 = pass.
set -euo pipefail

POC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$POC_DIR/.." && pwd)"
RUST_VERSION="$(sed -n 's/^channel *= *"\(.*\)"/\1/p' "$POC_DIR/rust-toolchain.toml")"
IMAGE_NAME="${MV_RUST_IMAGE:-music-visualizer-rust:${RUST_VERSION}}"
OUT_DIR="$REPO_ROOT/.docker-out/rust-poc"
TIMEOUT_SECONDS=1800
EXIT_USAGE=64

usage() { sed -n '2,17p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; }

require_image() {
  if ! docker image inspect "$IMAGE_NAME" >/dev/null 2>&1; then
    echo "[docker.sh] image $IMAGE_NAME not found - run: rust-poc/docker.sh build" >&2
    exit 1
  fi
}

# Run a command in the toolchain as the host user. Extra mounts in EXTRA_MOUNTS.
in_container() {
  require_image
  mkdir -p "$OUT_DIR/cargo-home" "$OUT_DIR/target" "$OUT_DIR/home"
  local tty=()
  [[ -t 0 && -t 1 ]] && tty=(-it)
  timeout "$TIMEOUT_SECONDS" docker run --rm "${tty[@]}" \
    -u "$(id -u):$(id -g)" \
    -v "$REPO_ROOT:/src:ro" \
    -v "$OUT_DIR:/out" \
    "${EXTRA_MOUNTS[@]}" \
    -e HOME=/out/home \
    -e CARGO_HOME=/out/cargo-home \
    -e CARGO_TARGET_DIR=/out/target \
    -e CARGO_TERM_COLOR="${CARGO_TERM_COLOR:-auto}" \
    -w /src/rust-poc \
    "$IMAGE_NAME" bash -c "$1"
}

EXTRA_MOUNTS=()
TEST_CMD="cargo test --release --locked"
CLIPPY_CMD="cargo clippy --release --locked"

# Mounts the song read-only at /song/<name> (sets EXTRA_MOUNTS, so call it
# in this shell, not in $(...)), then prints the command that renders it.
SMOKE_CMD=""
prepare_smoke() {
  local song="${1:-}" arg name
  EXTRA_MOUNTS=()
  if [[ -z "$song" ]]; then
    arg="test-signal"
  else
    [[ -f "$song" ]] || { echo "[docker.sh] no such song: $song" >&2; exit 1; }
    name="$(basename "$song")"
    EXTRA_MOUNTS=(-v "$(cd "$(dirname "$song")" && pwd)/$name:/song/$name:ro")
    arg="/song/$name"
  fi
  # The run fails (and so does the smoke) unless the beat clock found beats.
  SMOKE_CMD="cargo build --release --locked && rm -rf /out/frames && \
    /out/target/release/music-visualizer-rs --headless --seed 1 --frames 600 --fps 60 \
      --size 1280x720 --every 60 --keys 120:t,240:p,360:P,480:F --out /out/frames \
      '$arg' | tee /out/smoke.txt && \
    ! grep -q '^beats  *0$' /out/smoke.txt"
}

cmd="${1:-}"
[[ $# -gt 0 ]] && shift
case "$cmd" in
  build)
    docker build --build-arg RUST_VERSION="$RUST_VERSION" -t "$IMAGE_NAME" "$POC_DIR/docker" "$@"
    ;;
  test)   in_container "$TEST_CMD" ;;
  clippy) in_container "$CLIPPY_CMD" ;;
  fmt)    in_container "cargo fmt --check" ;;
  smoke)
    prepare_smoke "${1:-}"
    in_container "$SMOKE_CMD"
    echo "[docker.sh] pictures: $OUT_DIR/frames"
    ;;
  check)
    in_container "$TEST_CMD && $CLIPPY_CMD"
    prepare_smoke ""
    in_container "$SMOKE_CMD"
    echo "[docker.sh] PASS: tests, clippy and smoke (pictures: $OUT_DIR/frames)"
    ;;
  shell)  in_container "bash" ;;
  -h|--help|help|"") usage ;;
  *) echo "[docker.sh] unknown command: $cmd" >&2; usage >&2; exit "$EXIT_USAGE" ;;
esac
