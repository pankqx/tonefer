<div align="center">

<a href="https://pankqx.github.io/tonefer/"><img src="docs/banner.png" alt="Tonefer: phone to laptop, nothing in between" width="100%"></a>

# Tonefer

**Private, offline transfer between your phone and your laptop.**

Developed and owned by **K S Pankaj**

[![Website](https://img.shields.io/badge/website-pankqx.github.io%2Ftonefer-2f6b4f?style=flat-square)](https://pankqx.github.io/tonefer/)
[![Latest release](https://img.shields.io/github/v/release/pankqx/tonefer?style=flat-square&color=f2bb68&label=release)](https://github.com/pankqx/tonefer/releases/latest)
[![Release build](https://img.shields.io/github/actions/workflow/status/pankqx/tonefer/release.yml?branch=main&style=flat-square&label=build)](https://github.com/pankqx/tonefer/actions/workflows/release.yml)
[![Platforms](https://img.shields.io/badge/runs_on-Ubuntu%20%C2%B7%20Windows%20%C2%B7%20Android%20%C2%B7%20browser-15221b?style=flat-square)](#install)

Notes, photos, files and whole folders move instantly over a phone hotspot or USB cable, end-to-end encrypted. No cloud, accounts or internet needed.

**[Website](https://pankqx.github.io/tonefer/)** · [Download](#install) · [User guide](GUIDE.md) · [Android app](https://github.com/pankqx/tonefer-android) · [Protocol](docs/PROTOCOL.md)

</div>

---

## Why Tonefer

Most phone-to-laptop tools go through someone else's server, need an account, or need Wi‑Fi. Tonefer uses the link you already have: your phone's hotspot or a USB cable. Data travels a few centimetres, encrypted, and never leaves your hands.

| | |
|---|---|
| **Works anywhere** | Phone hotspot, USB tethering or shared Wi‑Fi. Internet isn't needed and local transfers don't use mobile data. |
| **End-to-end encrypted** | One QR scan gives a phone its own 256‑bit key. Every payload is sealed with XSalsa20‑Poly1305, and anything that doesn't decrypt is rejected. |
| **One click** | Runs in the background at login, appears in the app launcher, and auto-joins your hotspot. |
| **Folders and big files** | Send a whole folder as a zip, in either direction. No size limit: everything moves in small encrypted chunks. |
| **A private chat per phone** | Every phone gets its own key and its own chat with the laptop. A new phone starts empty and never sees your history or other phones. You choose who gets what, and can remove one phone without touching the others. |
| **Guests** | A code for a friend that connects one phone and stops working by itself after 12 hours. |
| **History** | Every chat stays on your laptop and on that phone until you delete it. |
| **Android app** | *Share → Tonefer* from any app (to the laptop or someone nearby), automatic discovery, background notifications and a full customisation menu. |
| **Phone to phone** | Open the Android app on both phones, tap a username, accept once. Photos, videos, files, folders, apps, music and contacts go straight into the other phone's gallery and folders. |
| **iPhone or no app** | The Android app shows a QR code and any number of phones (iPhones too) scan it with the camera. One room with names, private messages to one person, guest codes, kept history and a Received grid. |
| **People and privacy** | Every phone has a name. Delete a message for everyone or just for you. |
| **Neatly organised** | A People list shows who sent what. Each person's files go in their own folder, and a phone with no app saves everything one person sent as one zip. Chats open at the newest message, like a messenger. |
| **Phone backup** | One USB cable, one click: every photo and video on the phone (Camera, WhatsApp, Screenshots, Telegram, Downloads, memory card…) copied or moved to the laptop, sorted by month. Moving deletes a phone file only after its copy passes an MD5 check. Stops and resumes safely. |
| **Gallery and editor** | Everything on the laptop, one tab per kind: photos, videos, PDFs, documents, music, zips, apps, code and the rest, from your home folder and every drive. Sort, search, select all, send, move to Trash, and edit photos. The Android app has the same for the phone and its SD card. |
| **Live speedometer** | Measures the real speed of every transfer, plus a one-click speed test. |
| **Auto hotspot** | The laptop joins your phone's hotspot by itself. Shares made while it's away are queued and delivered automatically. |
| **Your colours** | Three themes, **Moss**, **Klein** and **Dusk**, each in light and dark. Pick one from the top bar on the laptop, the help sheet on the phone, or Settings in the Android app. The website has the same three. |
| **Built-in help** | An Instructions tab on the laptop (<kbd>F1</kbd>) and a help sheet on the phone. |

## Screens

<p align="center">
  <img src="docs/screenshots/laptop.png" alt="Tonefer on the laptop" width="820">
</p>
<p align="center">
  <img src="docs/screenshots/phone.png" alt="Phone view" width="250">
  &nbsp;&nbsp;
  <img src="docs/screenshots/phone-welcome.png" alt="Pairing on the phone" width="250">
  &nbsp;&nbsp;
  <img src="docs/screenshots/loader.gif" alt="Tonefer start-up animation" width="250">
</p>

## Install

| Platform | Download |
|---|---|
| **Ubuntu** app | **[tonefer.deb](https://github.com/pankqx/tonefer/releases/latest/download/tonefer.deb)**: double-click to install, opens in its own window |
| **Windows** app | **[ToneferSetup.exe](https://github.com/pankqx/tonefer/releases/latest/download/ToneferSetup.exe)**: tray icon, app window, starts at sign-in |
| **Laptop browser** | While Tonefer runs: **http://127.0.0.1:8765/desk** in any browser |
| **Android** | **[tonefer.apk](https://github.com/pankqx/tonefer-android/releases/latest/download/tonefer.apk)** (or just Chrome on the phone) |

Or let **[the website](https://pankqx.github.io/tonefer/#download)** pick the right one for your device. Every release is built, installed and tested automatically on Ubuntu 24.04 and Windows. Full walkthrough: **[user guide](GUIDE.md)**.

## How it works

```
 Phone (Android app / Chrome)                       Laptop (Python, aiohttp)
 ┌─────────────────────────┐   hotspot · USB · LAN   ┌──────────────────────────┐
 │ seal(payload, key)  ────┼────── HTTP / WebSocket ─┼──▶ open(payload, key)     │
 │ open(payload, key)  ◀───┼─────────────────────────┼──── seal(payload, key)   │
 └─────────────────────────┘                         │ history · ~/Tonefer files │
         ▲  key shared once via QR (#fragment)        └──────────────────────────┘
```

- **Pairing:** each QR code holds a new 32-byte key in the link's `#fragment`, which browsers never send to a server. The first phone to use a code owns that key; the next phone gets the next code.
- **Transport:** plain HTTP/WebSocket on the local network. Every body and frame is a NaCl `secretbox`, so the transport itself carries only ciphertext.
- **Laptop view:** served on `127.0.0.1` only, with a `Host` check against DNS rebinding.
- **Discovery:** the Android app finds the laptop by probing its own network interfaces with the pairing token. No mDNS or broadcast permissions needed.

## Project layout

```
server.py              Laptop app: encryption, history, routes
phones.py              Every phone's own key, its name, and which messages it may see
transfer.py            Chunked transfers and zip building (protocol v2)
netinfo.py             Address selection, Wi‑Fi name, firewall detection, doctor
gallery.py             Gallery index (home folder + drives), thumbnails, Trash and the photo editor
backup.py              Phone backup over USB (adb): scan, copy/move, MD5 check, resume
web/desk/              Laptop interface (Transfers · Gallery · Phone backup · Instructions)
web/phone/             Phone web interface
web/static/            Shared CSS/JS, tweetnacl, IBM Plex Mono (all offline)
desktop/tonefer_app.py Ubuntu app window (GTK + WebKit)
desktop/tonefer_win.py Windows app (tray + app window)
packaging/windows/     Windows icon + Inno Setup installer
packaging/build-deb.sh Builds the .deb (CI builds, installs and tests it on every push)
scripts/               One-click install / uninstall / launcher (Ubuntu)
docs/PROTOCOL.md       Wire protocol (used by the Android app)
site/                  The website (pankqx.github.io/tonefer): HTML, CSS, a three.js scroll story
scripts/build-site.sh  Assembles site/ + screenshots into _site/ for GitHub Pages
AGENTS.md              How to work on this repo (for collaborators and AI coding agents)
```

Preview the website locally with `./scripts/build-site.sh && python3 -m http.server -d _site 8000`, then open http://localhost:8000. Pushing changes under `site/` to `main` redeploys it.

Configuration (environment variables): `TONEFER_PORT` (8765), `TONEFER_FILES` (`~/Tonefer`) and `TONEFER_HOME` (`~/.tonefer`).

## Security notes

- Keys are stored in `~/.tonefer/phones.json` (mode 600), one per phone. **Remove phone** and **Disconnect all phones** end them immediately.
- The phone *web* view loads its code over local HTTP, so someone already on your hotspot could tamper with that page. Keep your hotspot password-protected, or use the Android app, which ships its code inside the app.

## Roadmap

- [x] Encrypted notes, photos and files with history
- [x] One-click Ubuntu setup: background service, launcher, hotspot auto-join
- [x] Instructions tab and phone help
- [x] Native Android app with share target and customisation
- [x] Ubuntu app (.deb) with its own window
- [x] Windows app with installer
- [x] Folders as zip and files of any size (chunked, encrypted)
- [x] Website with a download for every platform
- [x] Gallery with a photo editor (crop, turn, light, contrast, colour)
- [x] Phone backup over USB: everything, sorted by month, copy or move
- [ ] Clipboard sync (quick-settings tile)

---

<sub>Developed and owned by <b>K S Pankaj</b>. © 2026 K S Pankaj. All rights reserved. See [LICENSE](LICENSE). Built with Python, aiohttp, PyNaCl and tweetnacl-js.</sub>
