"""Who may talk to this laptop, and what each of them may see.

Every phone has its own 32-byte key and its own chat with the laptop. A new phone starts with an
empty chat: it is shown what it sends, what is sent to it, and nothing else. Phones can't see or
decrypt each other's messages, and removing one leaves the rest connected.

A QR code is an *invitation*: a key nobody uses yet. The first phone to connect with it owns it,
and the laptop then shows a new one, so a photo of an old code is worthless.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import re
import time
import uuid
from pathlib import Path

import nacl.secret
import nacl.utils

GUEST_HOURS = 12
INVITE_SECONDS = 10 * 60      # how long one QR code is shown before a new one replaces it
INVITE_GRACE = 2 * 60         # a code that was just replaced still works for whoever is scanning it


class Key:
    """A 32-byte secret shared with a phone, and everything derived from it."""

    key: bytes

    @property
    def box(self) -> nacl.secret.SecretBox:
        return nacl.secret.SecretBox(self.key)

    @property
    def token(self) -> str:
        # Access gate only. Real protection is the key: payloads must decrypt.
        return hashlib.sha512(self.key + b"tonefer-auth").hexdigest()[:64]

    @property
    def key_b64(self) -> str:
        return base64.urlsafe_b64encode(self.key).decode().rstrip("=")

    def seal(self, data: bytes) -> bytes:
        return bytes(self.box.encrypt(data))  # nonce(24) || ciphertext

    def open(self, data: bytes) -> bytes:
        return self.box.decrypt(data)

    def seal_json(self, obj) -> str:
        return base64.b64encode(self.seal(json.dumps(obj).encode())).decode()

    def open_json(self, s: str):
        return json.loads(self.open(base64.b64decode(s)))


class Phone(Key):
    """One phone (or a code waiting for one). ``id`` marks its messages in the history."""

    def __init__(self, name: str = "", *, sid: str = "", key: bytes = b"", device: str = "", claimed: bool = False,
                 guest: bool = False, expires: float = 0, added: float = 0, last: float = 0, removed: bool = False):
        self.id = sid or uuid.uuid4().hex[:8]
        self.name = name
        self.key = key or (b"" if removed else nacl.utils.random(nacl.secret.SecretBox.KEY_SIZE))
        self.device = device          # the random id the phone made for itself
        self.claimed = claimed        # False: a code nobody has scanned yet
        self.guest = guest
        self.expires = expires        # 0 = until you remove it
        self.added = added or time.time()
        self.last = last
        self.removed = removed        # kept without its key, so old messages keep their name

    @property
    def live(self) -> bool:
        return not self.removed and (not self.expires or self.expires > time.time())

    def dump(self) -> dict:
        return {"id": self.id, "name": self.name, "key": base64.b64encode(self.key).decode(), "device": self.device,
                "claimed": self.claimed, "guest": self.guest, "expires": self.expires, "added": self.added,
                "last": self.last, "removed": self.removed}

    @staticmethod
    def load(d: dict) -> "Phone":
        return Phone(str(d.get("name") or ""), sid=str(d["id"]), key=base64.b64decode(d.get("key") or ""),
                     device=str(d.get("device") or ""), claimed=bool(d.get("claimed")), guest=bool(d.get("guest")),
                     expires=float(d.get("expires") or 0), added=float(d.get("added") or 0),
                     last=float(d.get("last") or 0), removed=bool(d.get("removed")))


def guess_name(user_agent: str) -> str:
    """A first name for a phone that hasn't told us one."""
    for word, name in (("iPhone", "iPhone"), ("iPad", "iPad"), ("okhttp", "Android phone")):
        if word in user_agent:
            return name
    m = re.search(r"Android [\d.]+; ([^;)]{2,30})", user_agent)
    if m and m.group(1).strip() not in ("K", "Mobile"):
        return m.group(1).split(" Build")[0].strip()
    return "Android phone" if "Android" in user_agent else "Phone"


GENERIC = {"", "phone", "iphone", "ipad", "android phone"}


