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

  function setKey(k) {
    key = k;
    token = hex(nacl.hash(concat(key, enc.encode("tonefer-auth")))).slice(0, 64);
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
  const names = new Map(); // device id -> last known name, so old messages keep their sender's name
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
      try { localStorage.setItem(STORE, m[1]); } catch (_) {}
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
      ? "<b>Can't reach the other phone.</b>Is Phone to phone still on there, and is this phone on its hotspot (Wi‑Fi, not only mobile data)? <u>Tap to try again</u>"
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

  function draw(force) {
    const sc = $("scroll");
    const near = sc.scrollHeight - sc.scrollTop - sc.clientHeight < 140;
    for (const i of items) if (i.from && i.by) names.set(i.from, i.by);
    renderTimeline($("timeline"), items.filter((i) => !hidden.has(i.id)), opts);
    if (force || near) sc.scrollTop = sc.scrollHeight;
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
    ws = new WebSocket(`ws://${location.host}/ws?t=${token}&d=${DEVICE}`);
    ws.onopen = () => sendMe();
    ws.onmessage = (e) => {
      let m;
      try { m = openJson(e.data); } catch (_) { return; }
      if (m.type === "hello") {
        T.hideLoader();
        retry = 0;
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
        if (m.guest) opts.emptyText = "You're a guest on this laptop. Send a note, photos or files; only you and the laptop's owner see them.";
        draw(true);
      } else if (m.type === "item") {
        if (items.some((i) => i.id === m.item.id)) return;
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
      if (e.code === 4001 || e.code === 1008) return unpair();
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
    ws.send(sealJson(target ? { type: "text", text, to: target } : { type: "text", text }));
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
  const who = () => (has("names") ? { device: DEVICE, by: displayName(), ...(target ? { to: target } : {}) } : {});

  function sendMe() {
    if (ws && ws.readyState === 1) ws.send(sealJson({ type: "me", device: DEVICE, name: displayName() }));
  }

  function setPeers(list) {
    peers = Array.isArray(list) ? list : [];
    for (const p of peers) names.set(p.id, p.name);
    if (target && !peers.some((p) => p.id === target && p.online !== false)) {
      if (target) toast(`${nameOf(target)} left. Sending to everyone.`);
      target = null;
    }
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
