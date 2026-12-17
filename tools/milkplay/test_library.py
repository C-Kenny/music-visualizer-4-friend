import tempfile
from pathlib import Path
import unittest
from library import scan, install, LIMIT


class LibraryTest(unittest.TestCase):
    def test_scan_and_install(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "source"
            slots = Path(tmp) / "slots"
            (root / "nested").mkdir(parents=True)
            preset = root / "1.MILK"
            preset.write_bytes(b"[preset00]\r\n//\xff")
            (root / "nested" / "same.milk").write_bytes(preset.read_bytes())
            (root / "big.milk").write_bytes(b"x" * (LIMIT+1))
            (root / "link.milk").symlink_to(preset)
            catalog, duplicates, skipped, matches = scan(root, "nested/same.milk")
            self.assertEqual(matches, set(catalog))
            self.assertEqual((len(catalog), duplicates, skipped), (1, 1, 2))
            key = next(iter(catalog))[:16]
            self.assertRaises(ValueError, install, catalog, key, slots, 100)
            self.assertEqual(install(catalog, key, slots, 1), 1)
            self.assertRaises(ValueError, install, catalog, key, slots, 1)
            self.assertEqual(install(catalog, key, slots, None), 2)
            preset.write_bytes(b"edited")
            self.assertRaises(ValueError, install, catalog, key, slots, 3)
            self.assertFalse((slots / "3.milk").exists())
            self.assertEqual((slots / "1.milk").read_bytes(), b"[preset00]\r\n//\xff")
            self.assertEqual(len(scan(root)[0]), 2)


if __name__ == "__main__":
    unittest.main()
