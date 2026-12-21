#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/../lib/python-env.sh" || exit 1
cd "$(dirname "$0")/../.."
d=$(mktemp -d)
trap 'rm -rf "$d"' EXIT
cp Music_Visualizer_CK/src/core/BeatClock.pde "$d/BeatClock.java"
cp scripts/lanebench/ProcessingShim.java "$d/"
python3 scripts/lanebench/pde_to_java.py Music_Visualizer_CK/src/core/InstrumentLanes.pde "$d/LaneSketch.java"
cat >"$d/LiveBeat.java" <<'JAVA'
class LiveBeat {
  static void checkTempoSwitches(double bpm) {
    BeatClock clock = new BeatClock(44100);
    double period = 60 / bpm;
    double alternate = bpm < 100 ? period / 2 : period * 2;
    clock.acceptTempo(period);
    clock.locked = true;
    for (int i = 0; i < 4; i++) {
      if (i == 2) clock.unlock();
      clock.acceptTempo(alternate);
    }
    if (clock.beatPeriodSeconds != period) throw new AssertionError("brief subdivision took over");
    clock.acceptTempo(period);
    for (int i = 0; i < clock.octaveSwitchChecks; i++) {
      if (clock.beatPeriodSeconds != period) throw new AssertionError("stale votes");
      clock.acceptTempo(alternate);
    }
    if (clock.beatPeriodSeconds != alternate) throw new AssertionError("sustained change ignored");
    for (int i = 0; i < 3; i++) clock.acceptTempo(0.5);
    if (clock.beatPeriodSeconds != 0.5) throw new AssertionError("ordinary transition delayed");
  }

  public static void main(String[] args) {
    checkTempoSwitches(82.7);
    checkTempoSwitches(165.4);
    for(int size:new int[]{1024,2048}) {
      BeatClock clock=new BeatClock(44100);
      float[] block=new float[size];
      LaneSketch sketch=new LaneSketch();
      LaneSketch.InstrumentLanes lanes=sketch.new InstrumentLanes();
      LaneSketch.Audio audio=sketch.new Audio();
      audio.sampleRate=44100;
      audio.block=block;
      int hits=0, phantom=0, kicks=0;
      double kickError=0;
      double worst=0;
      for(int tick=0;tick<36*60;tick++) {
        double now=tick/60.0;
        int start=(int)(now*44100)/size*size-size;
        for(int i=0;i<size;i++) {
          double t=(start+i)/44100.0;
          double phase=t%0.5;
          block[i]=now>=24 || t<0 ? 0 : (float)(0.55*Math.sin(345*phase)*Math.exp(-24*phase)+0.012*Math.sin(1251*t));
        }
        clock.update(block,now);
        lanes.update(audio);
        if (lanes.kick.hit && now>=14) {
          if (now>=24) phantom++;
          else {
            kicks++;
            kickError=Math.max(kickError,Math.abs(now-Math.round(now*2)/2.0));
          }
        }
        if(clock.isBeat() && now>=24) phantom++;
        else if(clock.isBeat() && now>=14) {
          hits++;
          worst=Math.max(worst,Math.abs(now-Math.round(now*2)/2.0));
        }
      }
      System.out.printf("%d samples, hits=%d, worst=%.3fs, silent hits=%d%n",size,hits,worst,phantom);
      System.out.printf("Measured kicks=%d, worst delay=%.3fs%n", kicks, kickError);
      if(clock.hasTempo() || clock.isLocked() || kicks!=20 || kickError>0.10) throw new AssertionError();
      if(hits!=20 || worst>0.10 || phantom>0) throw new AssertionError();
      // Resuming after a pause must start a fresh estimate.
      for(int tick=0;tick<15*60;tick++) {
        double now=tick/60.0;
        int start=(int)(now*44100)/size*size-size;
        for(int i=0;i<size;i++) {
          double t=(start+i)/44100.0;
          double phase=t%0.6;
          block[i]=t<0 ? 0 : (float)(0.55*Math.sin(345*phase)*Math.exp(-24*phase)+0.012*Math.sin(1251*t));
        }
        clock.update(block,36+now);
      }
      System.out.printf("Resumed tempo %.1f BPM%n",clock.beatsPerMinute());
      if(Math.abs(clock.beatsPerMinute()-100)>3) throw new AssertionError();
    }
  }
}
JAVA
javac -cp "$HOME/sketchbook/libraries/minim/library/*" "$d"/*.java
java -cp "$d:$HOME/sketchbook/libraries/minim/library/*" LiveBeat
