"""The Gallery: every photo, video, PDF and other file on this computer, newest first.

It looks through your home folder and every drive that is plugged in. What belongs to the system
and to programs (and hidden folders) is left out, or your own files would drown in it.

Everything stays on this computer. The index lives in memory, thumbnails are cached in
~/.tonefer/thumbs, and "delete" always means the system Trash, so it can be undone.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import struct
import shutil
import subprocess
import sys
import threading
import time
from pathlib import Path
from urllib.parse import quote

KINDS = {
    "photo": "jpg jpeg png gif webp bmp avif svg heic heif tif tiff jfif dng cr2 cr3 nef arw orf rw2 raf",
    "video": "mp4 webm mov m4v mkv ogv 3gp avi wmv flv mpg mpeg m2ts vob",
    "pdf": "pdf",
    "doc": "doc docx docm odt rtf txt md pages xls xlsx xlsm ods csv tsv numbers ppt pptx pps ppsx odp epub mobi azw3 tex djvu ics vcf",
    "music": "mp3 wav m4a flac ogg oga opus aac wma amr mid midi aiff",
    "archive": "zip rar 7z tar gz tgz bz2 xz zst iso img dmg cab",
    "app": "apk apks xapk aab deb rpm exe msi appimage flatpak flatpakref snap jar",
    "code": "py ipynb js mjs cjs jsx ts mts tsx java kt kts c h cpp hpp cc cs go rs rb php swift dart lua r sql sh bash ps1 bat "
            "html htm css scss sass less json jsonl xml yaml yml toml ini cfg conf gradle properties vue svelte lock map wasm "
            "patch diff cmake asm m mm pl scala ex exs hs",
}
KIND_OF = {ext: kind for kind, exts in KINDS.items() for ext in exts.split()}
VISUAL = ("photo", "video")
# Opening one of these would run it. The Gallery shows them in their folder instead.
RUNS = set("exe msi bat cmd com scr pif ps1 vbs vbe js jse wsf wsh hta jar lnk url reg cpl msc sh bash run appimage desktop command".split())

# Folders that hold a program's own files, wherever they are.
SKIP_DIRS = {"node_modules", "__pycache__", "site-packages", "AppData", "Application Data", "System Volume Information",
             "$RECYCLE.BIN", "$Recycle.Bin", "lost+found"}
# ...and folders whose content says so: a Python environment, a conda install, a cache.
SKIP_MARKS = {"pyvenv.cfg", "conda-meta", "CACHEDIR.TAG"}
# The operating system, at the top of a drive.
SYSTEM_WINDOWS = {"Windows", "WINDOWS", "Program Files", "Program Files (x86)", "ProgramData", "PerfLogs", "Recovery", "MSOCache",
                  "Config.Msi", "Documents and Settings", "Windows.old", "$WinREAgent", "$WINDOWS.~BT", "$Windows.~WS", "$SysReset"}
SYSTEM_LINUX = {"bin", "boot", "dev", "etc", "lib", "lib32", "lib64", "libx32", "opt", "proc", "root", "run", "sbin", "snap", "srv",
                "sys", "tmp", "usr", "var", "cdrom"}
# A folder with one of these is a code project. Its icons and screenshots aren't your photos.
PROJECT_MARKS = {".git", ".hg", ".svn", "package.json", "Cargo.toml", "pubspec.yaml", "build.gradle", "build.gradle.kts", "pom.xml",
                 "go.mod", "pyproject.toml", "CMakeLists.txt", "composer.json"}
HOME_SKIP = {"snap", "go", "Library"}       # app data and developer tools in the home folder
PROJECT_SKIP = {"build", "dist", "target", "out", "vendor", "env", "venv", "coverage", "Pods"}
PERSONAL = {"Pictures", "Videos", "Music", "Downloads", "Desktop", "Documents", "DCIM", "Screenshots", "OneDrive", "Tonefer"}
MAX_FILES = 600_000
THUMB = 360
EDITABLE = {"jpg", "jpeg", "png", "webp", "bmp"}


def drives() -> list[Path]:
    """Drives and partitions besides the one with your home folder: USB sticks, SD cards, a second
    disk, a Windows partition. Network shares are left out, since a slow one would hold everything up."""
    found: list[Path] = []
    if sys.platform.startswith("win"):
        try:
            import ctypes
            k = ctypes.windll.kernel32
            mask = k.GetLogicalDrives()
            for i in range(26):
                root = f"{chr(65 + i)}:\\"
                if mask >> i & 1 and k.GetDriveTypeW(ctypes.c_wchar_p(root)) in (2, 3):    # removable, fixed
                    found.append(Path(root))
        except (OSError, AttributeError):
            pass
    elif sys.platform == "darwin":
        found = [p for p in Path("/Volumes").glob("*") if not p.is_symlink()]
    else:
        real = {"ext2", "ext3", "ext4", "btrfs", "xfs", "f2fs", "ntfs", "ntfs3", "fuseblk", "vfat", "exfat", "hfsplus", "zfs", "udf"}
        try:
            lines = Path("/proc/self/mounts").read_text("utf-8", "replace").splitlines()
        except OSError:
            lines = []
        for line in lines:
            f = line.split(" ")
            if len(f) < 3 or f[2] not in real:
                continue
            at = re.sub(r"\\([0-7]{3})", lambda m: chr(int(m[1], 8)), f[1])     # \040 is a space
            top = at.strip("/").split("/")[0]
            if Path(at) in Path.home().parents:
                continue        # /home on its own partition: your home folder is looked at anyway
            if top and not at.startswith("/run/timeshift") and (top not in SYSTEM_LINUX or at.startswith("/run/media/")):
                found.append(Path(at))
    out = []
    for d in found:
        try:
            if d not in out and d.is_dir() and os.access(d, os.R_OK):
                out.append(d)
        except OSError:
            continue
    return out


def default_roots() -> list[Path]:
    return [Path.home()] + drives()


def kind_of(name: str, size: int = 0) -> str:
    ext = name.rsplit(".", 1)[-1].lower() if "." in name else ""
    if ext in ("ts", "mts") and size > 3_000_000:
        return "video"          # a camera or TV recording; TypeScript files are never this big
    return KIND_OF.get(ext, "other")


def in_browser(path: str) -> bool:
    """Can the page show this picture itself? (Not HEIC, TIFF or a camera's raw files.)"""
    return path.rsplit(".", 1)[-1].lower() in {"jpg", "jpeg", "jfif", "png", "gif", "webp", "bmp", "avif", "svg"}


def runs(path: str) -> bool:
    """True for programs and scripts, which are never started with a click in the Gallery."""
    ext = path.rsplit(".", 1)[-1].lower() if "." in os.path.basename(path) else ""
    return ext in RUNS


def online_only(st: os.stat_result) -> bool:
    """A OneDrive file that isn't on this computer. Reading it would download it."""
    return bool(getattr(st, "st_file_attributes", 0) & (0x1000 | 0x40000 | 0x400000))


class Entry:
    __slots__ = ("id", "path", "t", "m", "size", "kind", "project", "away")

    def __init__(self, path: str, mtime: float, size: int, kind: str, project: bool = False, away: bool = False):
        self.id = entry_id(path)
        self.path, self.size, self.kind = path, size, kind
        self.m = mtime           # last modified: decides when the thumbnail must be remade
        self.t = mtime           # when it was taken: replaced by the photo's own date once read
        self.project = project   # inside a code project
        self.away = away         # in OneDrive, not downloaded

    @property
    def name(self) -> str:
        return os.path.basename(self.path)

    def public(self) -> dict:
        name = self.name
        return {"id": self.id, "name": name, "t": int(self.t * 1000), "m": int(self.m), "size": self.size,
                "kind": self.kind, "dir": os.path.dirname(self.path),
                "editable": self.kind == "photo" and name.rsplit(".", 1)[-1].lower() in EDITABLE}


# ---- "when was this taken?" ------------------------------------------------ #
_NAME_DATE = re.compile(r"(?<!\d)(20\d{2}|19\d{2})[-_.]?(0[1-9]|1[0-2])[-_.]?([0-2]\d|3[01])"
                        r"(?:[-_ .T]?([01]\d|2[0-3])[-_.:]?([0-5]\d)[-_.:]?([0-5]\d))?(?!\d)")
_MP4 = {"mp4", "mov", "m4v", "3gp"}


def _plausible(t: float) -> bool:
    return 631152000 < t < time.time() + 86400 * 2   # 1990 .. now


def exif_date(path: str) -> float | None:
    """DateTimeOriginal from a photo's EXIF block. Only the header is read."""
    try:
        from PIL import Image
        with Image.open(path) as im:
            ex = im.getexif()
            raw = None
            try:
                raw = ex.get_ifd(0x8769).get(36867) or ex.get_ifd(0x8769).get(36868)
            except Exception:
                pass
            raw = raw or ex.get(306)
        if not raw:
            return None
        t = time.mktime(time.strptime(str(raw).strip()[:19], "%Y:%m:%d %H:%M:%S"))
        return t if _plausible(t) else None
    except Exception:
        return None


def mp4_date(path: str) -> float | None:
    """Creation time stored in an MP4/MOV header (the 'mvhd' box). Reads a few hundred bytes."""
    try:
        with open(path, "rb") as f:
            end = os.fstat(f.fileno()).st_size
            pos, stop = 0, end
            for _ in range(2000):
                if pos + 8 > stop:
                    return None
                f.seek(pos)
                size, kind = struct.unpack(">I4s", f.read(8))
                head = 8
                if size == 1:
                    size = struct.unpack(">Q", f.read(8))[0]
                    head = 16
                elif size == 0:
                    size = stop - pos
                if size < head:
                    return None
                if kind == b"moov":
                    pos, stop = pos + head, pos + size   # step inside
                    continue
                if kind == b"mvhd":
                    version = f.read(1)[0]
                    f.read(3)
                    secs = struct.unpack(">Q", f.read(8))[0] if version == 1 else struct.unpack(">I", f.read(4))[0]
                    t = secs - 2082844800   # seconds from 1904 to 1970
                    return float(t) if _plausible(t) else None
                pos += size
    except Exception:
        return None
    return None


def name_date(name: str) -> float | None:
    """Phones put the date in the file name: IMG_20241005_143022.jpg, Screenshot_2024-10-05-14-30-22.png…"""
    m = _NAME_DATE.search(name)
    if not m:
        return None
    y, mo, d, hh, mm, ss = m.groups()
    try:
        t = time.mktime((int(y), int(mo), int(d), int(hh or 12), int(mm or 0), int(ss or 0), 0, 0, -1))
    except (OverflowError, ValueError):
        return None
    return t if _plausible(t) else None


def taken(e: "Entry") -> float | None:
    ext = e.name.rsplit(".", 1)[-1].lower()
    t = None
    if e.away:
        pass
    elif e.kind == "photo" and ext in ("jpg", "jpeg", "webp", "png", "tif", "tiff", "heic", "heif", "avif"):
        t = exif_date(e.path)
    elif e.kind == "video" and ext in _MP4:
        t = mp4_date(e.path)
    if t is None:
        t = name_date(e.name)
    return t


class Gallery:
    def __init__(self, app_dir: Path, config):
        self.config = config
        self.thumbs = app_dir / "thumbs"
        self.thumbs.mkdir(parents=True, exist_ok=True)
        self.entries: list[Entry] = []
        self.by_id: dict[str, Entry] = {}
        self.views: dict[str, list[Entry]] = {}    # one list per tab, made once per scan
        self.counts: dict[str, int] = {}
        self.took = 0.0                            # seconds the last full look took
        self.looked_at: list[str] = []             # the drives it covered
        self.full = False                          # stopped at MAX_FILES
        self.touched: dict[str, Entry] = {}        # files that arrived since the last look
        self.dirty = False
        self.scanning = False
        self.scanned_at = 0.0
        self.progress: dict = {"phase": "idle"}
        self.recent: list[str] = []          # names seen just now, for the scanning animation
        self.dates_file = app_dir / "gallery-dates.json"
        self.dates: dict[str, list] = {}     # path -> [mtime, size, taken or 0]
        try:
            self.dates = json.loads(self.dates_file.read_text("utf-8"))
        except (OSError, ValueError):
            self.dates = {}
        self.lock = threading.Lock()
        self.ffmpeg = shutil.which("ffmpeg")
        self.pdftoppm = shutil.which("pdftoppm")

    # ---- folders ---------------------------------------------------------- #
    def roots(self) -> list[Path]:
        extra = [Path(p) for p in self.config.get("gallery_dirs", []) or []]
        hidden = set(self.config.get("gallery_hidden", []) or [])
        seen, out = set(), []
        for r in default_roots() + extra:
            key = str(r)
            if key in seen or key in hidden or not r.is_dir():
                continue
            seen.add(key)
            out.append(r)
        # A folder inside another one is already covered.
        return [r for r in out if not any(o != r and o in r.parents for o in out)]

    def folder_list(self) -> dict:
        """What the Gallery looks through, and what it was told to leave out."""
        defaults = {str(p) for p in default_roots()}
        home = str(Path.home())
        return {"folders": [{"path": str(r), "default": str(r) in defaults, "home": str(r) == home} for r in self.roots()],
                "skipped": [p for p in (self.config.get("gallery_hidden", []) or [])]}

    def add_folder(self, path: str) -> None:
        dirs = list(self.config.get("gallery_dirs", []) or [])
        hidden = [h for h in (self.config.get("gallery_hidden", []) or []) if h != path]
        if path not in dirs and path not in {str(p) for p in default_roots()}:
            dirs.append(path)
        self.config.set(gallery_dirs=dirs, gallery_hidden=hidden)

    def remove_folder(self, path: str) -> None:
        """Leaves a folder (or a whole drive) out of the Gallery. The files stay where they are."""
        dirs = [d for d in (self.config.get("gallery_dirs", []) or []) if d != path]
        hidden = list(self.config.get("gallery_hidden", []) or [])
        if path not in hidden and any(Path(path) == r or r in Path(path).parents for r in default_roots()):
            hidden.append(path)
        self.config.set(gallery_dirs=dirs, gallery_hidden=hidden)
        at = os.path.join(path, "")
        with self.lock:                    # gone from view now, not only after the next look
            self.entries = [e for e in self.entries if not e.path.startswith(at)]
            self.by_id = {e.id: e for e in self.entries}
            self._sort_out()

    # ---- scanning --------------------------------------------------------- #
    def _publish(self, found: list[Entry]) -> None:
        have = {e.id for e in found}
        ordered = sorted(found + [e for e in self.touched.values() if e.id not in have], key=lambda x: x.t, reverse=True)
        with self.lock:
            self.entries = ordered
            self.by_id = {e.id: e for e in ordered}
            self._sort_out()

    def touch(self, path: str) -> None:
        """A file that was just received or edited: it shows up without looking through everything again."""
        try:
            st = os.stat(path)
        except OSError:
            return
        e = Entry(str(path), st.st_mtime, st.st_size, kind_of(os.path.basename(path), st.st_size))
        if e.kind in VISUAL:
            e.t = taken(e) or e.t
        self.touched[e.id] = e
        with self.lock:
            self.by_id[e.id] = e
            self.dirty = True

    def _sort_out(self) -> None:
        """One list per tab, newest first. Pictures and clips inside code projects get their own list."""
        views: dict[str, list[Entry]] = {k: [] for k in (*KINDS, "other", "media", "project")}
        for e in self.entries:
            if e.project and e.kind in VISUAL:
                views["project"].append(e)
                continue
            views[e.kind].append(e)
            if e.kind in VISUAL:
                views["media"].append(e)
        views["all"] = self.entries
        self.dirty = False
        self.views = views
        self.counts = {k: len(v) for k, v in views.items()}

    def _seen(self, text: str) -> None:
        self.recent.append(text)
        if len(self.recent) > 14:
            del self.recent[:-14]

    def scan(self) -> None:
        """Two passes. First a quick walk (one stat per file) so the grid fills at once, then the
        date each photo and video was taken is read and remembered, so later scans are instant."""
        if self.scanning:
            return
        self.scanning = True
        try:
            began = time.monotonic()
            roots = [str(r) for r in self.roots()]
            leave = set(self.config.get("gallery_hidden", []) or [])
            found: list[Entry] = []
            stack = [(r, False, True) for r in roots]      # folder, inside a code project?, top of a drive?
            home = str(Path.home())
            personal = {os.path.join(home, n) for n in PERSONAL} | set(roots)
            self.touched = {}
            shown = began
            self.full = False
            self.progress = {"phase": "walk", "found": 0, "dir": ""}
            while stack and not self.full:
                d, project, top = stack.pop()
                self.progress = {"phase": "walk", "found": len(found), "dir": d}
                try:
                    with os.scandir(d) as it:
                        inside = list(it)
                except OSError:
                    continue
                names = {e.name for e in inside}
                if names & SKIP_MARKS and not top:
                    continue
                if not project and d not in personal and names & PROJECT_MARKS:
                    project = True
                system: set[str] = set()
                if top:
                    system = {"timeshift"} | (SYSTEM_WINDOWS if names & {"Windows", "WINDOWS"} else set())
                    system |= (SYSTEM_LINUX if {"etc", "usr"} <= names else set())
                for e in inside:
                    name = e.name
                    if name.startswith((".", "~$")):
                        continue
                    try:
                        if e.is_dir(follow_symlinks=False):
                            junction = getattr(e, "is_junction", None)     # Windows: a second way into the same folder
                            if (name in SKIP_DIRS or name in system or (project and name in PROJECT_SKIP) or e.path in leave
                                    or (junction and junction())):
                                continue
                            if (d == home and name in HOME_SKIP) or (name == "Sdk" and os.path.basename(d) == "Android"):
                                continue
                            stack.append((e.path, project, False))
                            continue
                        if not e.is_file(follow_symlinks=False):
                            continue
                        st = e.stat(follow_symlinks=False)
                        if st.st_size == 0:
                            continue
                        entry = Entry(e.path, st.st_mtime, st.st_size, kind_of(name, st.st_size), project, online_only(st))
                        known = self.dates.get(e.path)
                        if known and known[0] == int(st.st_mtime) and known[1] == st.st_size and known[2]:
                            entry.t = known[2]
                        found.append(entry)
                        if len(found) % 37 == 0:
                            self._seen(name)
                    except OSError:
                        continue
                if len(found) >= MAX_FILES:
                    self.full = True
                if time.monotonic() - shown > 1.5 and self.scanned_at == 0:
                    shown = time.monotonic()
                    self._publish(found)   # very first scan: show something while walking
            self._publish(found)
            self.looked_at, self.took = roots, time.monotonic() - began
            self.scanned_at = time.time()

            todo = [e for e in found if e.kind in VISUAL and not e.project
                    and (self.dates.get(e.path) or [None, None])[:2] != [int(e.m), e.size]]
            last = time.monotonic()
            for i, e in enumerate(todo):
                self.progress = {"phase": "dates", "found": len(found), "done": i, "total": len(todo), "dir": os.path.dirname(e.path)}
                t = taken(e)
                self.dates[e.path] = [int(e.m), e.size, round(t) if t else 0]
                if t:
                    e.t = t
                if i % 11 == 0:
                    self._seen(e.name)
                if time.monotonic() - last > 3:
                    last = time.monotonic()
                    self._publish(found)
            if todo:
                self._publish(found)
                live = {e.path for e in found}
                gone = tuple(os.path.join(r, "") for r in roots)      # dates on a drive that is unplugged now are kept
                self.dates = {p: v for p, v in self.dates.items() if p in live or not p.startswith(gone)}
                try:
                    tmp = self.dates_file.with_suffix(".tmp")
                    tmp.write_text(json.dumps(self.dates, separators=(",", ":")), "utf-8")
                    os.replace(tmp, self.dates_file)
                except OSError:
                    pass
        finally:
            self.progress = {"phase": "idle", "found": len(self.entries)}
            self.scanning = False

    def status(self) -> dict:
        return {**self.progress, "scanning": self.scanning, "recent": list(self.recent[-14:]),
                "scanned": int(self.scanned_at * 1000)}

    def stale(self) -> bool:
        """Time for another look? A computer with a lot of files is looked through less often, and a
        drive that was plugged in or out is noticed at once."""
        return self.scanned_at == 0 or time.time() - self.scanned_at > max(45, 25 * self.took) \
            or [str(r) for r in self.roots()] != self.looked_at

    def page(self, kind: str, q: str, offset: int, limit: int, order: str = "new", projects: bool = False, place: str = "") -> dict:
        with self.lock:
            if self.dirty:
                self.entries = sorted(self.by_id.values(), key=lambda x: x.t, reverse=True)
                self._sort_out()
            views, counts = self.views, dict(self.counts)
        src = views.get(kind, views.get("media", []))
        if projects and kind in ("media", *VISUAL):
            extra = [e for e in views.get("project", []) if kind in ("media", e.kind)]
            src = sorted(src + extra, key=lambda e: e.t, reverse=True)
        if place:
            at = os.path.join(place, "")
            src = [e for e in src if e.path.startswith(at)]
        if q:
            words = q.lower().split()
            src = [e for e in src if all(w in e.path.lower() for w in words)] if len(words) > 1 else \
                  [e for e in src if words[0] in os.path.join(os.path.basename(os.path.dirname(e.path)), e.name).lower()]
        if order == "size":
            src = sorted(src, key=lambda e: -e.size)
        elif order == "name":
            src = sorted(src, key=lambda e: e.name.casefold())
        elif order == "old":
            src = src[::-1]
        return {"total": len(src), "offset": offset, "items": [e.public() for e in src[offset:offset + limit]],
                "bytes": sum(e.size for e in src), "counts": counts, "places": self.looked_at, "full": self.full,
                "home": str(Path.home()), "scanning": self.scanning, "progress": self.status(), "scanned": int(self.scanned_at * 1000)}

    def get(self, eid: str) -> Entry | None:
        return self.by_id.get(eid)

    # ---- thumbnails ------------------------------------------------------- #
    def thumb(self, e: Entry) -> Path | None:
        """A small JPEG for the grid, made once and cached. None when it can't be made."""
        out = self.thumbs / f"{e.id}-{int(e.m)}.jpg"
        if out.exists():
            return out
        if e.away:
            return None
        tmp = out.with_suffix(f".{threading.get_ident()}.part")
        try:
            if e.kind == "photo":
                if e.name.lower().endswith(".svg"):
                    return None
                from PIL import Image, ImageOps
                with Image.open(e.path) as im:
                    im.draft("RGB", (THUMB * 2, THUMB * 2))   # JPEGs decode straight to a small size
                    im = ImageOps.exif_transpose(im)
                    im.thumbnail((THUMB, THUMB))
                    if im.mode not in ("RGB", "L"):
                        bg = Image.new("RGB", im.size, (24, 24, 24))
                        im = im.convert("RGBA")
                        bg.paste(im, mask=im.split()[-1])
                        im = bg
                    im.save(tmp, "JPEG", quality=78)
            elif e.kind == "pdf" and self.pdftoppm:
                subprocess.run([self.pdftoppm, "-jpeg", "-f", "1", "-l", "1", "-singlefile", "-scale-to", "540", e.path,
                                str(tmp.with_suffix(""))], capture_output=True, timeout=15,
                               creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
                made = tmp.with_suffix(".jpg")      # pdftoppm adds the ending itself
                if made.exists():
                    os.replace(made, tmp)
            elif e.kind == "video" and self.ffmpeg:
                r = subprocess.run(
                    [self.ffmpeg, "-v", "error", "-ss", "1", "-i", e.path, "-frames:v", "1",
                     "-vf", f"scale={THUMB}:-2", "-q:v", "5", "-f", "mjpeg", "-y", str(tmp)],
                    capture_output=True, timeout=20, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
                if r.returncode != 0 or not tmp.exists() or tmp.stat().st_size == 0:
                    subprocess.run(   # clips shorter than a second: take the very first frame
                        [self.ffmpeg, "-v", "error", "-i", e.path, "-frames:v", "1", "-vf", f"scale={THUMB}:-2",
                         "-q:v", "5", "-f", "mjpeg", "-y", str(tmp)],
                        capture_output=True, timeout=20, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            else:
                return None
            if tmp.exists() and tmp.stat().st_size > 0:
                os.replace(tmp, out)
                return out
        except Exception:
            pass
        finally:
            try:
                tmp.unlink()
            except OSError:
                pass
        return None

    def prune_thumbs(self) -> None:
        """Removes thumbnails of files that no longer exist."""
        keep = {f"{e.id}-{int(e.m)}.jpg" for e in self.entries}
        try:
            for f in os.scandir(self.thumbs):
                if f.name not in keep:
                    try:
                        os.unlink(f.path)
                    except OSError:
                        pass
        except OSError:
            pass

    # ---- trash ------------------------------------------------------------ #
    def trash(self, ids: list[str]) -> tuple[int, list[str]]:
        """Moves files to the system Trash / Recycle Bin. Returns (moved, names that failed)."""
        moved, failed = 0, []
        for eid in ids:
            e = self.by_id.get(eid)
            if e is None:
                continue
            if trash_file(e.path):
                moved += 1
                self.touched.pop(eid, None)
                with self.lock:
                    self.by_id.pop(eid, None)
            else:
                failed.append(e.name)
        with self.lock:
            self.entries = [e for e in self.entries if e.id in self.by_id]
            self._sort_out()
        return moved, failed


def trash_file(path: str) -> bool:
    if not os.path.exists(path):
        return True
    try:
        if sys.platform.startswith("win"):
            return _trash_windows(path)
        if sys.platform == "darwin":
            script = f'tell application "Finder" to delete POSIX file "{path}"'
            return subprocess.run(["osascript", "-e", script], capture_output=True, timeout=30).returncode == 0
        if shutil.which("gio"):
            if subprocess.run(["gio", "trash", "--", path], capture_output=True, timeout=30).returncode == 0:
                return True
        return _trash_xdg(path)
    except Exception:
        return False


def _trash_xdg(path: str) -> bool:
    """The freedesktop.org Trash spec, for systems without gio. Home file system only."""
    base = Path(os.environ.get("XDG_DATA_HOME") or Path.home() / ".local/share") / "Trash"
    files, info = base / "files", base / "info"
    files.mkdir(parents=True, exist_ok=True)
    info.mkdir(parents=True, exist_ok=True)
    if os.stat(path).st_dev != os.stat(files).st_dev:
        return False   # another drive: its own trash folder is needed, which gio handles
    name, n = os.path.basename(path), 1
    target = name
    while (files / target).exists() or (info / f"{target}.trashinfo").exists():
        stem, dot, ext = name.rpartition(".")
        target = f"{stem}.{n}.{ext}" if dot else f"{name}.{n}"
        n += 1
    (info / f"{target}.trashinfo").write_text(
        f"[Trash Info]\nPath={quote(os.path.abspath(path))}\nDeletionDate={time.strftime('%Y-%m-%dT%H:%M:%S')}\n", "utf-8")
    os.rename(path, files / target)
    return True


def _trash_windows(path: str) -> bool:
    import ctypes
    from ctypes import wintypes

    class SHFILEOPSTRUCTW(ctypes.Structure):
        _fields_ = [("hwnd", wintypes.HWND), ("wFunc", wintypes.UINT), ("pFrom", ctypes.c_void_p),
                    ("pTo", ctypes.c_void_p), ("fFlags", ctypes.c_ushort), ("fAnyOperationsAborted", wintypes.BOOL),
                    ("hNameMappings", ctypes.c_void_p), ("lpszProgressTitle", ctypes.c_void_p)]

    FO_DELETE, FOF_ALLOWUNDO, FOF_NOCONFIRMATION, FOF_SILENT, FOF_NOERRORUI = 3, 0x40, 0x10, 0x4, 0x400
    # The path list must end with two nulls; the buffer adds one after the one written here.
    buf = ctypes.create_unicode_buffer(os.path.abspath(path) + "\0")
    op = SHFILEOPSTRUCTW(None, FO_DELETE, ctypes.cast(buf, ctypes.c_void_p), None,
                         FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_SILENT | FOF_NOERRORUI, False, None, None)
    return ctypes.windll.shell32.SHFileOperationW(ctypes.byref(op)) == 0 and not op.fAnyOperationsAborted


# ---- photo editing ---------------------------------------------------------- #
def entry_id(path: str) -> str:
    return hashlib.sha1(path.encode("utf-8", "surrogatepass")).hexdigest()[:16]


def _saturate(im, s: float):
    """Same maths as the CSS saturate() filter the editor previews with."""
    m = (0.213 + 0.787 * s, 0.715 - 0.715 * s, 0.072 - 0.072 * s, 0,
         0.213 - 0.213 * s, 0.715 + 0.285 * s, 0.072 - 0.072 * s, 0,
         0.213 - 0.213 * s, 0.715 - 0.715 * s, 0.072 + 0.928 * s, 0)
    return im.convert("RGB", m)


def render_edit(path: str, ops: dict):
    """Applies the editor's steps to the full-size photo, in the order the preview shows them:
    rotate (clockwise quarter turns), flip, crop (fractions of the turned photo), then light,
    contrast and colour (matching the CSS brightness(), contrast() and saturate() filters)."""
    from PIL import Image, ImageEnhance, ImageOps
    im = Image.open(path)
    info = {k: im.info[k] for k in ("icc_profile", "dpi") if k in im.info}
    exif = im.getexif()
    im = ImageOps.exif_transpose(im)
    T = getattr(Image, "Transpose", Image)      # Pillow < 9.1 (Ubuntu 22.04) has the old names
    turns = int(ops.get("rotate", 0)) // 90 % 4
    if turns:
        im = im.transpose([None, T.ROTATE_270, T.ROTATE_180, T.ROTATE_90][turns])
    if ops.get("flipH"):
        im = im.transpose(T.FLIP_LEFT_RIGHT)
    if ops.get("flipV"):
        im = im.transpose(T.FLIP_TOP_BOTTOM)
    c = ops.get("crop")
    if c:
        W, H = im.size
        x0 = max(0, min(W - 1, round(float(c["x"]) * W)))
        y0 = max(0, min(H - 1, round(float(c["y"]) * H)))
        x1 = max(x0 + 1, min(W, round((float(c["x"]) + float(c["w"])) * W)))
        y1 = max(y0 + 1, min(H, round((float(c["y"]) + float(c["h"])) * H)))
        if (x0, y0, x1, y1) != (0, 0, W, H):
            im = im.crop((x0, y0, x1, y1))
    b, k, s = (float(ops.get(n, 1)) for n in ("brightness", "contrast", "saturation"))
    if abs(b - 1) > 1e-3 or abs(k - 1) > 1e-3 or abs(s - 1) > 1e-3:
        alpha = im.getchannel("A") if im.mode in ("RGBA", "LA") or (im.mode == "P" and "transparency" in im.info) else None
        im = im.convert("RGB")
        if abs(b - 1) > 1e-3:
            im = ImageEnhance.Brightness(im).enhance(b)
        if abs(k - 1) > 1e-3:
            lut = [max(0, min(255, round((v - 127.5) * k + 127.5))) for v in range(256)]
            im = im.point(lut * 3)
        if abs(s - 1) > 1e-3:
            im = _saturate(im, s)
        if alpha is not None:
            im.putalpha(alpha)
    if exif:
        exif[0x0112] = 1          # the pixels are upright now
        info["exif"] = exif.tobytes()
    return im, info


def save_edit(e: Entry, ops: dict, mode: str) -> str:
    """Saves an edited photo. "copy" writes "name (edited).jpg" next to it; "replace" puts the
    original in the Trash first, so it can always be restored. Returns the new file's path."""
    ext = e.name.rsplit(".", 1)[-1].lower()
    if ext not in EDITABLE:
        raise ValueError("This kind of picture can't be edited here.")
    im, info = render_edit(e.path, ops)
    fmt = {"jpg": "JPEG", "jpeg": "JPEG", "png": "PNG", "webp": "WEBP", "bmp": "BMP"}[ext]
    if fmt == "JPEG":
        if im.mode not in ("RGB", "L"):
            im = im.convert("RGB")
        info.update(quality=95, subsampling=0, optimize=True)
    elif fmt == "WEBP":
        info.update(quality=95, method=4)
    elif fmt == "BMP":
        info.pop("exif", None)
        info.pop("icc_profile", None)
    st = os.stat(e.path)
    folder, stem = os.path.dirname(e.path), e.name.rsplit(".", 1)[0]
    if mode == "copy":
        target, i = os.path.join(folder, f"{stem} (edited).{ext}"), 2
        while os.path.exists(target):
            target, i = os.path.join(folder, f"{stem} (edited {i}).{ext}"), i + 1
        im.save(target, fmt, **info)
        os.utime(target, (st.st_atime, st.st_mtime))      # sits right next to the original
        return target
    tmp = os.path.join(folder, f".{stem}.tonefer-edit.{ext}")
    im.save(tmp, fmt, **info)
    if not trash_file(e.path):
        os.remove(tmp)
        raise OSError("Couldn't move the original to the Trash, so nothing was changed.")
    os.replace(tmp, e.path)
    os.utime(e.path, (st.st_atime, st.st_mtime + 1))       # new mtime: the thumbnail is remade
    return e.path
