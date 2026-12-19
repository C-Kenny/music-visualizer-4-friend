#!/usr/bin/env bash
# Headless 20-second draw interval capture. Only the disposable copy has markers.
set -euo pipefail
cd "$(dirname "$0")/../.."
scene=${1:-OriginalScene}
[[ $scene =~ ^[A-Za-z0-9_]+$ ]] || exit 64
if [[ ! -f /.dockerenv || $PWD != /src ]]; then
  exec scripts/docker.sh shell /src/scripts/test/frame-capture.sh "$scene"
fi
# Load the image staging helpers without running its command dispatcher.
source <(sed '/^case "\$MODE" in$/,$d' docker/docker-entrypoint.sh)
stage_work_tree
start_dummy_audio
start_virtual_screen
cd "$WORK_DIR"
out=$(mktemp -d /out/frames-XXXXXXXX)
trap 'chown -R "$HOST_UID:$HOST_GID" "$out"' EXIT
echo "$scene" > "$SKETCH_NAME/.devscene"
echo "$PWD/$SKETCH_NAME/data/smoke-test.wav" > "$SKETCH_NAME/.devsong"
touch "$SKETCH_NAME/.devmode"
file="$SKETCH_NAME/$SKETCH_NAME.pde"
grep -qx 'void draw() {' "$file"
sed -i '/^void draw() {$/a\  if (frameCount >= 100 && markDrawInterval()) { exit(); return; }' "$file"
cat >> "$file" <<'PDE'

class DrawInterval extends jdk.jfr.Event {
  int number;
}
DrawInterval drawInterval;
long firstMark;
boolean markDrawInterval() {
  if (drawInterval == null) {
    drawInterval = new DrawInterval();
    firstMark = System.nanoTime();
  } else {
    drawInterval.end();
    drawInterval.commit();
    if (System.nanoTime() - firstMark >= 20000000000L) return true;
  }
  drawInterval.number = frameCount;
  drawInterval.begin();
  return false;
}
PDE
export MV_FIXED_FPS=60
export JDK_JAVA_OPTIONS="-Xlog:gc*:file=$out/gc-%p.log:uptime,tags -XX:StartFlightRecording=filename=$out/frames.jfr,settings=profile,dumponexit=true"
echo "Capture in .docker-out/${out##*/}"
timeout 300 ./run.sh --resolution=640x360 > "$out/run.log" 2>&1
unset JDK_JAVA_OPTIONS
grep -m1 'DEVSCENE: starting on' "$out/run.log"
java scripts/test/FrameReport.java "$out/frames.jfr" | tee "$out/report.txt"
