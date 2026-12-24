# Dockerfile - reusable Processing 4.5.2 toolchain for the visualizer.
#
# The image holds only the toolchain: Processing (with its bundled JDK), the
# contributed libraries, a virtual screen (Xvfb) and a dummy sound server. The
# sketch source is NOT baked in: scripts/docker.sh bind-mounts the working tree
# read-only at /src, so code changes need no rebuild (like a virtualenv).
# Rebuild only when Processing, the bundled libraries or system packages change.
#
#   scripts/docker.sh build | compile | smoke     (see documentation/docker.md)

FROM ubuntu:24.04

ARG PROCESSING_VERSION=4.5.2
ARG PROCESSING_BUILD=1313

ENV DEBIAN_FRONTEND=noninteractive \
    GSETTINGS_BACKEND=memory \
    SKETCHBOOK_LIBS=/root/sketchbook/libraries \
    PATH=/opt/processing/bin:/opt/processing/lib/app/resources/jdk/bin:$PATH

# No system Java: Processing ships its own JDK (lib/app/resources/jdk), which
# both compiles and runs the sketch and also provides jcmd for thread dumps.
RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates wget unzip bash rsync \
      xvfb x11vnc xauth \
      pulseaudio pulseaudio-utils \
      libgl1-mesa-dri libglu1-mesa libgl1 libegl1 \
      libxrender1 libxtst6 libxi6 libxrandr2 libxcursor1 libxinerama1 libxext6 \
      libfreetype6 libfontconfig1 \
      gsettings-desktop-schemas libglib2.0-bin \
      procps \
    && glib-compile-schemas /usr/share/glib-2.0/schemas/ \
    && rm -rf /var/lib/apt/lists/*

# Processing portable build. Same release CI installs (.github/workflows/smoke-test.yml).
RUN wget -q "https://github.com/processing/processing4/releases/download/processing-${PROCESSING_BUILD}-${PROCESSING_VERSION}/processing-${PROCESSING_VERSION}-linux-x64-portable.zip" \
        -O /tmp/processing.zip \
    && unzip -q /tmp/processing.zip -d /opt \
    && mv /opt/Processing /opt/processing \
    && chmod +x /opt/processing/bin/Processing \
    && ln -sf Processing /opt/processing/bin/processing \
    && rm /tmp/processing.zip

# Contributed libraries into /root/sketchbook/libraries (bundled zips, no network).
COPY Music_Visualizer_CK/libraries /opt/mv-toolchain/Music_Visualizer_CK/libraries
COPY scripts/build/ci-install-libs.sh /opt/mv-toolchain/scripts/build/ci-install-libs.sh
RUN bash /opt/mv-toolchain/scripts/build/ci-install-libs.sh

# Picture comparison for the speed test (scripts/test/speed-compare.py).
# Its own layer at the end so adding it reused every layer above.
RUN apt-get update && apt-get install -y --no-install-recommends python3 \
    && rm -rf /var/lib/apt/lists/*

COPY --from=ghcr.io/astral-sh/uv:0.9.5 /uv /usr/local/bin/uv
ENV VIRTUAL_ENV=/opt/venv
ENV PATH="/opt/venv/bin:$PATH"
RUN uv venv --no-python-downloads "$VIRTUAL_ENV" && uv pip install --no-cache pillow==11.3.0

# OCR for scripts/docker.sh screenshot: scripts/test/screenshot-guard.py reads
# each picture and fails it on paths, audio file names or the user's names.
# Its own layer at the end, like python3 above, so adding it reused every
# layer before it.
RUN apt-get update && apt-get install -y --no-install-recommends tesseract-ocr tesseract-ocr-eng fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/*

# Default entrypoint for docker compose. scripts/docker.sh uses the copy in the
# mounted tree instead, so edits to the entrypoint also need no rebuild.
COPY docker/docker-entrypoint.sh /usr/local/bin/mv-entrypoint
RUN chmod +x /usr/local/bin/mv-entrypoint

WORKDIR /work
EXPOSE 8080 8081 5900
ENTRYPOINT ["/usr/local/bin/mv-entrypoint"]
CMD ["vnc"]
