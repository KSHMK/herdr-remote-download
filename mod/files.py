"""Disk-side file operations for the Herdr view. stdout carries one JSON result."""
from decimal import Decimal, DecimalException
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import signal
import stat
import struct
import subprocess
import sys
import tempfile
import time
import unicodedata
import uuid
from xml.parsers import expat

CHUNK = 2 * 1024 * 1024
PREVIEW = 256 * 1024
MAX_ROWS = 500
IMAGE_LIMIT = 16 * 1024 * 1024
DECODED_LIMIT = 512 * 1024 * 1024
# Also recognize the original tempfile.mkstemp names in this preview directory.
PREVIEW_PART = re.compile(r"(?:\.preview-[a-zA-Z0-9_-]+|tmp[a-z0-9_]{8})\.part")
IMAGE_EXTENSIONS = ("png", "jpg", "jpeg", "gif", "bmp", "webp", "tif", "tiff", "ico", "svg")
PREVIEW_NAME = re.compile(r"[0-9a-f]{32}-\d+--?\d+\.(?:" + "|".join(IMAGE_EXTENSIONS) + ")")

# All variable data is argv. Both the GNU and BSD stat formats follow symlinks.
SELECT = r'''
set -eu
expand() {
    case "$1" in '~') p=$HOME ;; '~/'*) p=$HOME/${1#\~/} ;; *) p=$1 ;; esac
}
n=$1
shift
while [ "$n" -gt 0 ]; do
    expand "$1"
    shift
    n=$((n-1))
    if [ -e "$p" ] || [ -L "$p" ]; then shift "$n"; break; fi
done
'''
DIRECTORY_ERROR = "Target is a directory. Open it in Remote Files Browser."
REGULAR = (
    f'if [ -d "$p" ]; then echo "{DIRECTORY_ERROR}" >&2; exit 1; fi\n'
    'if [ ! -f "$p" ] || [ ! -r "$p" ]; then printf "%s\\n" "Expected a readable regular file: $p" >&2; exit 1; fi\n'
)
INFO = r'''
printf '%s\0' "$p"
export LC_ALL=C
stat -Lc '%s %d %i %.9Y %.9Z' "$p" 2>/dev/null || stat -Lf '%z %d %i %.9Fm %.9Fc' "$p"
'''
READ_RANGE = r'''
exec 3<"$p"
block=$1 index=$2 length=$3 size=$4 dev=$5 ino=$6
if ! meta=$(stat -Lc '%s %d %i' /proc/self/fd/3 2>/dev/null); then
    meta=$(stat -Lc '%s %d %i' /dev/fd/3 2>/dev/null || :)
    set -- $meta
    # Darwin's fdesc mount can report its own device. System BSD stat reads the open descriptor directly.
    if [ "$#" -ne 3 ] || { [ "$2" != "$dev" ] && [ "$(uname -s)" = Darwin ]; }; then
        meta=$(PATH=/usr/bin:/bin stat -f '%z %d %i' <&3 2>/dev/null || :)
    fi
fi
set -- $meta
[ "$#" -eq 3 ] && [ "$1" -ge "$size" ] && [ "$2" = "$dev" ] && [ "$3" = "$ino" ] || { echo "Source changed during download" >&2; exit 1; }
if [ "$index" -gt 0 ]; then dd bs="$block" skip="$index" count=0 <&3 2>/dev/null; fi
exec dd bs="$length" count=1 <&3 2>/dev/null
'''
LIST = r'''
if [ "$1" = parent ] && [ -f "$p" ]; then
    case "$p" in
        */*) p=${p%/*}; p=${p:-/} ;;
        *) p=. ;;
    esac
fi
[ -d "$p" ] && [ -r "$p" ] && [ -x "$p" ] || { echo "Cannot list directory: $p" >&2; exit 1; }
printf '%s\0' "$p"
n=0
for f in "$p"/* "$p"/.[!.]* "$p"/..?*; do
    [ -e "$f" ] || [ -L "$f" ] || continue
    name=${f##*/}
    [ "$name" != .git ] || continue
    if [ -d "$f" ]; then type=d; elif [ -f "$f" ]; then type=f; else continue; fi
    printf '%s\0%s\0' "$type" "$name"
    n=$((n+1)); [ "$n" -le 500 ] || break
done
exit 0
'''


