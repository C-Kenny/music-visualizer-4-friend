#!/usr/bin/env bash
# port.sh - translate .pde modules to TypeScript (see PdeToTs.java).
#
#   scripts/port/port.sh <out folder> [PdeName ...]     no names = every module in modules.txt
#
# Steps: flatten the sketch, let Processing generate its Java, work out which lines
# came from which .pde, then run the translator. The generated Java is cached in
# .port/ and reused while no .pde changed.
set -euo pipefail
cd "$(dirname "$0")/../.."
source scripts/dev/processing.sh
OUT="${1:?usage: port.sh <out folder> [PdeName ...]}"; shift
SKETCH=Music_Visualizer_CK
CACHE="$PWD/.port"
JAVA="$CACHE/built/source/$SKETCH.java"
mkdir -p "$CACHE"
stamp="$(find $SKETCH -name '*.pde' -print0 | sort -z | xargs -0 cat | sha1sum | cut -d' ' -f1)"
if [[ ! -f "$JAVA" || "$(cat "$CACHE/stamp" 2>/dev/null)" != "$stamp" ]]; then
  rm -rf "$CACHE/flat" "$CACHE/built"
  bash scripts/build/flatten-sketch.sh $SKETCH "$CACHE/flat/$SKETCH"
  for part in data libraries code; do ln -sfn "$PWD/$SKETCH/$part" "$CACHE/flat/$SKETCH/$part"; done
  run_processing --sketch="$CACHE/flat/$SKETCH" --output="$CACHE/built" --force --build > "$CACHE/build.log" 2>&1
  echo "$stamp" > "$CACHE/stamp"
fi
python3 scripts/port/locate.py "$CACHE/flat/$SKETCH" "$JAVA" scripts/port/modules.txt > "$CACHE/map.txt"
classpath="$(ls "$MV_LOCAL_PROCESSING"/Processing/lib/app/{core-4*,jogl-all-2*,gluegen-rt-2*}.jar $SKETCH/code/*.jar "$MV_LOCAL_SKETCHBOOK"/libraries/*/library/*.jar | grep -v natives | paste -sd:)"
opens=(); for p in api code tree util; do opens+=(--add-exports "jdk.compiler/com.sun.tools.javac.$p=ALL-UNNAMED"); done
[[ "$CACHE/PdeToTs.class" -nt scripts/port/PdeToTs.java ]] || javac "${opens[@]}" -nowarn -d "$CACHE" scripts/port/PdeToTs.java
java -Xss16m "${opens[@]}" -cp "$CACHE" PdeToTs "$JAVA" "$classpath" "$CACHE/map.txt" "$OUT" "$@"
