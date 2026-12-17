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
    def test_static_controls(self):
        scene = import_wave(EXAMPLE.read_text())
        self.assertEqual(json.loads(scene)["speed"], 1.2)
        self.assertEqual(json.loads(scene)["twist"], -0.8)
        self.assertEqual(scene, import_wave(export_wave(scene)))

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
