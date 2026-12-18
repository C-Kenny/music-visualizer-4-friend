#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
d=$(mktemp -d)
trap 'rm -rf "$d"' EXIT
cp Music_Visualizer_CK/src/core/BeatClock.pde "$d/BeatClock.java"
cat >"$d/LiveBeat.java" <<'JAVA'
class LiveBeat {
  public static void main(String[] args) {
    for(int size:new int[]{1024,2048}) {
      BeatClock clock=new BeatClock(44100);
      float[] block=new float[size];
      int hits=0, phantom=0;
      double worst=0;
      for(int tick=0;tick<36*60;tick++) {
        double now=tick/60.0;
        int start=(int)(now*44100)/size*size;
        for(int i=0;i<size;i++) {
          double t=(start+i)/44100.0;
          double phase=t%0.5;
          block[i]=now>=24 ? 0 : (float)(0.55*Math.sin(345*phase)*Math.exp(-24*phase)+0.012*Math.sin(1251*t));
        }
        clock.update(block,now);
        if(clock.isBeat() && now>=24) phantom++;
        else if(clock.isBeat() && now>=14) {
          hits++;
          worst=Math.max(worst,Math.abs(now-Math.round(now*2)/2.0));
        }
      }
      System.out.printf("%d samples, hits=%d, worst=%.3fs, silent hits=%d%n",size,hits,worst,phantom);
      if(hits<19 || hits>21 || worst>0.10 || phantom>0) throw new AssertionError();
    }
  }
}
JAVA
javac -cp "$HOME/sketchbook/libraries/minim/library/*" "$d"/*.java
java -cp "$d:$HOME/sketchbook/libraries/minim/library/*" LiveBeat

