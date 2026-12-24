# AGENTS.md: working on Tonefer

This file is for anyone changing this repository, people and AI coding agents alike. Read it before you touch anything. The user-facing docs are [README.md](README.md) and [GUIDE.md](GUIDE.md); the wire format is [docs/PROTOCOL.md](docs/PROTOCOL.md).

Tonefer moves notes, photos, files and folders between a phone and a laptop over the phone's hotspot, a USB cable or shared Wi-Fi. Everything is end-to-end encrypted with a key shared once by QR code. There is no server, no account and no cloud.

## Ground rules

- **Ownership.** Tonefer is proprietary software, developed and owned by **K S Pankaj** (see [LICENSE](LICENSE)). Keep the "Developed and owned by K S Pankaj" credit in the README, the apps and the website ("Built by K S Pankaj").
- **Commit identity.** Every commit is authored as `pankqx <pankqx@gmail.com>`. Don't add `Co-Authored-By`, "Generated with" or any other AI attribution lines to commits, PRs or files.
  ```bash
  git config user.name pankqx && git config user.email pankqx@gmail.com
  ```
- **Small commits, straight to `main`.** One logical change per commit, with a plain message that says what changed ("Website: …", "Guide: …", "CI: …").
- **Private by design.** No analytics, telemetry, trackers, accounts or third-party servers, in the apps or on the website. The only network call the laptop app makes to the internet is the update check (`update.py`).
- **Offline assets.** The app ships its own fonts and libraries (`web/static/`). Never load anything from a CDN.
- **Don't break the phone.** The Android app ([pankqx/tonefer-android](https://github.com/pankqx/tonefer-android)) speaks the protocol in `docs/PROTOCOL.md`. Any change to routes, keys, sealing, chunking or events must stay backwards compatible, or ship in both repos together with `PROTOCOL.md` updated in the same change.

## Repo map

| Path | What it is |
|---|---|
| `server.py` | The laptop app: aiohttp server, pairing, encryption, history, all routes (`/api/*` for phones, `/desk/*` for the laptop view) |
| `transfer.py` | Protocol v2: chunked uploads/downloads of any size, streaming ZIP64 for folders |
| `netinfo.py` | Picks addresses, reads the Wi-Fi name, detects the firewall; `./run.sh doctor` |
| `phones.py` | Every phone's own key, name and which messages it may see; codes for new phones and guests |
| `gallery.py` | The Gallery tab: looks through the home folder and all drives, sorts files into kinds, reads photo dates, thumbnails, trash, and the photo editor's save (`save_edit`) |
| `backup.py` | The Phone backup tab: finds every photo and video on an Android phone over `adb` (USB debugging) and copies or moves it into `~/Tonefer/Phone backup/<year>/<year>-<month>/`. State in `.backup/state.db` inside the library. Never deletes from the phone unless size and MD5 match |
| `update.py` | One-click updates from GitHub Releases |
| `web/desk/`, `web/phone/`, `web/static/` | Laptop and phone interfaces (plain HTML/JS, tweetnacl, IBM Plex Mono). `editor.js` is the Gallery photo editor, `backup.js` the Phone backup tab |
| `desktop/tonefer_app.py` | Ubuntu app window (GTK + WebKit) |
| `desktop/tonefer_win.py` | Windows app (tray icon + window) |
| `packaging/` | `.deb` builder and the Windows installer (Inno Setup) |
| `scripts/` | Ubuntu install/uninstall/launcher, the website build, the three.js bundle entry |
| `site/` | The website, published at https://pankqx.github.io/tonefer/ |
| `docs/` | Protocol, screenshots (used by the README and the website), README banner |
| `.github/workflows/release.yml` | Builds, installs, tests and publishes the Ubuntu and Windows apps |
| `.github/workflows/pages.yml` | Builds and deploys the website |

## Run it

```bash
./run.sh            # first run creates .venv and installs requirements.txt; opens the laptop view
./run.sh doctor     # addresses, network, firewall: start here when a phone can't connect
```

The laptop view is at http://127.0.0.1:8765/desk. Settings come from environment variables: `TONEFER_PORT` (8765), `TONEFER_FILES` (`~/Tonefer`), `TONEFER_HOME` (`~/.tonefer`, holds `phones.json` with one key per phone, history, thumbnails).

## How it works in one minute

