# Optional MilkDrop playback probe

Run `bash tools/milkplay/check.sh` on Debian 13 amd64 with g++, SDL2
development files, OpenGL development files and libprojectm-dev
3.1.12-4+b2 (libprojectM.so.3, C++ API). Exit 77 means the optional
development package is absent. The sketch has no dependency on this tool.
For a local package extraction without installing projectM:

```sh
deps=$(mktemp -d)
(
  cd "$deps" || exit
  apt download libprojectm-dev=3.1.12-4+b2 libprojectm3=3.1.12-4+b2
  for f in *.deb; do dpkg-deb -x "$f" .; done
)
PREFIX="$deps/usr" bash tools/milkplay/check.sh
```

The disposable SDL offscreen process selects malformed input, then switches
to an original orbiting pentagon. Only run the included fixtures. The
timeout limits execution time but does not sandbox native code. This build
reported rejected=0 on malformed input, so the load flag alone is unreliable.
It also logged missing preset/texture directories. Neither fixture uses
external textures. The test checks selected URL, GL errors, horizontal motion
and green area under two quiet/pulse cycles of 512 stereo signed 16-bit
samples per frame. It drives synthetic PCM directly without audio devices.

Measured on Mesa 25.0.7, RX 6750 XT, GL 4.6 compatibility, 320x320:
mean green pixel counts 536, 5014, 665, 1842 and horizontal centroid
travel 127 pixels. The probe requires at least double the preceding quiet
area on each pulse and travel of at least 64 pixels.

This proves standalone playback only. Forced software rendering with SDL
offscreen crashed on this system. Keep the backend isolated. Processing
texture sharing, resize, exported builds, performance, Windows and projectM 4
remain unverified. No libraries are bundled. Review projectM LGPL terms
and transitive dependencies before redistribution.
