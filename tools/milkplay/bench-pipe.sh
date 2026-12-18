#!/usr/bin/env bash
# Includes Java's real host-side pipe and copy. Excludes texture upload and display.
set -euo pipefail
cd "$(dirname "$0")/../.."
helper=$(bash tools/milkplay/build.sh)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
{
cat <<'JAVA'
import java.io.*;
import java.nio.file.*;
import java.util.*;
class PipeBench {
  class AudioBuffer {
    float[] samples = new float[512];
    int size() {return samples.length;}
    float get(int i) {return samples[i];}
  }
JAVA
cat Music_Visualizer_CK/src/core/MilkFramePipe.pde
cat <<'JAVA'
  void runCase(String helper, Path file) throws Exception {
    MilkFramePipe pipe = new MilkFramePipe(helper, file);
    AudioBuffer quiet = new AudioBuffer(), pulse = new AudioBuffer();
    for (int i=0; i<512; i++) pulse.samples[i]=(float)(0.65*Math.sin(i*Math.PI/64));
    int[] pixels = new int[pipe.cols*pipe.rows];
    long[] times = new long[240];
    int changes=0;
    long last=0;
    pipe.start();
    try {
      for(int i=-30; i<times.length; i++) {
        AudioBuffer pcm = (i+30)%30<15 ? quiet : pulse;
        long start=System.nanoTime();
        pipe.submitStereo(pcm,pcm);
        while(!pipe.copyFrame(pixels)) {
          if(pipe.unhealthy()) throw new IOException(pipe.failure);
          java.util.concurrent.locks.LockSupport.parkNanos(50000);
        }
        if (i<0) continue;
        times[i]=System.nanoTime()-start;
        long hash=0;
        for(int j=0;j<pixels.length;j+=1021) hash=hash*31+(pixels[j]&0xffffff);
        if(i>0 && hash!=last) changes++;
        last=hash;
      }
    } finally {
      pipe.shutdown();
      pipe.join(3000);
    }
    if(pipe.isAlive() || changes==0) throw new IOException("Worker leak or static output");
    Arrays.sort(times);
    System.out.printf(Locale.ROOT,
        "%dx%d mean FPS %.1f p50 %.3f p95 %.3f p99 %.3f max %.3f ms missed144 %d missed60 %d changed %d%n",
        pipe.cols,pipe.rows,1e9/Arrays.stream(times).average().getAsDouble(),
        times[119]/1e6,times[227]/1e6,times[237]/1e6,times[239]/1e6,
        Arrays.stream(times).filter(t->t>1e9/144).count(),
        Arrays.stream(times).filter(t->t>1e9/60).count(),changes);
  }
  public static void main(String[] args) throws Exception {
    for(int i=1;i<args.length;i++) new PipeBench().runCase(args[0],Path.of(args[i]));
  }
}
JAVA
} > "$tmp/PipeBench.java"
javac "$tmp/PipeBench.java"
if (( $# == 0 )); then set -- tools/milkplay/orbit.milk; fi
for size in 1280x720 1920x1080 2560x1440 3840x2160; do
  MV_MILK_SIZE="$size" java -Xmx512m -cp "$tmp" PipeBench "$helper" "$@"
done
