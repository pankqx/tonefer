"""Lets a phone connect to this laptop by tapping its name instead of scanning a code.

While the laptop view is open, the laptop announces its name on the local network. A phone taps
it, both sides show the same four digits, and someone presses Accept here. Only then does the
phone get a key of its own, sealed so nobody else on the network can read it. Nothing is announced
while the view is closed. Same key exchange as phone to phone (docs/PROTOCOL.md, "Nearby").
"""

from __future__ import annotations

import asyncio
import base64
import hashlib
import hmac
import ipaddress
import json
import re
import secrets
import socket
import time

import nacl.bindings
import nacl.secret
import psutil
from aiohttp import web

BEACON_PORT = 8767
ID = re.compile(r"[0-9a-f]{8,32}")


def _hash(label: str, *parts: bytes) -> bytes:
    h = hashlib.sha512(label.encode())
    for p in parts:
        h.update(p)
    return h.digest()


def _b64(b: bytes) -> str:
    return base64.b64encode(b).decode()


def _bytes(o: dict, key: str, size: int) -> bytes:
    b = base64.b64decode(str(o.get(key, "")))
    if len(b) != size:
        raise web.HTTPForbidden(text="Bad request")
    return b


def broadcast_addresses() -> list[tuple[str, str]]:
    """(this laptop's address, broadcast address) for every local IPv4 network."""
    up = {n for n, s in psutil.net_if_stats().items() if s.isup}
    out = []
    for name, addrs in psutil.net_if_addrs().items():
        for a in addrs:
            if name not in up or a.family != socket.AF_INET or a.address.startswith("127.") or not a.netmask:
                continue
            net = ipaddress.ip_network(f"{a.address}/{a.netmask}", strict=False)
            if net.prefixlen < 31:
                out.append((a.address, str(net.broadcast_address)))
    return out


class Nearby:
    def __init__(self, server):
        self.server = server
        self.pending: dict[str, dict] = {}
        self.muted: dict[str, float] = {}
        if not ID.fullmatch(str(server.config.get("nearby_id") or "")):
            server.config.set(nearby_id=secrets.token_hex(8))
        self.id = server.config.get("nearby_id")

    def routes(self, r) -> None:
        r.add_post("/n/who", self.who)
        r.add_post("/n/hello", self.hello)
        r.add_post("/n/reveal", self.reveal)
        r.add_post("/n/answer", self.answer)
        r.add_post("/n/drop", self.drop)
        r.add_post("/desk/api/connect", self.desk_answer)

    # ---- being found ----
    def visible(self) -> None:
        if not self.server.desks:
            raise web.HTTPForbidden(text="Open Tonefer on the laptop first")

    def me(self) -> dict:
        return {"t": "tonefer", "v": 1, "id": self.id, "name": self.server.host_name(), "kind": "laptop", "port": self.server.port}

    async def announce(self) -> None:
        """Runs for as long as the server does."""
        while True:
            if self.server.desks:
                msg = json.dumps(self.me()).encode()
                for own, everyone in broadcast_addresses():
                    try:
                        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
                            s.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
                            s.bind((own, 0))
                            s.sendto(msg, (everyone, BEACON_PORT))
                    except OSError:
                        pass
            for p in [p for p in self.pending.values() if time.time() - p["seen"] > 6]:
                await self.gone(p)
            await asyncio.sleep(2)

    async def gone(self, p: dict) -> None:
        self.pending.pop(p["id"], None)
        await self.server.desk_send({"type": "connect-gone", "id": p["id"]})

    async def who(self, request):
        self.visible()
        return web.json_response(self.me())

    # ---- a phone asks ----
    @staticmethod
    async def body(request) -> dict:
        if (request.content_length or 0) > 8192:
            raise web.HTTPForbidden(text="Too big")
        try:
            o = json.loads(await request.text())
            if not isinstance(o, dict):
                raise ValueError
            return o
        except ValueError:
            raise web.HTTPBadRequest(text="Bad request")

    def mine(self, o: dict) -> dict:
        p = self.pending.get(str(o.get("id")))
        if p is None:
            raise web.HTTPForbidden(text="Start again")
        return p

    async def hello(self, request):
        self.visible()
        o = await self.body(request)
        pid = str(o.get("id", ""))
        if not ID.fullmatch(pid):
            raise web.HTTPForbidden(text="Bad request")
        if self.muted.get(pid, 0) > time.time():
            raise web.HTTPForbidden(text="Not available right now")
        if pid not in self.pending and len(self.pending) >= 3:
            raise web.HTTPForbidden(text="Busy with someone else. Try again in a moment.")
        secret = secrets.token_bytes(32)
        name = "".join(c for c in str(o.get("name", "")) if c.isprintable()).strip()[:40] or "A phone"
        p = {"id": pid, "name": name, "commit": _bytes(o, "commit", 64), "secret": secret,
             "pub": nacl.bindings.crypto_scalarmult_base(secret), "nonce": secrets.token_bytes(16),
             "key": None, "state": "wait", "seen": time.time()}
        self.pending[pid] = p
        return web.json_response({"pub": _b64(p["pub"]), "nonce": _b64(p["nonce"])})

    async def reveal(self, request):
        o = await self.body(request)
        p = self.mine(o)
        pub, nonce = _bytes(o, "pub", 32), _bytes(o, "nonce", 16)
        if p["key"] or not hmac.compare_digest(p["commit"], _hash("tonefer-commit", pub, nonce)):
            await self.gone(p)
            raise web.HTTPForbidden(text="Start again")
        try:
            shared = nacl.bindings.crypto_scalarmult(p["secret"], pub)
        except Exception:
            shared = bytes(32)
        if shared == bytes(32):
            await self.gone(p)
            raise web.HTTPForbidden(text="Bad key")
        p["key"] = _hash("tonefer-nearby", shared, pub, p["pub"])[:32]
        code = int.from_bytes(_hash("tonefer-code", pub, p["pub"], nonce, p["nonce"])[:4], "big") % 10_000
        p["seen"] = time.time()
        await self.server.desk_send({"type": "connect", "id": p["id"], "name": p["name"], "code": f"{code:04d}"})
        return web.json_response({"ok": True})

    async def answer(self, request):
        p = self.mine(await self.body(request))
        p["seen"] = time.time()
        r = {"state": p["state"]}
        if p["state"] == "yes":
            key = _hash("tonefer-way", p["key"], self.id.encode())[:32]
            yes = json.dumps({"name": self.server.host_name(), "pair": p["grant"]}).encode()
            r["box"] = _b64(bytes(nacl.secret.SecretBox(key).encrypt(yes)))
        return web.json_response(r)

    async def drop(self, request):
        p = self.mine(await self.body(request))
        if p["state"] == "wait":
            await self.gone(p)
        return web.json_response({})

    # ---- the person at the laptop answers ----
    async def desk_answer(self, request):
        o = await request.json()
        p = self.pending.get(str(o.get("id")))
        if p is None or not p["key"]:
            raise web.HTTPNotFound(text="They stopped asking")
        if o.get("yes") is True and not p.get("grant"):
            # A key of its own: this phone gets an empty chat, not anyone's history.
            phone = self.server.book.admit(p["id"], p["name"])
            p["grant"] = phone.key_b64
            await self.server.welcome(phone)
        p["state"] = "yes" if o.get("yes") is True else "no"
        if p["state"] == "no":
            self.muted[p["id"]] = time.time() + 60
        return web.json_response({"ok": True})
