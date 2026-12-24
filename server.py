"""Tonefer laptop server.

Runs on the laptop. Serves two UIs:
  * /desk  - the laptop UI, reachable ONLY from this machine (loopback)
  * /      - the phone UI, reachable over the local network (phone hotspot)

Everything the phone sends or receives is end-to-end encrypted with a 32-byte
key that is shared once, by scanning a QR code (the key travels in the URL
fragment, which browsers never send to a server). Anything that does not
decrypt with that key is rejected.
"""

from __future__ import annotations

import asyncio
import json
import mimetypes
import os
import platform
import shutil
import struct
import subprocess
import sys
import time
import unicodedata
import uuid
import webbrowser
from pathlib import Path

import nacl.exceptions
import nacl.secret
import nacl.utils
import netinfo
import qrcode
import qrcode.image.svg
import backup as bk
import gallery as gal
import nearby as nb
import phones as ph
import transfer as tx
import update as up
from aiohttp import WSMsgType, web

def _read_version() -> str:
    try:
        return (Path(__file__).resolve().parent / "VERSION").read_text().strip()
    except OSError:
        return "dev"


VERSION = _read_version()
APP_DIR = Path(os.environ.get("TONEFER_HOME", Path.home() / ".tonefer"))
FILES_DIR = Path(os.environ.get("TONEFER_FILES", Path.home() / "Tonefer"))
PORT = int(os.environ.get("TONEFER_PORT", "8765"))
WEB = Path(__file__).resolve().parent / "web"
MAX_FILE = 512 * 1024 * 1024  # cap for the old single-request upload; chunked transfers have none
PARTIAL = APP_DIR / "partial"
CSP = ("default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; "
       "media-src 'self' blob:; connect-src 'self' ws: wss:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'")
LOCAL_HOSTS = {"127.0.0.1", "localhost", "[::1]", "::1"}


# --------------------------------------------------------------------------- #
# History
# --------------------------------------------------------------------------- #
class History:
    def __init__(self, path: Path):
        self.path = path
        self.items: list[dict] = []
        if path.exists():
            try:
                self.items = json.loads(path.read_text("utf-8"))
            except (ValueError, OSError):
                self.items = []

    def save(self) -> None:
        tmp = self.path.with_suffix(".tmp")
        tmp.write_text(json.dumps(self.items, ensure_ascii=False), "utf-8")
        tmp.replace(self.path)

    def add(self, item: dict) -> dict:
        self.items.append(item)
        self.save()
        return item

    def get(self, item_id: str) -> dict | None:
        return next((i for i in self.items if i["id"] == item_id), None)

    def remove(self, item_id: str) -> dict | None:
        item = self.get(item_id)
        if item:
            self.items.remove(item)
            self.save()
        return item

    def clear(self) -> None:
        self.items = []
        self.save()

    @staticmethod
    def public(item: dict) -> dict:
        return {k: v for k, v in item.items() if k != "path"}

    @staticmethod
    def for_phone(item: dict) -> dict:
        """What a phone is told. Not where the file is, nor who else got it."""
        return {k: v for k, v in item.items() if k not in ("path", "session", "aud")}

    def public_list(self) -> list[dict]:
        return [self.public(i) for i in self.items]


def new_item(kind: str, origin: str, **extra) -> dict:
    return {"id": uuid.uuid4().hex[:16], "kind": kind, "origin": origin,
            "ts": int(time.time() * 1000), **extra}


def clean_id(s: str) -> str:
    """A device id: hex digits only."""
    return "".join(c for c in s if c in "0123456789abcdef")[:32]


def safe_name(name: str) -> str:
    name = Path(name.replace("\\", "/")).name.strip()
    # Invisible characters can disguise a file's real ending; "." and ".." aren't names.
    name = "".join(c for c in name if unicodedata.category(c) != "Cf")
    if not name.strip(". "):
        name = "file"
    bad = '<>:"/\\|?*\x00'
    name = "".join("_" if c in bad or ord(c) < 32 else c for c in name)
    return name[:180]


def unique_path(folder: Path, name: str) -> Path:
    folder.mkdir(parents=True, exist_ok=True)
    p = folder / name
    stem, suffix, n = p.stem, p.suffix, 1
    while p.exists():
        p = folder / f"{stem} ({n}){suffix}"
        n += 1
    return p


def lan_addresses() -> list[str]:
    return [d["ip"] for d in netinfo.addresses()]


# --------------------------------------------------------------------------- #
# Transfer speed
# --------------------------------------------------------------------------- #
class Meter:
    """Measures real bytes/second of one network transfer and reports it live to the laptop UI.

    dir "in"  = phone → laptop,  dir "out" = laptop → phone.
    """

    def __init__(self, app: "Tonefer", direction: str, total: int, label: str):
        self.app, self.dir, self.total, self.label = app, direction, total, label
        self.id = uuid.uuid4().hex[:8]
        self.start = time.monotonic()
        self.bytes = 0
        self.samples: list[tuple[float, int]] = [(self.start, 0)]
        self.last_emit = 0.0

    def rate(self, now: float) -> float:
        # Rate over the last ~1.2 s, so the needle follows the live speed.
        while len(self.samples) > 2 and now - self.samples[0][0] > 1.2:
            self.samples.pop(0)
        t0, b0 = self.samples[0]
        return (self.bytes - b0) / max(now - t0, 1e-3)

    async def add(self, n: int) -> None:
        self.bytes += n
        now = time.monotonic()
        self.samples.append((now, self.bytes))
        if now - self.last_emit >= 0.2:
            self.last_emit = now
            await self.app.desk_send({"type": "rate", "id": self.id, "dir": self.dir, "label": self.label,
                                      "bps": self.rate(now), "bytes": self.bytes, "total": self.total,
                                      "done": False})

    async def finish(self) -> float:
        elapsed = max(time.monotonic() - self.start, 1e-3)
        avg = self.bytes / elapsed
        await self.app.desk_send({"type": "rate", "id": self.id, "dir": self.dir, "label": self.label,
                                  "bps": avg, "bytes": self.bytes, "total": self.total, "done": True,
                                  "seconds": elapsed})
        return avg


SPEEDTEST_BYTES = 16 * 1024 * 1024
_NOISE = os.urandom(256 * 1024)


# --------------------------------------------------------------------------- #
# Settings stored on the laptop (~/.tonefer/config.json)
# --------------------------------------------------------------------------- #
class Config:
    def __init__(self, path: Path):
        self.path = path
        try:
            self.data = json.loads(path.read_text("utf-8"))
        except (OSError, ValueError):
            self.data = {}

    def get(self, key, default=None):
        return self.data.get(key, default)

    def set(self, **values) -> None:
        self.data.update(values)
        self.path.write_text(json.dumps(self.data, indent=2), "utf-8")


