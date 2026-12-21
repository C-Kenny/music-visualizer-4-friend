#!/usr/bin/env -S sh -c 'exec "$(dirname "$0")/../python" "$0" "$@"'
"""sched_sample.py - sample the draw thread's CPU and run-queue wait, and GPU busy.

Usage: python3 scripts/perf/sched_sample.py PID OUT.csv [interval_s]

Finds the JOGL animator thread (comm starts with "main-FPSAWTAnim") of the
visualizer JVM PID and writes, every interval (default 0.02 s), one row:
    wall, cpu_ns, runnable_ns, slices, state, gpu
from /proc/PID/task/TID/schedstat and /sys/class/drm/card*/device/gpu_busy_percent
(AMD; blank elsewhere). Runs until the process exits. Standard library only.

cpu_ns rising at ~1e9 per second = the draw thread never sleeps (spinning).
runnable_ns rising = it wanted a CPU and waited (CPU starvation).
"""
import glob
import os
import sys
import time


def find_draw_thread(pid, wait_s=60):
    end = time.time() + wait_s
    while time.time() < end:
        for task in glob.glob(f"/proc/{pid}/task/*"):
            try:
                with open(task + "/comm") as f:
                    if f.read().startswith("main-FPSAWTAnim"):
                        return task
            except OSError:
                pass
        if not os.path.exists(f"/proc/{pid}"):
            return None
        time.sleep(0.5)
    return None


def main():
    pid, out = sys.argv[1], sys.argv[2]
    interval = float(sys.argv[3]) if len(sys.argv) > 3 else 0.02
    task = find_draw_thread(pid)
    if not task:
        sys.exit(f"sched_sample: no draw thread in PID {pid}")
    gpu_files = glob.glob("/sys/class/drm/card*/device/gpu_busy_percent")
    with open(out, "w") as f:
        f.write("wall,cpu_ns,runnable_ns,slices,state,gpu\n")
        while True:
            try:
                with open(task + "/schedstat") as s:
                    cpu, runq, slices = s.read().split()
                with open(task + "/stat") as s:
                    state = s.read().rsplit(")", 1)[1].split()[0]
            except OSError:
                # JOGL recreates the animator thread on a fullscreen switch:
                # follow the new one while the process lives.
                task = find_draw_thread(pid, wait_s=10)
                if not task:
                    break
                f.write(f"# draw thread changed: {task}\n")
                continue
            gpu = ""
            if gpu_files:
                try:
                    with open(gpu_files[0]) as g:
                        gpu = g.read().strip()
                except OSError:
                    pass
            f.write(f"{time.time()},{cpu},{runq},{slices},{state},{gpu}\n")
            time.sleep(interval)


if __name__ == "__main__":
    main()
