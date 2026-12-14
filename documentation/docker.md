# Docker toolchain

Compile-check and smoke-test the sketch on any OS with Docker, with no local
Processing install and no window on your screen. The image is a toolchain
(like a virtualenv): Processing 4.5.2 with its bundled JDK (the version CI
uses), the bundled contributed libraries, Xvfb (virtual screen) and a private
PulseAudio with a dummy sink. Your source is NOT baked in.

## Commands

Run from anywhere in the repo:

```bash
scripts/docker.sh build          # build the image (once, or when Processing, libs or docker/Dockerfile change)
scripts/docker.sh compile        # headless Processing --build; exit 0 = compiles
scripts/docker.sh smoke          # QUICK smoke test, same as CI; exit 0 = PASS
scripts/docker.sh smoke --full   # full input matrix, like the pre-push hook
scripts/docker.sh smoke --scenes worm,reef   # smoke test on only these scenes (names or numbers)
scripts/docker.sh speed worm,CoastGlobe      # same scene at pretend 60 and 144 fps, pictures compared; exit 0 = PASS
scripts/docker.sh lint [--warn] [files]      # frame-lint of scenes that draw every frame (host Python, no Docker)
scripts/docker.sh export         # Linux release build from HEAD: tar.gz + .deb, like the Release Build
scripts/docker.sh shell          # bash in the toolchain, repo at /src (read-only)
```

Exit codes: `0` pass, `1` compile error or smoke FAIL, `2` no result file was
written (sketch crashed or failed to compile), `3` smoke test timed out.

Output goes to `.docker-out/` (gitignored):

| File | What |
|------|------|
| `compile.log` | Processing compiler output |
| `smoketest.log` | full sketch output of the last smoke run |
| `smoketest_result` | the sketch's result file (`PASS`/`FAIL`, `scenes=`, `checks=`, `perf=`) |
| `smoketest_thread_dump.txt` | only after a timeout: `jcmd Thread.print` of the sketch JVM |
| `speed/<scene>/fps60/`, `fps144/`, `*.log` | speed-test pictures (`02.25s.png` ...) and sketch logs; see `documentation/frame_rate_independence.md` |
| `export.log` | release export + `.deb` build output |
| `MusicVisualizer-linux-amd64.tar.gz`, `music-visualizer_<version>_amd64.deb` | the release files from `export` |

## How it works

- The repo is mounted read-only at `/src`. The entrypoint copies the sketch,
  `run.sh`, `scripts/` and `web/remote/` into a throwaway `/work` and runs
  there, so source edits need no rebuild and the run cannot change your tree.
  Only `.docker-out/` is written, owned by your user.
- Per-developer state (`.devsong`, `.devscene`, `.resolution`, feature flags,
  admin token, metrics, old results) is not copied, so every run starts clean
  like CI. The smoke test plays the tracked `data/smoke-test.wav`.
- `media/` (songs, copyrighted) never enters the image: `.dockerignore` is an
  allowlist of the three files the Dockerfile copies. At run time `media/` is
  only visible through the read-only mount (for skyboxes).
- Audio is a PulseAudio null sink inside the container; host audio is never
  touched.
- The pass/fail decision comes from the first line of the result file, not
  from `run.sh`'s exit status: `run.sh` exits 0 even when scenes fail.
- The entrypoint has a watchdog (`SMOKE_TIMEOUT_SECONDS`, default 900). On a
  hang it saves a thread dump with the image's `jcmd` before stopping the
  sketch. `scripts/docker.sh` adds an outer `timeout` on every container run.
- `scripts/docker.sh` runs `docker/docker-entrypoint.sh` from the mount, so edits to
  it also need no rebuild. The image keeps a copy for `docker compose`; rebuild
  after changing it if you use compose.

## Release export and the pre-push hook

`export` builds a clean copy of HEAD (`git archive`), like CI's checkout: only
committed files go in, so bring-your-own skyboxes or songs in `media/` can
never end up in a package, and uncommitted edits are not built (it says so).
Staging rules live in `scripts/build/stage-release.sh`, which `release.yml` also
calls, so the local files match CI's (sizes within 0.01% for 2.8.0). The
version is the tag on HEAD, else `0.0.0-<date>-<sha>`, as in CI.

`bash scripts/install-git-hooks.sh` points this clone at `scripts/git-hooks/`.
The pre-push hook then runs: reserved names, compile, QUICK smoke test, and on
a tag push the release export. About 1-2 minutes, no window. Without the
image it falls back to a local `./run.sh` smoke run.

## Compose profiles (interactive)

```bash
docker compose -f docker/docker-compose.yml --profile vnc up                    # watch at vnc://localhost:5900, phone UI on :8080
docker compose -f docker/docker-compose.yml --profile host up                   # window on the host X server (Linux only)
docker compose -f docker/docker-compose.yml --profile smoke run --rm vis-smoke  # same as scripts/docker.sh smoke
```

If a host port is taken, override it: `MV_VNC_PORT=15900 MV_HTTP_PORT=18080
MV_WS_PORT=18081 docker compose -f docker/docker-compose.yml --profile vnc up`. The `vnc` and `host` profiles start in dev mode (random/default song, no file
picker). `host` shares your X socket, GPU, input devices and sound server
socket; set `HOST_UID` if your user id is not 1000. It plays through the host
sound server but changes nothing on the host. The `host` profile has not been
tested since this rework (it opens a real window).

## Notes

- Processing's portable build is x86-64 only. On Apple Silicon the image runs
  under emulation (`--platform linux/amd64`): it works but is slow.
- Rendering is software OpenGL (Mesa llvmpipe), so `perf=` numbers in the
  result are much slower than a real GPU and are not comparable with
  `perf_baseline.json`.
- The image includes `python3-pil` for the speed test's picture comparison.
- Image size is about 1.3 GB (Processing with its JDK is most of it).