# --------------------------------------------------------------------------- #
# App
# --------------------------------------------------------------------------- #
class Tonefer:
    def __init__(self):
        APP_DIR.mkdir(parents=True, exist_ok=True)
        FILES_DIR.mkdir(parents=True, exist_ok=True)
        self.history = History(APP_DIR / "history.json")
        self.book = ph.PhoneBook(APP_DIR)
        self.sockets: dict[web.WebSocketResponse, ph.Phone] = {}   # open connections and whose they are
        self.desks: set[web.WebSocketResponse] = set()
        self._net_checked = -1e9
        self._net_cache: dict = {}
        self.config = Config(APP_DIR / "config.json")
        self.hotspot_status = ""
        self.downloads = 0   # laptop → phone streams in flight
        self.gallery = gal.Gallery(APP_DIR, self.config)
        self.port = PORT
        self.nearby = nb.Nearby(self)
        self.loop: asyncio.AbstractEventLoop | None = None
        self.backup = bk.Backup(self.config, FILES_DIR / "Phone backup", on_done=self._backup_done)
        self.thumb_slots = asyncio.Semaphore(4)
        self.latest: str | None = None   # newest published version, once checked
        self.updating = False
        self.uploads: dict[str, tx.Incoming] = {}
        self.zips: dict[str, tx.ZipBuild] = {}
        shutil.rmtree(PARTIAL, ignore_errors=True)  # leftovers from a crash
        PARTIAL.mkdir(parents=True, exist_ok=True)

    # ---- broadcasting --------------------------------------------------- #
    def online(self) -> list[ph.Phone]:
        return list({p.id: p for p in self.sockets.values()}.values())

    async def to_phones(self, event: dict, only=None) -> None:
        """Sends an event to phones, each sealed with its own key. ``only`` picks which phones."""
        for ws, p in list(self.sockets.items()):
            if only is not None and not only(p):
                continue
            try:
                await ws.send_str(p.seal_json(event))
            except Exception:
                self.sockets.pop(ws, None)

    async def desk_send(self, event: dict) -> None:
        msg = json.dumps(event)
        for ws in list(self.desks):
            try:
                await ws.send_str(msg)
            except Exception:
                self.desks.discard(ws)

    async def announce_presence(self) -> None:
        await self.desk_send({"type": "presence", **self.presence()})

    def presence(self) -> dict:
        """What the laptop view needs to know about phones: who there is and who is connected."""
        on = {p.id for p in self.online()}
        return {"phones": len(on), "people": [
            {"id": p.id, "name": p.name, "online": p.id in on, "guest": p.guest, "expires": int(p.expires * 1000)}
            for p in self.book.active()], "moved": self.book.moved,
            "codes": [{"id": p.id, "name": p.name, "expires": int(p.expires * 1000)}
                      for p in self.book.phones.values() if p.guest and p.live and not p.claimed]}

    async def publish(self, item: dict) -> dict:
        self.history.add(item)
        # The laptop sees everything. A phone hears only about its own chat.
        await self.desk_send({"type": "item", "item": History.public(item)})
        await self.to_phones({"type": "item", "item": History.for_phone(item)}, lambda p: self.book.may_see(p, item))
        if item["origin"] == "phone" and item.get("path"):
            await asyncio.to_thread(self.gallery.touch, str(FILES_DIR / item["path"]))
        return item

    # ---- names ------------------------------------------------------------ #
    def host_name(self) -> str:
        return str(self.config.get("name") or platform.node() or "Laptop")[:40]

    def peers(self, p: ph.Phone) -> list[dict]:
        """Who a phone can send to: this laptop. (Phones don't learn about each other.)"""
        return [{"id": "host", "name": self.host_name(), "kind": "host", "online": True},
                {"id": p.device or p.id, "name": p.name, "kind": "phone", "online": True}]

    @staticmethod
    def sender(p: ph.Phone) -> dict:
        """Who an item is from. Taken from the key it was sealed with, never from what the phone claims."""
        return {"from": p.device or p.id, "by": p.name, "session": p.id}

    # ---- where files live ------------------------------------------------ #
    def recv_dir(self, p: ph.Phone | None = None) -> Path:
        """Received files go in Received/, guests' in Received/Guest <name>/, and (Settings →
        Sort by person, on by default) a phone's in Received/<its name>/."""
        base = Path(self.config.get("received_dir") or FILES_DIR / "Received")
        if p and p.guest:
            return base / f"Guest {safe_name(p.name)}"
        if p and p.name and self.config.get("by_person", True):
            return base / safe_name(p.name)
        return base

    @staticmethod
    def rel(dest: Path) -> str:
        """Stored path: relative inside the Tonefer folder, absolute anywhere else."""
        try:
            return str(dest.relative_to(FILES_DIR))
        except ValueError:
            return str(dest)

    def store_file(self, folder: Path, name: str, data: bytes, mime: str | None, p: ph.Phone) -> dict:
        name = safe_name(name)
        dest = unique_path(folder, name)
        dest.write_bytes(data)
        mime = mime or mimetypes.guess_type(name)[0] or "application/octet-stream"
        return new_item("file", "phone", name=dest.name, size=len(data), mime=mime, path=self.rel(dest), **self.sender(p))

    # ---- middleware ----------------------------------------------------- #
    @web.middleware
    async def guard(self, request: web.Request, handler):
        if request.path.startswith("/desk"):
            # Laptop UI: loopback only, and a localhost Host header
            # (blocks other devices and DNS-rebinding tricks).
            host = (request.host or "").rsplit(":", 1)[0]
            if request.remote not in ("127.0.0.1", "::1") or host not in LOCAL_HOSTS:
                raise web.HTTPForbidden(text="The laptop view is only available on this computer.")
            # Web pages from other sites can still aim requests at 127.0.0.1. Browsers label those,
            # so only the laptop view itself gets through. "null" is what a sandboxed frame on any
            # website sends, so it counts as foreign too.
            origin = request.headers.get("Origin")
            if origin and origin != f"http://{request.host}":
                raise web.HTTPForbidden(text="Requests from other websites aren't allowed.")
            if request.headers.get("Sec-Fetch-Site") in ("cross-site", "same-site") and request.path not in ("/desk", "/desk/"):
                raise web.HTTPForbidden(text="Requests from other websites aren't allowed.")
        elif request.path.startswith("/n/"):
            # Only the Android app talks here. A browser always says where a request comes from.
            if "Origin" in request.headers or "Sec-Fetch-Site" in request.headers:
                raise web.HTTPForbidden(text="Only for the Tonefer app.")
        elif request.path.startswith("/api") or request.path == "/ws":
            token = request.headers.get("X-Tonefer-Token") or request.query.get("t", "")
            p = self.book.by_token(token)
            # A code nobody has claimed can only be checked and claimed (by opening /ws).
            if p is None or (not p.claimed and request.path not in ("/ws", "/api/ping")):
                raise web.HTTPUnauthorized(text="Not connected. Scan the QR code on your laptop.")
            request["phone"] = p
        resp = await handler(request)
        if getattr(resp, "prepared", False):
            return resp
        resp.headers.setdefault("Cache-Control", "no-store")     # thumbnails and photos set their own
        resp.headers["X-Content-Type-Options"] = "nosniff"
        # Only our own scripts run, and no other site can frame the page (to trick a click on Accept).
        resp.headers.setdefault("Content-Security-Policy", CSP)
        resp.headers["Referrer-Policy"] = "same-origin" if request.path.startswith("/desk") else "no-referrer"
        return resp

    # ---- phone side ----------------------------------------------------- #
    async def phone_index(self, request):
        return web.FileResponse(WEB / "phone" / "index.html")

    async def phone_ws(self, request):
        ws = web.WebSocketResponse(heartbeat=45, max_msg_size=4 * 1024 * 1024)  # generous: a busy upload delays pongs
        p: ph.Phone = request["phone"]
        dev = clean_id(request.query.get("d", ""))
        new = not p.claimed
        proof = self.book.by_token(request.query.get("prev", "")) if new and dev else None
        mine = self.book.claim(p, dev, ph.guess_name(request.headers.get("User-Agent", "")))
        await ws.prepare(request)
        if not mine:
            # One code, one phone: a second phone with the same code gets nothing.
            await ws.close(code=4001, message=b"used")
            return ws
        if new and proof is not None and proof is not p and proof.device == dev and not proof.guest and not p.guest:
            # It scanned a new code while still holding a working key of its own. That key proves it
            # is the same phone, so its chat carries on. A name or an id alone proves nothing.
            self.adopt(p, [i for i in self.history.items if i.get("session") == proof.id])
            self.book.drop(proof.id)
        self.sockets[ws] = p
        self.book.seen(p)
        if new:
            await self.welcome(p)
        else:
            await self.announce_presence()
        hello = {"type": "hello", "host": self.host_name(), "features": ["names", "delete"], "peers": self.peers(p),
                 "items": [History.for_phone(i) for i in self.history.items if self.book.may_see(p, i)]}
        if p.guest:
            hello["guest"] = p.name
        await ws.send_str(p.seal_json(hello))
        try:
            async for msg in ws:
                if msg.type != WSMsgType.TEXT:
                    continue
                try:
                    data = p.open_json(msg.data)
                except (nacl.exceptions.CryptoError, ValueError):
                    await ws.close(code=4001, message=b"bad key")
                    break
                kind = data.get("type")
                if kind == "text":
                    text = str(data.get("text", ""))[:100_000]
                    if text.strip():
                        await self.publish(new_item("text", "phone", text=text, **self.sender(p)))
                elif kind == "me":
                    if self.book.rename(p, str(data.get("name", ""))):
                        await self.to_phones({"type": "peers", "peers": self.peers(p)}, lambda x: x is p)
                        await self.announce_presence()
                elif kind == "delete":
                    await self.phone_delete(p, str(data.get("id", "")))
        finally:
            self.sockets.pop(ws, None)
            self.book.seen(p)
            await self.announce_presence()
        return ws

    async def welcome(self, p: ph.Phone) -> None:
        """A phone got a key of its own. Its older entry (same phone, connected before) is closed."""
        for ws, x in list(self.sockets.items()):
            if x.removed or self.book.get(x.id) is None:
                self.sockets.pop(ws, None)
                await ws.close(code=4001, message=b"replaced")
        await self.announce_presence()
        await self.desk_send({"type": "joined", "id": p.id, "name": p.name, "guest": p.guest,
                              "earlier": len(self.book.earlier_items(p, self.history.items))})

    def adopt(self, p: ph.Phone, items: list[dict]) -> int:
        for i in items:
            i["session"] = p.id
        if items:
            self.history.save()
        return len(items)

    async def phone_delete(self, p: ph.Phone, item_id: str) -> None:
        """Delete for everyone: only what this phone sent itself."""
        item = self.history.get(item_id)
        if item and item.get("session") == p.id and item.get("origin") == "phone":
            await self.remove_item(item_id)

    async def remove_item(self, item_id: str) -> dict | None:
        item = self.history.remove(item_id)
        if item:
            if self.config.get("delete_files") and item.get("path"):
                path = Path(item["path"]) if os.path.isabs(item["path"]) else FILES_DIR / item["path"]
                await asyncio.to_thread(gal.trash_file, str(path))
            await self.broadcast({"type": "deleted", "id": item["id"]})
        return item

    async def phone_ping(self, request):
        return web.json_response({"ok": True, "version": VERSION})

    async def phone_upload(self, request):
        if request.content_length and request.content_length > MAX_FILE + 1024:
            raise web.HTTPRequestEntityTooLarge(MAX_FILE, request.content_length)
        p = request["phone"]
        try:
            meta = p.open_json(request.headers.get("X-Tonefer-Meta", ""))
        except (nacl.exceptions.CryptoError, ValueError):
            raise web.HTTPForbidden(text="Payload did not decrypt. Re-pair your phone.")
        name = str(meta.get("name", "file"))
        meter = Meter(self, "in", request.content_length or 0, name)
        buf = bytearray()
        async for chunk in request.content.iter_chunked(64 * 1024):
            buf += chunk
            if len(buf) > MAX_FILE + 1024:
                raise web.HTTPRequestEntityTooLarge(MAX_FILE, len(buf))
            await meter.add(len(chunk))
        await meter.finish()
        try:
            data = await asyncio.to_thread(p.open, bytes(buf))
        except (nacl.exceptions.CryptoError, ValueError):
            raise web.HTTPForbidden(text="Payload did not decrypt. Re-pair your phone.")
        item = self.store_file(self.recv_dir(p), name, data, meta.get("mime"), p)
        await self.publish(item)
        return web.json_response({"ok": True, "id": item["id"]})

    async def phone_file(self, request):
        item = self.history.get(request.match_info["id"])
        if not item or item["kind"] != "file" or not self.book.may_see(request["phone"], item):
            raise web.HTTPNotFound()
        path = FILES_DIR / item["path"]
        if not path.exists():
            raise web.HTTPGone(text="File was moved or deleted on the laptop.")
        if request.query.get("v") == "2":
            return await self.stream_file(request, item, path)
        if path.stat().st_size > MAX_FILE:
            raise web.HTTPRequestEntityTooLarge(MAX_FILE, path.stat().st_size,
                                                text="Update Tonefer on your phone to receive files this big.")
        data = await asyncio.to_thread(path.read_bytes)
        sealed = await asyncio.to_thread(request["phone"].seal, data)
        return await self.stream_out(request, sealed, item["name"])

    async def stream_out(self, request, payload, label: str, total: int | None = None):
        """Sends bytes to the phone in chunks, measuring the real network speed."""
        size = total if total is not None else len(payload)
        resp = web.StreamResponse(headers={"Content-Type": "application/octet-stream", "Cache-Control": "no-store"})
        resp.content_length = size
        await resp.prepare(request)
        meter = Meter(self, "out", size, label)
        step = 256 * 1024
        sent = 0
        while sent < size:
            n = min(step, size - sent)
            chunk = payload[sent:sent + n] if total is None else _NOISE[:n]
            await resp.write(chunk)
            sent += n
            await meter.add(n)
        await resp.write_eof()
        await meter.finish()
        return resp

    async def phone_speed_down(self, request):
        n = min(int(request.query.get("n", SPEEDTEST_BYTES)), 128 * 1024 * 1024)
        return await self.stream_out(request, None, "Speed test", total=n)

    async def phone_speed_up(self, request):
        meter = Meter(self, "in", request.content_length or 0, "Speed test")
        async for chunk in request.content.iter_chunked(64 * 1024):
            await meter.add(len(chunk))
        bps = await meter.finish()
        return web.json_response({"ok": True, "bps": bps})

    # ---- big transfers (protocol v2) ------------------------------------ #
    def _meta(self, request, raw: str) -> dict:
        try:
            meta = request["phone"].open_json(raw.strip())
        except (nacl.exceptions.CryptoError, ValueError, TypeError):
            raise web.HTTPForbidden(text="Payload did not decrypt. Re-pair your phone.")
        if not isinstance(meta, dict):
            raise web.HTTPBadRequest(text="Bad request")
        return meta

    @staticmethod
    def _int(v, default: int = -1) -> int:
        try:
            return int(v)
        except (TypeError, ValueError):
            return default

    async def stream_file(self, request, item: dict, path: Path):
        """Laptop → phone, any size: length-prefixed frames, each sealed on its own."""
        size = path.stat().st_size
        frames = max(1, -(-size // tx.DCHUNK))
        start = min(max(self._int(request.query.get("from"), 0), 0), frames)
        resp = web.StreamResponse(headers={
            "Content-Type": "application/octet-stream", "Cache-Control": "no-store",
            "X-Tonefer-Format": "2", "X-Tonefer-Size": str(size), "X-Tonefer-Frames": str(frames),
            "X-Tonefer-Chunk": str(tx.DCHUNK)})
        resp.content_length = tx.frames_size(size, start)
        await resp.prepare(request)
        meter = Meter(self, "out", max(size - start * tx.DCHUNK, 0), item["name"])
        tid = item["id"]
        key = request["phone"]

        def frame(fh, i: int) -> bytes:
            sealed = key.seal(tx.header(tid, i, i == frames - 1) + fh.read(tx.DCHUNK))
            return struct.pack(">I", len(sealed)) + sealed

        self.downloads += 1
        try:
            with open(path, "rb") as fh:
                fh.seek(start * tx.DCHUNK)
                for i in range(start, frames):
                    out = await asyncio.to_thread(frame, fh, i)
                    await resp.write(out)
                    await meter.add(len(out) - tx.FRAME_OVERHEAD)
            await resp.write_eof()
        except ConnectionResetError:
            pass        # the phone stopped the download or left; it asks again from where it was
        finally:
            self.downloads -= 1
            await meter.finish()
        return resp

    async def phone_zip_start(self, request):
        meta = self._meta(request, await request.text())
        self.need_space(self._int(meta.get("size")), self.recv_dir(request["phone"]))
        zid = tx.new_id()
        z = await asyncio.to_thread(tx.ZipBuild, zid, str(meta.get("name") or "Tonefer"), "phone", PARTIAL,
                                    self._int(meta.get("files"), 0), self._int(meta.get("size")))
        z.meter = Meter(self, "in", max(z.expected_size, 0), z.name)
        z.sid = request["phone"].id
        z.extra = self.sender(request["phone"])
        self.zips[zid] = z
        return web.json_response({"zip": zid, "name": z.name})

    def need_space(self, size: int, where: Path) -> None:
        """Refuses a transfer the disk can't hold, with a message the phone shows as it is."""
        if size <= 0:
            return
        try:
            where.mkdir(parents=True, exist_ok=True)
            free = min(shutil.disk_usage(where).free, shutil.disk_usage(PARTIAL).free)
        except OSError:
            return
        if free < size + (200 << 20):
            raise web.HTTPInsufficientStorage(
                text=f"The laptop's disk is too full: {free / 1e9:.1f} GB free, {size / 1e9:.1f} GB needed")

    async def phone_upload_start(self, request):
        meta = self._meta(request, await request.text())
        name = safe_name(str(meta.get("name") or "file"))
        size = self._int(meta.get("size"))
        if not meta.get("zip"):
            self.need_space(size, self.recv_dir(request["phone"]))
        mime = str(meta.get("mime") or "") or mimetypes.guess_type(name)[0] or "application/octet-stream"
        tid = tx.new_id()
        zid = meta.get("zip")
        if zid:
            z = self.zips.get(str(zid))
            if z is None or z.zf is None or z.sid != request["phone"].id:
                raise web.HTTPNotFound(text="That zip is no longer open. Send the folder again.")
            async with z.lock:
                busy = self.uploads.get(z.owner or "")
                if busy is not None and not busy.done:
                    return web.json_response({"ok": False, "busy": busy.id, "next": busy.next}, status=409)
                mtime = self._int(meta.get("mtime"), 0) / 1000 or None
                await asyncio.to_thread(z.open_entry, str(meta.get("path") or name), size, mtime)
                z.owner = tid
                z.last_seen = time.monotonic()
            inc = tx.Incoming(tid, name, mime, size, "phone", zipb=z)
            inc.meter = z.meter
        else:
            tmp = PARTIAL / f"{tid}.part"
            inc = tx.Incoming(tid, name, mime, size, "phone", tmp=tmp)
            inc.fh = await asyncio.to_thread(open, tmp, "wb")
            inc.meter = Meter(self, "in", max(size, 0), name)
        inc.sid = request["phone"].id
        inc.extra = self.sender(request["phone"])
        self.uploads[tid] = inc
        return web.json_response({"id": tid, "chunk": tx.CHUNK, "next": 0})

    async def phone_upload_state(self, request):
        inc = self.uploads.get(request.match_info["tid"])
        if inc is None or inc.sid != request["phone"].id:
            raise web.HTTPNotFound(text="Unknown transfer")
        return web.json_response({"next": inc.next, "done": inc.done, "bytes": inc.bytes})

    async def phone_upload_chunk(self, request):
        tid = request.match_info["tid"]
        inc = self.uploads.get(tid)
        if inc is None or inc.sid != request["phone"].id:
            raise web.HTTPNotFound(text="Unknown transfer. Send the file again.")
        index = self._int(request.match_info["index"])
        limit = tx.CHUNK + 4096
        if (request.content_length or 0) > limit:
            raise web.HTTPRequestEntityTooLarge(limit, request.content_length)
        buf = bytearray()
        async for part in request.content.iter_chunked(256 * 1024):
            buf += part
            if len(buf) > limit:
                raise web.HTTPRequestEntityTooLarge(limit, len(buf))
            await inc.meter.add(len(part))  # live speed while the chunk is still arriving
        async with inc.lock:
            now = time.monotonic()
            inc.last_seen = now
            if inc.zip is not None:
                inc.zip.last_seen = now
            if index < inc.next:  # a retry of something we already have
                return web.json_response({"ok": True, "next": inc.next, "done": inc.done})
            if index > inc.next or inc.done:
                return web.json_response({"ok": False, "next": inc.next, "done": inc.done}, status=409)
            try:
                plain = await asyncio.to_thread(request["phone"].open, bytes(buf))
            except (nacl.exceptions.CryptoError, ValueError):
                raise web.HTTPForbidden(text="Payload did not decrypt. Re-pair your phone.")
            ctid, cindex, last, data = tx.parse(plain)
            if ctid != tid or cindex != index:
                raise web.HTTPBadRequest(text="That chunk belongs to another transfer.")
            await asyncio.to_thread(inc.write, data)
            inc.next += 1
            result = {"ok": True, "next": inc.next, "done": False}
            if last:
                await asyncio.to_thread(inc.close)
                inc.done = True
                result["done"] = True
                if inc.zip is None:
                    await inc.meter.finish()
                    item = await asyncio.to_thread(self.finish_file, inc, self.recv_dir(request["phone"]))
                    await self.publish(item)
                    result["item"] = item["id"]
            return web.json_response(result)

    def finish_file(self, inc: tx.Incoming, folder: Path) -> dict:
        dest = unique_path(folder, safe_name(inc.name))
        shutil.move(str(inc.tmp), dest)
        return new_item("file", inc.origin, name=dest.name, size=dest.stat().st_size, mime=inc.mime,
                        path=self.rel(dest), **inc.extra)

    async def finish_zip(self, z: tx.ZipBuild, folder: Path) -> dict:
        tmp = await asyncio.to_thread(z.finish)
        z.zf = None
        dest = unique_path(folder, z.name)
        await asyncio.to_thread(shutil.move, str(tmp), dest)
        if z.meter is not None:
            await z.meter.finish()
        item = new_item("file", z.origin, name=dest.name, size=dest.stat().st_size, mime="application/zip",
                        path=self.rel(dest), files=z.count, **z.extra)
        z.item = item["id"]
        await self.publish(item)
        return item

    async def phone_zip_finish(self, request):
        self._meta(request, await request.text())  # proves the sender has the key
        z = self.zips.get(request.match_info["zid"])
        if z is None or z.sid != request["phone"].id:
            raise web.HTTPNotFound(text="That zip is no longer open. Send the folder again.")
        async with z.lock:
            if getattr(z, "item", None):  # already finished (a retry)
                return web.json_response({"ok": True, "item": z.item})
            busy = self.uploads.get(z.owner or "")
            if busy is not None and not busy.done:
                return web.json_response({"ok": False, "busy": busy.id, "next": busy.next}, status=409)
            item = await self.finish_zip(z, self.recv_dir(request["phone"]))
        for tid in [t for t, inc in self.uploads.items() if inc.zip is z]:
            self.uploads.pop(tid, None)
        return web.json_response({"ok": True, "item": item["id"]})

    async def phone_upload_cancel(self, request):
        inc = self.uploads.get(request.match_info["tid"])
        if inc is not None and inc.sid != request["phone"].id:
            inc = None
        else:
            self.uploads.pop(request.match_info["tid"], None)
        if inc is not None and inc.zip is None and not inc.done:
            await asyncio.to_thread(inc.abort)
            await inc.meter.finish()
        return web.json_response({"ok": True})

    async def phone_zip_cancel(self, request):
        z = self.zips.get(request.match_info["zid"])
        if z is not None and z.sid != request["phone"].id:
            z = None
        else:
            self.zips.pop(request.match_info["zid"], None)
        if z is not None and z.zf is not None:
            for tid in [t for t, inc in self.uploads.items() if inc.zip is z]:
                self.uploads.pop(tid, None)
            await asyncio.to_thread(z.abort)
            if z.meter is not None:
                await z.meter.finish()
        return web.json_response({"ok": True})

    async def stay_awake(self) -> None:
        """Keeps the laptop from going to sleep while a transfer is moving."""
        proc = None
        try:
            while True:
                await asyncio.sleep(10)
                now = time.monotonic()
                busy = self.downloads > 0 or any(not i.done and now - i.last_seen < 90 for i in self.uploads.values())
                if sys.platform.startswith("win"):
                    try:
                        import ctypes
                        ctypes.windll.kernel32.SetThreadExecutionState(0x80000001 if busy else 0x80000000)
                    except Exception:
                        pass
                elif busy and proc is None and shutil.which("systemd-inhibit"):
                    proc = subprocess.Popen(["systemd-inhibit", "--what=sleep:idle", "--who=Tonefer",
                                             "--why=Transfer in progress", "sleep", "infinity"],
                                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                elif not busy and proc is not None:
                    proc.terminate()
                    proc = None
        finally:
            if proc is not None:
                proc.terminate()

    async def janitor(self) -> None:
        """Drops transfers the phone walked away from, so half files don't pile up."""
        while True:
            await asyncio.sleep(60)
            for p in [p for p in self.book.phones.values() if p.guest and not p.removed and not p.live]:
                await self.cut_off(p.id)
            self.book.prune()
            await self.prune_history()
            now = time.monotonic()
            for tid, inc in list(self.uploads.items()):
                age = now - inc.last_seen
                if (inc.done and age > 600) or age > tx.STALE_SECONDS:
                    self.uploads.pop(tid, None)
                    if not inc.done and inc.zip is None:
                        await asyncio.to_thread(inc.abort)
            for zid, z in list(self.zips.items()):
                age = now - z.last_seen
                if (z.zf is None and age > 600) or age > tx.STALE_SECONDS:
                    self.zips.pop(zid, None)
                    if z.zf is not None:
                        await asyncio.to_thread(z.abort)

    # ---- laptop side ---------------------------------------------------- #
    async def desk_index(self, request):
        return web.FileResponse(WEB / "desk" / "index.html")

    async def desk_ws(self, request):
        ws = web.WebSocketResponse(heartbeat=20)
        await ws.prepare(request)
        self.desks.add(ws)
        await ws.send_str(json.dumps({"type": "hello", "host": self.host_name(),
                                      "items": self.history.public_list(), "update": self.update_info(), **self.presence(),
                                      "version": VERSION}))
        try:
            async for _ in ws:
                pass
        finally:
            self.desks.discard(ws)
        return ws

    async def desk_text(self, request):
        body = await request.json()
        text = str(body.get("text", ""))[:100_000]
        if not text.strip():
            raise web.HTTPBadRequest(text="Empty message")
        item = await self.publish(new_item("text", "laptop", text=text, **self.target(body.get("to"))))
        return web.json_response(History.public(item))

    def target(self, to) -> dict:
        """Who a laptop → phone item is for. One phone by default. "all" reaches the phones that are
        connected at this moment, by name: someone who joins later never sees it."""
        to = str(to or "")
        if to == "all":
            on = [p.id for p in self.online() if p.claimed]
            if not on:
                raise web.HTTPConflict(text="No phone is connected right now.")
            return {"from": "host", "session": on[0]} if len(on) == 1 else {"from": "host", "aud": on}
        p = self.book.get(to) if to else None
        if p is None and not to:
            active = self.book.active()
            on = [x for x in active if x in self.sockets.values()]
            p = active[0] if len(active) == 1 else on[0] if len(on) == 1 else None
            if p is None:
                raise web.HTTPConflict(text="Choose who gets it first." if active else "Connect a phone first.")
        if p is None or not p.claimed or not p.live:
            raise web.HTTPConflict(text="That phone isn't connected to this laptop any more.")
        return {"from": "host", "session": p.id}

    async def desk_upload(self, request):
        """Laptop → phone. Streams straight to disk (no size limit). With ?zip=Name, every file
        goes into one archive; each file part may be preceded by "path", "size" and "mtime" fields."""
        to = self.target(request.query.get("to"))   # before anything is written
        reader = await request.multipart()
        zname = request.query.get("zip")
        z = await asyncio.to_thread(tx.ZipBuild, tx.new_id(), zname, "laptop", PARTIAL) if zname else None
        if z is not None:
            z.extra = to
        sent: list[dict] = []
        fields: dict[str, str] = {}
        try:
            while (part := await reader.next()) is not None:
                if not part.filename:
                    fields[part.name or ""] = (await part.text()).strip()
                    continue
                size = self._int(fields.get("size"))
                mtime = self._int(fields.get("mtime"), 0) / 1000 or None
                if z is not None:
                    await asyncio.to_thread(z.open_entry, fields.get("path") or part.filename, size, mtime)
                    while chunk := await part.read_chunk(1 << 20):
                        await asyncio.to_thread(z.write, chunk)
                    await asyncio.to_thread(z.close_entry)
                else:
                    name = safe_name(part.filename)
                    dest = unique_path(FILES_DIR / "Sent", name)
                    fh = await asyncio.to_thread(open, dest, "wb")
                    try:
                        while chunk := await part.read_chunk(1 << 20):
                            await asyncio.to_thread(fh.write, chunk)
                    finally:
                        fh.close()
                    mime = part.headers.get("Content-Type")
                    if not mime or mime == "application/octet-stream":
                        mime = mimetypes.guess_type(name)[0] or "application/octet-stream"
                    item = new_item("file", "laptop", name=dest.name, size=dest.stat().st_size, mime=mime,
                                    path=self.rel(dest), **to)
                    await self.publish(item)
                    sent.append(History.public(item))
                fields = {}
            if z is not None:
                if z.count == 0:
                    raise web.HTTPBadRequest(text="Nothing to zip")
                sent.append(History.public(await self.finish_zip(z, FILES_DIR / "Sent")))
        except BaseException:
            if z is not None and z.zf is not None:
                await asyncio.to_thread(z.abort)
            raise
        return web.json_response(sent)

    async def desk_send_folder(self, request):
        """Opens the system folder picker, zips the chosen folder and offers it to the phone."""
        body = await request.json() if request.can_read_body else {}
        to = self.target((body or {}).get("to"))
        path = (body or {}).get("path")
        if not path:
            path = await asyncio.to_thread(tx.pick_folder)
            if path is None:
                return web.json_response({"picker": False}, status=501)
            if not path:
                return web.json_response({"cancelled": True})
        src = Path(path).expanduser()
        if not src.is_dir():
            raise web.HTTPBadRequest(text="That isn't a folder.")
        name = tx.zip_name(src.name or "Folder")
        pid = tx.new_id()
        tmp = PARTIAL / f"{pid}.zip.part"
        loop = asyncio.get_running_loop()
        last = [0.0]

        def progress(done: int, total: int, files: int) -> None:
            now = time.monotonic()
            if now - last[0] < 0.25 and done < total:
                return
            last[0] = now
            event = {"type": "zipping", "id": pid, "name": name, "done": done, "total": total, "files": files}
            loop.call_soon_threadsafe(lambda: asyncio.ensure_future(self.desk_send(event)))

        await self.desk_send({"type": "zipping", "id": pid, "name": name, "done": 0, "total": 0, "files": 0})
        try:
            count, _ = await asyncio.to_thread(tx.zip_folder, src, tmp, progress)
            if count == 0:
                raise ValueError("the folder is empty")
            dest = unique_path(FILES_DIR / "Sent", name)
            await asyncio.to_thread(shutil.move, str(tmp), dest)
        except Exception as e:
            tmp.unlink(missing_ok=True)
            await self.desk_send({"type": "zipping", "id": pid, "name": name, "finished": True, "error": str(e)})
            raise web.HTTPBadRequest(text=f"Couldn't zip {src.name}: {e}")
        await self.desk_send({"type": "zipping", "id": pid, "name": name, "finished": True})
        item = new_item("file", "laptop", name=dest.name, size=dest.stat().st_size, mime="application/zip",
                        path=self.rel(dest), files=count, **to)
        await self.publish(item)
        return web.json_response(History.public(item))

    # ---- gallery ---------------------------------------------------------- #
    async def rescan_gallery(self) -> None:
        try:
            await asyncio.to_thread(self.gallery.scan)
        except Exception as e:
            print(f"gallery scan failed: {e}", file=sys.stderr)
            self.gallery.scanning = False
            return
        await self.desk_send({"type": "gallery", "scanned": int(self.gallery.scanned_at * 1000)})
        await asyncio.to_thread(self.gallery.prune_thumbs)

    async def desk_gallery(self, request):
        g = self.gallery
        offset = max(self._int(request.query.get("offset"), 0), 0)
        # Never make the page wait for a scan: answer with what is known, refresh behind.
        if not g.scanning and (g.scanned_at == 0 or (offset == 0 and (request.query.get("fresh") or g.stale()))):
            asyncio.ensure_future(self.rescan_gallery())
            await asyncio.sleep(0.05)
        limit = min(max(self._int(request.query.get("limit"), 600), 1), 5000)
        q = request.query
        try:
            return web.json_response(await asyncio.to_thread(
                g.page, q.get("kind", "media"), q.get("q", "").strip(), offset, limit,
                q.get("order", "new"), q.get("projects") == "1", q.get("place", "")))
        except Exception as e:
            return web.json_response({"error": f"{type(e).__name__}: {e}"}, status=500)

    async def desk_gallery_status(self, request):
        return web.json_response(self.gallery.status())

    def _entry(self, request) -> gal.Entry:
        e = self.gallery.get(request.match_info["id"])
        if e is None or not os.path.exists(e.path):
            raise web.HTTPNotFound()
        return e

    async def desk_thumb(self, request):
        e = self._entry(request)
        async with self.thumb_slots:
            path = await asyncio.to_thread(self.gallery.thumb, e)
        cache = {"Cache-Control": "private, max-age=604800, immutable"}
        if path is not None:
            return web.FileResponse(path, headers={**cache, "Content-Type": "image/jpeg"})
        if e.kind == "photo" and not e.away and e.size < 20_000_000 and gal.in_browser(e.path):
            return web.FileResponse(e.path, headers={**cache, "Content-Security-Policy": "sandbox"})   # no thumbnail for this type: the picture itself
        raise web.HTTPNotFound()

    async def desk_media(self, request):
        e = self._entry(request)
        if e.kind not in gal.VISUAL:
            raise web.HTTPNotFound()        # a web page or a script from your folders never runs in here
        mime = mimetypes.guess_type(e.name)[0] or "application/octet-stream"
        # FileResponse answers byte ranges, which is what makes video start and seek instantly.
        return web.FileResponse(e.path, headers={"Content-Type": mime, "Cache-Control": "private, max-age=3600",
                                                 "Content-Security-Policy": "sandbox"})

    async def desk_gallery_trash(self, request):
        ids = [str(i) for i in (await request.json()).get("ids", [])][:5000]
        moved, failed = await asyncio.to_thread(self.gallery.trash, ids)
        return web.json_response({"moved": moved, "failed": failed})

    async def desk_gallery_open(self, request):
        body = await request.json()
        e = self.gallery.get(str(body.get("id")))
        if e is None:
            raise web.HTTPNotFound()
        # Programs and scripts are shown in their folder. One click never starts something a phone sent you.
        folder = bool(body.get("folder")) or gal.runs(e.path)
        reveal(Path(os.path.dirname(e.path)) if folder else Path(e.path))
        return web.json_response({"ok": True, "folder": folder})

    async def desk_gallery_edit(self, request):
        body = await request.json()
        e = self.gallery.get(str(body.get("id")))
        if e is None or not os.path.exists(e.path):
            raise web.HTTPNotFound()
        mode = "replace" if body.get("mode") == "replace" else "copy"
        try:
            path = await asyncio.to_thread(gal.save_edit, e, body.get("ops") or {}, mode)
        except (OSError, ValueError, KeyError, TypeError) as err:
            return web.json_response({"error": str(err) or "Couldn't save the photo."}, status=400)
        await asyncio.to_thread(self.gallery.touch, path)
        return web.json_response({"id": gal.entry_id(path), "path": path})

    async def desk_gallery_send(self, request):
        """Offers gallery files to the phone straight from where they are (nothing is copied)."""
        body = await request.json()
        to = self.target(body.get("to"))
        sent = 0
        for eid in [str(i) for i in body.get("ids", [])][:500]:
            e = self.gallery.get(eid)
            if e is None or not os.path.exists(e.path):
                continue
            mime = mimetypes.guess_type(e.name)[0] or "application/octet-stream"
            await self.publish(new_item("file", "laptop", name=e.name, size=e.size, mime=mime, path=e.path, **to))
            sent += 1
        return web.json_response({"sent": sent})

    async def desk_gallery_folders(self, request):
        g = self.gallery
        if request.method == "POST":
            body = await request.json()
            if body.get("remove"):
                g.remove_folder(str(body["remove"]))
            path, skip = body.get("add"), bool(body.get("skip"))
            if body.get("pick"):
                path = await asyncio.to_thread(tx.pick_folder, "Choose a folder to leave out of the Gallery" if skip
                                               else "Choose a folder to show in the Gallery")
                if path is None:
                    return web.json_response({**g.folder_list(), "picker": False}, status=501)
            if path:
                p = Path(str(path)).expanduser()
                if not p.is_dir():
                    raise web.HTTPBadRequest(text="That isn't a folder.")
                g.remove_folder(str(p)) if skip else g.add_folder(str(p))
            g.looked_at = []          # look again
        return web.json_response(g.folder_list())

    # ---- phone backup (USB, adb) ------------------------------------------- #
    def _backup_done(self) -> None:
        """Runs in the backup thread when a copy or move ends: show the new photos in the Gallery."""
        if self.loop is not None:
            asyncio.run_coroutine_threadsafe(self.rescan_gallery(), self.loop)

    def _backup_in_gallery(self) -> None:
        lib = self.backup.library
        if not any(r == lib or r in lib.parents for r in self.gallery.roots()):
            self.gallery.add_folder(str(lib))

    async def desk_backup_get(self, request):
        await asyncio.to_thread(self.backup.refresh)
        return web.json_response(self.backup.status())

    async def desk_backup_do(self, request):
        b, body = self.backup, await request.json()
        action = str(body.get("action", ""))
        try:
            if action == "scan":
                b.start_scan(bool(body.get("hidden")))
            elif action in ("copy", "move"):
                self._backup_in_gallery()
                b.start_run(action, bool(body.get("verify")))
            elif action == "stop":
                b.stop.set()
                b.log("Stopping after the current file")
            elif action == "connect":
                await asyncio.to_thread(b.connect, str(body.get("address", "")).strip())
            elif action == "pair":
                await asyncio.to_thread(b.pair, str(body.get("address", "")).strip(), str(body.get("code", "")).strip())
            elif action == "folder":
                if b.busy:
                    raise bk.AdbError("Wait until the backup finishes before changing the folder.")
                if body.get("reset"):
                    b.set_library(None)
                else:
                    path = await asyncio.to_thread(tx.pick_folder, "Choose where to keep your phone's photos")
                    if path is None:
                        return web.json_response({"error": "No folder picker on this computer. Install zenity, then try again."}, status=501)
                    if path:
                        b.set_library(path)
                self._backup_in_gallery()
            elif action == "open":
                b.library.mkdir(parents=True, exist_ok=True)
                reveal(b.library)
            else:
                raise web.HTTPBadRequest(text="Unknown action")
        except bk.AdbError as e:
            return web.json_response({"error": str(e), **b.status()}, status=400)
        return web.json_response(b.status())

    # ---- updates ---------------------------------------------------------- #
    def update_info(self) -> dict:
        return {"current": VERSION, "latest": self.latest, "available": up.newer(self.latest, VERSION),
                "kind": up.kind(), "auto": bool(self.config.get("update_check", True)) and bool(self.config.get("update_auto", True)),
                "busy": self.updating}

    async def check_update(self) -> dict:
        latest = await asyncio.to_thread(up.latest_version)
        if latest:
            self.latest = latest
        info = self.update_info()
        info["online"] = latest is not None
        await self.desk_send({"type": "update", **info})
        return info

    async def version_watcher(self) -> None:
        """After the app is reinstalled or updated by hand, the old program would keep running
        with the new pages (and their new buttons would fail). Notice that and restart."""
        path = Path(__file__).resolve().parent / "VERSION"
        while True:
            await asyncio.sleep(5)
            try:
                on_disk = path.read_text().strip()
            except OSError:
                continue
            if on_disk and on_disk != VERSION and not self.updating:
                busy = self.downloads or any(not i.done for i in self.uploads.values())
                if busy:
                    continue
                print(f"Tonefer {on_disk} was installed; restarting (was {VERSION})", flush=True)
                await self.desk_send({"type": "updating", "stage": "restart", "version": on_disk})
                await asyncio.sleep(0.5)
                up.restart()

    async def update_watcher(self) -> None:
        """Looks for a new version shortly after start and twice a day, if allowed."""
        await asyncio.sleep(20)
        while True:
            if self.config.get("update_check", True):
                try:
                    info = await self.check_update()
                    # Install by itself, as soon as nothing is being transferred.
                    if info["available"] and self.config.get("update_auto", True) and info["kind"] in ("user", "git", "windows"):
                        for _ in range(120):
                            if not self.busy():
                                break
                            await asyncio.sleep(30)
                        await self.run_update()
                except Exception:
                    pass
            await asyncio.sleep(6 * 3600)

    async def desk_update_get(self, request):
        if request.query.get("check"):
            return web.json_response(await self.check_update())
        return web.json_response(self.update_info())

    async def desk_update_set(self, request):
        body = await request.json()
        self.config.set(update_check=bool(body.get("auto")), update_auto=bool(body.get("auto")))
        return web.json_response(self.update_info())

    async def desk_update_run(self, request):
        """Downloads the new version, installs it and restarts."""
        ok, msg = await self.run_update()
        if not ok:
            raise web.HTTPBadRequest(text=msg)
        return web.json_response({"ok": True, "version": self.latest})

    def busy(self) -> bool:
        return bool(self.downloads or any(not i.done for i in self.uploads.values()))

    async def run_update(self) -> tuple[bool, str]:
        if self.updating:
            return False, "An update is already running."
        if self.busy():
            return False, "A transfer is in progress. The update will wait until it has finished."
        info = await self.check_update()
        if not info["available"]:
            return False, ("You already have the newest version." if info.get("online")
                           else "Can't reach GitHub. Connect the laptop to the internet and try again.")
        kind = info["kind"]
        if kind == "manual":
            return False, "This copy wasn't installed from the app package. Download the new version from GitHub."
        self.updating = True
        loop = asyncio.get_running_loop()

        def say(stage: str, **extra) -> None:
            event = {"type": "updating", "stage": stage, "version": self.latest, **extra}
            loop.call_soon_threadsafe(lambda: asyncio.ensure_future(self.desk_send(event)))

        try:
            folder = APP_DIR / "update"
            if kind == "git":
                ok, msg = await asyncio.to_thread(up.git_pull)
            else:
                url, name = (up.EXE_URL, "ToneferSetup.exe") if kind == "windows" else (up.DEB_URL, "tonefer.deb")
                say("download", done=0, total=0)
                await asyncio.to_thread(up.download, url, folder / name, lambda d, t: say("download", done=d, total=t))
                say("install")
                if kind == "windows":
                    await asyncio.to_thread(up.run_windows_installer, folder / name)
                    ok, msg = True, "Installing"
                else:
                    ok, msg = await asyncio.to_thread(up.install_user, folder / name, self.latest)
            if not ok:
                say("failed", message=msg)
                return False, msg
            say("restart")
            await asyncio.sleep(0.8)
            if kind == "windows":
                loop.call_later(0.5, os._exit, 0)   # the installer replaces the files and reopens Tonefer
            else:
                loop.call_later(0.5, up.restart)
            return True, "Restarting"
        except Exception as e:
            say("failed", message=f"Update failed: {e}")
            return False, f"Update failed: {e}"
        finally:
            self.updating = False

    # ---- codes and phones ------------------------------------------------- #
    async def code(self, request, p: ph.Phone) -> dict:
        """A QR code holding one phone's key."""
        addrs = await asyncio.to_thread(netinfo.addresses)
        ips = [d["ip"] for d in addrs]
        chosen = request.query.get("ip")
        if chosen not in ips:
            chosen = ips[0] if ips else ""
        url = f"http://{chosen}:{PORT}/#k={p.key_b64}" if chosen else ""
        svg = ""
        if url:
            img = qrcode.make(url, image_factory=qrcode.image.svg.SvgPathImage, box_size=10, border=1)
            svg = img.to_string(encoding="unicode")
        return {"id": p.id, "name": p.name, "expires": int(p.expires * 1000), "url": url, "svg": svg, "ip": chosen, "addrs": addrs}

    async def desk_guest_start(self, request):
        body = await request.json() if request.can_read_body else {}
        name = " ".join(str((body or {}).get("name") or "").split())[:30] or "Guest"
        p = self.book.guest(name)
        await self.announce_presence()
        return web.json_response(await self.code(request, p))

    async def desk_guest_show(self, request):
        p = self.book.get(request.match_info["id"])
        if p is None or not p.live or p.claimed:
            raise web.HTTPNotFound(text="That code was used already. Start a new session.")
        return web.json_response(await self.code(request, p))

    async def cut_off(self, sid: str) -> ph.Phone | None:
        """Removes one phone: its key stops working at once. Other phones notice nothing."""
        p = self.book.remove(sid)
        if p is not None and not any(i.get("session") == sid for i in self.history.items):
            self.book.drop(sid)     # nothing to keep its name for
        for ws, x in list(self.sockets.items()):
            if x.id == sid:
                self.sockets.pop(ws, None)
                await ws.close(code=4001, message=b"removed")
        await self.announce_presence()
        return p

    # ---- where received files are saved ----------------------------------- #
    def save_info(self) -> dict:
        return {"dir": str(self.recv_dir()), "custom": bool(self.config.get("received_dir")),
                "ask": bool(self.config.get("ask_save", False))}

    # ---- settings and storage ------------------------------------------- #
    HISTORY_DAYS = (0, 1, 7, 30, 90)

    async def prune_history(self) -> None:
        """Forgets messages older than the chosen number of days (files stay on disk)."""
        days = self._int(self.config.get("history_days"), 0)
        if days <= 0:
            return
        cutoff = (time.time() - days * 86400) * 1000
        old = [i["id"] for i in self.history.items if i.get("ts", 0) < cutoff]
        for item_id in old:
            self.history.remove(item_id)
            await self.broadcast({"type": "deleted", "id": item_id})

    def settings_info(self) -> dict:
        return {"name": self.host_name(), "default_name": platform.node() or "Laptop",
                "history_days": self._int(self.config.get("history_days"), 0),
                "delete_files": bool(self.config.get("delete_files")),
                "by_person": bool(self.config.get("by_person", True))}

    @staticmethod
    def folder_size(path: Path) -> tuple[int, int]:
        total = count = 0
        for root, _dirs, files in os.walk(path):
            for f in files:
                try:
                    total += os.lstat(os.path.join(root, f)).st_size
                    count += 1
                except OSError:
                    pass
        return total, count

    def storage_info(self) -> list[dict]:
        recv = Path(self.config.get("received_dir") or FILES_DIR / "Received")
        rows = [("received", "Received from phones", recv), ("sent", "Sent to phones", FILES_DIR / "Sent"),
                ("backup", "Phone backup", FILES_DIR / "Phone backup"), ("thumbs", "Gallery thumbnails", APP_DIR / "thumbs"),
                ("partial", "Unfinished transfers", PARTIAL)]
        out = []
        for key, label, path in rows:
            size, count = self.folder_size(path) if path.exists() else (0, 0)
            out.append({"id": key, "label": label, "path": str(path), "bytes": size, "files": count})
        hist = APP_DIR / "history.json"
        out.append({"id": "history", "label": "Message history", "path": str(hist),
                    "bytes": hist.stat().st_size if hist.exists() else 0, "files": len(self.history.items)})
        try:
            du = shutil.disk_usage(FILES_DIR)
            out.append({"id": "disk", "label": "Free on this disk", "path": str(FILES_DIR), "bytes": du.free, "files": 0, "total": du.total})
        except OSError:
            pass
        return out

    async def desk_settings_get(self, request):
        return web.json_response({**self.settings_info(), "storage": await asyncio.to_thread(self.storage_info)})

    async def desk_settings_set(self, request):
        body = await request.json()
        if "name" in body:
            name = " ".join(str(body["name"] or "").split())[:40]
            self.config.set(name=name)
            for p in self.online():
                await self.to_phones({"type": "peers", "peers": self.peers(p)}, lambda x, p=p: x is p)
        if "history_days" in body:
            days = self._int(body["history_days"], 0)
            self.config.set(history_days=days if days in self.HISTORY_DAYS else 0)
            await self.prune_history()
        if "delete_files" in body:
            self.config.set(delete_files=bool(body["delete_files"]))
        if "by_person" in body:
            self.config.set(by_person=bool(body["by_person"]))
        return web.json_response(self.settings_info())

    async def desk_storage_clear(self, request):
        what = request.match_info["what"]
        if what == "thumbs":
            await asyncio.to_thread(shutil.rmtree, APP_DIR / "thumbs", True)
            (APP_DIR / "thumbs").mkdir(parents=True, exist_ok=True)
        elif what == "partial":
            if self.uploads or self.zips:
                raise web.HTTPConflict(text="A transfer is running. Try again when it's done.")
            await asyncio.to_thread(shutil.rmtree, PARTIAL, True)
            PARTIAL.mkdir(parents=True, exist_ok=True)
        else:
            raise web.HTTPNotFound(text="Unknown")
        return web.json_response({"storage": await asyncio.to_thread(self.storage_info)})

    async def desk_save_get(self, request):
        return web.json_response(self.save_info())

    async def desk_save_set(self, request):
        body = await request.json()
        if "ask" in body:
            self.config.set(ask_save=bool(body["ask"]))
        if body.get("reset"):
            self.config.set(received_dir="")
        path = body.get("dir")
        if body.get("pick"):
            path = await asyncio.to_thread(tx.pick_folder, "Choose where Tonefer saves what your phone sends")
            if path is None:
                return web.json_response({**self.save_info(), "picker": False}, status=501)
        if path:
            dest = Path(path).expanduser()
            if not dest.is_dir() or not os.access(dest, os.W_OK):
                raise web.HTTPBadRequest(text="Tonefer can't write to that folder.")
            self.config.set(received_dir=str(dest))
        return web.json_response(self.save_info())

    async def desk_move(self, request):
        """Moves one received file to a folder you pick (the "ask where to save" flow)."""
        item = self.history.get(request.match_info["id"])
        if not item or item["kind"] != "file":
            raise web.HTTPNotFound()
        src = FILES_DIR / item["path"]
        if not src.exists():
            raise web.HTTPGone(text="The file was moved or deleted.")
        body = await request.json() if request.can_read_body else {}
        path = (body or {}).get("dir")
        if not path:
            path = await asyncio.to_thread(tx.pick_folder, f"Save {item['name']} to…")
            if path is None:
                return web.json_response({"picker": False}, status=501)
            if not path:
                return web.json_response({"cancelled": True})
        folder = Path(path).expanduser()
        if not folder.is_dir() or not os.access(folder, os.W_OK):
            raise web.HTTPBadRequest(text="Tonefer can't write to that folder.")
        dest = unique_path(folder, src.name)
        await asyncio.to_thread(shutil.move, str(src), dest)
        item["path"] = self.rel(dest)
        item["name"] = dest.name
        self.history.save()
        return web.json_response({"ok": True, "dir": str(folder), "name": dest.name})

    async def desk_extract(self, request):
        item = self.history.get(request.match_info["id"])
        if not item or item["kind"] != "file" or not item["name"].lower().endswith(".zip"):
            raise web.HTTPNotFound()
        path = FILES_DIR / item["path"]
        if not path.exists():
            raise web.HTTPGone(text="The zip was moved or deleted.")
        try:
            target = await asyncio.to_thread(tx.extract_zip, path)
        except (OSError, ValueError, __import__("zipfile").BadZipFile) as e:
            raise web.HTTPBadRequest(text=f"Couldn't unzip: {e}")
        reveal(target)
        return web.json_response({"path": str(target), "name": target.name})

    async def desk_file(self, request):
        item = self.history.get(request.match_info["id"])
        if not item or item["kind"] != "file":
            raise web.HTTPNotFound()
        path = FILES_DIR / item["path"]
        if not path.exists():
            raise web.HTTPGone(text="File was moved or deleted.")
        disp = "attachment" if request.query.get("download") else "inline"
        return web.FileResponse(path, headers={
            "Content-Type": item.get("mime") or "application/octet-stream",
            "Content-Disposition": f"{disp}; filename*=UTF-8''{quote(item['name'])}"})

    async def desk_pair(self, request):
        d = await self.code(request, self.book.invite())
        now = time.monotonic()
        if now - self._net_checked > 20:
            self._net_cache = {
                "wifi": await asyncio.to_thread(netinfo.wifi_name),
                "firewall": await asyncio.to_thread(netinfo.firewall_hint, PORT),
            }
            self._net_checked = now
        return web.json_response({**d, "address": f"{d['ip']}:{PORT}" if d["ip"] else "",
                                  "phones": len(self.online()), **self._net_cache})

    async def desk_speedtest(self, request):
        on = self.online()
        if not on:
            raise web.HTTPConflict(text="Connect a phone first.")
        body = await request.json() if request.can_read_body else {}
        who = next((p for p in on if p.id == (body or {}).get("to")), on[0])
        await self.to_phones({"type": "speedtest", "bytes": SPEEDTEST_BYTES}, lambda p: p is who)
        return web.json_response({"ok": True, "bytes": SPEEDTEST_BYTES})

    async def desk_hotspot_get(self, request):
        saved = await asyncio.to_thread(netinfo.saved_wifi)
        current = await asyncio.to_thread(netinfo.wifi_name)
        return web.json_response({"name": self.config.get("hotspot", ""), "enabled": self.config.get("auto_join", True),
                                  "saved": saved, "current": current, "status": self.hotspot_status,
                                  "platform": sys.platform})

    async def desk_hotspot_set(self, request):
        body = await request.json()
        self.config.set(hotspot=str(body.get("name", "")).strip(), auto_join=bool(body.get("enabled", True)))
        self.hotspot_status = ""
        return await self.desk_hotspot_get(request)

    async def hotspot_watcher(self) -> None:
        """Every few seconds: if the chosen hotspot is in range and we're not on it, join it."""
        rounds = 0
        while True:
            await asyncio.sleep(6)
            rounds += 1
            name = self.config.get("hotspot", "")
            if not name or not self.config.get("auto_join", True):
                continue
            try:
                current = await asyncio.to_thread(netinfo.wifi_name)
                if current == name:
                    self.hotspot_status = f"Connected to {name}"
                    continue
                visible = await asyncio.to_thread(netinfo.visible_wifi, rounds % 3 == 0)
                if name not in visible:
                    self.hotspot_status = f"Waiting for {name} to appear"
                    continue
                self.hotspot_status = f"Joining {name}…"
                ok = await asyncio.to_thread(netinfo.join_wifi, name)
                self.hotspot_status = f"Connected to {name}" if ok else f"Couldn't join {name}"
                if ok:
                    await self.desk_send({"type": "notice", "text": f"Joined hotspot {name}"})
            except Exception as e:  # never let the watcher die
                self.hotspot_status = f"Auto-join error: {e}"

    async def desk_repair(self, request):
        self.book.remove_all()
        for ws in list(self.sockets):
            await ws.close(code=4001, message=b"unpaired")
        self.sockets.clear()
        await self.announce_presence()
        return web.json_response({"ok": True})

    async def desk_delete(self, request):
        await self.remove_item(request.match_info["id"])
        return web.json_response({"ok": True})

    async def desk_clear(self, request):
        self.history.clear()
        await self.broadcast({"type": "cleared"})
        return web.json_response({"ok": True})

    # ---- people ----------------------------------------------------------- #
    EARLIER = "earlier"    # the row for messages from before phones had their own chats

    def people_info(self) -> list[dict]:
        on = {p.id for p in self.online()}
        chats: dict[str, list[dict]] = {}
        for i in self.history.items:
            for sid in ([i["session"]] if i.get("session") else i.get("aud") or [self.EARLIER]):
                chats.setdefault(sid, []).append(i)

        def row(sid: str, items: list[dict], **more) -> dict:
            files = [i for i in items if i.get("kind") == "file"]
            return {"id": sid, "messages": len(items), "files": len(files), "bytes": sum(int(i.get("size") or 0) for i in files),
                    "photos": sum(1 for i in files if str(i.get("mime", "")).startswith(("image/", "video/"))), **more}

        out = []
        for p in self.book.active():
            folder = self.recv_dir(p)
            out.append(row(p.id, chats.pop(p.id, []), name=p.name, online=p.id in on, guest=p.guest, last=int(p.last * 1000),
                           folder_exists=folder.is_dir() and folder != self.recv_dir(), active=True,
                           earlier=len(self.book.earlier_items(p, self.history.items))))
        gone = chats.pop(self.EARLIER, [])
        for sid, items in chats.items():
            p = self.book.get(sid)
            out.append(row(sid, items, name=p.name if p else "A removed phone", online=False, guest=bool(p and p.guest),
                           last=max(i["ts"] for i in items), folder_exists=False, active=False, earlier=0))
        if gone:
            out.append(row(self.EARLIER, gone, name="Earlier history", online=False, guest=False,
                           last=max(i["ts"] for i in gone), folder_exists=False, active=False, earlier=0))
        return out

    async def desk_people(self, request):
        return web.json_response({"people": self.people_info()})

    def _phone(self, request) -> ph.Phone:
        p = self.book.get(request.match_info["id"])
        if p is None:
            raise web.HTTPNotFound(text="Unknown phone")
        return p

    async def desk_person_open(self, request):
        folder = self.recv_dir(self._phone(request))
        reveal(folder if folder.is_dir() else self.recv_dir())
        return web.json_response({"path": str(folder)})

    async def desk_person_remove(self, request):
        """Cuts a phone off. Its chat stays on this laptop until you delete it."""
        await self.cut_off(self._phone(request).id)
        return web.json_response({"people": self.people_info()})

    async def desk_person_earlier(self, request):
        """Gives a phone its own older chat back. Only from here, never because a phone asks."""
        p = self._phone(request)
        if not p.live or not p.claimed:
            raise web.HTTPConflict(text="That phone isn't connected to this laptop any more.")
        n = self.adopt(p, self.book.earlier_items(p, self.history.items))
        items = [History.for_phone(i) for i in self.history.items if self.book.may_see(p, i)]
        await self.to_phones({"type": "hello", "host": self.host_name(), "features": ["names", "delete"],
                              "peers": self.peers(p), "items": items}, lambda x: x is p)
        await self.desk_send({"type": "items", "items": self.history.public_list()})
        return web.json_response({"moved": n, "people": self.people_info()})

    async def desk_person_clear(self, request):
        """Deletes one chat, here and on that phone. Files already saved stay."""
        sid = request.match_info["id"]
        def in_chat(i):
            return i.get("session") == sid or (sid == self.EARLIER and not i.get("session") and not i.get("aud"))
        self.history.items = [i for i in self.history.items if not in_chat(i)]
        self.history.save()
        p = self.book.get(sid)
        if p is not None:
            left = [History.for_phone(i) for i in self.history.items if self.book.may_see(p, i)]
            await self.to_phones({"type": "cleared"}, lambda x: x is p)
            for i in left:
                await self.to_phones({"type": "item", "item": i}, lambda x: x is p)
            if p.removed:
                self.book.drop(sid)
        await self.desk_send({"type": "items", "items": self.history.public_list()})
        return web.json_response({"people": self.people_info()})

    async def desk_open_folder(self, request):
        reveal(FILES_DIR)
        return web.json_response({"path": str(FILES_DIR)})

    # ---- wiring --------------------------------------------------------- #
    def build(self) -> web.Application:
        app = web.Application(middlewares=[self.guard], client_max_size=MAX_FILE + 1024 * 1024)
        r = app.router
        r.add_get("/", self.phone_index)
        r.add_get("/ws", self.phone_ws)
        r.add_get("/api/ping", self.phone_ping)
        r.add_post("/api/upload", self.phone_upload)
        r.add_get("/api/speedtest", self.phone_speed_down)
        r.add_post("/api/speedtest", self.phone_speed_up)
        r.add_get("/api/file/{id}", self.phone_file)
        r.add_post("/api/zip/start", self.phone_zip_start)
        r.add_post("/api/zip/{zid}/finish", self.phone_zip_finish)
        r.add_delete("/api/zip/{zid}", self.phone_zip_cancel)
        r.add_post("/api/upload/start", self.phone_upload_start)
        r.add_get("/api/upload/{tid}", self.phone_upload_state)
        r.add_post("/api/upload/{tid}/{index}", self.phone_upload_chunk)
        r.add_delete("/api/upload/{tid}", self.phone_upload_cancel)
        self.nearby.routes(r)
        r.add_get("/desk", self.desk_index)
        r.add_get("/desk/ws", self.desk_ws)
        r.add_post("/desk/api/text", self.desk_text)
        r.add_post("/desk/api/upload", self.desk_upload)
        r.add_get("/desk/file/{id}", self.desk_file)
        r.add_get("/desk/api/pair", self.desk_pair)
        r.add_post("/desk/api/repair", self.desk_repair)
        r.add_post("/desk/api/speedtest", self.desk_speedtest)
        r.add_get("/desk/api/hotspot", self.desk_hotspot_get)
        r.add_post("/desk/api/hotspot", self.desk_hotspot_set)
        r.add_post("/desk/api/delete/{id}", self.desk_delete)
        r.add_post("/desk/api/clear", self.desk_clear)
        r.add_post("/desk/api/open-folder", self.desk_open_folder)
        r.add_get("/desk/api/people", self.desk_people)
        r.add_post("/desk/api/people/{id}/open", self.desk_person_open)
        r.add_delete("/desk/api/people/{id}", self.desk_person_remove)
        r.add_post("/desk/api/people/{id}/earlier", self.desk_person_earlier)
        r.add_post("/desk/api/people/{id}/clear", self.desk_person_clear)
        r.add_post("/desk/api/send-folder", self.desk_send_folder)
        r.add_post("/desk/api/extract/{id}", self.desk_extract)
        r.add_get("/desk/api/gallery", self.desk_gallery)
        r.add_get("/desk/api/gallery/status", self.desk_gallery_status)
        r.add_get("/desk/thumb/{id}", self.desk_thumb)
        r.add_get("/desk/media/{id}", self.desk_media)
        r.add_post("/desk/api/gallery/trash", self.desk_gallery_trash)
        r.add_post("/desk/api/gallery/open", self.desk_gallery_open)
        r.add_post("/desk/api/gallery/send", self.desk_gallery_send)
        r.add_post("/desk/api/gallery/edit", self.desk_gallery_edit)
        r.add_get("/desk/api/gallery/folders", self.desk_gallery_folders)
        r.add_post("/desk/api/gallery/folders", self.desk_gallery_folders)
        r.add_get("/desk/api/backup", self.desk_backup_get)
        r.add_post("/desk/api/backup", self.desk_backup_do)
        r.add_get("/desk/api/update", self.desk_update_get)
        r.add_post("/desk/api/update", self.desk_update_run)
        r.add_post("/desk/api/update/auto", self.desk_update_set)
        r.add_post("/desk/api/guest", self.desk_guest_start)
        r.add_get("/desk/api/guest/{id}", self.desk_guest_show)
        r.add_get("/desk/api/settings", self.desk_settings_get)
        r.add_post("/desk/api/settings", self.desk_settings_set)
        r.add_post("/desk/api/storage/{what}/clear", self.desk_storage_clear)
        r.add_get("/desk/api/save-location", self.desk_save_get)
        r.add_post("/desk/api/save-location", self.desk_save_set)
        r.add_post("/desk/api/move/{id}", self.desk_move)
        r.add_static("/static", WEB / "static")

        async def start_watcher(_app):
            self.loop = asyncio.get_running_loop()
            _app["watcher"] = asyncio.create_task(self.hotspot_watcher())
            _app["janitor"] = asyncio.create_task(self.janitor())
            _app["awake"] = asyncio.create_task(self.stay_awake())
            _app["updates"] = asyncio.create_task(self.update_watcher())
            _app["version"] = asyncio.create_task(self.version_watcher())
            _app["nearby"] = asyncio.create_task(self.nearby.announce())

        async def stop_watcher(_app):
            self.backup.stop.set()
            _app["watcher"].cancel()
            _app["janitor"].cancel()
            _app["awake"].cancel()
            _app["updates"].cancel()
            _app["version"].cancel()
            _app["nearby"].cancel()

        app.on_startup.append(start_watcher)
        app.on_cleanup.append(stop_watcher)
        return app


def reveal(target: Path) -> None:
    """Opens a folder in the system file manager."""
    try:
        if sys.platform.startswith("win"):
            os.startfile(str(target))  # type: ignore[attr-defined]
        elif sys.platform == "darwin":
            subprocess.Popen(["open", str(target)])
        elif shutil.which("xdg-open"):
            subprocess.Popen(["xdg-open", str(target)])
    except Exception:
        pass


def quote(s: str) -> str:
    from urllib.parse import quote as q
    return q(s)


def main() -> None:
    if "--selftest" in sys.argv:
        import PIL.Image  # noqa: F401  (needed by the Gallery)
        print(f"tonefer {VERSION} ok")
        return
    newer = up.newest_copy(Path(__file__).resolve().parent, VERSION)
    if newer is not None:
        # An update was installed into ~/.local/share/tonefer: run that instead of this copy.
        os.execv(sys.executable, [sys.executable, str(newer)] + sys.argv[1:])
    if "--doctor" in sys.argv:
        netinfo.doctor(PORT)
        return
    tonefer = Tonefer()
    app = tonefer.build()
    desk_url = f"http://127.0.0.1:{PORT}/desk"
    addrs = netinfo.addresses()
    print(f"\n  tonefer {VERSION}  ·  developed & owned by K S Pankaj")
    print(f"  laptop view  {desk_url}")
    for d in addrs:
        print(f"  phone reach  http://{d['ip']}:{PORT}   ({d['iface']})")
    if not addrs:
        print("  no network yet: turn on your phone's hotspot and join it from this laptop")
    fw = netinfo.firewall_hint(PORT)
    if fw and fw["name"] in ("ufw", "firewalld", "windows-public"):
        print(f"\n  ! {fw['text']}\n    fix: {fw['fix']}")
    print(f"  files        {FILES_DIR}\n")
    if "--no-browser" not in sys.argv:
        app.on_startup.append(lambda _: _open_later(desk_url))
    try:
        web.run_app(app, host="0.0.0.0", port=PORT, print=None)
    except OSError as e:
        if getattr(e, "errno", None) in (98, 48, 10048):
            print(f"  Port {PORT} is busy — tonefer is probably already running.")
            print(f"  Open {desk_url} or set TONEFER_PORT to another number.")
            sys.exit(1)
        raise


async def _open_later(url: str) -> None:
    async def go():
        await asyncio.sleep(0.6)
        webbrowser.open(url)
    asyncio.get_running_loop().create_task(go())


if __name__ == "__main__":
    main()
