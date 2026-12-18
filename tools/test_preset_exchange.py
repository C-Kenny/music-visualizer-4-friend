import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from preset_exchange import export_wave, import_wave

HERE = Path(__file__).resolve().parent
EXAMPLE = HERE.parent / "examples/preset_exchange/orbit.milk"


class ExchangeTests(unittest.TestCase):
    def test_mix_round_trip(self):
        scene = json.loads((HERE.parent / "examples/blend/4.json").read_text())
        self.assertEqual(json.loads(import_wave(export_wave(json.dumps(scene)))), scene)
        for value in (-1, 1.01, True, "0.5", None):
            with self.assertRaises(ValueError):
                export_wave(json.dumps(dict(scene, blend=value)))

    def test_static_controls(self):
        scene = import_wave(EXAMPLE.read_text())
        self.assertEqual(json.loads(scene)["speed"], 1.2)
        self.assertEqual(json.loads(scene)["twist"], -0.8)
        self.assertEqual(scene, import_wave(export_wave(scene)))

    def test_exact_controls(self):
        for mode in ("alternate", "tunnel"):
            for hue in (0, 1, 0.123456789123):
                scene = dict(version=1, mode=mode, hue=hue, speed=0.000000001,
                             twist=-2.123456789123, glow=2, density=24)
                wave = export_wave(json.dumps(scene))
                self.assertEqual(json.loads(import_wave(wave.replace("\n", "\r\n"))), scene)

    def test_wave_edits_override_comment(self):
        wave = export_wave(import_wave(EXAMPLE.read_text()))
        edited = wave.replace("zoom=1.012", "zoom=1.03")
        self.assertEqual(json.loads(import_wave(edited))["speed"], 3)
        self.assertEqual(json.loads(import_wave(wave.replace("zoom=1.012", "")))["speed"], 1)

    def test_bad_metadata_falls_back(self):
        scene = dict(version=1, mode="alternate", hue=1, speed=1, twist=0, glow=1, density=8)
        wave = export_wave(json.dumps(scene))
        body, comment = wave.rsplit("//", 1)
        expected = import_wave(body)
        for bad in (wave + "//" + comment, wave.replace('"hue":1', '"hue":true'),
                    wave.replace('"hue":1', '"hue":1,"hue":1'), wave + " // PresetLab-v1 garbage"):
            self.assertEqual(import_wave(bad), expected)

    def test_version_metadata(self):
        meta = ("MILKDROP_PRESET_VERSION=201\nPSVERSION=3\n"
                "PSVERSION_WARP=2\nPSVERSION_COMP=3\n")
        preset = EXAMPLE.read_text()
        self.assertEqual(import_wave(meta + preset + "per_frame_8 \nwavecode_0_\n"), import_wave(preset))
        for bad in ("unknown=1", "PSVERSION=1", "PSVERSION_COMP=sin(1)"):
            with self.assertRaises(ValueError):
                import_wave(meta + bad + "\n" + preset)
        with self.assertRaisesRegex(ValueError, "line 2: invalid number for rot"):
            import_wave("[preset00]\nrot=-")

    def test_legacy_bytes(self):
        with tempfile.TemporaryDirectory() as folder:
            source = Path(folder, "input.milk")
            dest = Path(folder, "new.json")
            cmd = [sys.executable, HERE / "preset_exchange.py", source, dest, "--allow-lossy"]
            source.write_bytes(b"[preset00]\nrot=1\xff")
            self.assertNotEqual(subprocess.run(cmd, capture_output=True).returncode, 0)
            self.assertFalse(dest.exists())
            source.write_bytes(EXAMPLE.read_bytes() + b"per_frame_1=//\xff\n")
            result = subprocess.run(cmd, check=True, capture_output=True)
            self.assertIn(b"Non-UTF-8", result.stderr)
            self.assertEqual(dest.read_text(), import_wave(EXAMPLE.read_text()))

    def test_invalid(self):
        for value in ("zoom=1", "[preset00]\nzoom=1e999", "[preset00]\nrot=2\nROT=3",
                      "[preset00]\nper_frame_1=zoom=sin(time);"):
            with self.assertRaises(ValueError):
                import_wave(value)
        scene = import_wave(EXAMPLE.read_text())
        for value in ("true", "NaN", "Infinity", "-1", '1, "speed": 2'):
            with self.assertRaises(ValueError):
                export_wave(scene.replace("1.2", value))

    def test_consent_and_no_clobber(self):
        with tempfile.TemporaryDirectory() as folder:
            source = Path(folder, "input.milk")
            source.write_text(EXAMPLE.read_text() + "per_frame_1=zoom=sin(time);\n")
            dest = Path(folder, "new.json")
            cmd = [sys.executable, HERE / "preset_exchange.py", source, dest]
            preview = subprocess.run(cmd, capture_output=True)
            self.assertIn(b"discarded per_frame_1", preview.stderr)
            self.assertNotEqual(preview.returncode, 0)
            self.assertFalse(dest.exists())
            cmd.append("--allow-lossy")
            subprocess.run(cmd, check=True, capture_output=True)
            self.assertEqual(dest.read_text(), import_wave(EXAMPLE.read_text()))
            dest.write_text("keep")
            self.assertNotEqual(subprocess.run(cmd, capture_output=True).returncode, 0)
            self.assertEqual(dest.read_text(), "keep")


if __name__ == "__main__":
    unittest.main()
