"""Remix static MilkDrop wave controls into Preset Lab JSON, or vice versa."""
import argparse
import colorsys
import json
import math
import os
from pathlib import Path
import re
import sys
import tempfile

BOUNDS = dict(speed=(0, 3), hue=(0, 1), density=(2, 24), twist=(-3, 3), glow=(0, 2))
MARKER = "// PresetLab-v1 "
LIMIT = 1024 * 1024


def unique(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError("duplicate field")
    return result


def read_scene(source):
    scene = json.loads(source, object_pairs_hook=unique)
    if not isinstance(scene, dict) or (scene.keys() - {"blend"}) != set(BOUNDS) | {"version", "mode"}:
        raise ValueError("expected version, mode, speed, hue, density, twist, glow")
    if type(scene["version"]) is not int or scene["version"] != 1:
        raise ValueError("expected integer version 1")
    if scene["mode"] not in ("tunnel", "alternate"):
        raise ValueError("invalid mode")
    for key, (low, high) in BOUNDS.items():
        if type(scene[key]) not in (int, float) or not low <= scene[key] <= high:
            raise ValueError(f"expected {key} in [{low}, {high}]")
    blend = scene.get("blend", 0)
    if type(blend) not in (int, float) or not 0 <= blend <= 1:
        raise ValueError("expected blend in [0, 1]")
    return scene


def wave_fields(scene):
    rgb = colorsys.hsv_to_rgb(scene["hue"], 0.85, 1)
    fields = dict(nWaveMode=0 if scene["mode"] == "tunnel" else 6,
                  fWaveAlpha=scene["glow"] / 2, fWaveScale=scene["density"] / 8,
                  zoom=1 + scene["speed"] / 100, rot=scene["twist"] / 100,
                  wave_r=rgb[0], wave_g=rgb[1], wave_b=rgb[2])
    return {k: format(v, ".10g") for k, v in fields.items()}


def export_wave(source):
    scene = read_scene(source)
    body = "".join(f"{k}={v}\n" for k, v in wave_fields(scene).items())
    # RGB alone cannot distinguish hue 0 from hue 1.
    return "[preset00]\n" + body + MARKER + json.dumps(scene, separators=(",", ":")) + "\n"


def import_wave(source):
    fields = dict(nwavemode=0, fwavealpha=0.5, fwavescale=1, zoom=1.01,
                  rot=0, wave_r=1, wave_g=1, wave_b=1)
    seen = set()
    versions = set()
    header = False
    metadata = None
    for number, line in enumerate(source.splitlines(), 1):
        line = line.strip()
        if line.startswith(MARKER):
            metadata = line[len(MARKER):] if metadata is None else ""
            continue
        if not line or line.startswith(("//", ";")):
            continue
        if not header and line.lower() == "[preset00]":
            header = True
            continue
        key, sep, value = line.partition("=")
        key = key.strip().lower()
        if not header and sep and key in {
                "milkdrop_preset_version", "psversion", "psversion_warp", "psversion_comp"}:
            if key in versions or not re.fullmatch(r"[0-9]{1,4}", value.strip()):
                raise ValueError(f"line {number}: duplicate or invalid {key}")
            versions.add(key)
            print(f"line {number}: metadata discarded {key}={value.strip()}", file=sys.stderr)
            continue
        if header and re.fullmatch(r"(?:per_frame_[0-9]{1,6}|wavecode_[0-9]{1,6}_)", line.lower()):
            print(f"line {number}: discarded incomplete statement {key}", file=sys.stderr)
            continue
        if not header or not sep or not re.fullmatch(r"[a-z0-9_]{1,100}", key):
            raise ValueError(f"expected [preset00] then assignments at line {number}")
        if key not in fields:
            print(f"line {number}: unsupported, discarded {key}", file=sys.stderr)
            continue
        if key in seen or not re.fullmatch(r"[+\-]?[0-9.eE+\-]{1,40}", value.strip()):
            raise ValueError(f"line {number}: duplicate or invalid {key}")
        seen.add(key)
        try:
            fields[key] = float(value)
        except ValueError:
            raise ValueError(f"line {number}: invalid number for {key}") from None
        if not math.isfinite(fields[key]):
            raise ValueError(f"line {number}: non-finite {key}")
    if not seen:
        raise ValueError("no supported static wave or motion controls")
    if metadata is not None:
        # Restore precision only when all mapped assignments still agree.
        try:
            if len(metadata) > 4096:
                raise ValueError("oversized metadata")
            original = read_scene(metadata)
            if seen == fields.keys() and all(fields[k.lower()] == float(v)
                                             for k, v in wave_fields(original).items()):
                print("Restored Preset Lab controls from comment.", file=sys.stderr)
                return json.dumps(original, indent=2, allow_nan=False) + "\n"
        except (ValueError, RecursionError):
            pass
        print("Ignored invalid or stale Preset Lab comment.", file=sys.stderr)
    for key in fields.keys() - seen:
        print(f"default {key}={fields[key]}", file=sys.stderr)

    def bounded(key, value, low, high):
        if not low <= value <= high:
            print(f"clipped {key} to [{low}, {high}]", file=sys.stderr)
        return min(high, max(low, value))

    rgb = [bounded(k, fields[k], 0, 1) for k in ("wave_r", "wave_g", "wave_b")]
    scene = dict(version=1, mode="tunnel" if fields["nwavemode"] == 0 else "alternate",
                 speed=(fields["zoom"] - 1) * 100, twist=fields["rot"] * 100,
                 density=fields["fwavescale"] * 8, glow=fields["fwavealpha"] * 2,
                 hue=colorsys.rgb_to_hsv(*rgb)[0])
    for key, limits in BOUNDS.items():
        scene[key] = round(bounded(key, scene[key], *limits), 8)
    return json.dumps(scene, indent=2, allow_nan=False) + "\n"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--allow-lossy", action="store_true", help="write a new approximate remix")
    args = parser.parse_args()
    converters = {(".milk", ".json"): import_wave, (".json", ".milk"): export_wave}
    convert = converters.get((args.source.suffix.lower(), args.output.suffix.lower()))
    if not convert or not args.source.is_file():
        parser.error("expected a regular file and opposite .milk / .json extensions")
    try:
        with args.source.open("rb") as stream:
            data = stream.read(LIMIT + 1)
        if len(data) > LIMIT or b"\0" in data:
            raise ValueError("input exceeds 1 MiB or contains NUL")
        print("Approximation only. Geometry, audio mapping, saturation and brightness "
              "will change. Player compatibility unverified.", file=sys.stderr)
        # Preserve invalid bytes as surrogates only in .milk. All recognized
        # tokens use ASCII validation; unsupported values never reach JSON.
        errors = "surrogateescape" if convert is import_wave else "strict"
        source = data.decode("utf-8-sig", errors=errors)
        if re.search(r"[\udc80-\udcff]", source):
            print("Non-UTF-8 bytes detected, only ASCII controls can be used.", file=sys.stderr)
        result = convert(source)
        if not args.allow_lossy:
            parser.error("review diagnostics and pass --allow-lossy to write")
        with tempfile.NamedTemporaryFile(dir=args.output.parent) as temp:
            temp.write(result.encode())
            temp.flush()
            os.link(temp.name, args.output)
    except (ValueError, OSError, RecursionError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
