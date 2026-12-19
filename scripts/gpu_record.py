#!/usr/bin/env python3
"""Record Linux AMD device counters locally. No elevated access or dependencies."""
import argparse
import csv
import datetime
import os
from pathlib import Path
import time

DRM = Path("/sys/class/drm")
COLUMNS = {
    "gpu_busy_pct": "gpu_busy_percent",
    "memory_busy_pct": "mem_busy_percent",
    "vram_used_bytes": "mem_info_vram_used",
    "temperature_millidegrees_c": "hwmon/hwmon*/temp1_input",
    "power_microwatts": "hwmon/hwmon*/power1_average",
}


def read_counter(path):
    if path is not None:
        try:
            return int(path.read_text())
        except (OSError, ValueError):
            pass
    return None


def record(device, seconds, output):
    counters = [next(device.glob(pattern), None) for pattern in COLUMNS.values()]
    output.parent.mkdir(parents=True, exist_ok=True)
    with output.open("x", newline="", buffering=1) as stream:
        writer = csv.writer(stream)
        writer.writerow(["epoch_ms", *COLUMNS])
        deadline = time.monotonic() + seconds
        while time.monotonic() < deadline:
            row = [read_counter(p) for p in counters]
            if row[0] is None:
                raise SystemExit("GPU counter unavailable. Check the device and permissions.")
            writer.writerow([time.time_ns() // 1_000_000, *row])
            time.sleep(0.25)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--seconds", type=int, default=600, help="duration in seconds (default 600)")
    parser.add_argument("--card", help="DRM device, e.g. card0")
    args = parser.parse_args()
    if args.seconds < 1:
        parser.error("duration must be positive")
    devices = {}
    for card in DRM.glob("card[0-9]*"):
        device = card / "device"
        if not card.name[4:].isdigit() or not (device / "gpu_busy_percent").is_file():
            continue
        try:
            if (device / "vendor").read_text().strip() == "0x1002":
                devices[card.name] = device
        except OSError:
            continue
    if not devices:
        parser.error("no AMD GPU with Linux busy counters found")
    if args.card is None and len(devices) == 1:
        args.card = next(iter(devices))
    if args.card not in devices:
        parser.error("choose --card from " + ", ".join(sorted(devices)))
    stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M%S")
    output = Path("profiles") / f"gpu-{args.card}-{stamp}-{os.getpid()}.csv"
    print(f"Recording device-wide counters to {output} for {args.seconds}s. Ctrl+C stops recording.")
    try:
        record(devices[args.card], args.seconds, output)
    except KeyboardInterrupt:
        print("Recording stopped.")


if __name__ == "__main__":
    main()
