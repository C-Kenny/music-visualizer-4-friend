# Beat bench analysis image: Python + librosa (reference beat tracker),
# mir_eval (standard beat scoring) and ffmpeg (decoding). Keeps all of this
# off the host. Build: scripts/beatbench/run.sh build
FROM python:3.12-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg \
 && rm -rf /var/lib/apt/lists/*

COPY --from=ghcr.io/astral-sh/uv:0.9.5 /uv /usr/local/bin/uv
ENV VIRTUAL_ENV=/opt/venv
ENV PATH="/opt/venv/bin:$PATH"
RUN uv venv --no-python-downloads --seed "$VIRTUAL_ENV"

RUN pip install --no-cache-dir numpy==2.1.3 librosa==0.10.2.post1 mir_eval==0.8.2 soundfile==0.12.1

WORKDIR /bench
