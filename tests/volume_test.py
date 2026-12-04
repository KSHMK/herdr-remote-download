"""Optional macOS regression probe. Creates, mounts and detaches two private scratch images."""
import concurrent.futures
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


@unittest.skipUnless(sys.platform == "darwin", "requires macOS disk images")
class VolumeTests(unittest.TestCase):
    def test_concurrent_saves_to_removable_filesystems(self):
        helper = Path(__file__).resolve().parents[1] / "mod/files.py"
        with tempfile.TemporaryDirectory(prefix="rd-vol-") as tmp:
            root = Path(tmp)
            mount = root / "mount"
            mount.mkdir()
            source = root / "report.pdf"
            source.write_bytes(bytes(range(256)) * 1024)
            for kind, label in [("ExFAT", "RDEXFAT"), ("MS-DOS FAT32", "RDFAT32")]:
                with self.subTest(filesystem=kind):
                    image = root / (label + ".dmg")
                    subprocess.run(["hdiutil", "create", "-quiet", "-size", "96m", "-fs", kind,
                                    "-volname", label, str(image)], check=True)
                    subprocess.run(["hdiutil", "attach", "-quiet", "-nobrowse", "-mountpoint",
                                    str(mount), str(image)], check=True)
                    try:
                        dest = mount / "downloads"
                        dest.mkdir()
                        original = dest / source.name
                        original.write_bytes(b"original")
                        def save(_):
                            request = dict(action="save", paths=[str(source)], folder=str(dest))
                            result = subprocess.check_output([sys.executable, str(helper), json.dumps(request)])
                            return Path(json.loads(result)["path"])
                        with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
                            saved = set(pool.map(save, range(4)))
                        self.assertEqual(saved, {dest / ("report (%d).pdf" % i) for i in range(1, 5)})
                        files = saved | {original}
                        # macOS may add one AppleDouble metadata sidecar per published file.
                        sidecars = {dest / ("._" + f.name) for f in files}
                        self.assertEqual(set(dest.iterdir()) - sidecars, files)
                        self.assertEqual(original.read_bytes(), b"original")
                        for result in saved:
                            self.assertEqual(result.read_bytes(), source.read_bytes())
                        print(kind, "four concurrent saves verified", flush=True)
                    finally:
                        subprocess.run(["hdiutil", "detach", "-quiet", str(mount)], check=True)


if __name__ == "__main__":
    unittest.main()
