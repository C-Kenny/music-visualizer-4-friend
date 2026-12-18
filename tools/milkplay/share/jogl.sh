#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
ulimit -c 0
tmp=$(mktemp -d)
trap 'rm -f "$tmp"/{Bridge.class,libbridge.so,launch}; rmdir "$tmp" || echo "See diagnostics in $tmp"' EXIT
jdk=$(dirname "$(dirname "$(readlink -f "$(command -v javac)")")")
libs=${PROCESSING_LIBS:-/snap/processing/current/opt/processing/lib/app}
export CLASSPATH="$tmp:$libs/*"
javac -proc:none -d "$tmp" Bridge.java
g++ -O2 -Wall -std=c++17 -fPIC -shared -I"$jdk/include" -I"$jdk/include/linux" bridge.cpp -lEGL -lGL -o "$tmp/libbridge.so"
cat > "$tmp/launch" <<'LAUNCH'
#!/bin/bash
unset EGL_PLATFORM
exec java -Djava.library.path="$(dirname "$0")" -XX:ErrorFile="$(dirname "$0")/jvm.log" Bridge "$@"
LAUNCH
chmod +x "$tmp/launch"
export MV_BENCH_JOGL="$tmp/launch" MV_BENCH_FRAMES=144
bash run.sh