def basename(path):
    name = re.split(r"[/\\]", path)[-1]
    name = "".join(c for c in name if not unicodedata.category(c).startswith("C") and c not in '<>:"|?*')
    name = name.strip().rstrip(". ")
    device = name.split(".")[0].rstrip().upper()
    if (not name or device in {"CON", "PRN", "AUX", "NUL", "CONIN$", "CONOUT$"}
            or re.fullmatch(r"(COM|LPT)[1-9¹²³]", device)):
        return "download"
    # Leave space for collision suffixes on filesystems with a 255-byte limit.
    stem, ext = os.path.splitext(name)
    if len(ext.encode()) > 60:
        ext = ""
        stem = name
    return stem.encode()[:220 - len(ext.encode())].decode("utf-8", "ignore") + ext


class Source:
    def __init__(self, machine, paths):
        self.machine = machine
        self.paths = paths
        self.deadline = time.monotonic() + 570

    def remote(self, script, extra=(), output=subprocess.PIPE, paths=None, *, timeout=None):
        seconds = min(timeout or 120, int(self.deadline - time.monotonic()))
        if seconds < 1:
            raise OSError("Download timed out")
        cli = shutil.which("hc") or shutil.which("herdr-core")
        if not cli:
            raise OSError("Install hc or herdr-core on the local PATH")
        paths = self.paths if paths is None else paths
        args = [cli, "exec", "--on=" + self.machine, "--timeout", str(seconds), "--",
                "sh", "-c", SELECT + script, "remote-download", str(len(paths)), *paths, *extra]
        result = subprocess.run(args, stdout=output, stderr=subprocess.PIPE, timeout=seconds if timeout else seconds + 5)
        if result.returncode:
            raise OSError(result.stderr.decode("utf-8", "replace").strip() or "Remote read failed")
        return result.stdout

    def local(self):
        paths = [Path(p).expanduser().absolute() for p in self.paths]
        return next((p for p in paths if os.path.lexists(p)), paths[-1])

    def resolve(self):
        if self.machine:
            script = 'if [ -f "$p" ] || [ -d "$p" ]; then printf "%s" "$p"; else echo "File or folder not found: $p" >&2; exit 1; fi'
            return os.fsdecode(self.remote(script, timeout=10))
        path = self.local()
        if not (path.is_file() or path.is_dir()):
            raise OSError("File or folder not found: " + str(path))
        return str(path)

    def info(self):
        if self.machine:
            path, meta = self.remote(REGULAR + INFO).split(b"\0", 1)
            fields = meta.decode("ascii").split()
            if len(fields) != 5:
                raise OSError("Invalid remote file metadata")
            try:
                times = tuple(int(Decimal(value) * 1_000_000_000) for value in fields[3:])
            except (DecimalException, ValueError, OverflowError) as exc:
                raise ValueError("Invalid remote file timestamp") from exc
            return os.fsdecode(path), (*map(int, fields[:3]), *times)
        path = self.local()
        info = path.stat()
        if stat.S_ISDIR(info.st_mode):
            raise IsADirectoryError(DIRECTORY_ERROR)
        if not stat.S_ISREG(info.st_mode):
            raise OSError("Expected a regular file: " + str(path))
        return str(path), (info.st_size, info.st_dev, info.st_ino, info.st_mtime_ns, info.st_ctime_ns)

    def listing(self, browse_file_parent=False):
        entries = []
        if self.machine:
            mode = "parent" if browse_file_parent else "directory"
            fields = self.remote(LIST, (mode,)).decode("utf-8", "surrogateescape").split("\0")
            path = fields[0]
            entries = [{"name": name, "dir": kind == "d"} for kind, name in zip(fields[1::2], fields[2::2])]
        else:
            target = self.local()
            path = str(target.parent if browse_file_parent and target.is_file() else target)
            with os.scandir(path) as directory:
                for entry in directory:
                    if entry.name == ".git" or not (entry.is_dir() or entry.is_file()):
                        continue
                    entries.append({"name": entry.name, "dir": entry.is_dir()})
                    if len(entries) > MAX_ROWS:
                        break
        # Herdr paths cross a UTF-8 JSON boundary. A replacement character could select a different file.
        visible = [row for row in entries[:MAX_ROWS] if not re.search(r"[\ud800-\udfff]", row["name"])]
        visible.sort(key=lambda row: (not row["dir"], row["name"].casefold()))
        return {"path": path, "entries": visible, "skipped": min(MAX_ROWS, len(entries)) - len(visible),
                "limited": len(entries) > MAX_ROWS}

    def preview(self, app_home, wsl):
        path, info = self.info()
        ext = os.path.splitext(path)[1][1:].lower()
        if ext in IMAGE_EXTENSIONS:
            return image_preview(self, path, info, ext, app_home, wsl)
        if ext in ("heic", "heif", "avif"):
            return {"path": path, "size": info[0], "kind": "binary"}
        result = {"path": path, "size": info[0]}
        if info[0] > PREVIEW:
            return dict(result, kind="large")
        if self.machine:
            data = self.remote(REGULAR + 'exec dd if="$p" bs=1024 count=257 2>/dev/null')
        else:
            with open(path, "rb") as src:
                data = src.read(PREVIEW + 1)
        if len(data) > PREVIEW:
            return dict(result, kind="large")
        try:
            text = data.decode("utf-8")
        except UnicodeDecodeError:
            return dict(result, kind="binary")
        if any(ord(c) < 32 and c not in "\r\n\t\f" for c in text):
            return dict(result, kind="binary")
        return dict(result, kind="text", text=text)

    def copy(self, out, path, info):
        size, dev, ino = info[:3]
        if not self.machine:
            with open(path, "rb") as src:
                opened = os.fstat(src.fileno())
                if (opened.st_dev, opened.st_ino) != (dev, ino) or opened.st_size < size:
                    raise OSError("Source changed before download")
                while out.tell() < size:
                    data = src.read(min(CHUNK, size - out.tell()))
                    if not data:
                        raise OSError("Source shrank during download")
                    if time.monotonic() >= self.deadline:
                        raise OSError("Copy timed out")
                    out.write(data)
        else:
            for offset in range(0, size, CHUNK):
                length = min(size - offset, CHUNK)
                self.remote(REGULAR + READ_RANGE, list(map(str, (CHUNK, offset // CHUNK, length, size, dev, ino))),
                            out, paths=[path])
                if out.tell() != offset + length:
                    raise OSError("Incomplete remote file range")
        final_path, final = self.info()
        if (out.tell() != size or final_path != path or final[1:3] != (dev, ino) or final[0] < size
                or (final[0] == size and final[3:] != info[3:])):
            raise OSError("Source changed or the download was incomplete. Try again.")


def cache_key(machine, path):
    return hashlib.sha256(json.dumps([machine, path], ensure_ascii=True).encode()).hexdigest()


def cache_folder(machine, path):
    if os.name == "nt":
        base = Path(os.environ.get("LOCALAPPDATA") or Path.home() / "AppData/Local")
    elif sys.platform == "darwin":
        base = Path.home() / "Library/Caches"
    else:
        base = Path(os.environ.get("XDG_CACHE_HOME") or Path.home() / ".cache")
    return private_folder(base, "herdr-remote-download", cache_key(machine, path))


def private_folder(base, group, name):
    folder = base / group / name
    base.mkdir(parents=True, exist_ok=True)
    for directory in (folder.parent, folder):
        directory.mkdir(mode=0o700, exist_ok=True)
        if directory.is_symlink() or not directory.is_dir():
            raise OSError("Invalid cache directory: " + str(directory))
    return folder


def image_dimensions(data, ext):
    """Check the format header. Return None for invalid data, () when dimensions are unknown."""
    def dimensions(width, height):
        return (width, height) if width > 0 and height > 0 else None

    if ext == "png" and data.startswith(b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR") and len(data) >= 33:
        return dimensions(*struct.unpack_from(">II", data, 16))
    if ext == "gif" and data.startswith((b"GIF87a", b"GIF89a")) and len(data) >= 13:
        return dimensions(*struct.unpack_from("<HH", data, 6))
    if ext == "bmp" and data.startswith(b"BM") and len(data) >= 26:
        dib = struct.unpack_from("<I", data, 14)[0]
        if dib == 12:
            return dimensions(*struct.unpack_from("<HH", data, 18))
        if dib >= 40 and len(data) >= 14 + dib:
            width, height = struct.unpack_from("<ii", data, 18)
            return dimensions(width, abs(height))
    if ext == "webp" and data.startswith(b"RIFF") and data[8:12] == b"WEBP":
        chunk = data[12:16]
        if chunk == b"VP8X" and len(data) >= 30:
            return dimensions(1 + int.from_bytes(data[24:27], "little"), 1 + int.from_bytes(data[27:30], "little"))
        if chunk == b"VP8L" and data[20:21] == b"\x2f" and len(data) >= 25:
            bits = struct.unpack_from("<I", data, 21)[0]
            return dimensions(1 + (bits & 0x3fff), 1 + ((bits >> 14) & 0x3fff))
        if chunk == b"VP8 " and data[23:26] == b"\x9d\x01\x2a" and len(data) >= 30:
            width, height = struct.unpack_from("<HH", data, 26)
            return dimensions(width & 0x3fff, height & 0x3fff)
    if ext in ("jpg", "jpeg") and data.startswith(b"\xff\xd8"):
        pos = 2
        while pos + 4 <= len(data) and data[pos] == 0xff:
            pos += 1
            marker = data[pos]
            if marker == 0xff:
                continue
            if marker in (0xda, 0xd9):
                break
            pos += 1
            length = struct.unpack_from(">H", data, pos)[0]
            if length < 2 or pos + length > len(data):
                break
            if 0xc0 <= marker <= 0xcf and marker not in (0xc4, 0xc8, 0xcc) and length >= 8:
                height, width = struct.unpack_from(">HH", data, pos + 3)
                return dimensions(width, height)
            pos += length
    if ext in ("tif", "tiff") and len(data) >= 8 and data.startswith((b"II*\0", b"MM\0*")):
        return ()
    if ext == "ico" and len(data) >= 22 and data.startswith(b"\0\0\x01\0") and data[4:6] != b"\0\0":
        return ()
    if ext == "svg":
        parser = expat.ParserCreate(namespace_separator=" ")
        root = None

        def start(name, _attrs):
            nonlocal root
            root = name
            parser.StartElementHandler = None

        parser.StartElementHandler = start
        try:
            parser.Parse(data, True)
        except expat.ExpatError:
            return None
        if root in ("svg", "http://www.w3.org/2000/svg svg"):
            return ()
    return None


def preview_folder(app_home, wsl):
    if not app_home:
        raise ValueError("Missing Herdr app home")
    base = Path(wslpath("-u", app_home) if wsl and not app_home.startswith("/") else app_home)
    if not base.is_absolute():
        raise ValueError("Expected an absolute Herdr app home")
    return private_folder(base, "data", "remote-download")


def prune_images(current):
    # Herdr also stores the mod's own JSON state here.
    older = []
    cutoff = time.time() - 3600
    for item in current.parent.iterdir():
        partial = PREVIEW_PART.fullmatch(item.name)
        if item == current or not (partial or PREVIEW_NAME.fullmatch(item.name)):
            continue
        try:
            info = item.lstat()
            if not stat.S_ISREG(info.st_mode):
                continue
            if partial:
                if info.st_mtime < cutoff:
                    item.unlink()
            else:
                older.append((info.st_mtime_ns, item))
        except OSError:
            continue  # Concurrent cleanup or a file still in use.
    for _, item in sorted(older, reverse=True)[19:]:
        try:
            item.unlink(missing_ok=True)
        except OSError:
            pass  # A Windows viewer can still hold the image open.


def image_preview(source, path, info, ext, app_home, wsl):
    size = info[0]
    result = {"path": path, "size": size}
    if size > IMAGE_LIMIT:
        return dict(result, kind="large", limit=IMAGE_LIMIT)
    directory = preview_folder(app_home, wsl)
    name = f"{cache_key(source.machine, path)[:32]}-{size}-{info[3]}.{ext}"
    target = directory / name
    try:
        cached = target.lstat()
    except FileNotFoundError:
        cached = None
    if cached and not stat.S_ISREG(cached.st_mode):
        raise OSError("Invalid preview cache file")
    dimensions = None
    if cached:
        if cached.st_size == size:
            dimensions = image_dimensions(target.read_bytes(), ext)
        if dimensions is None:
            target.unlink(missing_ok=True)
    part = None
    try:
        if dimensions is None:
            fd, name_on_disk = tempfile.mkstemp(dir=directory, prefix=".preview-", suffix=".part")
            part = Path(name_on_disk)
            with os.fdopen(fd, "wb") as out:
                source.copy(out, path, info)
            dimensions = image_dimensions(part.read_bytes(), ext)
            if dimensions is None:
                return dict(result, kind="binary")
        if dimensions and dimensions[0] * dimensions[1] * 4 > DECODED_LIMIT:
            if part is None:
                target.unlink(missing_ok=True)
            return dict(result, kind="binary", reason="dimensions")
        if part is not None:
            os.replace(part, target)
    finally:
        if part is not None:
            part.unlink(missing_ok=True)
    prune_images(target)
    if dimensions:
        result.update(width=dimensions[0], height=dimensions[1])
    return dict(result, kind="image", assetPath="data/remote-download/" + name)


def publish_new(part, target):
    # FAT and exFAT support exclusive creation even when hard links and exclusive rename are unavailable.
    try:
        fd = os.open(target, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    except FileExistsError:
        return False
    try:
        os.close(fd)
        os.replace(part, target)
    except BaseException:
        target.unlink(missing_ok=True)
        raise
    return True


def download(source, folder, wsl=False):
    path, info = source.info()
    name = basename(path)
    directory = Path(folder) if folder is not None else cache_folder(source.machine, path)
    if not directory.is_absolute() or not directory.is_dir():
        raise OSError("Choose an existing destination folder")
    fd, part = tempfile.mkstemp(prefix=".remote-download-", suffix=".part", dir=directory)
    try:
        with os.fdopen(fd, "wb") as out:
            source.copy(out, path, info)
            out.flush()
            if os.name != "nt":
                mask = os.umask(0o077)
                os.umask(mask)
                os.chmod(part, 0o666 & ~mask)
            os.fsync(out.fileno())
        if source.machine:
            mark_download(part, wsl)
        target = directory / name
        if folder is None:
            os.replace(part, target)
        else:
            stem, ext = os.path.splitext(name)
            n = 0
            while not publish_new(part, target):
                n += 1
                target = directory / ("{} ({}){}".format(stem, n, ext))
        return target
    finally:
        try:
            os.unlink(part)
        except FileNotFoundError:
            pass


def wslpath(flag, path):
    return subprocess.check_output(["wslpath", flag, str(path)], encoding="utf-8").rstrip("\n")


def windows_action(action, path, wsl):
    script = Path(__file__).with_name("open.ps1")
    return ["powershell.exe", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File",
            wslpath("-w", script) if wsl else str(script), action, wslpath("-w", path) if wsl else str(path)]


def mark_download(path, wsl):
    try:
        if wsl:
            subprocess.run(windows_action("Mark", path, True), check=True, timeout=10,
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        elif os.name == "nt":
            with open(str(path) + ":Zone.Identifier", "wb") as stream:
                stream.write(b"[ZoneTransfer]\r\nZoneId=3\r\n")
        elif sys.platform == "darwin":
            stamp = "0081;{:x};Herdr Remote Download;{}".format(int(time.time()), uuid.uuid4())
            subprocess.run(["/usr/bin/xattr", "-w", "com.apple.quarantine", stamp, str(path)], check=True,
                           timeout=10, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    except (OSError, subprocess.SubprocessError):
        pass  # FAT and some network shares cannot store origin metadata.


# Only hand known viewer formats to the OS. Unknown associations can start programs.
VIEW_FORMATS = frozenset("""
    txt log md rst csv tsv json jsonl yaml yml toml xml ini cfg conf diff patch
    rs c h cc cpp cxx hpp go java kt swift css sql tex bib
    pdf rtf doc docx xls xlsx ppt pptx odt ods odp epub
    png jpg jpeg gif webp heic heif avif tif tiff bmp ico
    wav mp3 flac m4a ogg aac mp4 mov webm mkv avi
    zip gz bz2 xz tar tgz 7z rar
""".split())


def reveal_only(path):
    extensionless = "." not in path.name
    if not extensionless and path.suffix[1:].casefold() not in VIEW_FORMATS:
        return True
    if os.name != "nt" and path.stat().st_mode & 0o111:
        return True
    with path.open("rb") as stream:
        prefix = stream.read(256)
    if extensionless and (not prefix.isascii() or any(c < 32 and c not in b"\t\r\n\f" for c in prefix)):
        return True
    return (prefix.startswith((b"#!", b"MZ", b"\x7fELF", b"\xca\xfe\xba\xbe", b"\xbe\xba\xfe\xca",
                               b"\xca\xfe\xba\xbf", b"\xbf\xba\xfe\xca", b"\xfe\xed\xfa\xce", b"\xce\xfa\xed\xfe",
                               b"\xfe\xed\xfa\xcf", b"\xcf\xfa\xed\xfe"))
            or prefix.lstrip().startswith(b"[Desktop Entry]"))


def open_file(path, wsl):
    reveal = reveal_only(path)
    if os.name == "nt" or wsl:
        args = windows_action("Reveal" if reveal else "Open", path, wsl)
    elif sys.platform == "darwin":
        args = ["open", "-R", str(path)] if reveal else ["open", str(path)]
    else:
        args = ["xdg-open", str(path.parent if reveal else path)]
    # xdg-open can stay alive as long as the viewer. Release the mod's capture pipes.
    with tempfile.TemporaryFile() as errors:
        proc = subprocess.Popen(args, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=errors)
        try:
            status = proc.wait(timeout=2)
        except subprocess.TimeoutExpired:
            return reveal
        if status:
            errors.seek(0)
            raise OSError(errors.read(2000).decode("utf-8", "replace").strip() or "Could not open the file")
    return reveal


def main(request):
    source = Source(request.get("machine"), request["paths"])
    action = request["action"]
    wsl = request.get("wsl", False)
    if action == "list":
        return source.listing(request.get("browseFileParent", False))
    if action == "preview":
        return source.preview(request.get("appHome"), wsl)
    if action == "resolve":
        return {"path": source.resolve()}
    if action not in ("save", "open"):
        raise ValueError("Unknown file action")
    if action == "save":
        folder = request["folder"]
        # Current Herdr pickers return a guest path in WSL. Accept native
        # paths too when an older host returns its Windows spelling.
        if wsl and not folder.startswith("/"):
            folder = wslpath("-u", folder)
        target = download(source, folder, wsl)
        revealed = False
    else:
        target = download(source, None, wsl) if source.machine else Path(source.info()[0])
        revealed = open_file(target, wsl)
    return {"path": wslpath("-w", target) if wsl else str(target), "revealed": revealed}


def interrupted(_signum, _frame):
    raise SystemExit(1)


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, interrupted)
    try:
        print(json.dumps(main(json.loads(sys.argv[1])), ensure_ascii=True))
    except (OSError, ValueError, KeyError, subprocess.SubprocessError) as exc:
        print(str(exc), file=sys.stderr)
        sys.exit(1)