1. The laptop makes a 32-byte key for each phone and shows it in a QR link's `#fragment` (`http://<ip>:8765/#k=<key>`). Browsers never send the fragment anywhere. The first phone to use a code owns it. **A phone must never receive anything from another chat** (`PhoneBook.may_see` in `phones.py` decides); a new phone starts empty.
2. Every body and WebSocket frame is NaCl `secretbox` (XSalsa20-Poly1305): `seal = nonce || box`. The token in `X-Tonefer-Token` only gates access; the key is the security.
3. Small items go as one sealed body (v1). Big files and folders go as sealed 4 MB chunks that carry their transfer id, index and a last-chunk flag, so they can't be swapped, replayed or cut short, and they resume after a dropout (v2).
4. The laptop view is served on `127.0.0.1` only, with a `Host` check against DNS rebinding.

## Releases and CI

- `VERSION` is the app version. The release workflow tags `v<VERSION>`, and the in-app updater compares against it. **Bump `VERSION` whenever a change should reach users**; pushing app changes without a bump rebuilds the same release, and nobody gets prompted to update.
- `release.yml` runs on pushes to `main` that touch app files. It builds the `.deb` and `ToneferSetup.exe`, installs both like a user would, checks the server answers, then publishes the release with stable file names (`releases/latest/download/tonefer.deb`, `ToneferSetup.exe`, `Tonefer-portable.zip`). Screenshots and logs from each run are force-pushed to the `ci-output` and `ci-output-windows` branches.
- Pushes that only touch `site/`, `docs/`, Markdown, `LICENSE`, `.gitignore` or the website scripts skip the release (see `paths-ignore`). A push that also touches app code still releases.
- If you rename a release asset, update the links in `README.md`, `GUIDE.md`, `site/index.html` and `site/js/main.js`.

## Website (`site/`)

Plain HTML, CSS and JavaScript with no framework and no build step beyond copying files. It's deployed by `.github/workflows/pages.yml` on every push to `main` that touches `site/`, `docs/screenshots/`, `VERSION` or the build script. Pages is set to deploy from GitHub Actions.

```bash
./scripts/build-site.sh && python3 -m http.server -d _site 8000   # then open http://localhost:8000
```

`build-site.sh` copies `site/` to `_site/`, copies `docs/screenshots/*.png` to `_site/screens/` (so the app screenshots live in one place) and stamps `VERSION` into every `data-version` element.

| File | Role |
|---|---|
| `index.html` | All copy and structure. Story chapters are absolutely positioned overlays with `data-range="start,end"` in scroll progress (0–1). |
| `css/site.css` | Design tokens at the top; responsive rules and `prefers-reduced-motion` at the bottom |
| `js/main.js` | Loader, OS detection for the download buttons, decrypting text, reveals, the pinned screenshot strip; loads the 3D story only if WebGL2 works, otherwise adds `.no-gl` (a still fallback) |
| `js/story.js` | The three.js scene. Only the phone, the laptop and the packets are 3D; the canvas is transparent and the background is flat CSS. All motion comes from keyframes in `buildKeys()` keyed by scroll progress `p`; transfers are scheduled in `SEND`. **If you move a beat, move the matching `data-range` / `data-chapter` in `index.html` too.** |
| `js/screens.js` | Draws the app's real dark-theme UI onto canvases used as the 3D screens' textures (QR code points at the website). Its colours come from the chosen theme in `themes.js`; keep those equal to the app's dark tokens. |
| `js/themes.js` | The three website themes: 3D colours, app-screen colours, the picker in the top bar |
| `vendor/three.module.js` | three.js r187, trimmed to the classes the site uses |
| `img/og.png` | 1200×630 social preview (LinkedIn, WhatsApp, X) |

Rebuild the trimmed three.js after using a new `THREE.*` class (add it to `scripts/three-entry.js` first):

```bash
npm i three@0.187.0 esbuild
npx esbuild scripts/three-entry.js --bundle --format=esm --minify --legal-comments=none --outfile=site/vendor/three.module.js
```

Then put back the one-line MIT notice at the top of `site/vendor/three.module.js`.

Performance and accessibility rules for the site:

- The story renders only while it's on screen, and steps its pixel ratio down by itself when frames are slow. Keep per-frame work light: canvas textures are redrawn only when their state signature changes.
- Keep it plain: no post-processing, glow, sky, floor or particles in the scene. The background is flat moss bands drawn by `.stage` in `site.css` (`--h0`…`--h5` place them; on phones they sit higher so text stays on the floor).
- `prefers-reduced-motion` turns off the idle spin, the packet halo around the hero phone, the loader animation and text scrambling; the story still follows the scroll.
- Without WebGL2 the page shows real screenshots and readable chapters.
- The site loads nothing from third parties. Keep it that way.

