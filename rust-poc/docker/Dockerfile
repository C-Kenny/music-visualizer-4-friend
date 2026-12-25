# Dockerfile - Rust toolchain for the Rust proof of concept (rust-poc/).
#
# Like the Processing image (docker/Dockerfile at the repo root), it holds only
# the toolchain: Debian 13, the pinned Rust version and the system libraries the
# crates link against. The source is NOT baked in: rust-poc/docker.sh mounts it
# read-only at /src and keeps build output and the crate cache in
# .docker-out/rust-poc/, so code edits need no rebuild.
#
#   rust-poc/docker.sh build | test | clippy | smoke | shell

FROM debian:trixie-slim

# Set from rust-toolchain.toml by docker.sh, so host and image always agree.
ARG RUST_VERSION=1.100.1

ENV DEBIAN_FRONTEND=noninteractive \
    RUSTUP_HOME=/usr/local/rustup \
    CARGO_HOME=/usr/local/cargo \
    PATH=/usr/local/cargo/bin:$PATH

# build-essential + pkg-config: the C side of cpal (ALSA) and gilrs (udev).
# fonts-dejavu-core: the HUD's monospace font (what Processing's
# "Monospaced" is on Debian), so headless pictures have their text.
# mesa-vulkan-drivers + libegl1: Mesa's software GPU (llvmpipe / lavapipe),
# so the headless renders and tests draw with wgpu without a graphics card.
RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates curl build-essential pkg-config \
      libasound2-dev libudev-dev fonts-dejavu-core \
      mesa-vulkan-drivers libegl1 libgl1-mesa-dri \
    && rm -rf /var/lib/apt/lists/*

# Toolchain readable by any user: docker.sh runs as the host user, so files
# it writes into .docker-out/ are yours, not root's.
RUN curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs \
      | sh -s -- -y --no-modify-path --profile minimal \
          --default-toolchain "${RUST_VERSION}" --component clippy,rustfmt \
    && chmod -R a+rX "$RUSTUP_HOME" "$CARGO_HOME" \
    && rustc --version && cargo --version
