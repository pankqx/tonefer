# Tonefer — User Guide

This guide takes you from download to everyday one-click use. No Git or programming knowledge is needed: copy each command and paste it into a terminal.

> **Website:** [pankqx.github.io/tonefer](https://pankqx.github.io/tonefer/) shows how Tonefer works and offers the right download for your device.

> **Where things run:** the Tonefer app runs on your **laptop**. Your **phone** uses either the Tonefer Android app or a page in Chrome. Nothing needs to be uploaded to the internet.

## Contents

1. [Requirements](#1-requirements)
2. [Install: Ubuntu app, Windows app, browser, Android](#2-install--choose-how-you-want-to-use-it)
3. [One-click setup (source install)](#3-one-click-setup-only-when-running-from-source-on-ubuntu)
4. [Pair your phone](#4-pair-your-phone)
5. [Everyday use](#5-everyday-use)
6. [Connection options, auto hotspot & speed](#6-connection-options)
7. [Android app](#7-android-app)
8. [Gallery: photos, videos and files](#8-gallery-your-photos-videos-and-files)
9. [Phone backup: the whole phone over USB](#9-phone-backup-every-photo-and-video-onto-the-laptop)
10. [Updating](#10-updating)
11. [Windows](#11-windows)
12. [Troubleshooting](#12-troubleshooting)
13. [Uninstall](#13-uninstall)
14. [Privacy and security](#14-privacy-and-security)

---

## 1. Requirements

| | |
|---|---|
| Laptop | Ubuntu 22.04 or newer (Windows 10/11 also supported) |
| Phone | Android 10 or newer for the app (any Android with Chrome for the web view) |
| Connection | Phone hotspot, USB cable, or any shared Wi‑Fi. Internet is **not** needed. |

---

## 2. Install — choose how you want to use it

Tonefer always runs on the laptop. Pick any of these; they all share the same pairing, history and files. The [website](https://pankqx.github.io/tonefer/#download) has the same downloads and highlights the one for the device you're on.

| Where | How | Best for |
|---|---|---|
| **Ubuntu app** | [tonefer.deb](https://github.com/pankqx/tonefer/releases/latest/download/tonefer.deb) | Everyday use on Ubuntu: own window, starts at login |
| **Windows app** | [ToneferSetup.exe](https://github.com/pankqx/tonefer/releases/latest/download/ToneferSetup.exe) | Everyday use on Windows 10/11: tray icon, starts at sign-in |
| **Laptop browser** | Any browser at `http://127.0.0.1:8765/desk` | People who'd rather not install an app window |
| **Android app** | [tonefer.apk](https://github.com/pankqx/tonefer-android/releases/latest/download/tonefer.apk) | The phone side (or use Chrome on the phone, no install) |

### Ubuntu app

1. Download **tonefer.deb**, double-click it and choose **Install** (or `sudo apt install ~/Downloads/tonefer.deb`).
2. Press <kbd>Super</kbd>, type **Tonefer**, open it. Right-click the dock icon → **Pin to Dash**.
3. Prefer your browser? Right-click the Tonefer icon → **Open in browser**.

Tonefer keeps running in the background when the window is closed, so photos still arrive. It starts at every login, and the firewall is opened during install.

> **Used `./run.sh` or the install script before?** Run `cd ~/tonefer && ./scripts/uninstall-ubuntu.sh` first so the two setups don't clash. Pairing and history are kept.

### Windows app

1. Download **ToneferSetup.exe** and run it. Keep **Start Tonefer when I sign in** ticked.
2. Open **Tonefer** from the Start menu. It opens in its own window, and a **Tonefer icon appears in the system tray** (bottom-right, near the clock).
3. The tray icon menu has **Open Tonefer**, **Open in browser**, **Start with Windows** (on/off) and **Quit Tonefer**.

The installer also adds a firewall rule so your phone can reach the PC. If Windows SmartScreen says *"Windows protected your PC"*, choose **More info → Run anyway**. That appears for new apps that aren't code-signed.

**No install?** Download **Tonefer-portable.zip**, extract it and run `Tonefer.exe`. Allow it on Private and Public networks when Windows Firewall asks.

### Laptop browser (no app window)

The browser version is the same Tonefer. While Tonefer is running on the laptop (Ubuntu app, Windows app, or `./run.sh`), open **http://127.0.0.1:8765/desk** in Chrome, Firefox, Edge or Brave and bookmark it.

Without installing anything, from source:

```bash
sudo apt install -y git python3 python3-venv
git clone https://github.com/pankqx/tonefer.git ~/tonefer
cd ~/tonefer && ./run.sh        # opens your browser automatically
```

On Windows from source: install Python 3, download the ZIP from GitHub, and double-click `run.bat`.

---

## 3. One-click setup (only when running from source on Ubuntu)

Run this **once**:

```bash
cd ~/tonefer
./scripts/install-ubuntu.sh
```

To have the laptop also join your phone's hotspot by itself, add its name. Join the hotspot once from the Wi‑Fi menu first.

```bash
./scripts/install-ubuntu.sh --hotspot "Your Hotspot Name"
```

The installer sets up five things, and each can be undone (see section 12):

| | What it does | Why it helps |
|---|---|---|
| 1 | Creates a private Python environment | Keeps Tonefer separate from the rest of the system |
| 2 | Runs Tonefer in the background at every login | No terminal, nothing to start by hand |
| 3 | Adds **Tonefer** to the app launcher | Press <kbd>Super</kbd>, type *Tonefer*, Enter. It opens in its own window. |
| 4 | Opens the firewall port (8765), if the firewall is on | Prevents *"This site can't be reached"* on the phone |
| 5 | Optional: auto-joins your phone's hotspot, ahead of other Wi‑Fi | Turning the hotspot on is the only step left |

<details>
<summary>Prefer to do these steps by hand?</summary>

```bash
# Start manually (keep the terminal open)
cd ~/tonefer && ./run.sh

# Open the firewall port
sudo ufw allow 8765/tcp

# Make the laptop auto-join your hotspot, ahead of other networks
nmcli connection modify "Your Hotspot Name" connection.autoconnect yes connection.autoconnect-priority 50
```
</details>

---

## 4. Pair your phone

**With the Android app:** open Tonefer on both, on the same network. The laptop appears under *Nearby* on the phone. Tap it, check that both show the same four digits, and press **Accept** on the laptop. **Or scan the code:**

You only do this once per phone.

1. Connect the phone and laptop (section 6). The phone hotspot is the simplest way.
2. Open Tonefer on the laptop. The **Connect a phone** window shows a QR code and confirms which network the laptop is on.
3. Pair the phone in one of these ways:
   - **Android app:** open it and tap **Scan pairing code**.
   - **Chrome:** point the camera at the code and open the link. Then choose ⋮ → **Add to Home screen**.

If scanning fails, type the address shown under the QR code (for example `10.42.0.15:8765`) into Chrome.

---

## 5. Everyday use

After the one-click setup, a session takes **two taps**:

1. Turn on the phone's hotspot. The laptop joins it by itself.
2. Open Tonefer on the phone.

| Task | Laptop | Phone |
|---|---|---|
| Send a note | Type, press <kbd>Enter</kbd> | Type, tap ↑ |
| Send photos or files | Drag onto the window, <kbd>Ctrl+V</kbd>, or **+** | **+**, or *Share → Tonefer* in any app (Android app) |
| Send a folder | **+** → **Folder as zip**, or drag the folder onto the window | **+** → **Folder as zip** |
| Send several files as one zip | **+** → **Files as one zip** | **+** → **Files as one zip**, or the app setting *Share several files as one zip* |
| Unzip a received zip | Box icon on the zip | Open it with your Files app |
| Copy a received note | Copy icon | Copy icon, or automatic (app setting) |
| Choose where files are saved | Tools → **Change folder**, or tick **Ask where to save each file** | App setting *Ask where to save* |
| Find something old | Search box above the history | |
| Save a received photo | Click it, then **Save** | Tap it, then **Save**, or automatic (app setting) |
| Find received files | Tools → **Open Tonefer folder** | Pictures/Tonefer or Downloads |
| Read these instructions | **Instructions** tab or <kbd>F1</kbd> | **?** button |
| Change the colours | The coloured squares in the top bar: **Moss**, **Klein** or **Dusk** | **?** → **Colours** (Android app: Settings → Appearance → *Colours*) |
| Set your name | Settings → **Name phones see** | **?** → **Your name** (Android app: Settings → *You*) |
| Send to one phone only | **Send to** → *Only &lt;name&gt;* (appears with 2 or more phones) | Tap their name at the top; tap **Everyone** to go back |
| Delete a message | Bin icon (for everyone) | Bin icon → **Delete for everyone** (your own) or **Delete for me** |
| Keep messages for a while only | Settings → **Keep messages**: forever, 1, 7, 30 or 90 days | Android app: Settings → *Phone to phone* → *Keep messages for* |
| See who sent what | **People** card under the history: click a person to see only theirs, **Open their folder**, **Forget** | **People** icon at the top → *Show* or *Save all* (Android app: **People** tab in Phone to phone) |
| Jump to the newest message | Opens there already; if you scrolled up, the round **↓** button shows how many are new | Same, on the page and in the app |
| See what Tonefer uses on disk | Settings → **Storage** (clear thumbnails or unfinished transfers there) | Android app: Settings → *Storage* |

**Colours.** Tonefer comes in three colour themes, each with a light and a dark version that follows your system: **Moss** (sage and pine, the default), **Klein** (ultramarine and marigold) and **Dusk** (plum, lilac and apricot). The choice is remembered on that device only.

**Folders and big files.** There is no size limit. Files travel in small encrypted pieces, so a multi-gigabyte video or a folder of thousands of photos works, and a piece lost to a hotspot hiccup is simply sent again. A folder is zipped as it travels, with its sub-folders kept. Photos and videos are stored in the zip as they are (they don't compress further); documents are compressed. In a phone *browser*, files you receive are assembled in the browser's memory, so for files over about 1 GB to the phone use the Android app.

**Every phone has its own chat.** Each code connects one phone and gives it a key of its own; when it's used, a new code appears for the next phone. A phone that connects for the first time starts with an empty chat. It can't see your history, other phones, or what you send them. The **Phones** card on the left lists them: click one to open its chat, open its folder, delete the chat, or remove the phone. Removing cuts off only that phone.

**Choosing who gets it.** With one phone connected, everything you send goes there. With more, pick someone under **Send to** (or open their chat); Tonefer asks if you haven't. **Everyone connected** reaches the phones that are here at that moment, never one that connects later.

**Coming from version 1.16 or older?** Phones used to share one key and one history, so a friend's phone could see all of it. That key no longer works: connect every phone once more. Your old history stays on the laptop under **Phones → Earlier history**. To put it back on your own phone, click your phone in the list and press **Give back earlier chat**.

**Guests: a friend sends to your laptop.** Open **Guests**, type your friend's name and press **Make a code**. They join the same network and scan it with their phone camera (no app needed). The code connects one phone and stops working after 12 hours, or when you press **End now**. Their files land in `Received/Guest <name>`.

**Several phones at once.** Connect as many as you like, each with its own code. Every phone tells you its name the first time (they can change it under **?**); two phones never show the same name.

**Deleting.** The bin on a message you sent offers **Delete for everyone** (gone from every phone and the laptop) or **Delete for me** (hidden on that phone only). The laptop can delete anything. If **Deleting a message also moves its file to the Trash** is ticked in Settings, the laptop also moves the file to the system Trash, where you can restore it.

**People and folders.** Everyone who has sent you something is remembered by the name they chose, with what they sent. On the laptop the **People** card lists them (a green dot means connected now); click one to show only their messages and files. With **Save each person's files in their own folder** ticked (the default), what Asha sends lands in `Received/Asha`, so nothing gets mixed up. On a phone with no app, the **People** icon at the top of the page groups everything received by who sent it: **Show** filters the chat, **Save all** downloads all of one person's files as one zip (`Tonefer - Asha - <date>.zip`), so saving is one tap instead of one per photo.

**The chat opens at the newest message**, like a messenger, and stays there while new things arrive. Scroll up to read older ones and it stays where you are; the round **↓** button counts what is new and jumps back down.

Files sent to the laptop are saved in `~/Tonefer/Received`. History is kept on both devices until you clear it, or for as long as Settings → **Keep messages** says.

---

## 6. Connection options

| Option | Speed | How |
|---|---|---|
| **USB tethering** | Fastest and most stable | Plug the phone in, then Settings → Hotspot & tethering → **USB tethering** |
| **Phone hotspot** | Fast; best on 5 GHz | Settings → Hotspot → on. The laptop joins by itself (6a). |
| **Shared Wi‑Fi** | Depends on the network | Both devices on the same network. Some public or college networks block device-to-device traffic. |

**Tip:** in the phone's hotspot settings, choose the **5 GHz** band if it's offered. Photos transfer noticeably faster.

### 6a. Automatic hotspot connection

With this set up, sharing works even when the hotspot is off:

1. **Share → Tonefer** on the phone.
2. If the laptop can't be reached, Tonefer **keeps the item** and **opens the hotspot switch**. Tap it on.
3. The laptop sees the hotspot and **joins it by itself** within a few seconds.
4. Tonefer **delivers the item automatically** and confirms with a notification.

> Android doesn't allow apps to turn the hotspot on by themselves (blocked since Android 8). Tonefer opens the switch for you, so it's one tap. Even quicker: add the **Hotspot** tile to the phone's Quick Settings and swipe down.

**Ubuntu setup (once):**

1. Turn on the phone's hotspot and join it once from the laptop's Wi‑Fi menu, so the laptop knows the password.
2. Run:
   ```bash
   cd ~/tonefer
   ./scripts/install-ubuntu.sh --hotspot "Your Hotspot Name"
   ```
   Or, in Tonefer on the laptop (the only way with the app install), open the **Auto-join hotspot** window, pick the hotspot and leave the switch on.

From then on, Tonefer checks every few seconds. When the hotspot appears, the laptop joins it, even if it's connected to other Wi‑Fi.

**Windows setup (once):**

1. Turn on the phone's hotspot and join it from the Wi‑Fi menu (taskbar → Wi‑Fi icon).
2. Open **Settings → Network & internet → Wi‑Fi → Manage known networks → your hotspot**, then:
   - turn on **Connect automatically when in range**;
   - set **Network profile type** to **Private**.
3. In Tonefer on the laptop, open the **Auto-join hotspot** window, pick the hotspot and leave the switch on. Tonefer then switches to it from other Wi‑Fi too.
4. Make Tonefer start with Windows: press <kbd>Win+R</kbd>, type `shell:startup`, Enter, and put a shortcut to `run.bat` in that folder.

The same thing from the command line (Command Prompt, using your hotspot's name):

```bat
netsh wlan set profileparameter name="Your Hotspot Name" connectionmode=auto
netsh wlan connect name="Your Hotspot Name"
```

### 6b. Transfer speed

The **Transfer speed** window on the laptop shows the real speed of every transfer, measured live while the bytes cross the network. **Run speed test** sends 16 MB each way to the connected phone. Typical results: hotspot 3–20 MB/s, USB tethering 15–40 MB/s.

---

## 7. Android app

The Android app (repository **tonefer-android**) adds:

- **Share → Tonefer** from Gallery, Files or any app
- **Automatic discovery:** finds the laptop even when its address changes
- **Background connection** with notifications
- **Customisation:** colours (Moss, Klein or Dusk), light or dark, text size, auto-save photos, auto-copy notes, image quality, notifications
- **Phone to phone:** a QR code that any other phone scans to swap files directly, no laptop

### Phone to phone (both have the app)

1. Put both phones on the same Wi‑Fi. No Wi‑Fi? Turn on one phone's hotspot and join it from the other. It doesn't need internet.
2. Open Tonefer on both. Each sees the other's **username** under *Nearby*.
3. Tap the name. Both phones show the same four digits; the other person taps **Accept**. This happens once per person.
4. Tap **+** (or **Send** on the first screen) and pick photos, videos, files, a folder, apps, music or contacts. **Select all** works for a day, an album or a whole list.

Everything arrives by itself: photos and videos in the gallery under `Pictures/Tonefer/<their name>` and `Movies/Tonefer/<their name>`, the rest in `Download/Tonefer/<their name>`. If the connection drops, the transfer carries on where it stopped. The history with each person stays until you clear it (chat menu ⋮).

- **Pack into one zip** sends everything as a single file, which the other phone can unzip in Tonefer. It keeps things together; photos and videos don't get smaller, because they are compressed already.
- **Share → Tonefer** from any app → *Someone nearby* → tap who gets it.
- **Give Tonefer to a friend** (menu ⋮): they scan the code, download the app from your phone and install it.
- You are visible while Tonefer is open, and for a minute or two after. Both people need it open to connect or send.
- Someone doesn't show up? College, office and café networks often stop devices from seeing each other. Use a hotspot there.

### iPhone, or a phone without the app

1. On the Android phone, turn on the **hotspot**, then open Tonefer → menu ⋮ → **Send with a QR code** → **Start**.
2. On each other phone, **join that hotspot** in Wi‑Fi settings.
3. Point the phone's **camera** at the code and tap the link. The Tonefer page opens, asks for a name and says *Connected*.

Everyone who scans the code is in one room. The people strip at the top shows who is there: tap **Everyone** to send to all, or tap a name to send privately (a lock marks private messages). Send notes, photos, files or whole folders (as a zip). On the Android phone:

- **Chat** shows everything; long-press or tap the bin to delete (for everyone, or just for you).
- **Received** shows every photo and video the others sent, in a grid that opens in the reels viewer.
- Menu ⋮ → **Guest codes**: a separate code for someone who shouldn't be in the room. They only get a private chat with you; **End** cuts them off.
- Menu ⋮ → **New room code** disconnects everyone and makes a fresh code.
- **People** lists everyone who has joined, with what they sent and when you last saw them. Tap one for their page; **Send privately** when they are here; **Forget** takes them off the list. Photos you save go into `Pictures/Tonefer/<their name>` (Settings → *Phone to phone* → *A folder for each person*).

The code stays the same next time, so phones that scanned it once reconnect by themselves, and the history is kept (Settings → *Phone to phone* lets you keep messages for 1, 7 or 30 days instead, or clear them). **Stop** ends it; it also stops by itself after 15 minutes with nobody connected. Photos save to `Pictures/Tonefer` if auto-save is on.

If the page doesn't open: check the other phone is on the hotspot (not mobile data only), and if the screen lists two addresses, tap the other one so the code changes.

**Install:** on the phone, open **https://github.com/pankqx/tonefer-android/releases/latest/download/tonefer.apk**, then open the downloaded file. Allow *Install unknown apps* for your browser when asked.

---

## 8. Gallery: your photos, videos and files

The **Gallery** tab in the laptop app (Ubuntu and Windows) shows everything on the computer, with a tab for each kind: photos, videos, PDFs, documents, music, zips, apps, code, everything else, and all of it together. It looks through your whole home folder and every drive that is plugged in (USB sticks, SD cards, a second disk, a Windows partition). System files, program files and hidden folders are left out. Icons and pictures inside code projects are left out too; one click shows them.

- **Find:** search by name or folder, sort by newest, oldest, largest or name, or look at one drive.
- **Leave something out:** **Folders → Leave out a folder**. The files stay where they are. Network drives aren't searched by themselves; use **Folders → Add a folder**.

- **View:** click a photo or video. Arrow keys or the scroll wheel go to the next one. Videos start playing at once; Space pauses.
- **Delete:** press Delete in the viewer, or press **Select**, pick several (Shift-click selects a range) and **Move to Trash**. Files go to the system Trash or Recycle Bin, so they can be restored.
- **Edit:** open a photo and press **Edit** (or <kbd>E</kbd>). Crop by dragging on the photo (Free, Original, 1:1, 4:3, 3:4, 16:9, 9:16), turn left or right, mirror or flip, and change light, contrast and colour. **Save as copy** keeps the original and writes `name (edited).jpg` next to it. **Replace original** puts the original in the Trash first, so it can always be restored. Edits are applied to the full-size photo and keep its date and camera details. Works for JPG, PNG, WebP and BMP.
- **Send:** **Send to phone** offers the file without copying it. With several phones it asks who gets it.
- **PDFs** show their first page. PDFs and other files open in their normal app with a click. Programs and scripts are never started from the Gallery; Tonefer shows them in their folder.

Photos are placed on the day they were **taken**: Tonefer reads the date stored inside each photo (and inside phone videos), or the date in names like `IMG_20241005_143022.jpg`. The first scan reads every file once and shows a live scanner while it works; the dates are remembered in `~/.tonefer/gallery-dates.json`, so later scans take a moment.

Everything stays on the laptop. Thumbnails are cached in `~/.tonefer/thumbs`. Videos that the built-in player can't decode get an *Open in your video player* button; on Ubuntu, installing `gstreamer1.0-libav` lets most of them play inside Tonefer.

On Android, open the menu → **Gallery** for the same on the phone and its SD card: photos, videos, PDFs, documents, music, zips, apps and other files, with search, sorting and select all. Tap a photo or video to open the reels-style viewer: swipe up for the next. Everything except photos and videos needs *All files access* once. Deleted items go to the system trash.

---

## 9. Phone backup: every photo and video onto the laptop

The **Phone backup** tab copies everything off an Android phone over a USB cable in one go: Camera, Screenshots, WhatsApp (sent and received), Telegram, Instagram, Snapchat, Downloads, screen recordings, any other app folder and the memory card. You don't have to hunt through folders.

**Once, on the laptop (Ubuntu):** `sudo apt install adb`. On Windows, download *Android SDK Platform-Tools* from developer.android.com and unzip it to `C:\platform-tools`.

**Once, on the phone:**

1. **Settings → About phone** → tap **Build number** seven times.
2. **Settings → System → Developer options** → turn on **USB debugging**.
3. Connect the cable, unlock the phone and tap **Allow** (tick *Always allow from this computer*).

**Then:**

1. **Scan the phone.** You get a table of how many photos and videos are in each place, their size, and how many are already on the laptop.
2. Choose:
   - **Copy to laptop.** The phone isn't changed. Run it again later and only new photos are copied.
   - **Move to laptop (cut).** Each file is copied, then checked (same size and same MD5 checksum), and only then deleted from the phone. Anything that fails the check stays on the phone.
3. Watch the progress bar, speed and time left. **Stop** is safe: the next run carries on where it stopped.

Photos are saved in `~/Tonefer/Phone backup/<year>/<year>-<month>/` and appear in the Gallery straight away. **Change folder** puts them anywhere, such as an external drive (Tonefer checks there's enough space first). Two different photos with the same name are both kept (`name (2).jpg`). A list of every file, where it came from and where it went is kept in `Phone backup/.backup/manifest.csv`.

Hidden folders, such as WhatsApp's `.Statuses`, are skipped unless you tick *Include hidden folders*. App caches (`Android/data`) and the phone's own recycle bin are always skipped.

**Speed:** about 30–40 MB/s over USB, so roughly an hour for 100 GB. No cable? Android 11+ can use *Wireless debugging* (pair and connect in the same tab), but it's much slower.

---

## 10. Updating

**Laptop app.** Tonefer looks for a new version when it starts and every few hours (this needs internet). When it finds one, it downloads and installs it by itself as soon as nothing is being transferred, then restarts on the new version. No password is needed: updates go into your home folder (`~/.local/share/tonefer`), and the installed app hands over to the newest copy when it starts. **Tools → Check for updates** does the same on demand. To stop automatic installs, untick **Install updates automatically**. Your pairing, history and files are never touched.

**Android app.** A banner appears on the home screen: tap **UPDATE**. The first time, Android asks you to allow Tonefer to install apps; after that it is one tap plus Android's own confirmation. No uninstalling.

**Running from source.** `git pull`, then restart. The Update button does this for you.

---

## 11. Windows

Install **ToneferSetup.exe** (section 2). Then:

1. Join your phone's hotspot once. In **Settings → Network & internet → Wi‑Fi → Manage known networks → your hotspot**, turn on **Connect automatically when in range**.
2. In Tonefer, open the **Auto-join hotspot** window and pick the hotspot.

The installer handles the firewall rule and start-up.

---

## 12. Troubleshooting

| Symptom | Fix |
|---|---|
| Phone shows *"This site can't be reached"* | Make sure the laptop is on the phone's hotspot. Then run `sudo ufw allow 8765/tcp`. |
| QR code scans but the page is blank | Check that Tonefer is running: `systemctl --user status tonefer`, or start it with `./run.sh`. |
| Phone shows **Unpaired** or **disconnected** | It was removed on the laptop, or another phone had already used that code. Scan the code the laptop shows now. After updating to 1.17, every phone connects once more. |
| Slow transfers | Use USB tethering or a 5 GHz hotspot, and keep the devices close. |
| Anything else | Run `cd ~/tonefer && ./run.sh doctor`. It lists addresses, the network and any firewall issues. |

To see the background service's log: `journalctl --user -u tonefer -n 50`

---

## 13. Uninstall

- **Ubuntu app:** `sudo apt remove tonefer` (or remove it in App Center).
- **Windows app:** Settings → Apps → Installed apps → Tonefer → Uninstall.
- **Source setup:** `cd ~/tonefer && ./scripts/uninstall-ubuntu.sh`

Your files (`~/Tonefer`) and pairing (`~/.tonefer`) are kept. Delete those folders to remove everything.

---

## 14. Privacy and security

- **Local only:** no servers, accounts, analytics or cloud. Data moves directly between your two devices.
- **End-to-end encrypted:** every message and file is sealed with XSalsa20‑Poly1305 using a 256‑bit key that only that phone and the laptop have.
- **One chat per phone:** a new phone starts empty and never sees your history or other phones.
- **Laptop window is private:** it only opens on the laptop itself, so other devices can't reach it.
- **Revocable:** *Remove phone* cuts off one phone at once; *Disconnect all phones* cuts off all of them.
