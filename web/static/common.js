// Shared helpers for the laptop and phone views.
(function () {
  const ICONS = {
    copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2.5"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>',
    down: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11m0 0 4.5-4.5M12 15l-4.5-4.5M5 19.5h14"/></svg>',
    trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 7h15M10 11v6m4-6v6M6.5 7l1 12a2 2 0 0 0 2 2h5a2 2 0 0 0 2-2l1-12M9.5 7V4.5h5V7"/></svg>',
    arrow: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14m0 0-5.5-5.5M19 12l-5.5 5.5"/></svg>',
    send: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5m0 0-6 6m6-6 6 6"/></svg>',
    plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
    x: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m6 6 12 12M18 6 6 18"/></svg>',
    folder: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2.5h7a2 2 0 0 1 2 2v7.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/></svg>',
    file: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M6.5 3.5h7l4 4v13h-11z"/><path d="M13.5 3.5v4h4"/></svg>',
    zip: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M5.5 3.5h13v17h-13z"/><path d="M12 3.5v2m0 2v2m0 2v2" stroke-linecap="square"/><path d="M10.5 14.5h3v3h-3z"/></svg>',
    unzip: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 8.5h17v11h-17zM5 8.5l2-4h10l2 4M12 11.5v5m0 0-2.5-2.5M12 16.5l2.5-2.5"/></svg>',
    lock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><rect x="5" y="11" width="14" height="9"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>',
    user: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><circle cx="12" cy="8.5" r="3.5"/><path d="M5 20c.8-3.6 3.6-5.5 7-5.5s6.2 1.9 7 5.5"/></svg>',
    users: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><circle cx="9" cy="9" r="3"/><path d="M3.5 19c.6-3 2.8-4.6 5.5-4.6s4.9 1.6 5.5 4.6"/><circle cx="16.5" cy="8" r="2.5"/><path d="M15.5 13.3c2.6-.3 4.6 1.2 5.2 4.2"/></svg>',
    laptop: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M5 6h14v9H5zM2.5 18.5h19l-1.5-3.5h-16z"/></svg>',
    phone: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><rect x="7" y="3" width="10" height="18"/><path d="M11 17.5h2"/></svg>',
    qr: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><path d="M14 14h2v2h-2zM18 18h2v2h-2zM14 18h2M18 14h2"/></svg>',
  };

  // Phone ⇄ laptop icon. "apart" = dashed link (not connected), "pulse" = blinking link.
  function mark(cls = "", size = 30) {
    return `<svg class="mark ${cls}" width="${size * 2}" height="${size}" viewBox="0 0 64 32" aria-hidden="true">
      <rect class="dev" x="2" y="5" width="13" height="23" rx="2"/><path class="line" d="M6.5 24h4"/>
      <rect class="dev" x="37" y="4" width="22" height="16"/><path class="line" d="M33 25h30l-3-5H36z" fill="var(--paper)"/>
      <path class="line link" d="M19 11h13m-3-3 3 3-3 3M32 19H19m3-3-3 3 3 3"/></svg>`;
  }
  const brand = () => `<span class="brand"><span class="logo"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="square"><path d="M2 5h11m-3-3 3 3-3 3M14 11H3m3-3-3 3 3 3"/></svg></span>tonefer</span>`;

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  function linkify(text) {
    return esc(text).replace(/\bhttps?:\/\/[^\s<]+[^\s<.,;:!?)\]'"]/g,
      (u) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`);
  }

  function size(n) {
    if (n < 1024) return n + " B";
    const u = ["KB", "MB", "GB"]; let i = -1;
    do { n /= 1024; i++; } while (n >= 1024 && i < u.length - 1);
    return n.toFixed(n < 10 ? 1 : 0) + " " + u[i];
  }

  const time = (ts) => new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

  function dayLabel(ts) {
    const d = new Date(ts), today = new Date();
    const y = new Date(); y.setDate(today.getDate() - 1);
    if (d.toDateString() === today.toDateString()) return "Today";
    if (d.toDateString() === y.toDateString()) return "Yesterday";
    return d.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" });
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (_) { /* fall through */ }
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.cssText = "position:fixed;top:0;left:0;opacity:0";
    document.body.appendChild(ta);
    ta.select(); ta.setSelectionRange(0, text.length);
    let ok = false;
    try { ok = document.execCommand("copy"); } catch (_) {}
    ta.remove();
    return ok;
  }

  let toastTimer;
  function toast(msg) {
    let el = document.querySelector(".toast");
    if (!el) { el = document.createElement("div"); el.className = "toast"; document.body.appendChild(el); }
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 1800);
  }

  /**
   * Render a list of history items, newest at the bottom.
   * opts.self      - origin string for "my" side ("phone" | "laptop")
   * opts.peerLabel - label for the other side
   * opts.image(item, imgEl) - fill an <img> with the picture
   * opts.download(item)     - save a file
   * opts.remove(item)       - optional delete action
   * opts.open(item, imgEl)  - open image viewer
   */
  function renderTimeline(root, items, opts) {
    // Keyed and incremental: existing cards are kept (no flicker, images aren't reloaded),
    // new ones slide in, removed ones fold away.
    if (!items.length) {
      root._cards = new Map();
      root.innerHTML = `<div class="empty"><h3 class="big">${opts.emptyTitle}</h3><div class="dash"></div><p>${opts.emptyText}</p></div>`;
      return;
    }
    const cards = root._cards || new Map();
    const first = !root._cards;
    root._cards = cards;
    root.querySelectorAll(":scope > .empty").forEach((e) => e.remove());
    const keep = new Set(items.map((i) => i.id));
    for (const [id, el] of cards) {
      if (!keep.has(id)) {
        cards.delete(id);
        if (reduceMotion) el.remove();
        else { el.classList.add("leaving"); setTimeout(() => el.remove(), 220); }
      }
    }
    const want = [];
    let lastDay = "";
    for (const item of items) {
      const day = dayLabel(item.ts);
      if (day !== lastDay) { want.push({ day }); lastDay = day; }
      const sig = cardSig(item, opts);
      let el = cards.get(item.id);
      if (!el || el._sig !== sig) {
        const fresh = card(item, opts);
        fresh._sig = sig;
        if (el) { fresh.style.animation = "none"; el.replaceWith(fresh); }
        else if (!first) fresh.classList.add("enter");
        el = fresh;
        cards.set(item.id, el);
      }
      want.push({ el });
    }
    // Put everything in order, reusing day separators.
    const days = new Map([...root.querySelectorAll(":scope > .day")].map((d) => [d.textContent, d]));
    let cursor = null;
    const used = new Set();
    for (const w of want) {
      let node = w.el;
      if (w.day) {
        node = days.get(w.day);
        if (!node) { node = document.createElement("div"); node.className = "day"; node.textContent = w.day; }
        used.add(node);
      }
      const next = cursor ? cursor.nextSibling : root.firstChild;
      if (node !== next) root.insertBefore(node, next);
      cursor = node;
    }
    for (const d of days.values()) if (!used.has(d)) d.remove();
  }

  /** What a card shows besides the item itself; a change redraws that card. */
  function cardSig(item, opts) {
    return [opts.who ? opts.who(item) : "", opts.privateLabel ? opts.privateLabel(item) : "",
      opts.isMine ? opts.isMine(item) : "", opts.canDelete ? opts.canDelete(item) : ""].join("|");
  }

  function card(item, opts) {
    const mine = opts.isMine ? opts.isMine(item) : item.origin === opts.self;
    const el = document.createElement("div");
    el.className = "card" + (mine ? " mine" : "");
    el.dataset.id = item.id;
    const who = (opts.who && opts.who(item)) || (mine ? "you" : opts.peerLabel);
    const isImage = item.kind === "file" && /^image\//.test(item.mime || "") && !/svg/.test(item.mime);

    let body = "";
    if (item.kind === "text") {
      body = `<div class="text">${linkify(item.text)}</div>`;
    } else if (isImage) {
      el.classList.add("media");
      body = `<img class="thumb" alt="${esc(item.name)}" loading="lazy">`;
    } else {
      const ext = (item.name.split(".").pop() || "file").slice(0, 4);
      const count = item.files ? ` · ${item.files} file${item.files === 1 ? "" : "s"}` : "";
      body = `<div class="file-row"><div class="badge">${esc(ext)}</div><div style="min-width:0"><div class="name">${esc(item.name)}</div><div class="size">${size(item.size)}${count}</div></div></div>`;
    }

    const actions = [];
    if (item.kind === "text") actions.push(`<button class="icon-btn" data-act="copy" title="Copy">${ICONS.copy}</button>`);
    else actions.push(`<button class="icon-btn" data-act="save" title="Save">${ICONS.down}</button>`);
    if (opts.extract && /\.zip$/i.test(item.name || "")) actions.push(`<button class="icon-btn" data-act="extract" title="Unzip into a folder">${ICONS.unzip}</button>`);
    if (opts.remove && (!opts.canDelete || opts.canDelete(item))) actions.push(`<button class="icon-btn" data-act="remove" title="Delete">${ICONS.trash}</button>`);

    const extra = isImage ? ` · ${size(item.size)}` : "";
    const priv = opts.privateLabel ? opts.privateLabel(item) : "";
    if (priv) el.classList.add("private");
    el.innerHTML = (priv ? `<div class="to">${ICONS.lock}<span>${esc(priv)}</span></div>` : "") + body +
      `<div class="meta"><span class="when"><em>${esc(who)}</em> · ${time(item.ts)}${extra}</span>${actions.join("")}</div>`;

    const img = el.querySelector("img.thumb");
    if (img) {
      opts.image(item, img);
      img.addEventListener("click", () => opts.open(item, img));
    }
    el.addEventListener("click", async (e) => {
      const b = e.target.closest("[data-act]");
      if (!b) return;
      const act = b.dataset.act;
      if (act === "copy") {
        const ok = await copyText(item.text);
        if (ok) { b.innerHTML = ICONS.check; setTimeout(() => (b.innerHTML = ICONS.copy), 1200); }
        toast(ok ? "Copied" : "Copy failed: long-press the text instead");
      } else if (act === "save") opts.download(item);
      else if (act === "extract") opts.extract(item);
      else if (act === "remove") opts.remove(item);
    });
    return el;
  }

  // Loading screen: warp-speed streaks, packets racing phone → laptop, a racing percentage.
  // Always shown for at least 5 seconds, then a fast "hyperjump" exit.
  const LOADER_MIN = 5000;
  const loaderStart = performance.now();
  const steps = (document.body.dataset.steps || "Loading interface|Checking network|Unlocking encryption keys|Connecting|Ready").split("|");
  const reduceMotion = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  let stepTimer = null, loaderClosing = false, boost = 0, loaderFinished = false;

  (function cycle(i = 0) {
    const m = document.getElementById("loaderMsg");
    if (!m || loaderFinished) return;
    m.textContent = steps[Math.min(i, steps.length - 1)];
    if (i < steps.length - 1) stepTimer = setTimeout(() => cycle(i + 1), LOADER_MIN / steps.length);
  })();

  // Percentage + bar: fast start, eases toward 100 over LOADER_MIN; waits at 99 until ready.
  (function meter() {
    const pct = document.getElementById("loaderPct"), bar = document.getElementById("loaderBar");
    if (!pct || !bar) return;
    const tick = (now) => {
      if (loaderFinished) return;
      const t = Math.min(1, (now - loaderStart) / LOADER_MIN);
      const eased = 1 - Math.pow(1 - t, 2.2);
      const v = loaderClosing && t >= 1 ? 100 : Math.min(99, Math.floor(eased * 100));
      pct.textContent = v + "%";
      bar.style.width = v + "%";
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  })();

  // Warp streaks: thin lines rushing right-to-left, accelerating, with a few coloured ones.
  (function warp() {
    const c = document.getElementById("warp");
    if (!c || reduceMotion) return;
    const ctx = c.getContext("2d");
    const css = getComputedStyle(document.documentElement);
    const v = (n) => css.getPropertyValue(n).trim();
    const palette = [v("--accent"), v("--warm"), v("--glow")];
    const base = v("--muted");
    let w = 0, h = 0;
    const fit = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = c.clientWidth; h = c.clientHeight;
      c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    fit();
    window.addEventListener("resize", fit);
    const N = Math.round(Math.min(110, Math.max(45, (w * h) / 14000)));
    const make = (anywhere) => ({
      x: anywhere ? Math.random() * w : w + Math.random() * w * 0.4,
      y: Math.random() * h,
      len: 24 + Math.random() * 150,
      vel: 0.5 + Math.random() * 1.5,
      thick: Math.random() < 0.88 ? 1 : 2,
      color: Math.random() < 0.14 ? palette[(Math.random() * palette.length) | 0] : base,
      alpha: 0.12 + Math.random() * 0.38,
    });
    const lines = Array.from({ length: N }, () => make(true));
    let speed = 0, last = performance.now();
    const frame = (now) => {
      if (loaderFinished) { window.removeEventListener("resize", fit); return; }
      const dt = Math.min(48, now - last) / 16.7;
      last = now;
      const t = (now - loaderStart) / 1000;
      const target = (t < 0.7 ? (t / 0.7) * 16 : 16 + Math.sin(t * 3) * 2) + boost;
      speed += (target - speed) * 0.08;
      ctx.clearRect(0, 0, w, h);
      for (const l of lines) {
        l.x -= l.vel * speed * dt;
        const stretch = l.len * (0.4 + speed / 18);
        if (l.x + stretch < 0) Object.assign(l, make(false));
        const g = ctx.createLinearGradient(l.x, 0, l.x + stretch, 0);
        g.addColorStop(0, l.color);
        g.addColorStop(1, "transparent");
        ctx.globalAlpha = Math.min(1, l.alpha * (0.6 + speed / 24));
        ctx.fillStyle = g;
        ctx.fillRect(l.x, l.y, stretch, l.thick);
      }
      ctx.globalAlpha = 1;
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  })();

  function hideLoader() {
    const el = document.getElementById("loader");
    if (!el || loaderClosing) return;
    loaderClosing = true;
    const wait = Math.max(0, LOADER_MIN - (performance.now() - loaderStart));
    // Hyperjump: streaks surge for the last half second, then the screen wipes away.
    setTimeout(() => { boost = 60; el.classList.add("jump"); }, Math.max(0, wait - 450));
    setTimeout(() => {
      el.classList.add("done");
      clearTimeout(stepTimer);
      setTimeout(() => { loaderFinished = true; }, 600);
    }, wait);
  }
  function loaderText(text) {
    const m = document.getElementById("loaderMsg");
    if (m) { clearTimeout(stepTimer); m.textContent = text; }
  }

  // Icons referenced from markup: <span data-icon="folder"></span>
  const fillIcons = () => document.querySelectorAll("[data-icon]").forEach((el) => { el.innerHTML = ICONS[el.dataset.icon] || ""; });
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", fillIcons); else fillIcons();

  // ---- colour themes: Moss (default), Klein, Dusk ----
  // Saved in this browser only. An inline script in each page's <head> applies the saved one before anything paints.
  const PALETTES = [
    { id: "moss", label: "Moss", a: "#1d3a2c", b: "#a7cfa9", c: "#f2bb68" },
    { id: "klein", label: "Klein", a: "#1b27c4", b: "#ffc76a", c: "#f6f7ff" },
    { id: "dusk", label: "Dusk", a: "#2b1b33", b: "#c4b3ff", c: "#ffab80" },
  ];
  const palette = () => {
    const id = document.documentElement.dataset.palette;
    return PALETTES.some((p) => p.id === id) ? id : "moss";
  };
  function syncPalettes() {
    document.querySelectorAll(".palettes button").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.palette === palette())));
    const bg = getComputedStyle(document.documentElement).getPropertyValue("--bg").trim();
    if (bg) document.querySelectorAll('meta[name="theme-color"]').forEach((m) => { m.content = bg; });
  }
  function setPalette(id) {
    document.documentElement.dataset.palette = id;
    try { localStorage.setItem("tonefer.palette", id); } catch (_) {}
    syncPalettes();
  }
  function palettePicker(host) {
    host.setAttribute("role", "radiogroup");
    host.setAttribute("aria-label", "Colours");
    host.innerHTML = PALETTES.map((p) =>
      `<button type="button" role="radio" data-palette="${p.id}" title="${p.label}" aria-label="${p.label} colours" style="--sw-a:${p.a};--sw-b:${p.b};--sw-c:${p.c}"></button>`).join("");
    host.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-palette]");
      if (b) setPalette(b.dataset.palette);
    });
  }
  const fillPalettes = () => { document.querySelectorAll(".palettes").forEach(palettePicker); syncPalettes(); };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", fillPalettes); else fillPalettes();

  /**
   * Chat-style scrolling, like a messenger: opens at the newest message and stays pinned to the
   * bottom while photos load and new messages arrive, unless you scrolled up to read. Then a
   * round "↓" button shows how many new messages are waiting.
   */
  function stickyScroll(sc, content) {
    let pinned = true, unread = 0, ticking = false, lastTop = 0;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "jumpdown";
    btn.hidden = true;
    btn.setAttribute("aria-label", "Jump to the newest message");
    btn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="square"><path d="M12 5v13M6 12l6 6 6-6"/></svg><b></b>';
    // A zero-height sticky holder at the end of the scroller keeps the button at its bottom edge.
    const holder = document.createElement("div");
    holder.className = "jumpdown-holder";
    holder.appendChild(btn);
    sc.appendChild(holder);
    const atBottom = () => sc.scrollHeight - sc.scrollTop - sc.clientHeight < 80;
    const show = () => {
      btn.hidden = pinned;
      btn.querySelector("b").textContent = unread ? String(unread > 99 ? "99+" : unread) : "";
      btn.classList.toggle("count", unread > 0);
    };
    const bottom = (smooth) => {
      sc.scrollTo({ top: sc.scrollHeight, behavior: smooth && !reduceMotion ? "smooth" : "auto" });
      lastTop = sc.scrollTop;
      pinned = true; unread = 0; show();
    };
    sc.addEventListener("scroll", () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => {
        ticking = false;
        // Only scrolling *up* lets go of the bottom. Content growing underneath (a photo
        // finishing loading) also moves the bottom away, but that must not unpin.
        if (atBottom()) { pinned = true; unread = 0; }
        else if (sc.scrollTop < lastTop - 4) pinned = false;
        else if (pinned) sc.scrollTop = sc.scrollHeight;
        lastTop = sc.scrollTop;
        show();
      });
    }, { passive: true });
    // Photos and videos finish loading after the first draw and make the chat taller:
    // keep the newest message in view while pinned.
    if (window.ResizeObserver) new ResizeObserver(() => { if (pinned) { sc.scrollTop = sc.scrollHeight; lastTop = sc.scrollTop; } }).observe(content);
    btn.onclick = () => bottom(true);
    return {
      /** After a redraw: follow if pinned or if forced (you sent it, first open). */
      update(force, added) {
        if (force || pinned) bottom(false);
        else if (added) { unread += added; show(); }
      },
      bottom,
      get pinned() { return pinned; },
    };
  }

  /** Two-letter initials and a stable colour role for a name, for the people strip. */
  function avatar(name, id) {
    const parts = String(name || "?").trim().split(/\s+/);
    const ini = ((parts[0] || "?")[0] + (parts.length > 1 ? parts[parts.length - 1][0] : (parts[0][1] || ""))).toUpperCase();
    let h = 0; for (const c of String(id || name)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    return { ini, tone: ["accent", "warm", "glow"][h % 3] };
  }

  window.T = { hideLoader, loaderText, mark, brand, ICONS, esc, size, time, copyText, toast, renderTimeline, setPalette, avatar, stickyScroll };
})();
