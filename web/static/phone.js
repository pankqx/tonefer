// Phone view. Every payload is sealed with the pairing key (XSalsa20-Poly1305).
(function () {
  const { ICONS, toast, renderTimeline, mark, brand, esc, avatar } = window.T;
  const $ = (id) => document.getElementById(id);
  const STORE = "tonefer.key";

  // ---------------- crypto ----------------
  const enc = new TextEncoder(), dec = new TextDecoder();

  function b64urlToBytes(s) {
    s = s.replace(/-/g, "+").replace(/_/g, "/");
    while (s.length % 4) s += "=";
    return b64ToBytes(s);
  }
  function b64ToBytes(s) {
    const bin = atob(s), out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function bytesToB64(u8) {
    let s = "";
    for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    return btoa(s);
  }
  const hex = (u8) => Array.from(u8, (b) => b.toString(16).padStart(2, "0")).join("");
  function concat(a, b) { const o = new Uint8Array(a.length + b.length); o.set(a); o.set(b, a.length); return o; }

  let key = null, token = "";

  const tokenOf = (k) => hex(nacl.hash(concat(k, enc.encode("tonefer-auth")))).slice(0, 64);
  function setKey(k) {
    key = k;
    token = tokenOf(k);
  }
  function seal(bytes) {
    const nonce = nacl.randomBytes(24);
    return concat(nonce, nacl.secretbox(bytes, nonce, key));
  }
  function open(bytes) {
    const out = nacl.secretbox.open(bytes.subarray(24), bytes.subarray(0, 24), key);
    if (!out) throw new Error("decrypt failed");
    return out;
  }
  const sealJson = (o) => bytesToB64(seal(enc.encode(JSON.stringify(o))));
  const openJson = (s) => JSON.parse(dec.decode(open(b64ToBytes(s))));

  // ---------------- who am I ----------------
  // A random id for this browser and a name people see. Kept in this browser only.
  const store = {
    get(k, d = "") { try { return localStorage.getItem(k) ?? d; } catch (_) { return d; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (_) {} },
  };
  const DEVICE = store.get("tonefer.device") || (() => { const d = hex(nacl.randomBytes(8)); store.set("tonefer.device", d); return d; })();
  const guessName = () => /iPhone/.test(navigator.userAgent) ? "iPhone" : /iPad/.test(navigator.userAgent) ? "iPad"
    : /Android/.test(navigator.userAgent) ? "Android phone" : "Phone";
  let myName = store.get("tonefer.name");
  const displayName = () => myName || guessName();

  // What the other side supports (from hello), who is connected, and who we're sending to.
  let features = [], peers = [], target = null;
  let person = null;   // Received sheet: show only one sender
  // device id -> last known name, kept in this browser so old messages keep their sender's name
  const names = new Map(Object.entries(JSON.parse(store.get("tonefer.names", "{}") || "{}")));
  const keepNames = () => store.set("tonefer.names", JSON.stringify(Object.fromEntries([...names].slice(-200))));
  const has = (f) => features.includes(f);
  const nameOf = (id) => (id === DEVICE ? "you" : names.get(id) || "someone");

  // "Delete for me": hidden on this phone only.
  const HIDDEN = "tonefer.hidden";
  let hidden = new Set(JSON.parse(store.get(HIDDEN, "[]") || "[]"));
  const hide = (id) => { hidden.add(id); store.set(HIDDEN, JSON.stringify([...hidden].slice(-2000))); };

  // ---------------- pairing ----------------
  // Who is on the other end: a laptop, or another phone running Tonefer (phone to phone).
  let peer = "laptop";
  const Peer = () => peer[0].toUpperCase() + peer.slice(1);

  function loadKey() {
    const m = location.hash.match(/k=([A-Za-z0-9_-]{40,})/);
    // A fresh code says who made it; a code without p= comes from a laptop.
    const pm = m ? (location.hash.match(/[#&]p=(phone|laptop)/) || [0, "laptop"]) : null;
    try {
      if (pm) localStorage.setItem("tonefer.peer", pm[1]);
      peer = localStorage.getItem("tonefer.peer") || peer;
    } catch (_) { if (pm) peer = pm[1]; }
    applyPeer();
    if (m) {
      // Scanning a new code while an old one still works: the old key proves this is the same
      // phone, so the laptop lets the chat carry on. Used once, then forgotten.
      try {
        const old = localStorage.getItem(STORE);
        if (old && old !== m[1]) localStorage.setItem("tonefer.prev", old);
        localStorage.setItem(STORE, m[1]);
      } catch (_) {}
      history.replaceState(null, "", location.pathname); // drop key from the address bar
      return b64urlToBytes(m[1]);
    }
    try {
      const s = localStorage.getItem(STORE);
      if (s) return b64urlToBytes(s);
    } catch (_) {}
    return null;
  }

  /** Words on the page that name the other device. */
  function applyPeer() {
    const t = $("text");
    if (t) t.placeholder = `Note to ${peer}…`;
    const off = $("offline");
    if (off) off.innerHTML = peer === "phone"
      ? "<b>Can't reach the other phone.</b>Is its Tonefer code still on, and is this phone on its hotspot (Wi‑Fi, not only mobile data)? <u>Tap to try again</u>"
      : "<b>Can't reach your laptop.</b>Is tonefer running there, and is the laptop still on this phone's hotspot? <u>Tap to try again</u>";
    try { // opts may not exist yet on first run
      opts.peerLabel = peer;
      if (peer === "phone") opts.emptyText = "Send a note, photos or files. They land on the other phone right away.";
    } catch (_) {}
  }

  function showWelcome(title, text) {
    $("app").hidden = true;
    $("welcome").hidden = false;
    T.hideLoader();
    $("wMark").innerHTML = mark(title ? "apart" : "pulse", 32);
    if (title) $("wTitle").innerHTML = title;
    if (text) $("wText").textContent = text;
  }

  function unpair(reason) {
    try { localStorage.removeItem(STORE); } catch (_) {}
    key = null;
    showWelcome("Unpaired.", reason || `Scan the new code on the ${peer} to pair again.`);
  }

  // ---------------- state + rendering ----------------
  let items = [];
  const urls = new Map(); // item id -> object URL (decrypted)

  // ---------------- big transfers (protocol v2) ----------------
  // Every chunk is sealed on its own with a header naming its transfer and position:
  //   tid (16 ASCII) | index (uint32 BE) | flags (1 = last)
  const HDR = 21;
  function chunkHeader(tid, index, last) {
    const h = new Uint8Array(HDR);
    h.set(enc.encode(tid).subarray(0, 16));
    new DataView(h.buffer).setUint32(16, index);
    h[20] = last ? 1 : 0;
    return h;
  }

  /** POST with the token; resolves to parsed JSON, rejects with {status, body}. */
  function post(url, body, onProgress, method = "POST") {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open(method, url);
      xhr.setRequestHeader("X-Tonefer-Token", token);
      if (onProgress) xhr.upload.onprogress = (ev) => onProgress(ev.loaded);
      xhr.onload = () => {
        let data = null;
        try { data = JSON.parse(xhr.responseText); } catch (_) {}
        if (xhr.status < 300) resolve(data || {});
        else reject({ status: xhr.status, body: data, text: xhr.responseText });
      };
      xhr.onerror = () => reject({ status: 0, text: "network error" });
      // A hotspot can drop packets without closing the connection: give up on a silent request
      // and let the caller send it again, instead of waiting forever.
      xhr.timeout = 120000;
      xhr.ontimeout = () => reject({ status: 0, text: "timed out" });
      xhr.send(body ?? null);
    });
  }
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const mbps = (bytes, ms) => (ms > 300 ? (bytes / (ms / 1000) / 1e6).toFixed(1) + " MB/s" : "");

  /** A progress row with a cancel button. */
  function progressRow(label) {
    const row = document.createElement("div");
    row.className = "up";
    row.innerHTML = `<span class="label-text"></span><span class="rate"></span><button class="up-x" aria-label="Cancel">${ICONS.x}</button><div class="progress"><i></i></div>`;
    $("uploads").appendChild(row);
    const r = {
      el: row, cancelled: false, onCancel: null,
      label(t) { row.querySelector(".label-text").textContent = t; },
      set(frac, rate) {
        row.querySelector("i").style.width = Math.min(100, 100 * frac) + "%";
        if (rate !== undefined) row.querySelector(".rate").textContent = rate;
      },
      done() { row.remove(); },
    };
    row.querySelector(".up-x").onclick = () => { r.cancelled = true; r.onCancel && r.onCancel(); };
    r.label(label);
    return r;
  }

  /** Downloads and decrypts a file of any size, frame by frame. If the link drops, it picks up
   *  again from the last whole frame instead of starting over. */
  async function download(item, onProgress) {
    const parts = [];
    let index = 0, got = 0, last = false, tries = 0, total = item.size || 0;
    while (!last) {
      try {
        const r = await fetch(`/api/file/${item.id}?v=2&from=${index}`, { headers: { "X-Tonefer-Token": token } });
        if (!r.ok) { const e = new Error((await r.text()) || "HTTP " + r.status); e.fatal = r.status < 500; throw e; }
        if (r.headers.get("X-Tonefer-Format") !== "2") return [open(new Uint8Array(await r.arrayBuffer()))];
        total = Number(r.headers.get("X-Tonefer-Size")) || total;
        const reader = r.body.getReader();
        let acc = new Uint8Array(2 * 1024 * 1024), len = 0;
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          if (len + value.length > acc.length) {
            const bigger = new Uint8Array(Math.max(acc.length * 2, len + value.length));
            bigger.set(acc.subarray(0, len)); acc = bigger;
          }
          acc.set(value, len); len += value.length;
          let off = 0;
          while (len - off >= 4) {
            const n = new DataView(acc.buffer, acc.byteOffset + off, 4).getUint32(0);
            if (len - off < 4 + n) break;
            const plain = open(acc.slice(off + 4, off + 4 + n));
            off += 4 + n;
            const dv = new DataView(plain.buffer, plain.byteOffset);
            if (dec.decode(plain.subarray(0, 16)) !== item.id || dv.getUint32(16) !== index) { const e = new Error("damaged transfer"); e.fatal = true; throw e; }
            last = (plain[20] & 1) === 1;
            parts.push(plain.subarray(HDR));
            got += plain.length - HDR; index++; tries = 0;
            if (onProgress) onProgress(got, total);
          }
          if (off) { acc.copyWithin(0, off, len); len -= off; }
        }
        if (!last) throw new Error("connection dropped");
      } catch (e) {
        if (e.fatal || ++tries > 6) throw e;
        await sleep(Math.min(800 * 2 ** (tries - 1), 8000)); // then resume from frame `index`
      }
    }
    return parts;
  }

  async function fetchFile(item, onProgress) {
    if (urls.has(item.id)) return urls.get(item.id);
    const p = (async () => {
      const parts = await download(item, onProgress);
      return URL.createObjectURL(new Blob(parts, { type: item.mime || "application/octet-stream" }));
    })();
    urls.set(item.id, p);
    p.catch(() => urls.delete(item.id));
    return p;
  }

  const opts = {
    self: "phone",
    peerLabel: "laptop",
    isMine: (item) => (item.from ? item.from === DEVICE : item.origin === "phone"),
    who: (item) => (opts.isMine(item) ? "you" : item.by || (item.origin === "phone" ? "phone" : peer)),
    privateLabel: (item) => {
      if (!item.to) return "";
      if (item.to === DEVICE) return "Only you";
      return "To " + nameOf(item.to);
    },
    remove: (item) => askDelete(item),
    emptyTitle: "Connected",
    emptyText: "Send a note or a photo. It lands on your laptop right away.",
    image: async (item, img) => {
      img.classList.add("loading");
      try { img.src = await fetchFile(item); } catch (_) { img.alt = "Couldn't load"; }
      img.onload = img.onerror = () => img.classList.remove("loading");
    },
    open: async (item) => {
      viewing = item;
      $("viewerImg").src = await fetchFile(item);
      $("viewer").classList.add("open");
    },
    download: async (item) => {
      const big = item.size > 4 * 1024 * 1024 && !urls.has(item.id);
      const row = big ? progressRow(`Receiving ${item.name}`) : null;
      if (!big) toast("Unlocking…");
      const t0 = performance.now();
      try {
        const url = await fetchFile(item, row && ((got, total) => row.set(got / (total || 1), mbps(got, performance.now() - t0))));
        if (row) row.done();
        const a = document.createElement("a");
        a.href = url; a.download = item.name;
        document.body.appendChild(a); a.click(); a.remove();
        toast("Saved to Downloads");
      } catch (e) { if (row) row.done(); toast("Could not save: " + e.message); }
    },
  };

  const sticky = T.stickyScroll($("scroll"), $("timeline"));
  let drawn = 0;
  function draw(force) {
    let learned = false;
    for (const i of items) if (i.from && i.by && names.get(i.from) !== i.by) { names.set(i.from, i.by); learned = true; }
    if (learned) keepNames();
    drawBox();
    const shown = items.filter((i) => !hidden.has(i.id) && (!person || i.from === person || i.to === person));
    renderTimeline($("timeline"), shown, opts);
    sticky.update(force || !drawn, Math.max(0, shown.length - drawn));
    drawn = shown.length;
  }

  let offlineTimer;
  function status(text, on) {
    const s = $("status");
    s.textContent = text;
    s.classList.toggle("on", !!on);
    clearTimeout(offlineTimer);
    if (on) $("offline").hidden = true;
    else offlineTimer = setTimeout(() => { $("offline").hidden = false; T.hideLoader(); }, 4000);
    if (!on && text === `${peer} offline`) T.loaderText(`Looking for the ${peer}`);
  }

  // ---------------- live connection ----------------
  let ws, retry = 0, timer;
  function connect() {
    if (!key) return;
    clearTimeout(timer);
    status("connecting");
    const prev = store.get("tonefer.prev");
    ws = new WebSocket(`ws://${location.host}/ws?t=${token}&d=${DEVICE}` + (prev ? `&prev=${tokenOf(b64urlToBytes(prev))}` : ""));
    ws.onopen = () => sendMe();
    ws.onmessage = (e) => {
      let m;
      try { m = openJson(e.data); } catch (_) { return; }
      if (m.type === "hello") {
        T.hideLoader();
        retry = 0;
        try { localStorage.removeItem("tonefer.prev"); } catch (_) {}
        items = m.items;
        features = m.features || [];
        if (m.peers) setPeers(m.peers);
        if (has("names") && !myName) setTimeout(askName, 5600); // after the loader
        if (m.peer && m.peer !== peer) {
          peer = m.peer;
          try { localStorage.setItem("tonefer.peer", peer); } catch (_) {}
          applyPeer();
        }
        status((m.host || peer) + (m.guest ? " · guest" : ""), true);
        if (m.host) names.set("host", m.host);
        if (m.guest) opts.emptyText = "You're a guest on this laptop. Send a note, photos or files; only you and the laptop's owner see them.";
        else if (peer === "laptop") opts.emptyText = "This chat is private: only you and this laptop see it. Send a note, photos or files.";
        draw(true);
      } else if (m.type === "item") {
        if (items.some((i) => i.id === m.item.id)) return;
        if (m.item.from === "host" && m.item.by) names.set("host", m.item.by);
        items.push(m.item);
        const mine = opts.isMine(m.item);
        draw(mine);
        if (!mine && navigator.vibrate) navigator.vibrate(25);
      } else if (m.type === "peers") {
        setPeers(m.peers);
      } else if (m.type === "deleted") {
        items = items.filter((i) => i.id !== m.id);
        draw();
      } else if (m.type === "speedtest") {
        speedTest(m.bytes);
      } else if (m.type === "cleared") {
        items = []; draw();
      }
    };
    ws.onclose = (e) => {
      if (e.code === 4001 || e.code === 1008) return unpair(e.reason === "used" ? `This code was already used by another phone. Scan the one the ${peer} shows now.` : "");
      status(`${peer} offline`);
      checkPaired().then((ok) => {
        if (ok) timer = setTimeout(connect, Math.min(1000 * 2 ** retry++, 8000));
      });
    };
  }

  // Server rejects the token (e.g. after "Unpair all phones") with HTTP 401
  // before the socket opens; detect that so we don't retry forever.
  async function checkPaired() {
    try {
      const r = await fetch("/api/ping", { headers: { "X-Tonefer-Token": token } });
      if (r.status === 401) { unpair(); return false; }
    } catch (_) {}
    return true;
  }

  $("offline").addEventListener("click", () => { retry = 0; connect(); toast("Trying again…"); });

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && key && (!ws || ws.readyState > 1)) { retry = 0; connect(); }
  });

  // ---------------- sending ----------------
  const ta = $("text");
  function autosize() {
    ta.style.height = "auto";
    ta.style.height = Math.min(ta.scrollHeight, 140) + "px";
    $("sendBtn").disabled = !ta.value.trim();
  }
  ta.addEventListener("input", autosize);
  $("composer").addEventListener("submit", (e) => {
    e.preventDefault();
    const text = ta.value;
    if (!text.trim()) return;
    if (!ws || ws.readyState !== 1) return toast(`${Peer()} not connected`);
    ws.send(sealJson(sendTo() ? { type: "text", text, to: sendTo() } : { type: "text", text }));
    ta.value = ""; autosize();
  });

  // Attach menu: photos & files one by one, several files as one zip, or a whole folder as a zip.
  const menu = $("attachMenu");
  const closeMenu = () => { menu.hidden = true; };
  $("attach").onclick = (e) => { e.stopPropagation(); menu.hidden = !menu.hidden; };
  document.addEventListener("click", (e) => { if (!menu.contains(e.target)) closeMenu(); });
  $("pickFiles").onclick = () => { closeMenu(); $("file").click(); };
  $("pickZip").onclick = () => { closeMenu(); $("fileZip").click(); };
  $("pickFolder").onclick = () => { closeMenu(); $("folder").click(); };

  $("file").onchange = async (e) => {
    const files = [...e.target.files];
    e.target.value = "";
    for (const f of files) {
      const row = progressRow(`Sending ${f.name}`);
      try { await send([f], null, row); } catch (err) { if (!row.cancelled) toast("Failed: " + err.message); }
      finally { row.done(); }
    }
  };
  const asZip = async (files, name) => {
    if (!files.length) return;
    const row = progressRow(`Zipping ${name}`);
    try { await send(files, name, row); toast(`Sent ${name}`); }
    catch (err) { if (!row.cancelled) toast("Failed: " + err.message); }
    finally { row.done(); }
  };
  $("fileZip").onchange = (e) => {
    const files = [...e.target.files];
    e.target.value = "";
    const d = new Date();
    const name = `Tonefer ${d.toISOString().slice(0, 10)} ${String(d.getHours()).padStart(2, "0")}.${String(d.getMinutes()).padStart(2, "0")}.zip`;
    asZip(files.map((f) => ({ file: f, path: f.name })), name);
  };
  $("folder").onchange = (e) => {
    const files = [...e.target.files];
    e.target.value = "";
    if (!files.length) return;
    const top = (files[0].webkitRelativePath || "").split("/")[0] || "Folder";
    asZip(files.map((f) => ({ file: f, path: f.webkitRelativePath || `${top}/${f.name}` })), top + ".zip");
  };

  /**
   * Sends files to the laptop in sealed 4 MB chunks: any size, constant memory, and a dropped
   * chunk is simply sent again. With zipName, the laptop writes every file into one zip.
   */
  async function send(files, zipName, row) {
    if (!ws || ws.readyState !== 1) throw new Error(`${peer} not connected`);
    const list = files.map((x) => (x instanceof File ? { file: x, path: x.name } : x));
    const total = list.reduce((n, x) => n + x.file.size, 0) || 1;
    const t0 = performance.now();
    let sent = 0, zip = null, current = null;
    row.onCancel = () => {
      if (zip) post(`/api/zip/${zip}`, null, null, "DELETE").catch(() => {});
      else if (current) post(`/api/upload/${current}`, null, null, "DELETE").catch(() => {});
    };
    const show = (extra = 0) => row.set((sent + extra) / total, mbps(sent + extra, performance.now() - t0));
    if (zipName) {
      zip = (await post("/api/zip/start", sealJson({ name: zipName, files: list.length, size: total, ...who() }))).zip;
      row.label(`Sending ${zipName} · ${list.length} file${list.length === 1 ? "" : "s"}`);
    }
    for (const [n, { file, path }] of list.entries()) {
      if (row.cancelled) throw new Error("cancelled");
      if (zipName) row.label(`Sending ${zipName} · ${n + 1} of ${list.length}`);
      const meta = { name: file.name, mime: file.type, size: file.size, mtime: file.lastModified, ...who() };
      if (zip) Object.assign(meta, { zip, path });
      const start = await post("/api/upload/start", sealJson(meta));
      const tid = start.id, size = start.chunk || 4 * 1024 * 1024;
      current = tid;
      const count = Math.max(1, Math.ceil(file.size / size));
      const prep = async (i) => {
        const data = new Uint8Array(await file.slice(i * size, Math.min(file.size, (i + 1) * size)).arrayBuffer());
        return { i, bytes: data.length, body: seal(concat(chunkHeader(tid, i, i === count - 1), data)) };
      };
      let i = 0, next = prep(0), tries = 0;
      while (i < count) {
        const c = await next;
        if (c.i !== i) { next = prep(i); continue; }
        if (i + 1 < count) next = prep(i + 1); // encrypt the next chunk while this one travels
        try {
          const r = await post(`/api/upload/${tid}/${i}`, c.body, (loaded) => show(Math.min(loaded, c.bytes)));
          sent += c.bytes; i = r.next; tries = 0;
          show();
        } catch (e) {
          if (row.cancelled) throw new Error("cancelled");
          if (e.status === 409 && e.body && typeof e.body.next === "number") { i = e.body.next; next = prep(i); continue; }
          if (e.status === 403) throw new Error(`Pairing changed. Scan the code on the ${peer} again.`);
          if (e.status === 404 || ++tries > 8) throw new Error(e.text || "connection lost");
          await sleep(Math.min(1000 * 2 ** (tries - 1), 10000)); // hotspot hiccup: wait, then send the chunk again
          next = prep(i);
        }
      }
    }
    if (zip) {
      row.label(`Finishing ${zipName}`);
      await post(`/api/zip/${zip}/finish`, sealJson({ zip }));
    }
  }

  // ---------------- people ----------------
  const who = () => (has("names") ? { device: DEVICE, by: displayName(), ...(sendTo() ? { to: sendTo() } : {}) } : {});
  // With only the other phone there, "everyone" would still reach people who left a moment ago.
  const sendTo = () => target || (has("private") && !choice() ? "host" : null);
  const choice = () => peers.filter((p) => p.id !== DEVICE).length >= 2;

  function sendMe() {
    if (ws && ws.readyState === 1) ws.send(sealJson({ type: "me", device: DEVICE, name: displayName() }));
  }

  let gone = false;
  function setPeers(list) {
    peers = Array.isArray(list) ? list : [];
    for (const p of peers) names.set(p.id, p.name);
    keepNames();
    // Someone you were writing to left. A private note must never turn into one for everyone, so
    // they stay chosen and get it when they come back.
    if (target && !peers.some((p) => p.id === target)) {
      peers.push({ id: target, name: nameOf(target), kind: "phone", online: false });
      if (!gone) toast(`${nameOf(target)} left. They get it when they come back.`);
      gone = true;
    } else gone = false;
    renderPeople();
    draw();
  }

  function renderPeople() {
    const others = peers.filter((p) => p.id !== DEVICE);
    const strip = $("people");
    // Only worth showing when there is a choice: the host plus at least one more phone.
    const show = has("private") && others.length >= 2;
    strip.hidden = !show;
    if (!show) { target = null; $("sendtoHint").hidden = true; ta.placeholder = `Note to ${peer}…`; return; }
    const chip = (id, label, cls, av) =>
      `<button type="button" class="person ${cls}" data-id="${esc(id)}" aria-pressed="${String((target || "") === id)}">${av}<span>${esc(label)}</span></button>`;
    const html = [chip("", "Everyone", "all", `<span class="av">${ICONS.users}</span>`)];
    for (const p of others) {
      const a = avatar(p.name, p.id);
      const face = p.kind === "host" ? (peer === "phone" ? ICONS.phone : ICONS.laptop) : esc(a.ini);
      html.push(chip(p.id, p.name, (p.kind === "host" ? "host " : "") + (p.online !== false ? "on" : ""), `<span class="av ${p.kind === "host" || a.tone === "accent" ? "" : a.tone}">${face}</span>`));
    }
    strip.innerHTML = html.join("");
    const hint = $("sendtoHint");
    hint.hidden = !target;
    if (target) hint.innerHTML = `${ICONS.lock}<span>Only <b>${esc(nameOf(target))}</b> will see what you send</span>`;
    ta.placeholder = target ? `Private note to ${nameOf(target)}…` : "Note to everyone…";
  }
  $("people").addEventListener("click", (e) => {
    const b = e.target.closest(".person");
    if (!b) return;
    target = b.dataset.id || null;
    if (navigator.vibrate) navigator.vibrate(8);
    renderPeople();
  });

  // ---------------- name ----------------
  function askName() {
    if (!$("app").hidden && $("nameSheet").hidden) {
      $("nameInput").value = myName || "";
      $("nameInput").placeholder = guessName();
      $("nameSheet").hidden = false;
      setTimeout(() => $("nameInput").focus(), 300);
    }
  }
  $("nameForm").onsubmit = (e) => {
    e.preventDefault();
    myName = $("nameInput").value.trim().slice(0, 40) || guessName();
    store.set("tonefer.name", myName);
    $("nameSheet").hidden = true;
    $("myName").textContent = myName;
    sendMe();
    toast(`You're ${myName}`);
  };
  $("nameSkip").onclick = () => { myName = myName || guessName(); store.set("tonefer.name", myName); $("nameSheet").hidden = true; sendMe(); };
  $("nameEdit").onclick = () => { $("help").hidden = true; askName(); };

  // ---------------- delete ----------------
  let deleting = null;
  function askDelete(item) {
    deleting = item;
    const everyone = has("delete") && opts.isMine(item);
    $("delEveryone").hidden = !everyone;
    $("delTitle").textContent = item.kind === "text" ? "Delete this note?" : `Delete ${item.name}?`;
    $("delText").textContent = everyone
      ? "Delete for everyone removes it from every phone and the " + peer + ". Delete for me only hides it here."
      : "This hides it on this phone. Others still have it.";
    $("delSheet").hidden = false;
  }
  const closeDel = () => { $("delSheet").hidden = true; deleting = null; };
  $("delEveryone").onclick = () => {
    if (deleting && ws && ws.readyState === 1) ws.send(sealJson({ type: "delete", id: deleting.id }));
    else toast(`${Peer()} not connected`);
    closeDel();
  };
  $("delMe").onclick = () => { if (deleting) { hide(deleting.id); draw(); toast("Hidden on this phone"); } closeDel(); };
  $("delCancel").onclick = closeDel;
  $("delSheet").onclick = (e) => { if (e.target === $("delSheet")) closeDel(); };

  // ---------------- received, by person ----------------
  // Everything others sent this phone, grouped by who sent it. "Show" narrows the chat to one
  // person; "Save all" downloads their files as one zip, so nothing lands loose in Downloads.
  const senderOf = (i) => i.from || (i.origin === "laptop" ? "host" : "phone");
  const senderName = (id) => (id === "host" ? (names.get("host") || Peer()) : id === "phone" ? "Phone" : nameOf(id));
  function groups() {
    const map = new Map();
    for (const i of items) {
      if (opts.isMine(i) || hidden.has(i.id)) continue;
      const id = senderOf(i);
      const g = map.get(id) || { id, items: [], files: [], bytes: 0 };
      g.items.push(i);
      if (i.kind === "file") { g.files.push(i); g.bytes += i.size || 0; }
      map.set(id, g);
    }
    return [...map.values()].sort((a, b) => b.items[b.items.length - 1].ts - a.items[a.items.length - 1].ts);
  }
  let seenCount = Number(store.get("tonefer.seen", "0")) || 0;
  function drawBox() {
    const gs = groups();
    const total = gs.reduce((n, g) => n + g.items.length, 0);
    const btn = $("boxBtn");
    btn.hidden = !gs.length;
    btn.innerHTML = ICONS.users + (total > seenCount ? '<span class="dot"></span>' : "");
    if ($("boxSheet").hidden) return;
    $("boxList").innerHTML = gs.map((g) => {
      const name = senderName(g.id), a = avatar(name, g.id);
      const photos = g.files.filter((f) => /^(image|video)\//.test(f.mime || "")).length;
      const what = [photos && `${photos} photo${photos === 1 ? "" : "s"}`, g.files.length - photos && `${g.files.length - photos} file${g.files.length - photos === 1 ? "" : "s"}`,
        g.items.length - g.files.length && `${g.items.length - g.files.length} note${g.items.length - g.files.length === 1 ? "" : "s"}`].filter(Boolean).join(" · ");
      const online = g.id === "host" || peers.some((p) => p.id === g.id);
      return `<li data-id="${esc(g.id)}"><span class="av ${a.tone === "accent" ? "" : a.tone} ${online ? "on" : ""}">${g.id === "host" ? (peer === "phone" ? ICONS.phone : ICONS.laptop) : esc(a.ini)}</span>
        <b>${esc(name)}</b><span class="n">${g.bytes ? T.size(g.bytes) : ""}</span><small>${what}</small>
        <div class="acts2"><button class="btn ghost" data-act="show">Show</button>${g.files.length ? `<button class="btn primary" data-act="zip">Save all (${g.files.length})</button>` : ""}</div></li>`;
    }).join("");
  }
  $("boxBtn").onclick = () => {
    $("boxSheet").hidden = false;
    seenCount = groups().reduce((n, g) => n + g.items.length, 0);
    store.set("tonefer.seen", String(seenCount));
    drawBox();
  };
  $("boxClose").onclick = () => { $("boxSheet").hidden = true; };
  $("boxSheet").onclick = (e) => { if (e.target === $("boxSheet")) $("boxSheet").hidden = true; };
  $("boxList").addEventListener("click", (e) => {
    const b = e.target.closest("[data-act]"), li = e.target.closest("li[data-id]");
    if (!b || !li) return;
    const g = groups().find((x) => x.id === li.dataset.id);
    if (!g) return;
    if (b.dataset.act === "show") { showPerson(g.id); $("boxSheet").hidden = true; }
    else saveAll(g, b);
  });
  function showPerson(id) {
    person = id;
    const bar = $("personBar");
    bar.hidden = !id;
    if (id) bar.innerHTML = `<span class="grow">Showing <b>${esc(senderName(id))}</b></span><button class="btn ghost" id="personAll">Show everyone</button>`;
    if (id) $("personAll").onclick = () => showPerson(null);
    drawn = 0;
    draw(true);
  }

  async function saveAll(g, btn) {
    const total = g.files.reduce((n, f) => n + (f.size || 0), 0);
    if (total > 1.5e9) return toast("That's over 1.5 GB: too big for a browser zip. Save the files one by one, or use the Android app.");
    btn.disabled = true;
    const entries = [], used = new Set();
    try {
      for (let k = 0; k < g.files.length; k++) {
        const f = g.files[k];
        btn.textContent = `Getting ${k + 1} of ${g.files.length}…`;
        const blob = await (await fetch(await fetchFile(f))).blob();
        let name = f.name || "file", n = 1;
        while (used.has(name.toLowerCase())) name = (f.name || "file").replace(/(\.[^.]*)?$/, ` (${n++})$1`);
        used.add(name.toLowerCase());
        entries.push({ name, data: new Uint8Array(await blob.arrayBuffer()), ts: f.ts });
      }
      btn.textContent = "Packing…";
      const zip = makeZip(entries);
      const a = document.createElement("a");
      const who = senderName(g.id).replace(/[\\/:*?"<>|]+/g, "_");
      a.href = URL.createObjectURL(zip);
      a.download = `Tonefer - ${who} - ${new Date().toISOString().slice(0, 10)}.zip`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      toast(`Saved ${entries.length} file${entries.length === 1 ? "" : "s"} from ${senderName(g.id)}`);
    } catch (e) {
      toast("Couldn't save all: " + e.message);
    } finally {
      btn.disabled = false;
      btn.textContent = `Save all (${g.files.length})`;
    }
  }

  /** A plain zip (stored, no compression: photos and videos don't shrink anyway). */
  const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  function crc32(d) { let c = 0xffffffff; for (let i = 0; i < d.length; i++) c = CRC[(c ^ d[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
  function makeZip(entries) {
    const enc = new TextEncoder(), parts = [], central = [];
    let offset = 0;
    for (const e of entries) {
      const name = enc.encode(e.name), crc = crc32(e.data), d = new Date(e.ts || Date.now());
      const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
      const date = ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
      const h = new DataView(new ArrayBuffer(30));
      h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
      h.setUint16(10, time, true); h.setUint16(12, date, true); h.setUint32(14, crc, true);
      h.setUint32(18, e.data.length, true); h.setUint32(22, e.data.length, true); h.setUint16(26, name.length, true);
      parts.push(h, name, e.data);
      const c = new DataView(new ArrayBuffer(46));
      c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true);
      c.setUint16(12, time, true); c.setUint16(14, date, true); c.setUint32(16, crc, true);
      c.setUint32(20, e.data.length, true); c.setUint32(24, e.data.length, true); c.setUint16(28, name.length, true);
      c.setUint32(42, offset, true);
      central.push(c, name);
      offset += 30 + name.length + e.data.length;
    }
    const size = central.reduce((n, x) => n + x.byteLength, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true);
    end.setUint32(12, size, true); end.setUint32(16, offset, true);
    return new Blob([...parts, ...central, end], { type: "application/zip" });
  }

  // ---------------- speed test (started from the laptop) ----------------
  async function speedTest(bytes) {
    toast("Speed test running…");
    try {
      const t0 = performance.now();
      const r = await fetch(`/api/speedtest?n=${bytes}`, { headers: { "X-Tonefer-Token": token }, cache: "no-store" });
      await r.arrayBuffer();
      const down = bytes / ((performance.now() - t0) / 1000);
      const t1 = performance.now();
      await fetch("/api/speedtest", { method: "POST", headers: { "X-Tonefer-Token": token }, body: new Blob([new Uint8Array(bytes)]) });
      const up = bytes / ((performance.now() - t1) / 1000);
      toast(`↓ ${(down / 1e6).toFixed(1)} MB/s · ↑ ${(up / 1e6).toFixed(1)} MB/s`);
    } catch (e) {
      toast("Speed test failed");
    }
  }

  // ---------------- viewer ----------------
  let viewing;
  $("viewerSave").innerHTML = ICONS.down + " Save";
  $("viewerSave").onclick = () => opts.download(viewing);
  $("viewerClose").onclick = () => $("viewer").classList.remove("open");
  $("viewer").onclick = (e) => { if (e.target === $("viewer")) $("viewer").classList.remove("open"); };

  // ---------------- instructions sheet ----------------
  const closeHelp = () => { $("help").hidden = true; };
  $("helpBtn").onclick = () => { $("help").hidden = false; };
  $("helpClose").onclick = $("helpOk").onclick = closeHelp;
  $("help").onclick = (e) => { if (e.target === $("help")) closeHelp(); };

  // A new pairing link opened in an already-open tab only changes the hash.
  window.addEventListener("hashchange", () => { if (/k=/.test(location.hash)) location.reload(); });

  // ---------------- boot ----------------
  $("attach").innerHTML = ICONS.plus;
  $("brand").innerHTML = brand();
  $("wBrand").innerHTML = brand();
  $("sendBtn").innerHTML = ICONS.send;
  $("myName").textContent = displayName();

  const k = loadKey();
  if (!k || k.length !== 32) {
    showWelcome();
  } else {
    setKey(k);
    $("welcome").hidden = true;
    $("app").hidden = false;
    checkPaired().then((ok) => ok && connect());
  }
})();