class PhoneBook:
    """All phones this laptop knows, in ~/.tonefer/phones.json (readable by you only)."""

    def __init__(self, folder: Path):
        self.path = folder / "phones.json"
        self.phones: dict[str, Phone] = {}
        self.earlier: dict[str, dict] = {}   # device id -> {"name", "last"} from before phones had their own keys
        self.moved = False                   # True until someone connects after that change
        if self.path.exists():
            try:
                d = json.loads(self.path.read_text("utf-8"))
                for p in d.get("phones", []):
                    phone = Phone.load(p)
                    self.phones[phone.id] = phone
                self.earlier = d.get("earlier", {})
                self.moved = bool(d.get("moved"))
            except (OSError, ValueError, KeyError, TypeError):
                pass
        else:
            self._migrate(folder)
        self.prune()

    def _migrate(self, folder: Path) -> None:
        """Up to 1.16 all your phones shared one key and one history. That key is dropped, so
        every phone that ever got it is cut off and connects again with a key of its own."""
        shared = folder / "pairing.key"
        self.moved = shared.exists()
        try:
            for p in json.loads((folder / "contacts.json").read_text("utf-8")):
                if p.get("id") and not p.get("session"):
                    self.earlier[p["id"]] = {"name": str(p.get("name") or "Phone"), "last": float(p.get("last") or 0)}
        except (OSError, ValueError, TypeError):
            pass
        try:
            for g in json.loads((folder / "guests.json").read_text("utf-8")):
                # Guest codes already had their own key; one still running carries on.
                p = Phone(g["name"], sid=g["id"], key=base64.b64decode(g["key"]), claimed=True, guest=True, expires=g["expires"])
                self.phones[p.id] = p
        except (OSError, ValueError, KeyError, TypeError):
            pass
        self.save()
        for old in ("pairing.key", "guests.json", "contacts.json"):
            (folder / old).unlink(missing_ok=True)

    def save(self) -> None:
        tmp = self.path.with_suffix(".tmp")
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)   # keys inside: never readable by others
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump({"phones": [p.dump() for p in self.phones.values()], "earlier": self.earlier, "moved": self.moved},
                      f, ensure_ascii=False)
        os.replace(tmp, self.path)

    # ---- looking up ---- #
    def get(self, sid: str | None) -> Phone | None:
        return self.phones.get(sid or "")

    def active(self) -> list[Phone]:
        """Phones that can connect and be sent to, most recently seen first."""
        return sorted((p for p in self.phones.values() if p.claimed and p.live), key=lambda p: -p.last)

    def by_token(self, token: str) -> Phone | None:
        found = None
        for p in self.phones.values():
            if p.live and hmac.compare_digest(p.token.encode(), token.encode()):
                found = p
        if found and not found.claimed and not found.guest and time.time() - found.added > INVITE_SECONDS + INVITE_GRACE:
            return None
        return found

    def name_of(self, sid: str | None) -> str:
        p = self.get(sid)
        return p.name if p else ""

    # ---- codes ---- #
    def invite(self) -> Phone:
        """The code to show now. Nobody has used it yet."""
        now = time.time()
        fresh = [p for p in self.phones.values() if not p.claimed and not p.guest and now - p.added < INVITE_SECONDS]
        if fresh:
            return max(fresh, key=lambda p: p.added)
        p = Phone()
        self.phones[p.id] = p
        self.prune()
        self.save()
        return p

    def guest(self, name: str) -> Phone:
        p = Phone(name, guest=True, expires=time.time() + GUEST_HOURS * 3600)
        self.phones[p.id] = p
        self.save()
        return p

    def admit(self, device: str, name: str) -> Phone:
        """A phone you accepted on this laptop (Nearby)."""
        p = Phone(name, device=device, claimed=True, last=time.time())
        self.phones[p.id] = p
        self._arrived(p)
        return p

    def claim(self, p: Phone, device: str, name: str) -> bool:
        """The first phone to use a code owns it. Returns False for anyone after that."""
        if p.claimed:
            if p.device == device:
                return True
            if p.device or not device:
                return False
            p.device = device          # a code carried over from an older version: tie it to this phone now
            self.save()
            return True
        p.claimed, p.device, p.last = True, device, time.time()
        p.name = p.name or name
        self._arrived(p)
        return True

    def _arrived(self, p: Phone) -> None:
        """The same phone connecting again replaces its old entry. Its new chat starts empty all the
        same: the device id is only what a phone says about itself, not proof."""
        if p.device:
            for old in self.phones.values():
                if old is not p and old.claimed and not old.removed and old.device == p.device and not old.guest and not p.guest:
                    self._retire(old)
        p.name = self._own_name(p, p.name or "Phone")
        self.moved = False
        self.save()

    @staticmethod
    def _retire(p: Phone) -> None:
        p.removed, p.key = True, b""

    def remove(self, sid: str) -> Phone | None:
        p = self.phones.get(sid)
        if p is not None and not p.removed:
            self._retire(p)
            self.save()
        return p

    def drop(self, sid: str) -> None:
        if self.phones.pop(sid, None) is not None:
            self.save()

    def remove_all(self) -> None:
        for p in self.phones.values():
            self._retire(p)
        self.phones = {k: p for k, p in self.phones.items() if p.claimed}
        self.save()

    def rename(self, p: Phone, name: str) -> bool:
        """What the phone calls itself. "Phone" is no improvement on a name we already have."""
        name = " ".join(name.split())[:40]
        if p.guest or (name.lower() in GENERIC and p.name):
            return False
        name = self._own_name(p, name or "Phone")
        if name == p.name:
            return False
        p.name = name
        self.save()
        return True

    def _own_name(self, p: Phone, name: str) -> str:
        """Two phones never show the same name, or you couldn't tell who you are sending to."""
        taken = {x.name.casefold() for x in self.active() if x is not p}
        n, free = 2, name
        while free.casefold() in taken:
            free, n = f"{name} {n}", n + 1
        return free

    def seen(self, p: Phone) -> None:
        now = time.time()
        if now - p.last > 60:
            p.last = now
            self.save()
        else:
            p.last = now

    def prune(self) -> bool:
        """Forgets codes nobody used."""
        now = time.time()
        old = [k for k, p in self.phones.items() if not p.claimed and (
            p.removed or (p.expires and p.expires < now) or (not p.guest and now - p.added > INVITE_SECONDS + INVITE_GRACE))]
        for k in old:
            del self.phones[k]
        if old:
            self.save()
        return bool(old)

    # ---- what a phone may see ---- #
    @staticmethod
    def may_see(p: Phone, item: dict) -> bool:
        """Its own chat, and things sent to everyone while it was connected. Nothing else, ever."""
        return bool(item.get("session")) and item["session"] == p.id or p.id in (item.get("aud") or ())

    def earlier_items(self, p: Phone, items: list[dict]) -> list[dict]:
        """This same phone's older chat: from before it reconnected, or before phones had their own
        chats. Only offered on the laptop, and only handed over when you say so."""
        if not p.device or p.guest:
            return []
        mine = {o.id for o in self.phones.values() if o.removed and o.device == p.device and not o.guest}
        known = p.device in self.earlier
        ok = (None, "", "host", p.device)
        out = []
        for i in items:
            if i.get("session"):
                if i["session"] in mine:
                    out.append(i)
            elif known and not i.get("aud") and i.get("from") in ok and i.get("to") in ok:
                out.append(i)
        return out
