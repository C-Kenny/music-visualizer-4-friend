#!/usr/bin/env python3
"""Check the They Dont Know Blender outputs without running Blender.

Run from the project root: python3 tools/they_dont_know_check.py
The generator (tools/they_dont_know.py) is the source of truth; this only
re-reads the files the way TheyDontKnowScene.pde does and proves the asset
contract still holds: triangles only, Y up, no UVs, one normal per vertex,
vertex colours, pivots/bounds matching the manifest, inside the budget.
"""
import json
import math
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / 'Music_Visualizer_CK/data/theydontknow'
MESHES = DATA / 'meshes'
BUDGET = 50000


def check_obj(path, entry):
    positions, normals, faces = [], [], []
    for line in path.read_text(encoding='ascii').splitlines():
        if line.startswith('v '):
            fields = line.split()
            assert len(fields) == 7, f'{path.name}: vertex needs x y z r g b, got {line}'
            positions.append(tuple(float(v) for v in fields[1:]))
            for colour in fields[4:7]:
                assert 0 <= float(colour) <= 1, f'{path.name}: colour out of range'
        elif line.startswith('vn '):
            fields = line.split()
            normal = tuple(float(v) for v in fields[1:])
            assert abs(math.sqrt(sum(v * v for v in normal)) - 1) < 0.02, \
                f'{path.name}: normal is not a unit vector'
            normals.append(normal)
        elif line.startswith('f '):
            corners = line.split()[1:]
            assert len(corners) == 3, f'{path.name}: not a triangle: {line}'
            for corner in corners:
                parts = corner.split('/')
                assert len(parts) == 3 and parts[0] == parts[2] and parts[1] == '', \
                    f'{path.name}: unexpected face index {corner}'
                faces.append(int(parts[0]))
        elif line.startswith(('vt ', 'usemtl ', 'mtllib ', 's ')):
            raise AssertionError(f'{path.name}: no UVs, materials or smooth groups expected: {line}')
    assert len(positions) == len(normals), f'{path.name}: need one normal per vertex'
    assert positions and faces, f'{path.name}: empty file'
    assert min(faces) >= 1 and max(faces) <= len(positions), f'{path.name}: face index out of range'
    assert len(faces) == 3 * entry['triangles'], f'{path.name}: triangle count differs from manifest'
    assert len(positions) == entry['vertices'], f'{path.name}: vertex count differs from manifest'
    assert entry['emissive'] == (entry['kind'] == 1), f'{path.name}: emissive flag disagrees with kind'

    lows = [min(p[i] for p in positions) for i in range(3)]
    highs = [max(p[i] for p in positions) for i in range(3)]
    for axis in range(3):
        assert abs(lows[axis] - entry['bounds_min'][axis]) < 0.002, \
            f'{path.name}: axis {axis} lower bound differs from manifest'
        assert abs(highs[axis] - entry['bounds_max'][axis]) < 0.002, \
            f'{path.name}: axis {axis} upper bound differs from manifest'
    # Y up: the room rises above the floor, and local figures start near y=0.
    assert highs[1] > lows[1], f'{path.name}: no vertical extent'
    if entry['local']:
        assert abs(lows[0]) < 2 and abs(lows[2]) < 2, f'{path.name}: local part is in world coordinates'


def main():
    manifest = json.loads((DATA / 'theydontknow.json').read_text())
    assert manifest['units'] == 'm' and manifest['up'] == '+Y'
    assert manifest['audience'] == '+Z' and manifest['floor_y'] == 0.0
    assert manifest['generator'] == 'tools/they_dont_know.py'
    for name, entry in manifest['files'].items():
        check_obj(MESHES / entry['file'], entry)
        print(f'  {name:14s} {entry["triangles"]:6d} triangles  OK')

    # The sketch draws world parts once, one lonely body + arm, each crowd
    # figure as a body and two arms, and the disco ball once.
    static = ('floor', 'room', 'lights', 'speaker', 'speaker_led', 'plant', 'table', 'disco_ball')
    drawn = sum(manifest['files'][name]['triangles'] for name in static)
    drawn += manifest['files']['lonely_body']['triangles']
    drawn += manifest['files']['lonely_arm']['triangles']
    for figure in manifest['figures']['crowd']:
        variant = figure['variant']
        drawn += manifest['files'][f'dancer_{variant}_body']['triangles']
        drawn += 2 * manifest['files'][f'dancer_{variant}_arm']['triangles']
    assert drawn == manifest['drawn_triangles'], 'drawn_triangles disagrees with the layout'
    assert drawn <= BUDGET, f'over triangle budget: {drawn}'
    assert len(manifest['figures']['crowd']) == 9, 'crowd layout changed'
    print(f'  drawn per frame: {drawn} triangles (budget {BUDGET})')
    print('PASS')


if __name__ == '__main__':
    try:
        main()
    except (AssertionError, KeyError, ValueError) as problem:
        print(f'FAIL: {problem}', file=sys.stderr)
        raise SystemExit(1)