## Design language

Shared by the app and the website, so they feel like one product:

- **Type:** IBM Plex Mono only (400, 500, 600), tight letter-spacing on headings.
- **Colour themes.** Three themes, each with a light and a dark version: **Moss** (default), **Klein** and **Dusk**. All colours are tokens, never hard-coded in components; a theme only swaps tokens.
  - App (`web/static/tonefer.css`): Moss is `:root` (+ its `prefers-color-scheme: dark` block); Klein and Dusk are `:root[data-palette="klein|dusk"]` (+ dark blocks). The picker is `palettePicker()` in `common.js` (top bar on the laptop, **?** sheet on the phone); the choice is saved in `localStorage` (`tonefer.palette`) and applied by a tiny inline script in each page's `<head>` so nothing flashes.
  - Android (`ui/theme/Theme.kt`): six `Tone` sets, chosen by the `Palette` setting (Settings → Appearance → Colours). Keep their values equal to the CSS tokens.
  - Website (`site/css/site.css`): `:root` is Moss, `:root[data-theme="klein|dusk"]` the others, including the hero's flat bands (`--band-1…4`, `--horizon`, `--floor`). `site/js/themes.js` holds the 3D scene's colours and the app-screen colours per theme and builds the picker; saved as `tonefer.site.theme`.
  - Roles, not hues: `--accent` (yours / connected), `--warm` (incoming / needs attention), `--glow` (highlights; on the website also the main button). Check contrast (body text ≥ 4.5:1) when you change one.
  - Moss values: app light sage paper `#e9efe6` / pine `#2f6b4f`; app dark forest `#0f1914` / sage `#a7cfa9`; website `#0a1a12` with sage `#9fd9a3`, lantern `#ffbd59`, blossom `#ff9d84`. Klein: ultramarine `#1b27c4` / `#2230d1`, marigold `#ffc76a`, coral `#ff8466`. Dusk: plum `#160d20` / `#1d1326`, lilac `#c4b3ff`, apricot `#ffab80`, rose `#ff7a9a`.
  - The icon is a pine square `#1d3a2c` with moonlight arrows (`web/static/icon.svg`) in every theme; the Windows icon and tray icon are drawn in pine by `packaging/windows/make_icon.py` and `desktop/tonefer_win.py`.
- **Shape:** square corners, 1px hairlines, boxy panels, flat colour. No glassmorphism, glows, blurs or gradients.
- **Voice:** short, plain sentences. Say what it does, not how amazing it is. `GUIDE.md` is written for people who don't program: copy-paste commands, no jargon.

## Keep in sync

When behaviour changes, update every place that describes it in the same change:

- `README.md`: feature table, install table, layout, roadmap
- `GUIDE.md`: the step-by-step instructions (numbered sections; fix the contents list if you add one)
- `docs/PROTOCOL.md`: anything on the wire
- `site/index.html`: chapters, feature tiles, download cards
- `docs/screenshots/`: retake them when the app's look changes (the website and README both show them)
- `web/desk/index.html`: the in-app Instructions tab

## Before you push

- [ ] Author is `pankqx <pankqx@gmail.com>`, no AI or co-author trailers
- [ ] `./run.sh` starts and a phone still pairs and sends (or `./run.sh doctor` is clean)
- [ ] `VERSION` bumped if users should get this change
- [ ] Docs above updated
- [ ] Website changes previewed with `./scripts/build-site.sh` on a desktop and a phone-sized window

## Owner rules (same in every one of Pankaj's repos)

### Git identity: hard rule
- Author every commit as the owner only:
  ```bash
  git config user.name "pankqx"
  git config user.email "pankqx@gmail.com"
  ```
- Never commit with `17rhytms@gmail.com` or any other email.
- No `Co-Authored-By` lines, no "Generated with ..." lines, no AI or tool names and no session links in commit messages, PR titles or PR descriptions.
- Small commits with plain messages that say what changed. Never push a broken build to `main`.

### Safety
- Never commit secrets: `.env` files, API keys, tokens, service-role keys, passwords. Keep `.env.example` (if any) up to date with the names only.
- Do not commit `node_modules/`, build output, caches or editor junk.
- Do not add a dependency without saying what it does and why it is needed.

### Working with Pankaj
- Pankaj rebuilds and extends these projects himself with his private build guides. When he asks how something works or asks for help with a step, explain it in plain English and give a hint first. Write the full solution only when he asks for it.
- Prefer readable code over clever code. Add a short comment where the reason is not obvious.
- Update the README when setup or behaviour changes.
