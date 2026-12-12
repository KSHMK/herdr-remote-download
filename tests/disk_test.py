import importlib.util
import os
from pathlib import Path
import stat
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import MagicMock, patch

spec = importlib.util.spec_from_file_location("files", Path(__file__).resolve().parents[1] / "mod/files.py")
files = importlib.util.module_from_spec(spec)
spec.loader.exec_module(files)


class ShellSource(files.Source):
    """Run the relay's exact positional sh script locally, controlling when the source changes."""

    def remote(self, script, extra=(), output=subprocess.PIPE, paths=None):
        paths = self.paths if paths is None else paths
        args = ["sh", "-c", files.SELECT + script, "test", str(len(paths)), *paths, *extra]
        result = subprocess.run(args, stdout=output, stderr=subprocess.PIPE)
        if result.returncode:
            raise OSError(result.stderr.decode())
        return result.stdout


class DiskTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.path = self.root / "notes..txt"
        self.path.write_bytes(b"0123456789abcdefg")
        self.dest = self.root / "save"
        self.dest.mkdir()

    def test_copy_resolve_limits_both_relay_and_subprocess_to_ten_seconds(self):
        source = files.Source("peer", ["/file.txt"])
        with patch.object(files.shutil, "which", return_value="hc"), patch.object(files.subprocess, "run") as run:
            run.return_value = subprocess.CompletedProcess([], 0, b"/file.txt")
            self.assertEqual(source.resolve(), "/file.txt")
            args = run.call_args.args[0]
            self.assertEqual(args[args.index("--timeout") + 1], "10")
            self.assertEqual(run.call_args.kwargs["timeout"], 10)
            source.remote("true")
            self.assertEqual(run.call_args.kwargs["timeout"], 125)

    def test_reservation_failure_removes_only_the_reserved_name_and_part(self):
        original = self.dest / self.path.name
        original.write_text("keep")
        def fail(part, target):
            self.assertEqual(target.name, "notes. (1).txt")
            self.assertEqual(target.read_bytes(), b"")
            self.assertEqual(Path(part).read_bytes(), self.path.read_bytes())
            raise OSError("replace failed")
        with patch.object(files.os, "replace", side_effect=fail), self.assertRaisesRegex(OSError, "replace failed"):
            files.download(files.Source(None, [str(self.path)]), self.dest)
        self.assertEqual(list(self.dest.iterdir()), [original])
        self.assertEqual(original.read_text(), "keep")

    @unittest.skipIf(os.name == "nt", "POSIX permission bits")
    def test_permissions_respect_umask_without_changing_it(self):
        old = os.umask(0o027)
        try:
            result = files.download(files.Source(None, [str(self.path)]), self.dest)
            self.assertEqual(stat.S_IMODE(result.stat().st_mode), 0o640)
            self.assertEqual(os.umask(0o027), 0o027)
        finally:
            os.umask(old)

    def check_snapshot(self, source, mutation):
        before = self.path.read_bytes()
        original_copy = source.copy
        def copy(out, path, info):
            if mutation == "append":
                with self.path.open("ab") as stream:
                    stream.write(b"appended")
            elif mutation == "replace":
                new = self.root / "new"
                new.write_bytes(b"r" * len(before))
                os.replace(new, self.path)
            else:
                self.path.write_bytes(b"short")
            original_copy(out, path, info)
        with patch.object(source, "copy", side_effect=copy), patch.object(files, "CHUNK", 8):
            if mutation == "append":
                target = files.download(source, self.dest)
                self.assertEqual(target.read_bytes(), before)
                target.unlink()
            else:
                with self.assertRaises(OSError) as raised:
                    files.download(source, self.dest)
                if source.machine:
                    self.assertEqual(str(raised.exception).strip(), "Source changed during download")
        self.assertEqual(list(self.dest.iterdir()), [])

    def test_local_snapshot_accepts_growth_rejects_truncation_and_replacement(self):
        for mutation in ["append", "shrink", "replace"]:
            with self.subTest(mutation=mutation):
                self.check_snapshot(files.Source(None, [str(self.path)]), mutation)

    @unittest.skipIf(os.name == "nt", "remote POSIX reader")
    def test_remote_snapshot_accepts_growth_rejects_truncation_and_replacement(self):
        for mutation in ["append", "shrink", "replace"]:
            with self.subTest(mutation=mutation):
                self.check_snapshot(ShellSource("peer", [str(self.path)]), mutation)

    @unittest.skipIf(os.name == "nt", "remote POSIX reader")
    def test_growth_between_remote_ranges_only_returns_initial_prefix(self):
        source = ShellSource("peer", [str(self.path)])
        remote = source.remote
        payload = self.path.read_bytes()
        def append_between_reads(script, extra=(), output=subprocess.PIPE, paths=None):
            result = remote(script, extra, output, paths)
            if files.READ_RANGE in script:
                with self.path.open("ab") as stream:
                    stream.write(b"new")
            return result
        with patch.object(source, "remote", side_effect=append_between_reads), patch.object(files, "CHUNK", 8):
            self.assertEqual(files.download(source, self.dest).read_bytes(), payload)

    @unittest.skipIf(os.name == "nt", "remote POSIX reader")
    def test_gnu_stat_uses_dev_fd_without_procfs(self):
        stub = self.root / "stat"
        stub.write_text("""#!/bin/sh
printf '%s\\n' "$3" >> "$STAT_LOG"
[ "$1" = -Lc ] && [ "$2" = '%s %d %i' ] && [ "$3" = /dev/fd/3 ] || exit 1
printf '%s\\n' "$FD_META"
""")
        stub.chmod(0o755)
        size, dev, ino = files.Source(None, [str(self.path)]).info()[1][:3]
        log = self.root / "calls"
        # The synthetic device differs from the fixture's disk so BSD fstat cannot satisfy this assertion.
        dev += 1
        env = {"PATH": str(self.root) + os.pathsep + os.environ["PATH"], "STAT_LOG": str(log),
               "FD_META": f"{size} {dev} {ino}"}
        args = list(map(str, (files.CHUNK, 0, size, size, dev, ino)))
        with patch.dict(os.environ, env):
            data = ShellSource("peer", [str(self.path)]).remote(files.REGULAR + files.READ_RANGE, args)
        self.assertEqual(data, self.path.read_bytes())
        self.assertEqual(log.read_text().splitlines(), ["/proc/self/fd/3", "/dev/fd/3"])

    @unittest.skipUnless(sys.platform == "darwin", "Darwin fdesc filesystem")
    def test_darwin_uses_bsd_fstat_if_dev_fd_reports_a_mount_device(self):
        stub = self.root / "stat"
        stub.write_text("#!/bin/sh\n[ \"$3\" = /dev/fd/3 ] || exit 1\nexec /usr/bin/stat -Lf '%z %d %i' /dev/fd/3\n")
        stub.chmod(0o755)
        size, dev, ino = files.Source(None, [str(self.path)]).info()[1][:3]
        args = list(map(str, (files.CHUNK, 0, size, size, dev, ino)))
        with patch.dict(os.environ, PATH=str(self.root) + os.pathsep + os.environ["PATH"]):
            data = ShellSource("peer", [str(self.path)]).remote(files.REGULAR + files.READ_RANGE, args)
        self.assertEqual(data, self.path.read_bytes())

    @unittest.skipIf(os.name == "nt", "remote POSIX reader")
    def test_changed_procfs_identity_is_final(self):
        size, dev, ino = files.Source(None, [str(self.path)]).info()[1][:3]
        stub = self.root / "stat"
        stub.write_text(f'#!/bin/sh\n[ "$3" = /proc/self/fd/3 ] || exit 1\nprintf "%s\\n" "{size} {dev} {ino + 1}"\n')
        stub.chmod(0o755)
        args = list(map(str, (files.CHUNK, 0, size, size, dev, ino)))
        with patch.dict(os.environ, PATH=str(self.root) + os.pathsep + os.environ["PATH"]):
            with self.assertRaises(OSError) as raised:
                ShellSource("peer", [str(self.path)]).remote(files.REGULAR + files.READ_RANGE, args)
        self.assertEqual(str(raised.exception).strip(), "Source changed during download")

    def test_changed_final_identity_discards_completed_copy(self):
        source = files.Source(None, [str(self.path)])
        path, before = source.info()
        size, dev, ino, mtime, ctime = before
        for after in [(size, dev, ino + 1, mtime, ctime), (size - 1, dev, ino, mtime, ctime)]:
            with patch.object(source, "info", side_effect=[(path, before), (path, after)]), self.assertRaises(OSError):
                files.download(source, self.dest)
            self.assertEqual(list(self.dest.iterdir()), [])

    def test_bad_filename_in_remote_listing_does_not_hide_valid_siblings(self):
        source = files.Source("peer", ["/work"])
        listing = b"/work\0f\0notes.txt\0f\0bad\xff\0d\0sub\0f\0bad\xef\xbf\xbd\0"
        with patch.object(source, "remote", return_value=listing):
            result = source.listing()
        self.assertEqual(result["skipped"], 1)
        self.assertEqual(result["entries"], [{"dir": True, "name": "sub"}, {"dir": False, "name": "bad\ufffd"},
                                             {"dir": False, "name": "notes.txt"}])

    def test_reveal_scripts_packages_shortcuts_unknown_formats_and_disguised_binaries(self):
        risky = ("exe bat cmd com msi ps1 vbs js jse wsf hta scr lnk app command tool terminal jar "
                 "pkg dmg sh bash zsh desktop appimage url vbe msc reg workflow webloc random").split()
        for ext in risky:
            self.assertTrue(files.reveal_only(self.root / ("report.pdf." + ext.upper())), ext)
        for magic in [b"#!/bin/sh", b"MZ", b"\x7fELF", b"\xcf\xfa\xed\xfe", b"[Desktop Entry]"]:
            self.path.write_bytes(magic)
            self.assertTrue(files.reveal_only(self.path), magic)
        self.path.write_text("Read me")
        self.assertFalse(files.reveal_only(self.path))

    def test_reveal_uses_file_manager_and_reports_disposition(self):
        path = self.root / "danger.command"
        for platform, wsl, expected in [("darwin", False, ["open", "-R", str(path)]),
                                        ("linux", False, ["xdg-open", str(self.root)]),
                                        ("linux", True, ["Reveal", str(path)])]:
            with patch("sys.platform", platform), patch.object(files, "wslpath", side_effect=lambda f, p: str(p)), \
                    patch("subprocess.Popen") as popen:
                popen.return_value.wait.return_value = 0
                self.assertTrue(files.open_file(path, wsl))
                args = popen.call_args.args[0]
                if wsl or os.name == "nt":
                    self.assertEqual(args[-2:], ["Reveal", str(path)])
                else:
                    self.assertEqual(args, expected)

    def test_windows_and_macos_download_marking_and_unsupported_volumes(self):
        with patch.object(files.os, "name", "posix"), patch("sys.platform", "darwin"), \
                patch("subprocess.run") as setter:
            files.mark_download(self.path, False)
            binary, flag, key, stamp, path = setter.call_args.args[0]
            self.assertEqual((binary, flag, key, path), ("/usr/bin/xattr", "-w", "com.apple.quarantine", str(self.path)))
            self.assertRegex(stamp, "^0081;[0-9a-f]+;Herdr Remote Download;")
            setter.side_effect = OSError("unsupported")
            files.mark_download(self.path, False)
        with patch.object(files.os, "name", "nt"), patch("builtins.open") as opened:
            files.mark_download(self.path, False)
            opened.assert_called_once_with(str(self.path) + ":Zone.Identifier", "wb")
            opened.return_value.__enter__.return_value.write.assert_called_once_with(b"[ZoneTransfer]\r\nZoneId=3\r\n")
        with patch.object(files, "wslpath", side_effect=lambda flag, path: str(path)), patch("subprocess.run") as run:
            files.mark_download(self.path, True)
            self.assertEqual(run.call_args.args[0][-2:], ["Mark", str(self.path)])

    @unittest.skipUnless(os.name == "nt", "Windows Internet Zone stream")
    def test_windows_origin_mark_survives_publication(self):
        try:
            with open(str(self.path) + ":probe", "wb"):
                pass
        except OSError as exc:
            self.skipTest(f"Temporary volume does not support named streams: {exc}")
        source = MagicMock(wraps=files.Source(None, [str(self.path)]))
        source.machine = "peer"
        target = files.download(source, self.dest)
        self.assertEqual(target.read_bytes(), self.path.read_bytes())
        with open(str(target) + ":Zone.Identifier", "rb") as stream:
            self.assertEqual(stream.read(), b"[ZoneTransfer]\r\nZoneId=3\r\n")

    def test_marks_remote_save_and_cache_before_publication(self):
        source = files.Source(None, [str(self.path)])
        cached = self.root / "cache"
        cached.mkdir()
        with patch.object(files, "cache_folder", return_value=cached), patch.object(files, "mark_download") as mark:
            for folder, output in [(self.dest, self.dest), (None, cached)]:
                fake = MagicMock(wraps=source)
                fake.machine = "peer"
                def check(part, wsl):
                    self.assertTrue(part.endswith(".part"))
                    self.assertEqual(Path(part).read_bytes(), self.path.read_bytes())
                    self.assertFalse((output / self.path.name).exists())
                mark.side_effect = check
                files.download(fake, folder)
            self.assertEqual(mark.call_count, 2)


if __name__ == "__main__":
    unittest.main()
