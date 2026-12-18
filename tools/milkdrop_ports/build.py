#!/usr/bin/env python3
"""Build our scene ports into MilkDrop presets.

    python3 tools/milkdrop_ports/build.py [PORT ...]     # default: every port folder

Each port is a folder here (see documentation/handoff/milkdrop_scene_ports.md):
    preset.ini      title=..., then MilkDrop settings overriding NEUTRAL below
    per_frame.eel   per-frame code (optional), one statement per line
    per_frame_init.eel  run once when the preset starts (optional)
    warp.hlsl       warp shader body (optional; default: black, no feedback)
    comp.hlsl       composite shader (required)
    #include "file" in a shader pastes a file (path relative to the port)
Output: Music_Visualizer_CK/data/milkdrop/Our scenes/<title>.milk, the file
format MilkDrop 2 writes (version 201, pixel shader model 2).
"""
import pathlib, re, sys

HERE = pathlib.Path(__file__).resolve().parent
OUT = HERE.parent.parent / "Music_Visualizer_CK" / "data" / "milkdrop" / "Our scenes"

# Everything MilkDrop would draw on its own is off, so the shaders alone make
# the picture. A port turns things back on in its preset.ini.
NEUTRAL = {
    "fRating": "4.000", "fGammaAdj": "1.000", "fDecay": "0.000",
    "fVideoEchoZoom": "1.000", "fVideoEchoAlpha": "0.000", "nVideoEchoOrientation": "0",
    "nWaveMode": "0", "bAdditiveWaves": "0", "bWaveDots": "0", "bWaveThick": "0",
    "bModWaveAlphaByVolume": "0", "bMaximizeWaveColor": "0", "bTexWrap": "1",
    "bDarkenCenter": "0", "bRedBlueStereo": "0", "bBrighten": "0", "bDarken": "0",
    "bSolarize": "0", "bInvert": "0", "fWaveAlpha": "0.000", "fWaveScale": "1.000",
    "fWaveSmoothing": "0.500", "fWaveParam": "0.000", "fModWaveAlphaStart": "0.750",
    "fModWaveAlphaEnd": "0.950", "fWarpAnimSpeed": "1.000", "fWarpScale": "1.000",
    "fZoomExponent": "1.000", "fShader": "0.000", "zoom": "1.000", "rot": "0.000",
    "cx": "0.500", "cy": "0.500", "dx": "0.000", "dy": "0.000", "warp": "0.000",
    "sx": "1.000", "sy": "1.000", "wave_r": "1.000", "wave_g": "1.000", "wave_b": "1.000",
    "wave_x": "0.500", "wave_y": "0.500", "ob_size": "0.000", "ob_r": "0.000", "ob_g": "0.000",
    "ob_b": "0.000", "ob_a": "0.000", "ib_size": "0.000", "ib_r": "0.000", "ib_g": "0.000",
    "ib_b": "0.000", "ib_a": "0.000", "nMotionVectorsX": "0.000", "nMotionVectorsY": "0.000",
    "mv_dx": "0.000", "mv_dy": "0.000", "mv_l": "0.000", "mv_r": "0.000", "mv_g": "0.000",
    "mv_b": "0.000", "mv_a": "0.000", "b1n": "0.000", "b2n": "0.000", "b3n": "0.000",
    "b1x": "1.000", "b2x": "1.000", "b3x": "1.000", "b1ed": "0.250",
}
# "ret = 0;" is valid HLSL but projectM 4 then draws nothing, silently:
# always build the full float3.
WHOLE_WITH_POINT = re.compile(r"(?<![\w.])\d+\.0+(?![\d])")
BLACK_WARP = "shader_body\n{\n    ret = float3(0, 0, 0);\n}\n"


def code_lines(path):
    """Statements of an .eel file: comments and blank lines dropped, each must end in ';'."""
    if not path.exists():
        return []
    lines = []
    for n, raw in enumerate(path.read_text().splitlines(), 1):
        line = raw.split("//", 1)[0].strip()
        if not line:
            continue
        if not line.endswith(";"):
            # MilkDrop glues lines together; projectM 4 parses them one by one.
            # One whole statement per line keeps both engines happy.
            raise SystemExit(f"{path}:{n}: end every statement with ';' on its own line")
        lines.append(line)
    return lines


INCLUDE = re.compile(r'^\s*#include\s+"([^"]+)"\s*$')


def include(text, folder):
    """Replace #include "file" lines (relative to the port folder) with the
    file, so two flavours of one scene share their maths."""
    out = []
    for line in text.splitlines():
        m = INCLUDE.match(line)
        out.append((folder / m.group(1)).read_text().rstrip("\n") if m else line)
    return "\n".join(out) + "\n"


def build(folder):
    ini = {}
    for raw in (folder / "preset.ini").read_text().splitlines():
        line = raw.split(";", 1)[0].strip()
        if line and not line.startswith("#"):
            key, _, value = line.partition("=")
            ini[key.strip()] = value.strip()
    title = ini.pop("title", folder.name)
    unknown = sorted(set(ini) - set(NEUTRAL))
    if unknown:
        raise SystemExit(f"{folder}/preset.ini: unknown settings {unknown}")
    settings = dict(NEUTRAL, **ini)

    out = ["MILKDROP_PRESET_VERSION=201", "PSVERSION=2", "PSVERSION_WARP=2", "PSVERSION_COMP=2", "[preset00]"]
    out += [f"{k}={v}" for k, v in settings.items()]
    for i, line in enumerate(code_lines(folder / "per_frame_init.eel"), 1):
        out.append(f"per_frame_init_{i}={line}")
    for i, line in enumerate(code_lines(folder / "per_frame.eel"), 1):
        out.append(f"per_frame_{i}={line}")
    warp = include((folder / "warp.hlsl").read_text(), folder) if (folder / "warp.hlsl").exists() else BLACK_WARP
    comp = include((folder / "comp.hlsl").read_text(), folder)
    for name, text in (("warp", warp), ("comp", comp)):
        if "shader_body" not in text:
            raise SystemExit(f"{folder}/{name}.hlsl: needs a shader_body block")
        for n, line in enumerate(text.splitlines(), 1):
            code = line.split("//", 1)[0]
            if WHOLE_WITH_POINT.search(code):
                # projectM 3.1.12 turns "1.0" into something GLSL rejects
                # ("could not implicitly convert"); "1" works on both engines.
                raise SystemExit(f"{folder}/{name}.hlsl:{n}: write whole numbers without .0 ({code.strip()})")
        for i, line in enumerate(text.rstrip("\n").splitlines(), 1):
            out.append(f"{name}_{i}=`{line.rstrip()}")
    if not re.fullmatch(r"[A-Za-z0-9 ,.'()+-]+", title):
        raise SystemExit(f"{folder}: title must be a plain file name")
    OUT.mkdir(parents=True, exist_ok=True)
    target = OUT / f"{title}.milk"
    target.write_bytes(("\n".join(out) + "\n").encode("ascii"))
    return target


def main():
    names = sys.argv[1:] or sorted(p.name for p in HERE.iterdir() if (p / "preset.ini").exists())
    for name in names:
        print(build(HERE / name))


if __name__ == "__main__":
    main()
