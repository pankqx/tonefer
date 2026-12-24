// Laptop view. Talks to the local server over loopback only.
(function () {
  const { ICONS, toast, renderTimeline, mark, brand, copyText } = window.T;
  const $ = (id) => document.getElementById(id);
  let items = [];
  let phones = 0;
  let wantPair = true;      // show the QR card
  let userChoseIp = "";     // address picked from the dropdown, if any
  let lastPairKey = "", lastPairIp = "";
  let ws;

  // ---- static bits ----
  $("brand").innerHTML = brand();
  $("attach").innerHTML = ICONS.plus;
  $("sendBtn").innerHTML = ICONS.send;
  $("copyAddr").innerHTML = ICONS.copy;
  $("copyFix").innerHTML = ICONS.copy;
  $("folder").innerHTML = ICONS.folder + "Open Tonefer folder";
  $("repair").innerHTML = ICONS.x + "Disconnect all phones";
  $("clear").innerHTML = ICONS.trash + "Clear history";
  $("viewerSave").innerHTML = ICONS.down + " Save";
  $("pairAnother").innerHTML = "Connect another phone " + ICONS.arrow;
  $("connMark").innerHTML = mark("pulse", 34);
  const tick = () => { $("clock").textContent = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }); };
  tick(); setInterval(tick, 10000);

  // ---- rendering ----
  const opts = {
    self: "laptop",
    peerLabel: "phone",
    emptyTitle: "No transfers yet",
    emptyText: "Connect a phone, then send a note or drop a photo. It lands there right away.",
    image: (item, img) => {
      img.classList.add("loading");
      img.onload = img.onerror = () => img.classList.remove("loading");
      img.src = `/desk/file/${item.id}`;
    },
    open: (item) => openViewer(item),
    download: (item) => {
      const a = document.createElement("a");
      a.href = `/desk/file/${item.id}?download=1`;
      a.download = item.name;
      a.click();
    },
    remove: async (item) => { await fetch(`/desk/api/delete/${item.id}`, { method: "POST" }); },
    extract: async (item) => {
      toast("Unzipping…");
      const r = await fetch(`/desk/api/extract/${item.id}`, { method: "POST" });
      if (!r.ok) return toast(await r.text());
      const d = await r.json();
      toast(`Unzipped to ${d.name}`);
    },
  };

  // ---- phones: each one has its own chat ----
  let people = [];         // phones that can be sent to: {id, name, online, guest, expires}
  let codes = [];          // guest codes nobody has scanned yet
  let peopleList = [];     // the Phones card: the above plus removed phones that left a chat
  const phoneNames = {};   // chat id -> name
  const nameOf = (id) => phoneNames[id] || "a removed phone";
  opts.who = (item) => {
    if (item.origin === "phone") return item.by || (item.session ? nameOf(item.session) : "phone");
    if (item.aud) return "you → " + item.aud.map(nameOf).join(", ");
    return item.session ? `you → ${nameOf(item.session)}` : "you";
  };
  let query = "";
  let person = null;   // the chat that is open, or null for all of them together
  const inChat = (i, id) => (id === "earlier" ? !i.session && !i.aud : i.session === id || (i.aud || []).includes(id));
  $("search").addEventListener("input", (e) => { query = e.target.value.trim().toLowerCase(); draw(false); });

  const sticky = T.stickyScroll($("scroll"), $("timeline"));
  let drawn = 0;
  function draw(scroll = true) {
    let shown = query ? items.filter((i) => ((i.text || "") + " " + (i.name || "")).toLowerCase().includes(query)) : items;
    if (person) shown = shown.filter((i) => inChat(i, person));
    renderTimeline($("timeline"), shown, (query || person) && !shown.length
      ? { ...opts, emptyTitle: query ? "Nothing found" : "Nothing here yet", emptyText: query ? "No note or file name matches your search." : `This chat is only between you and ${nameOf(person)}.` } : opts);
    // Newest at the bottom, like a messenger. A search keeps your place.
    sticky.update(scroll && !query || !drawn, Math.max(0, shown.length - drawn));
    drawn = shown.length;
  }


  function setPresence(n) {
    const was = phones;
    phones = n;
    const s = $("status");
    s.classList.toggle("on", n > 0);
    s.textContent = n > 0 ? (n === 1 ? "phone connected" : `${n} phones connected`) : "no phone yet";
    if (n > 0 && was === 0) wantPair = false;
    if (n === 0) wantPair = true;
    layout();
  }

  function layout() {
    $("pairCard").hidden = !wantPair;
    $("connCard").hidden = wantPair || phones === 0;
    if (phones > 0) {
      $("connText").textContent = phones === 1
        ? "Anything you send shows up there instantly."
        : `${phones} phones are connected. Each has its own chat; you choose who gets what.`;
    }
  }

  $("pairAnother").onclick = () => { wantPair = true; layout(); loadPair(true); };

  // ---- pairing card: re-polled so the QR always matches the current network ----
  async function loadPair(force) {
    let d;
    try {
      const q = userChoseIp ? `?ip=${encodeURIComponent(userChoseIp)}` : "";
      d = await (await fetch("/desk/api/pair" + q)).json();
    } catch (_) { return; }

    const key = [d.url, d.wifi, JSON.stringify(d.firewall), d.addrs.map((a) => a.ip).join()].join("|");
    if (key === lastPairKey && !force) return;
    const urlChanged = lastPairKey && lastPairKey.split("|")[0] !== d.url;
    const oldIp = lastPairIp;
    lastPairKey = key;
    lastPairIp = d.ip;

    const qr = $("qr");
    if (d.svg) {
      qr.innerHTML = d.svg;
      if (urlChanged) { qr.classList.remove("fresh"); void qr.offsetWidth; qr.classList.add("fresh"); if (oldIp && oldIp !== d.ip) toast("Network changed. QR code updated"); }
    } else {
      qr.innerHTML = `<div class="none">${mark("apart", 32)}<b>No network yet.</b>Turn on your phone's hotspot and connect this laptop to it. This card updates by itself.</div>`;
    }

    $("addrRow").hidden = !d.address;
    $("addr").textContent = d.address;
    const sel = $("ipsel");
    sel.hidden = d.addrs.length < 2;
    sel.innerHTML = d.addrs.map((a) => `<option value="${a.ip}" ${a.ip === d.ip ? "selected" : ""}>${a.iface}</option>`).join("");

    // checklist
    const c2 = $("c2"), c2t = $("c2t");
    if (d.wifi) {
      c2.className = "n ok";
      c2t.innerHTML = `Laptop is on <mark>${T.esc(d.wifi)}</mark><small>Should be your phone's hotspot.</small>`;
    } else if (d.addrs.length) {
      c2.className = "n";
      c2t.innerHTML = `Laptop joined it<small>Pick your phone in the laptop's Wi‑Fi list.</small>`;
    } else {
      c2.className = "n warn";
      c2t.innerHTML = `Laptop isn't on any network<small>Pick your phone in the laptop's Wi‑Fi list.</small>`;
    }

    // firewall
    const fw = d.firewall;
    $("fw").hidden = !fw || phones > 0;
    if (fw) { $("fwText").textContent = fw.text; $("fwFix").textContent = fw.fix; }
  }
  $("ipsel").onchange = (e) => { userChoseIp = e.target.value; loadPair(true); };
  setInterval(() => { if (wantPair || phones === 0) loadPair(); }, 3000);

  $("copyAddr").onclick = async () => toast((await copyText("http://" + $("addr").textContent)) ? "Address copied" : "Copy failed");
  $("copyFix").onclick = async () => toast((await copyText($("fwFix").textContent)) ? "Copied. Paste it in a terminal" : "Copy failed");

  // ---- a phone nearby asks to connect ----
  let asks = [];
  function showAsk() {
    const a = asks[0];
    $("askCard").hidden = !a;
    if (!a) return;
    $("askTitle").textContent = `${a.name} is asking to connect to this laptop.`;
    $("askCode").textContent = a.code;
    $("askCard").scrollIntoView({ block: "nearest" });
  }
  async function answerAsk(yes) {
    const a = asks.shift();
    showAsk();
    if (!a) return;
    const r = await fetch("/desk/api/connect", { method: "POST", body: JSON.stringify({ id: a.id, yes }) });
    toast(!r.ok ? `${a.name} stopped asking` : yes ? `${a.name} is connected` : "Declined");
  }
  $("askYes").onclick = () => answerAsk(true);
  $("askNo").onclick = () => answerAsk(false);

  // ---- live connection ----
  function connect() {
    ws = new WebSocket(`ws://${location.host}/desk/ws`);
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.type === "hello") {
        T.hideLoader();
        items = m.items;
        setPhones(m);
        // After a one-click update the server comes back as a new version: load the new page.
        if (runningVersion && m.version && m.version !== runningVersion) return location.reload();
        runningVersion = m.version || runningVersion;
        if (m.update) showUpdate(m.update);
        $("host").textContent = m.host;
        setPresence(m.phones);
        draw();
      } else if (m.type === "presence") {
        setPresence(m.phones);
        setPhones(m);
        refreshPeople();
      } else if (m.type === "joined") {
        joined(m);
      } else if (m.type === "items") {
        items = m.items;
        draw(false);
        refreshPeople();
      } else if (m.type === "item") {
        if (items.some((i) => i.id === m.item.id)) return;
        items.push(m.item);
        if (m.item.origin === "phone" && person && !inChat(m.item, person)) news[m.item.session] = (news[m.item.session] || 0) + 1;
        draw(m.item.origin === "laptop");
        refreshPeople();
        if (m.item.origin === "phone" && m.item.kind === "file") askWhere(m.item);
        if (m.item.origin === "phone") {
          if (!$("paneHelp").hidden) showTab("transfers");
          toast(m.item.kind === "text" ? `New note from ${m.item.by || nameOf(m.item.session)}` : `Got ${m.item.name} from ${m.item.by || nameOf(m.item.session)}`);
          ping();
        }
      } else if (m.type === "rate") {
        onRate(m);
        incoming(m);
      } else if (m.type === "gallery") {
        if (window.Gallery) window.Gallery.refreshed();
      } else if (m.type === "update") {
        showUpdate(m);
      } else if (m.type === "updating") {
        updating(m);
      } else if (m.type === "zipping") {
        zipping(m);
      } else if (m.type === "connect") {
        asks = asks.filter((a) => a.id !== m.id).concat(m);
        showAsk();
        ping();
      } else if (m.type === "connect-gone") {
        asks = asks.filter((a) => a.id !== m.id);
        showAsk();
      } else if (m.type === "notice") {
        toast(m.text);
        loadPair(true);
      } else if (m.type === "deleted") {
        items = items.filter((i) => i.id !== m.id);
        draw(false);
      } else if (m.type === "cleared") {
        items = [];
        draw();
      }
    };
    ws.onclose = () => {
      setPresence(0);
      $("status").textContent = "tonefer stopped";
      setTimeout(connect, 1500);
    };
  }
  connect();

  // Live rows for zips being built on the laptop and big files arriving from the phone.
  const rows = {};
  function zipping(m) {
    let r = rows[m.id];
    if (!r) r = rows[m.id] = progressRow(`Zipping ${m.name}`);
    if (m.finished) {
      r.done(); delete rows[m.id];
      if (m.error) toast(`Couldn't zip: ${m.error}`);
      return;
    }
    if (m.total) {
      r.set(m.done / m.total, `${m.files} files`);
      r.label(`Zipping ${m.name} · ${T.size(m.done)} of ${T.size(m.total)}`);
    }
  }
  function incoming(m) {
    if (m.dir !== "in" || m.label === "Speed test" || !m.total || m.total < 4 * 1024 * 1024) return;
    const id = "in" + m.id;
    let r = rows[id];
    if (m.done) { if (r) { r.done(); delete rows[id]; } return; }
    if (!r) r = rows[id] = progressRow(`Receiving ${m.label}`);
    r.set(m.bytes / m.total, (m.bps / 1e6).toFixed(1) + " MB/s");
  }

  let unseen = 0;
  function ping() {
    if (document.hasFocus()) return;
    unseen++;
    document.title = `(${unseen}) tonefer`;
  }
  window.addEventListener("focus", () => { unseen = 0; document.title = "tonefer"; });

  // ---- sending text ----
  const ta = $("text");
  function autosize() {
    ta.style.height = "auto";
    ta.style.height = Math.min(ta.scrollHeight, 200) + "px";
    $("sendBtn").disabled = !ta.value.trim();
  }
  ta.addEventListener("input", autosize);
  ta.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendText(); }
  });
  $("composer").addEventListener("submit", (e) => { e.preventDefault(); sendText(); });

  async function sendText() {
    const text = ta.value;
    if (!text.trim()) return;
    const to = await pickTarget();
    if (!to) return;
    ta.value = ""; autosize();
    const r = await fetch("/desk/api/text", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, to }),
    });
    if (!r.ok) { ta.value = text; autosize(); toast(await r.text()); }
  }

  // ---- sending files and folders ----
  const menu = $("attachMenu");
  const closeMenu = () => { menu.hidden = true; };
  $("attach").onclick = (e) => { e.stopPropagation(); menu.hidden = !menu.hidden; };
  document.addEventListener("click", (e) => { if (!menu.contains(e.target)) closeMenu(); });
  $("pickFiles").onclick = () => { closeMenu(); $("file").click(); };
  $("pickZip").onclick = () => { closeMenu(); $("fileZip").click(); };
  $("pickFolder").onclick = () => { closeMenu(); sendFolder(); };
  $("file").onchange = (e) => { sendFiles([...e.target.files]); e.target.value = ""; };
  $("fileZip").onchange = (e) => {
    const files = [...e.target.files];
    e.target.value = "";
    const d = new Date();
    const name = `Tonefer ${d.toISOString().slice(0, 10)} ${String(d.getHours()).padStart(2, "0")}.${String(d.getMinutes()).padStart(2, "0")}`;
    sendFiles(files.map((f) => ({ file: f, path: f.name })), name);
  };
  $("folderInput").onchange = (e) => {
    const files = [...e.target.files];
    e.target.value = "";
    if (!files.length) return;
    const top = (files[0].webkitRelativePath || "").split("/")[0] || "Folder";
    sendFiles(files.map((f) => ({ file: f, path: f.webkitRelativePath || `${top}/${f.name}` })), top);
  };

  // The laptop zips the folder straight from disk (fast, no copying through the page).
  // Without a system folder picker, fall back to the browser's own.
  async function sendFolder() {
    const to = await pickTarget();
    if (!to) return;
    const r = await fetch("/desk/api/send-folder", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ to }),
    });
    if (r.status === 501) return $("folderInput").click();
    if (!r.ok) return toast(await r.text());
  }

  const mbps = (bytes, ms) => (ms > 300 ? (bytes / (ms / 1000) / 1e6).toFixed(1) + " MB/s" : "");
  function progressRow(label, onCancel) {
    const row = document.createElement("div");
    row.className = "up";
    row.innerHTML = `<span class="label-text"></span><span class="rate"></span>${onCancel ? `<button class="up-x" title="Cancel">${ICONS.x}</button>` : ""}<div class="progress"><i></i></div>`;
    row.querySelector(".label-text").textContent = label;
    if (onCancel) row.querySelector(".up-x").onclick = onCancel;
    $("uploads").appendChild(row);
    return {
      el: row,
      label: (t) => { row.querySelector(".label-text").textContent = t; },
      set: (frac, rate) => {
        row.querySelector("i").style.width = Math.min(100, 100 * frac) + "%";
        if (rate !== undefined) row.querySelector(".rate").textContent = rate;
      },
      done: () => row.remove(),
    };
  }

  /** Files go to the laptop's own disk, streamed: any size. With zipName they become one zip. */
  async function sendFiles(list, zipName) {
    list = list.map((x) => (x instanceof File ? { file: x, path: x.name } : x));
    if (!list.length) return;
    const to = await pickTarget();
    if (!to) return;
    const label = zipName ? `Zipping ${zipName}.zip · ${list.length} files`
      : list.length === 1 ? `Sending ${list[0].file.name || "pasted image"}` : `Sending ${list.length} files`;
    const xhr = new XMLHttpRequest();
    const row = progressRow(label, () => xhr.abort());
    const fd = new FormData();
    for (const { file, path } of list) {
      if (zipName) {
        fd.append("path", path);
        fd.append("size", String(file.size));
        fd.append("mtime", String(file.lastModified || 0));
      }
      fd.append("file", file, file.name || "pasted.png");
    }
    const t0 = performance.now();
    const qs = new URLSearchParams();
    if (zipName) qs.set("zip", zipName);
    qs.set("to", to);
    xhr.open("POST", "/desk/api/upload?" + qs);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) row.set(e.loaded / e.total, mbps(e.loaded, performance.now() - t0));
      if (zipName && e.loaded === e.total) row.label(`Finishing ${zipName}.zip`);
    };
    xhr.onload = () => { row.done(); if (xhr.status >= 300) toast("Couldn't send: " + xhr.responseText); };
    xhr.onerror = () => { row.done(); toast("Couldn't send"); };
    xhr.onabort = () => { row.done(); toast("Cancelled"); };
    xhr.send(fd);
  }

  // Dropped folders are walked in the page and sent as one zip each; loose files go one by one.
  async function walk(entry, prefix, out) {
    if (entry.isFile) {
      const file = await new Promise((res, rej) => entry.file(res, rej));
      out.push({ file, path: prefix + file.name });
    } else if (entry.isDirectory) {
      const reader = entry.createReader();
      for (;;) {
        const batch = await new Promise((res, rej) => reader.readEntries(res, rej));
        if (!batch.length) break;
        for (const e of batch) await walk(e, prefix + entry.name + "/", out);
      }
    }
  }

  let depth = 0;
  window.addEventListener("dragenter", (e) => { if (e.dataTransfer.types.includes("Files")) { depth++; $("drop").classList.add("on"); } });
  window.addEventListener("dragleave", () => { if (--depth <= 0) { depth = 0; $("drop").classList.remove("on"); } });
  window.addEventListener("dragover", (e) => e.preventDefault());
  window.addEventListener("drop", async (e) => {
    e.preventDefault(); depth = 0; $("drop").classList.remove("on");
    const entries = [...(e.dataTransfer.items || [])].map((it) => it.webkitGetAsEntry && it.webkitGetAsEntry()).filter(Boolean);
    const folders = entries.filter((x) => x.isDirectory);
    if (!folders.length) return sendFiles([...e.dataTransfer.files]);
    const loose = [];
    for (const f of entries.filter((x) => x.isFile)) { try { await walk(f, "", loose); } catch (_) {} }
    if (loose.length) sendFiles(loose);
    for (const dir of folders) {
      const files = [];
      try { await walk(dir, "", files); } catch (err) { toast(`Couldn't read ${dir.name}`); continue; }
      if (files.length) sendFiles(files, dir.name); else toast(`${dir.name} is empty`);
    }
  });
  window.addEventListener("paste", (e) => {
    const files = [...(e.clipboardData?.files || [])];
    if (files.length) { e.preventDefault(); sendFiles(files); }
  });

  // ---- one-click update ----
  let runningVersion = "", dismissed = "";
  function showUpdate(u) {
    $("verText").textContent = u.available ? `${u.current} installed · ${u.latest} available` : `${u.current} · up to date`;
    $("verAuto").checked = u.auto;
    $("verGo").hidden = !u.available;
    $("updateBar").hidden = !u.available || dismissed === u.latest;
    $("updateMsg").textContent = `Tonefer ${u.latest} is available. You have ${u.current}.`;
  }
  function updating(m) {
    const bar = $("updateBar");
    bar.hidden = false;
    $("updateGo").hidden = $("updateLater").hidden = m.stage !== "failed";
    const pct = m.total ? ` ${Math.round(100 * m.done / m.total)}%` : "";
    $("updateMsg").textContent = {
      download: `Downloading Tonefer ${m.version}…${pct}`,
      install: "Installing…",
      restart: "Installed. Restarting Tonefer…",
      failed: m.message || "The update didn't finish.",
    }[m.stage] || "";
  }
  async function runUpdate() {
    $("updateGo").hidden = $("updateLater").hidden = true;
    $("updateBar").hidden = false;
    $("updateMsg").textContent = "Starting the update…";
    const r = await fetch("/desk/api/update", { method: "POST" }).catch(() => null);
    if (r && !r.ok) { $("updateMsg").textContent = await r.text(); $("updateGo").hidden = $("updateLater").hidden = false; }
  }
  $("updateGo").onclick = runUpdate;
  $("verGo").onclick = runUpdate;
  $("updateLater").onclick = () => { dismissed = $("updateMsg").textContent.split(" ")[1] || "x"; $("updateBar").hidden = true; };
  $("verCheck").onclick = async () => {
    $("verText").textContent = "Checking…";
    const u = await (await fetch("/desk/api/update?check=1")).json();
    showUpdate(u);
    if (!u.online) $("verText").textContent = `${u.current} · can't reach GitHub (no internet)`;
    else if (u.available) runUpdate();          // found one: download and install it right away
    else toast(`You have the newest version (${u.current})`);
  };
  $("verAuto").onchange = (e) => fetch("/desk/api/update/auto", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ auto: e.target.checked }) });

  // ---- settings: name, how long to keep messages, storage ----
  async function loadSettings() {
    let d;
    try { d = await (await fetch("/desk/api/settings")).json(); } catch (_) { return; }
    $("laptopName").value = d.name;
    $("laptopName").placeholder = d.default_name;
    $("histDays").value = String(d.history_days);
    $("delFiles").checked = d.delete_files;
    $("byPerson").checked = d.by_person;
    drawStorage(d.storage);
  }
  const setSetting = async (body) => {
    const r = await fetch("/desk/api/settings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (!r.ok) toast(await r.text());
    return r.ok;
  };
  $("nameForm").onsubmit = async (e) => {
    e.preventDefault();
    if (await setSetting({ name: $("laptopName").value })) toast("Phones will see this name");
  };
  $("histDays").onchange = async (e) => {
    if (await setSetting({ history_days: Number(e.target.value) }))
      toast(e.target.value === "0" ? "Messages are kept until you delete them" : `Messages older than ${e.target.selectedOptions[0].text} are removed`);
  };
  $("delFiles").onchange = (e) => setSetting({ delete_files: e.target.checked });
  $("byPerson").onchange = async (e) => {
    if (await setSetting({ by_person: e.target.checked }))
      toast(e.target.checked ? "New files from each person go in their own folder" : "New files go straight in Received");
  };

  // ---- the Phones card: one row per phone, one private chat each ----
  const news = {};   // chat id -> messages that came in while another chat was open
  const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
  const ago = (ms) => {
    if (!ms) return "not yet";
    const s = (Date.now() - ms) / 1000;
    if (s < 90) return "just now";
    if (s < 3600) return `${Math.round(s / 60)} min ago`;
    if (s < 86400) return `${Math.round(s / 3600)} h ago`;
    return new Date(ms).toLocaleDateString([], { day: "numeric", month: "short" });
  };
  async function loadPeople() {
    try { peopleList = (await (await fetch("/desk/api/people")).json()).people; } catch (_) { return; }
    gotPeople();
  }
  function gotPeople() {
    peopleList.forEach((p) => { phoneNames[p.id] = p.name; });
    if (person && !peopleList.some((p) => p.id === person)) { person = null; draw(false); }
    drawPeople();
  }
  let peopleTimer;
  const refreshPeople = () => { clearTimeout(peopleTimer); peopleTimer = setTimeout(loadPeople, 400); };
  function drawPeople() {
    $("peopleEmpty").hidden = peopleList.length > 0;
    $("peopleList").innerHTML = peopleList.map((p) => {
      const a = T.avatar(p.name, p.id);
      const what = [p.photos ? plural(p.photos, "photo") : "", p.files - p.photos ? plural(p.files - p.photos, "file") : "",
        p.messages - p.files ? plural(p.messages - p.files, "note") : ""].filter(Boolean).join(" · ") || "empty chat";
      const where = p.id === "earlier" ? "before separate chats" : !p.active ? "removed" : p.online ? "here now" : ago(p.last);
      return `<li data-id="${T.esc(p.id)}" class="${person === p.id ? "on" : ""}${p.active ? "" : " gone"}" title="Open this chat">
        <span class="av ${a.tone === "accent" ? "" : a.tone} ${p.online ? "on" : ""}">${T.esc(a.ini)}</span>
        <b>${T.esc(p.name)}${p.guest ? " · guest" : ""}</b><span class="n">${news[p.id] ? `<i class="new">${news[p.id]}</i>` : p.bytes ? T.size(p.bytes) : ""}</span>
        <small>${where} · ${what}</small></li>`;
    }).join("");
    drawPersonBar();
  }
  function drawPersonBar() {
    const p = peopleList.find((x) => x.id === person);
    $("personBar").hidden = !p;
    fillSendTo();
    if (!p) return;
    const about = p.id === "earlier" ? "Messages from before each phone had its own chat. Only this laptop can see them."
      : p.active ? `Chat with <b>${T.esc(p.name)}</b>. Only you two can see it.` : `<b>${T.esc(p.name)}</b> can't connect any more. Only this laptop can see this chat.`;
    $("personBar").innerHTML = `<span class="grow">${about}</span>
      ${p.earlier ? `<button class="btn ghost" data-act="earlier">Give back earlier chat (${p.earlier})</button>` : ""}
      ${p.folder_exists ? '<button class="btn ghost" data-act="open">Folder</button>' : ""}
      ${p.messages ? '<button class="btn ghost danger" data-act="clear">Delete chat</button>' : ""}
      ${p.active ? '<button class="btn ghost danger" data-act="remove">Remove phone</button>' : ""}
      <button class="btn" data-act="all">All chats</button>`;
  }
  function openChat(id) {
    person = id;
    if (id) delete news[id];
    if (window.innerWidth < 900) showTab("transfers");
    drawn = 0;
    drawPeople();
    draw();
  }
  $("peopleList").addEventListener("click", (e) => {
    const li = e.target.closest("li[data-id]");
    if (li) openChat(person === li.dataset.id ? null : li.dataset.id);
  });
  const giveBack = async (p) => {
    if (!confirm(`Give ${p.name} its earlier chat (${plural(p.earlier, "message")})?\n\nIt will be able to see and download everything in it. Do this only if this is your own phone.`)) return;
    const r = await fetch(`/desk/api/people/${p.id}/earlier`, { method: "POST" });
    if (!r.ok) return toast(await r.text());
    peopleList = (await r.json()).people;
    gotPeople();
    toast(`${p.name} has its earlier chat back`);
  };
  $("personBar").addEventListener("click", async (e) => {
    const b = e.target.closest("[data-act]"), p = peopleList.find((x) => x.id === person);
    if (!b || !p) return;
    const act = b.dataset.act;
    if (act === "all") return openChat(null);
    if (act === "earlier") return giveBack(p);
    if (act === "open") return void fetch(`/desk/api/people/${p.id}/open`, { method: "POST" });
    if (act === "clear" && !confirm(`Delete this chat${p.active ? ` here and on ${p.name}` : ""}? Files you received stay in your Tonefer folder.`)) return;
    if (act === "remove" && !confirm(`Remove ${p.name}? It's disconnected now and needs a new code to come back. Other phones stay connected.`)) return;
    const r = act === "clear" ? await fetch(`/desk/api/people/${p.id}/clear`, { method: "POST" }) : await fetch(`/desk/api/people/${p.id}`, { method: "DELETE" });
    if (!r.ok) return toast(await r.text());
    peopleList = (await r.json()).people;
    gotPeople();
    toast(act === "clear" ? "Chat deleted" : `${p.name} is removed`);
  });
  // A phone has just connected for the first time.
  async function joined(m) {
    phoneNames[m.id] = m.name;
    wantPair = false; layout(); loadPair(true);
    ping();
    await new Promise((r) => setTimeout(r, 900));      // it says its name a moment after connecting
    const name = nameOf(m.id);
    toast(`${name} connected, with an empty chat`);
    if (!m.earlier) return;
    const el = document.createElement("div");
    el.className = "ask";
    el.innerHTML = `<span></span><button class="btn" data-a="yes">Give it back</button><button class="btn ghost" data-a="no">No</button>`;
    el.querySelector("span").textContent = `${name} was connected before. Is it your own phone? Then give it its earlier chat.`;
    el.querySelector("span").style.whiteSpace = "normal";
    el.querySelector('[data-a="no"]').onclick = () => el.remove();
    el.querySelector('[data-a="yes"]').onclick = async () => {
      await loadPeople();
      const p = peopleList.find((x) => x.id === m.id);
      if (p && p.earlier) await giveBack(p);
      el.remove();
    };
    $("asks").appendChild(el);
  }
  loadPeople();
  function drawStorage(rows) {
    const max = Math.max(1, ...rows.filter((r) => r.id !== "disk").map((r) => r.bytes));
    $("storage").innerHTML = rows.map((r) => {
      const clear = r.id === "thumbs" || r.id === "partial" ? `<button class="btn ghost" data-clear="${r.id}">Clear</button>` : "";
      const sub = r.id === "disk" ? `of ${T.size(r.total || 0)}` : r.id === "history" ? `${r.files} message${r.files === 1 ? "" : "s"}` : `${r.files} file${r.files === 1 ? "" : "s"}`;
      const bar = r.id === "disk" ? "" : `<div class="bar"><i style="width:0" data-w="${Math.round((100 * r.bytes) / max)}"></i></div>`;
      return `<li><span>${T.esc(r.label)}</span><b>${T.size(r.bytes)}</b>${bar}<small title="${T.esc(r.path)}">${sub}${clear}</small></li>`;
    }).join("");
    requestAnimationFrame(() => $("storage").querySelectorAll(".bar i").forEach((i) => { i.style.width = i.dataset.w + "%"; }));
  }
  $("storage").addEventListener("click", async (e) => {
    const b = e.target.closest("[data-clear]");
    if (!b) return;
    const r = await fetch(`/desk/api/storage/${b.dataset.clear}/clear`, { method: "POST" });
    if (!r.ok) return toast(await r.text());
    drawStorage((await r.json()).storage);
    toast("Cleared");
  });
  loadSettings();
  setInterval(async () => {
    if (document.hidden) return;
    try { drawStorage((await (await fetch("/desk/api/settings")).json()).storage); } catch (_) {}
  }, 60000);

  // ---- who is there, guest codes, "Send to" ----
  const openQr = {};   // guest code id -> QR svg currently shown
  function setPhones(m) {
    people = m.people || [];
    codes = m.codes || [];
    people.forEach((p) => { phoneNames[p.id] = p.name; });
    $("movedBar").hidden = !m.moved || movedSeen;
    drawGuests();
    fillSendTo();
  }
  let movedSeen = false;
  $("movedOk").onclick = () => { movedSeen = true; $("movedBar").hidden = true; };
  function drawGuests() {
    const box = $("guestList");
    box.innerHTML = "";
    const left = (t) => { const h = Math.max(0, (t - Date.now()) / 3600000); return h >= 1 ? Math.round(h) + " h" : Math.round(h * 60) + " min"; };
    for (const g of [...codes.map((c) => ({ ...c, waiting: true })), ...people.filter((p) => p.guest)]) {
      const el = document.createElement("div");
      el.className = "guest";
      el.innerHTML = `<div class="head"><i class="dot ${g.online ? "on" : ""}"></i><b></b></div>
        <div class="sub">${g.waiting ? "Waiting for them to scan" : g.online ? "Connected" : "Not here right now"} · ends in ${left(g.expires)}</div>
        ${g.waiting && openQr[g.id] ? `<div class="qr">${openQr[g.id]}</div>` : ""}
        <div class="row">${g.waiting ? `<button class="btn ghost" data-a="qr">${openQr[g.id] ? "Hide code" : "Show code"}</button>` : ""}<button class="btn ghost danger" data-a="end">End now</button></div>`;
      el.querySelector("b").textContent = g.name;
      const qr = el.querySelector('[data-a="qr"]');
      if (qr) qr.onclick = async () => {
        if (openQr[g.id]) delete openQr[g.id];
        else {
          const r = await fetch(`/desk/api/guest/${g.id}` + (userChoseIp ? "?ip=" + encodeURIComponent(userChoseIp) : ""));
          if (!r.ok) return toast(await r.text());
          const d = await r.json();
          if (!d.svg) return toast("Connect the laptop to the hotspot first");
          openQr[g.id] = d.svg;
        }
        drawGuests();
      };
      el.querySelector('[data-a="end"]').onclick = async () => {
        delete openQr[g.id];
        await fetch(`/desk/api/people/${g.id}`, { method: "DELETE" });
        toast(`${g.name} is disconnected`);
      };
      box.appendChild(el);
    }
  }

  // Who gets what you send. An open chat decides it; with one phone there is nothing to choose.
  // Otherwise it is always a visible choice, so nothing goes to a friend by accident.
  let chosen = "";   // picked by hand; a receiver that was only the default doesn't stick when a second phone joins
  function fillSendTo() {
    const sel = $("toSel"), keep = chosen;
    const open = people.find((p) => p.id === person);
    const on = people.filter((p) => p.online);
    sel.innerHTML = "";
    if (!open) sel.add(new Option("Choose…", ""));
    for (const p of open ? [open] : people) sel.add(new Option(p.name + (p.guest ? " · guest" : "") + (p.online ? "" : " · gets it later"), p.id));
    if (!open && on.length > 1) sel.add(new Option(`Everyone connected (${on.length})`, "all"));
    sel.value = open ? open.id : people.length === 1 ? people[0].id : [...sel.options].some((o) => o.value === keep) ? keep : "";
    $("sendTo").hidden = people.length < 2 && !open;
    ta.placeholder = sel.value && sel.value !== "all" ? `Note to ${nameOf(sel.value)}…` : sel.value ? "Note to everyone connected…" : "Type a note…";
  }
  $("toSel").onchange = () => { chosen = $("toSel").value; fillSendTo(); };
  /** Resolves to a chat id or "all", asking when it isn't clear. Null = nothing was chosen. */
  function pickTarget() {
    if ($("toSel").value) return Promise.resolve($("toSel").value);
    if (!people.length) { toast("Connect a phone first"); wantPair = true; layout(); loadPair(true); return Promise.resolve(null); }
    return new Promise((res) => {
      const on = people.filter((p) => p.online), box = $("whoList");
      box.innerHTML = people.map((p) => {
        const a = T.avatar(p.name, p.id);
        return `<li data-id="${T.esc(p.id)}" tabindex="0" role="button"><span class="av ${a.tone === "accent" ? "" : a.tone} ${p.online ? "on" : ""}">${T.esc(a.ini)}</span><b>${T.esc(p.name)}</b><small>${p.online ? "here now" : "gets it when it connects"}</small></li>`;
      }).join("") + (on.length > 1 ? `<li data-id="all" tabindex="0" role="button"><span class="av glow">${on.length}</span><b>Everyone connected</b><small>${on.map((p) => T.esc(p.name)).join(", ")}</small></li>` : "");
      const done = (v) => { $("who").hidden = true; window.removeEventListener("keydown", esc, true); if (v) { chosen = v; fillSendTo(); } res(v); };
      const esc = (e) => { if (e.key === "Escape") { e.stopPropagation(); done(null); } };
      box.onclick = (e) => { const li = e.target.closest("[data-id]"); if (li) done(li.dataset.id); };
      box.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); const li = e.target.closest("[data-id]"); if (li) done(li.dataset.id); } };
      $("whoCancel").onclick = () => done(null);
      window.addEventListener("keydown", esc, true);
      $("who").hidden = false;
      box.firstElementChild.focus();
    });
  }
  window.pickTarget = pickTarget;
  window.targetName = (to) => (to === "all" ? "everyone connected" : nameOf(to));
  $("guestForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const r = await fetch("/desk/api/guest" + (userChoseIp ? "?ip=" + encodeURIComponent(userChoseIp) : ""), {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: $("guestName").value }),
    });
    if (!r.ok) return toast(await r.text());
    const d = await r.json();
    $("guestName").value = "";
    if (d.svg) openQr[d.id] = d.svg;
    drawGuests();
    toast(d.svg ? `Ask ${d.name} to scan the code` : "Connect the laptop to the hotspot, then press Show code");
  });

  // ---- where received files are saved ----
  let saveAsk = false;
  function showSave(d) {
    saveAsk = d.ask;
    $("savePath").textContent = d.dir;
    $("savePath").title = d.dir;
    $("saveReset").hidden = !d.custom;
    $("saveAsk").checked = d.ask;
  }
  async function setSave(body) {
    const r = await fetch("/desk/api/save-location", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (r.status === 501) {
      const typed = prompt("Folder to save received files in (full path):", $("savePath").textContent);
      if (typed) return setSave({ dir: typed });
      return;
    }
    if (!r.ok) return toast(await r.text());
    showSave(await r.json());
  }
  fetch("/desk/api/save-location").then((r) => r.json()).then(showSave).catch(() => {});
  $("saveChange").onclick = () => setSave({ pick: true });
  $("saveReset").onclick = () => setSave({ reset: true });
  $("saveAsk").onchange = (e) => setSave({ ask: e.target.checked });

  // With "ask" on, each file from a phone gets a bar: pick a folder for it, or leave it where it is.
  function askWhere(item) {
    if (!saveAsk) return;
    const el = document.createElement("div");
    el.className = "ask";
    el.innerHTML = `<span></span><button class="btn" data-a="pick">Choose folder…</button><button class="btn ghost" data-a="keep">Keep in Tonefer folder</button>`;
    el.querySelector("span").textContent = `Where should ${item.name} go?`;
    el.querySelector('[data-a="keep"]').onclick = () => el.remove();
    el.querySelector('[data-a="pick"]').onclick = async () => {
      let r = await fetch(`/desk/api/move/${item.id}`, { method: "POST" });
      if (r.status === 501) {
        const typed = prompt(`Folder to save ${item.name} in (full path):`);
        if (!typed) return;
        r = await fetch(`/desk/api/move/${item.id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ dir: typed }) });
      }
      if (!r.ok) return toast(await r.text());
      const d = await r.json();
      if (d.cancelled) return;
      el.remove();
      toast(`Saved to ${d.dir}`);
    };
    $("asks").appendChild(el);
  }

  // ---- side actions ----
  $("folder").onclick = async () => {
    const d = await (await fetch("/desk/api/open-folder", { method: "POST" })).json();
    toast("Files are in " + d.path);
  };
  $("repair").onclick = async () => {
    if (!confirm("Disconnect every phone? Each needs a new code to come back. Chats stay on this laptop.")) return;
    await fetch("/desk/api/repair", { method: "POST" });
    wantPair = true; layout(); loadPair(true);
    toast("All phones disconnected. New code ready");
  };
  $("clear").onclick = async () => {
    if (!confirm("Delete every chat, here and on all phones? Files stay in your Tonefer folder.")) return;
    await fetch("/desk/api/clear", { method: "POST" });
  };

  // ---- viewer ----
  let viewing;
  function openViewer(item) {
    viewing = item;
    $("viewerImg").src = `/desk/file/${item.id}`;
    $("viewer").classList.add("open");
  }
  const closeViewer = () => $("viewer").classList.remove("open");
  $("viewerClose").onclick = closeViewer;
  $("viewer").onclick = (e) => { if (e.target === $("viewer")) closeViewer(); };
  $("viewerSave").onclick = () => opts.download(viewing);
  window.addEventListener("keydown", (e) => { if (e.key === "Escape") closeViewer(); });

  // ---- speedometer: real bytes/second measured by the laptop during each transfer ----
  const MAX_MBPS = 100;
  const R = 110, CX = 140, CY = 140, ARC = Math.PI * R;
  const frac = (mbps) => Math.min(1, Math.log10(1 + Math.max(0, mbps)) / Math.log10(1 + MAX_MBPS));
  (function drawGauge() {
    const ticks = [0, 1, 5, 10, 25, 50, 100].map((v) => {
      const th = Math.PI * (1 - frac(v));
      const p = (r) => [CX + r * Math.cos(th), CY - r * Math.sin(th)];
      const [x1, y1] = p(92), [x2, y2] = p(99), [lx, ly] = p(131);
      return `<line class="tick" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/><text class="ticklabel" x="${lx}" y="${ly + 3}">${v}</text>`;
    }).join("");
    $("gauge").innerHTML = `<svg viewBox="0 -6 280 160" aria-label="Transfer speed">
      <path class="track" d="M ${CX - R} ${CY} A ${R} ${R} 0 0 1 ${CX + R} ${CY}"/>
      <path class="fill" id="gFill" d="M ${CX - R} ${CY} A ${R} ${R} 0 0 1 ${CX + R} ${CY}" stroke-dasharray="${ARC}" stroke-dashoffset="${ARC}"/>
      ${ticks}
      <g class="needle" id="gNeedle" style="transform: rotate(-90deg)"><line x1="${CX}" y1="${CY}" x2="${CX}" y2="${CY - 84}"/></g>
      <circle class="hub" cx="${CX}" cy="${CY}" r="7"/></svg>`;
  })();

  const fmt = (bps) => {
    const mb = bps / 1e6;
    return mb >= 100 ? mb.toFixed(0) : mb >= 10 ? mb.toFixed(1) : mb.toFixed(2);
  };
  function setNeedle(bps) {
    const f = frac(bps / 1e6);
    $("gNeedle").style.transform = `rotate(${-90 + 180 * f}deg)`;
    $("gFill").setAttribute("stroke-dashoffset", String(ARC * (1 - f)));
    $("speedValue").textContent = fmt(bps);
  }
  let idleTimer;
  const live = {};
  function onRate(m) {
    clearTimeout(idleTimer);
    const dir = m.dir === "in" ? "Phone → laptop" : "Laptop → phone";
    const name = m.label === "Speed test" ? "speed test" : m.label;
    if (!m.done) {
      live[m.id] = m;
      setNeedle(m.bps);
      const pct = m.total ? Math.round(100 * m.bytes / m.total) : 0;
      $("speedWhat").textContent = `${dir} · ${name} · ${pct}%`;
    } else {
      delete live[m.id];
      // Small transfers finish before TCP gets up to speed; only big ones say much about the link.
      const meaningful = m.bytes >= 512 * 1024;
      const stat = m.dir === "in" ? "statIn" : "statOut";
      if (meaningful || m.label === "Speed test") $(stat).textContent = fmt(m.bps) + " MB/s";
      setNeedle(m.bps);
      $("speedWhat").textContent = `${dir} · ${name} · avg ${fmt(m.bps)} MB/s in ${(m.seconds || 0).toFixed(1)} s`;
      idleTimer = setTimeout(() => { if (!Object.keys(live).length) setNeedle(0); }, 2500);
      if (m.label === "Speed test" && m.dir === "in") {
        $("speedTest").disabled = false;
        $("speedTest").textContent = "Run speed test";
        toast(`Speed test: ↓ ${$("statOut").textContent} · ↑ ${$("statIn").textContent}`);
      }
    }
  }
  $("speedTest").onclick = async () => {
    const r = await fetch("/desk/api/speedtest", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ to: $("toSel").value }) });
    if (!r.ok) { toast(await r.text()); return; }
    $("speedTest").disabled = true;
    $("speedTest").textContent = "Testing… 16 MB each way";
    setTimeout(() => { $("speedTest").disabled = false; $("speedTest").textContent = "Run speed test"; }, 60000);
  };

  // ---- auto-join hotspot ----
  async function loadHotspot() {
    let d;
    try { d = await (await fetch("/desk/api/hotspot")).json(); } catch (_) { return; }
    const sel = $("hsName");
    const names = [...new Set([...(d.saved || []), d.name].filter(Boolean))];
    if (document.activeElement !== sel) {
      sel.innerHTML = `<option value="">Choose your phone's hotspot…</option>` +
        names.map((n) => `<option ${n === d.name ? "selected" : ""}>${T.esc(n)}</option>`).join("");
    }
    $("hsOn").checked = !!d.enabled && !!d.name;
    $("hsStatus").textContent = d.name
      ? (d.status || (d.current === d.name ? `Connected to ${d.name}` : `Watching for ${d.name}`))
      : names.length ? "Pick the hotspot once. The laptop then joins it whenever it's on."
      : "Join your phone's hotspot once from the Wi‑Fi menu, then pick it here.";
  }
  async function saveHotspot() {
    await fetch("/desk/api/hotspot", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: $("hsName").value, enabled: $("hsOn").checked }),
    });
    loadHotspot();
  }
  $("hsName").onchange = () => { if ($("hsName").value) $("hsOn").checked = true; saveHotspot(); };
  $("hsOn").onchange = saveHotspot;
  loadHotspot();
  setInterval(loadHotspot, 5000);

  // ---- tabs: Transfers | Instructions ----
  function showTab(name) {
    if (!["transfers", "gallery", "backup", "help"].includes(name)) name = "transfers";
    const map = { transfers: ["paneTransfers", "tabTransfers", "menuTransfers"], gallery: ["paneGallery", "tabGallery", "menuGallery"], backup: ["paneBackup", "tabBackup", "menuBackup"], help: ["paneHelp", "tabHelp", "menuHelp"] };
    for (const [k, [pane, tab, menu]] of Object.entries(map)) {
      $(pane).hidden = k !== name;
      $(tab).setAttribute("aria-selected", String(k === name));
      $(menu).classList.toggle("on", k === name);
    }
    try { localStorage.setItem("tonefer.tab", name); } catch (_) {}
    document.body.classList.toggle("wide", name === "gallery" || name === "backup");
    if (name === "transfers") {
      ta.focus();
      // The chat had no height while hidden: land on the newest message again.
      requestAnimationFrame(() => sticky.update(false, 0));
    }
    if (name === "gallery" && window.Gallery) window.Gallery.show();
    if (window.PhoneBackup) window.PhoneBackup.visible(name === "backup");
  }
  window.showTab = showTab;
  $("tabTransfers").onclick = $("menuTransfers").onclick = () => showTab("transfers");
  $("tabGallery").onclick = $("menuGallery").onclick = () => showTab("gallery");
  $("tabBackup").onclick = $("menuBackup").onclick = () => showTab("backup");
  $("tabHelp").onclick = $("menuHelp").onclick = () => showTab("help");
  window.addEventListener("keydown", (e) => {
    if (e.key === "F1") { e.preventDefault(); showTab($("paneHelp").hidden ? "help" : "transfers"); }
  });
  document.querySelectorAll(".toc a").forEach((a) => a.addEventListener("click", (e) => {
    e.preventDefault();
    document.querySelector(a.getAttribute("href")).scrollIntoView({ behavior: "smooth" });
  }));
  let savedTab = "transfers";
  try { savedTab = localStorage.getItem("tonefer.tab") || "transfers"; } catch (_) {}

  layout();
  loadPair(true);
  showTab(savedTab);
  window.addEventListener("load", () => {
    if (savedTab === "gallery" && window.Gallery) window.Gallery.show();
    if (window.PhoneBackup) window.PhoneBackup.visible(savedTab === "backup");
  });
  ta.focus();
})();
