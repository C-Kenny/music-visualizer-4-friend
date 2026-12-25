#!/usr/bin/env bash
# The container side of record.sh: compile the sketch with the recorder and run it.
set -euo pipefail
export LANG=C.UTF-8 PATH="/opt/processing/lib/app/resources/jdk/bin:$PATH" DISPLAY=:99 MV_FIXED_FPS=60
BUILD=/tmp/trace; SKETCH=/tmp/sketch
mkdir -p $BUILD $SKETCH /out/traces
cp -r /src/Music_Visualizer_CK/data $SKETCH/data
jars="$(find /opt/processing/lib/app -name 'core-4*.jar' -o -name 'jogl-all*.jar' -o -name 'gluegen-rt*.jar' | paste -sd:):$(ls /src/Music_Visualizer_CK/code/*.jar "${SKETCHBOOK_LIBS:-$HOME/sketchbook/libraries}"/*/library/*.jar | paste -sd:)"
# System.nanoTime() is the one clock test mode cannot pretend, so swap it here.
sed 's/System\.nanoTime()/TraceRun.pretendNanos()/g' /src/.port/built/source/Music_Visualizer_CK.java > $BUILD/Music_Visualizer_CK.java
javap -public -cp "$jars" processing.core.PGraphics processing.opengl.PGraphicsOpenGL processing.opengl.PGraphics3D | python3 /src/web/visualizer/parity/make_recorder.py > $BUILD/TraceGraphics.java
cp /src/web/visualizer/parity/TraceRun.java $BUILD/
javac -nowarn -encoding UTF-8 -Xmaxerrs 8 -cp "$jars" -d $BUILD $BUILD/*.java 2>&1 | grep -v "^Note" || true
Xvfb :99 -screen 0 1280x720x24 -nolisten tcp >/dev/null 2>&1 &
pulseaudio --start --exit-idle-time=-1 >/dev/null 2>&1 || true
sleep 2; pactl load-module module-null-sink sink_name=dummy >/dev/null 2>&1 || true
cd $SKETCH
timeout 1500 java -Xmx3g -Djava.library.path="$(ls -d "${SKETCHBOOK_LIBS:-$HOME/sketchbook/libraries}"/*/library | paste -sd:)" -cp "$BUILD:$jars" --add-opens java.base/java.lang=ALL-UNNAMED --add-opens java.desktop/sun.awt=ALL-UNNAMED -Duser.dir=$SKETCH -Dwritten.in.full="${2:-1500}" TraceRun /out/traces "$1"
