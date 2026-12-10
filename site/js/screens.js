// Draws the Tonefer app UI (its dark "Moss" theme) onto canvases. The 3D phone and laptop use these
// canvases as their screen textures, so what you see on the devices is the real app layout.

const C = {
  bg: '#0f1914', panel: '#15221b', sunk: '#1c2b23', ink: '#e5ede2', muted: '#93a596',
  line: 'rgba(229,237,226,.10)', lineStrong: 'rgba(229,237,226,.24)',
  accent: '#a7cfa9', accentSoft: 'rgba(167,207,169,.14)', mine: '#2c5a44', mineInk: '#eef6f0',
  mineMuted: 'rgba(238,246,240,.66)', warm: '#e8a48c', glow: '#f2bb68', qr: '#dfe7dc',
};

// The website's theme picker swaps these (see themes.js); the screens redraw on the next frame.
export function setScreenColors(colors) { Object.assign(C, colors); }
const FONT = '"Plex Mono", ui-monospace, Menlo, monospace';
const f = (px, w = 400) => `${w} ${px}px ${FONT}`;

// QR code for https://pankqx.github.io/tonefer/ (29 x 29). Scan the laptop screen and it opens this site.
const QR_N = 29;
const QR = '1111111010001010001000111111110000010001010001000101000001101110101000011110010010111011011101010001100011100101110110111010001000000001001011101100000101010011111100010000011111111010101010101010111111100000000100100000000100000000110100110100000100000111011011010000111001100011100100001001101010010100100111100011011000111000101011111100111010100110001000001100010010110110100101001100101010100111001000011001111011001000000100111001110000001110000111100001100010010010110000010100011001110110101011100110001111100110001010011101110111100111100010110011101110101101000111001101111010110101100011001111111110000000000010101000010001100111111110110101000011101010001100000100100000111111000111011011101001110010101011111101010111010100010001100111101011101110100010111001111100101001000001010100111110001111001111111110110101100000010101100';

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const easeOut = (t) => 1 - Math.pow(1 - t, 3);

function rr(ctx, x, y, w, h, r) {
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x, y, w, h, r);
  else ctx.rect(x, y, w, h);
}

// Tonefer's mark: two arrows passing each other (same path as web/static/icon.svg).
export function drawArrows(ctx, x, y, s, color, width = 7) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(s / 100, s / 100);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'square';
  ctx.beginPath();
  ctx.moveTo(20, 38); ctx.lineTo(76, 38); ctx.moveTo(62, 24); ctx.lineTo(76, 38); ctx.lineTo(62, 52);
  ctx.moveTo(80, 62); ctx.lineTo(24, 62); ctx.moveTo(38, 48); ctx.lineTo(24, 62); ctx.lineTo(38, 76);
  ctx.stroke();
  ctx.restore();
}

function logoDot(ctx, cx, cy, r) {
  ctx.fillStyle = C.accent;
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
  drawArrows(ctx, cx - r, cy - r, r * 2, C.bg, 9);
}

function drawQR(ctx, x, y, size, color = '#0f1914') {
  const m = size / QR_N;
  ctx.fillStyle = color;
  for (let r = 0; r < QR_N; r++) {
    for (let c = 0; c < QR_N; c++) {
      if (QR[r * QR_N + c] === '1') ctx.fillRect(x + c * m, y + r * m, Math.ceil(m), Math.ceil(m));
    }
  }
}

// A "photo" for the transfers: a dusk over hills, drawn once.
let photoCache = null;
function photo() {
  if (photoCache) return photoCache;
  const c = document.createElement('canvas');
  c.width = 640; c.height = 400;
  const x = c.getContext('2d');
  const sky = x.createLinearGradient(0, 0, 0, 400);
  sky.addColorStop(0, '#22433a'); sky.addColorStop(0.5, '#7d9a78'); sky.addColorStop(0.78, '#f2bb68'); sky.addColorStop(1, '#f7dba3');
  x.fillStyle = sky; x.fillRect(0, 0, 640, 400);
  x.fillStyle = 'rgba(255,246,222,.92)';
  x.beginPath(); x.arc(420, 250, 58, 0, Math.PI * 2); x.fill();
  const hills = [['#3e6a50', 255, 0.9], ['#25493a', 290, 1.4], ['#12291f', 330, 2.1]];
  hills.forEach(([col, base, k], i) => {
    x.fillStyle = col;
    x.beginPath(); x.moveTo(0, 400);
    for (let px = 0; px <= 640; px += 16) x.lineTo(px, base + Math.sin(px / (90 + i * 30) + i * 2) * 26 * k - Math.cos(px / 37 + i) * 6);
    x.lineTo(640, 400); x.closePath(); x.fill();
  });
  for (let i = 0; i < 14; i++) {
    x.fillStyle = `rgba(255,250,235,${Math.random() * 0.5})`;
    x.fillRect(Math.random() * 640, Math.random() * 150, 2, 2);
  }
  photoCache = c;
  return c;
}

function wrap(ctx, text, maxW) {
  const words = text.split(' ');
  const lines = [];
  let line = '';
  for (const w of words) {
    const t = line ? line + ' ' + w : w;
    if (ctx.measureText(t).width > maxW && line) { lines.push(line); line = w; } else line = t;
  }
  if (line) lines.push(line);
  return lines;
}

// The conversation used in the story. `o` is where an item starts.
export const ITEMS = [
  { k: 'note', o: 'laptop', text: 'Slides for tomorrow, coming over', time: '12:41 AM' },
  { k: 'file', o: 'laptop', name: 'pitch-deck.pdf', size: '4.2 MB', ext: 'PDF', time: '12:41 AM' },
  { k: 'photo', o: 'phone', name: 'IMG_2041.jpg', size: '3.1 MB', time: '12:42 AM' },
  { k: 'note', o: 'phone', text: 'Got them. Sending the trip folder', time: '12:42 AM' },
  { k: 'file', o: 'phone', name: 'Goa trip.zip', size: '312 files · 2.4 GB', ext: 'ZIP', time: '12:43 AM' },
];

// Measures and draws one bubble. side: 'left' | 'right'. Returns its height.
function bubble(ctx, item, x, y, maxW, s, side, mine, draw, progress) {
  const pad = 16 * s;
  const metaH = 28 * s;
  let w, h;
  ctx.font = f(19 * s);
  let lines = [];
  if (item.k === 'note') {
    lines = wrap(ctx, item.text, maxW - pad * 2);
    w = Math.max(...lines.map((l) => ctx.measureText(l).width)) + pad * 2;
    w = Math.max(w, 230 * s);
    h = pad + lines.length * 28 * s + metaH + pad * 0.6;
  } else if (item.k === 'photo') {
    w = Math.min(maxW, 400 * s);
    h = w * 0.58 + metaH + pad * 1.2;
  } else {
    w = Math.min(maxW, 360 * s);
    h = 92 * s + metaH * 0.4;
  }
  if (progress !== undefined && progress < 1) h += 26 * s;
  if (!draw) return h;

  const bx = side === 'right' ? x + maxW - w : x;
  ctx.fillStyle = mine ? C.mine : C.sunk;
  rr(ctx, bx, y, w, h, 18 * s); ctx.fill();

  const ink = mine ? C.mineInk : C.ink;
  const muted = mine ? C.mineMuted : C.muted;
  const meta = (my) => {
    ctx.font = f(13 * s, 600);
    ctx.fillStyle = muted;
    ctx.fillText(`${mine ? 'YOU' : item.o === 'phone' ? 'PHONE' : 'LAPTOP'} · ${item.time}${item.size && item.k === 'photo' ? ' · ' + item.size : ''}`, bx + pad, my);
  };

  if (item.k === 'note') {
    ctx.font = f(19 * s);
    ctx.fillStyle = ink;
    lines.forEach((l, i) => ctx.fillText(l, bx + pad, y + pad + 20 * s + i * 28 * s));
    meta(y + pad + lines.length * 28 * s + 18 * s);
  } else if (item.k === 'photo') {
    const iw = w - 12 * s, ih = iw * 0.58;
    ctx.save();
    rr(ctx, bx + 6 * s, y + 6 * s, iw, ih, 14 * s); ctx.clip();
    ctx.drawImage(photo(), bx + 6 * s, y + 6 * s, iw, ih);
    ctx.restore();
    meta(y + ih + 34 * s);
  } else {
    ctx.fillStyle = mine ? 'rgba(230,241,239,.14)' : C.panel;
    rr(ctx, bx + pad, y + pad, 58 * s, 58 * s, 12 * s); ctx.fill();
    ctx.font = f(14 * s, 600);
    ctx.fillStyle = mine ? C.mineInk : C.accent;
    ctx.textAlign = 'center';
    ctx.fillText(item.ext, bx + pad + 29 * s, y + pad + 34 * s);
    ctx.textAlign = 'left';
    ctx.font = f(19 * s, 500);
    ctx.fillStyle = ink;
    ctx.fillText(item.name, bx + pad + 74 * s, y + pad + 24 * s);
    ctx.font = f(15 * s);
    ctx.fillStyle = muted;
    ctx.fillText(item.size, bx + pad + 74 * s, y + pad + 50 * s);
  }

  if (progress !== undefined && progress < 1) {
    const py = y + h - 22 * s;
    ctx.fillStyle = mine ? 'rgba(230,241,239,.18)' : C.line;
    ctx.fillRect(bx + pad, py, w - pad * 2, 4 * s);
    ctx.fillStyle = mine ? C.mineInk : C.accent;
    ctx.fillRect(bx + pad, py, (w - pad * 2) * progress, 4 * s);
    ctx.font = f(11 * s, 600);
    ctx.fillStyle = muted;
    ctx.fillText(`${Math.round(progress * 100)}% · SEALED · ${(14 + Math.sin(progress * 9) * 4).toFixed(1)} MB/s`, bx + pad, py - 6 * s);
  }
  return h;
}

// Lays out a conversation from the bottom up (newest at the bottom), like the app.
function conversation(ctx, list, x, top, bottom, width, s, viewer) {
  let y = bottom;
  for (let i = list.length - 1; i >= 0; i--) {
    const { item, t, progress } = list[i];
    const mine = item.o === viewer;
    const side = mine ? 'right' : 'left';
    const maxW = width * 0.7;
    const bxOff = side === 'right' ? width - maxW : 0;
    const h = bubble(ctx, item, x + bxOff, 0, maxW, s, side, mine, false, progress);
    y -= h;
    if (y < top - 40) break;
    const e = easeOut(clamp(t));
    ctx.save();
    ctx.globalAlpha = e;
    ctx.translate(0, (1 - e) * 30 * s);
    bubble(ctx, item, x + bxOff, y, maxW, s, side, mine, true, progress);
    ctx.restore();
    y -= 14 * s;
  }
}

class Screen {
  constructor(w, h, scale, THREE) {
    this.w = w; this.h = h; this.s = scale;
    this.canvas = document.createElement('canvas');
    this.canvas.width = Math.round(w * scale);
    this.canvas.height = Math.round(h * scale);
    this.ctx = this.canvas.getContext('2d');
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 8;
    this.sig = '';
  }
  begin(sig) {
    if (sig === this.sig) return false;
    this.sig = sig;
    const { ctx } = this;
    ctx.setTransform(this.s, 0, 0, this.s, 0, 0);
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    return true;
  }
  end(power = 1) {
    if (power < 1) {
      this.ctx.fillStyle = `rgba(0,0,0,${1 - power})`;
      this.ctx.fillRect(0, 0, this.w, this.h);
    }
    this.texture.needsUpdate = true;
  }
}

// ---------------------------------------------------------------- laptop (1280 x 800)

export class LaptopScreen extends Screen {
  constructor(THREE) { super(1280, 800, 1.25, THREE); }

  // st: { power, mode:'pair'|'chat', scan, scanned, items:[{item,t,progress}], speed, ripple, time }
  draw(st) {
    const sig = [st.power.toFixed(2), st.mode, st.scan.toFixed(3), st.scanned.toFixed(2), st.speed.toFixed(1), st.ripple.toFixed(2),
      st.items.map((i) => `${i.t.toFixed(2)}:${(i.progress ?? 1).toFixed(2)}`).join(',')].join('|');
    if (!this.begin(sig)) return;
    const { ctx } = this;
    ctx.fillStyle = C.bg;
    ctx.fillRect(0, 0, 1280, 800);
    this.topbar(st);
    if (st.mode === 'pair') this.pair(st); else this.chat(st);
    this.end(st.power);
  }

  topbar(st) {
    const { ctx } = this;
    logoDot(ctx, 46, 38, 18);
    ctx.font = f(22, 600); ctx.fillStyle = C.ink; ctx.fillText('tonefer', 76, 46);
    ctx.fillStyle = C.ink; rr(ctx, 196, 19, 142, 38, 19); ctx.fill();
    ctx.font = f(14, 500); ctx.fillStyle = C.bg; ctx.fillText('TRANSFERS', 222, 43);
    ctx.strokeStyle = C.lineStrong; ctx.lineWidth = 1.5; rr(ctx, 348, 19, 172, 38, 19); ctx.stroke();
    ctx.fillStyle = C.ink; ctx.fillText('INSTRUCTIONS', 372, 43);
    const on = st.mode === 'chat' || st.scanned > 0.5;
    ctx.strokeStyle = on ? C.accent : C.lineStrong;
    rr(ctx, 930, 19, 214, 38, 19); ctx.stroke();
    ctx.fillStyle = on ? C.accent : C.warm;
    ctx.beginPath(); ctx.arc(952, 38, 5, 0, 7); ctx.fill();
    ctx.font = f(14); ctx.fillStyle = C.ink; ctx.fillText(on ? 'phone connected' : 'no phone yet', 968, 43);
    ctx.fillStyle = C.muted; ctx.fillText('12:42 AM', 1162, 43);
  }

  panel(x, y, w, h, title, dot) {
    const { ctx } = this;
    ctx.fillStyle = C.panel; rr(ctx, x, y, w, h, 16); ctx.fill();
    ctx.strokeStyle = C.line; ctx.lineWidth = 1.5; rr(ctx, x, y, w, h, 16); ctx.stroke();
    if (!title) return;
    ctx.fillStyle = dot; ctx.fillRect(x + 20, y + 22, 9, 9);
    ctx.font = f(13, 500); ctx.fillStyle = C.muted; ctx.fillText(title, x + 42, y + 31);
    ctx.fillStyle = C.line; ctx.fillRect(x, y + 50, w, 1.5);
  }

  pair(st) {
    const { ctx } = this;
    this.panel(28, 78, 340, 694, 'PAIR A PHONE', C.warm);
    // QR on a light tile
    const qx = 52, qy = 150, qs = 292;
    ctx.fillStyle = C.qr; ctx.fillRect(qx, qy, qs, qs);
    ctx.globalAlpha = 1 - st.scanned * 0.75;
    drawQR(ctx, qx + 18, qy + 18, qs - 36);
    ctx.globalAlpha = 1;
    if (st.scan > 0 && st.scanned < 1) {
      const ly = qy + 10 + (qs - 20) * st.scan;
      const g = ctx.createLinearGradient(0, ly - 40, 0, ly + 4);
      g.addColorStop(0, 'rgba(167,207,169,0)'); g.addColorStop(1, 'rgba(167,207,169,.5)');
      ctx.fillStyle = g; ctx.fillRect(qx, ly - 40, qs, 44);
      ctx.fillStyle = C.accent; ctx.fillRect(qx - 6, ly, qs + 12, 3);
    }
    if (st.scanned > 0) {
      const e = easeOut(st.scanned);
      ctx.fillStyle = `rgba(167,207,169,${0.92 * e})`;
      ctx.beginPath(); ctx.arc(qx + qs / 2, qy + qs / 2, 54 * e, 0, 7); ctx.fill();
      ctx.strokeStyle = C.bg; ctx.lineWidth = 9; ctx.lineCap = 'square';
      ctx.beginPath(); ctx.moveTo(qx + qs / 2 - 22, qy + qs / 2 + 2); ctx.lineTo(qx + qs / 2 - 6, qy + qs / 2 + 18); ctx.lineTo(qx + qs / 2 + 24, qy + qs / 2 - 14);
      ctx.globalAlpha = e; ctx.stroke(); ctx.globalAlpha = 1;
    }
    ctx.font = f(15); ctx.fillStyle = C.muted; ctx.fillText('or type', 52, 476);
    ctx.fillStyle = C.accentSoft; ctx.fillRect(122, 456, 160, 28);
    ctx.fillStyle = C.ink; ctx.fillText('10.42.0.15:8765', 130, 476);
    const steps = [['Phone hotspot on', 'Settings → Hotspot.'], ['Laptop joined it', 'Picks your hotspot by itself.'], ['Scan with the phone', 'The key rides in the #fragment.']];
    steps.forEach(([a, b], i) => {
      const y = 516 + i * 84;
      ctx.fillStyle = C.line; ctx.fillRect(52, y - 12, 292, 1.5);
      const done = i < 2 || st.scanned > 0.5;
      ctx.strokeStyle = done ? C.accent : C.lineStrong; ctx.lineWidth = 2; ctx.strokeRect(52, y + 6, 20, 20);
      if (done) { ctx.fillStyle = C.accent; ctx.fillRect(56, y + 10, 12, 12); }
      ctx.font = f(16); ctx.fillStyle = C.ink; ctx.fillText(a, 86, y + 22);
      ctx.font = f(14); ctx.fillStyle = C.muted; ctx.fillText(b, 86, y + 46);
    });
    this.panel(388, 78, 864, 694);
    // empty state, like the app
    ctx.fillStyle = C.accent; ctx.fillRect(764, 270, 112, 56);
    ctx.fillStyle = C.warm; ctx.fillRect(854, 280, 26, 26);
    ctx.font = f(22, 600); ctx.fillStyle = C.ink; ctx.textAlign = 'center';
    ctx.fillText(st.scanned > 0.5 ? 'Phone connected.' : 'No transfers yet', 820, 376);
    ctx.fillStyle = C.warm; ctx.fillRect(808, 392, 24, 3);
    ctx.font = f(16); ctx.fillStyle = C.muted;
    ctx.fillText(st.scanned > 0.5 ? 'Anything you send shows up there instantly.' : 'Send a note or drop a photo. It lands on', 820, 426);
    if (st.scanned <= 0.5) ctx.fillText('your phone right away.', 820, 450);
    ctx.textAlign = 'left';
    this.input(412, 690, 816);
  }

  input(x, y, w) {
    const { ctx } = this;
    ctx.strokeStyle = C.accent; ctx.lineWidth = 1.5; rr(ctx, x, y, w, 58, 29); ctx.stroke();
    ctx.fillStyle = C.sunk; ctx.beginPath(); ctx.arc(x + 30, y + 29, 20, 0, 7); ctx.fill();
    ctx.fillStyle = C.ink; ctx.fillRect(x + 22, y + 28, 16, 2); ctx.fillRect(x + 29, y + 21, 2, 16);
    ctx.font = f(17); ctx.fillStyle = C.muted; ctx.fillText('Type a note for your phone…', x + 64, y + 35);
    ctx.fillStyle = C.mine; ctx.beginPath(); ctx.arc(x + w - 30, y + 29, 20, 0, 7); ctx.fill();
    ctx.strokeStyle = C.mineInk; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(x + w - 30, y + 38); ctx.lineTo(x + w - 30, y + 20); ctx.moveTo(x + w - 37, y + 27); ctx.lineTo(x + w - 30, y + 20); ctx.lineTo(x + w - 23, y + 27); ctx.stroke();
  }

  chat(st) {
    const { ctx } = this;
    this.panel(28, 78, 340, 250, 'CONNECTION', C.warm);
    // phone ⇄ laptop glyph
    ctx.strokeStyle = C.ink; ctx.lineWidth = 2.5;
    rr(ctx, 52, 150, 22, 38, 4); ctx.stroke();
    ctx.strokeRect(108, 152, 46, 30); ctx.beginPath(); ctx.moveTo(100, 188); ctx.lineTo(162, 188); ctx.stroke();
    drawArrows(ctx, 76, 152, 30, C.accent, 10);
    ctx.font = f(27, 600); ctx.fillStyle = C.ink; ctx.fillText('Phone connected.', 52, 236);
    ctx.font = f(15); ctx.fillStyle = C.muted;
    ctx.fillText('Anything you send shows up', 52, 268); ctx.fillText('there instantly.', 52, 292);

    this.panel(28, 344, 340, 428, 'TRANSFER SPEED', C.accent);
    const cx = 198, cy = 580, R = 118;
    const a0 = Math.PI * 0.8, a1 = Math.PI * 2.2;
    ctx.lineCap = 'round';
    ctx.strokeStyle = C.sunk; ctx.lineWidth = 16;
    ctx.beginPath(); ctx.arc(cx, cy, R, a0, a1); ctx.stroke();
    const frac = clamp(Math.log10(1 + st.speed) / 2);
    const an = a0 + (a1 - a0) * frac;
    ctx.strokeStyle = C.warm; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.arc(cx, cy, R - 22, a0, an); ctx.stroke();
    ctx.fillStyle = C.ink; ctx.beginPath(); ctx.arc(cx + Math.cos(an) * (R - 22), cy + Math.sin(an) * (R - 22), 8, 0, 7); ctx.fill();
    ctx.lineCap = 'butt';
    ctx.font = f(13); ctx.fillStyle = C.muted;
    [['0', 0], ['1', 0.15], ['10', 0.52], ['100', 1]].forEach(([l, k]) => {
      const a = a0 + (a1 - a0) * k;
      ctx.textAlign = 'center';
      ctx.fillText(l, cx + Math.cos(a) * (R + 26), cy + Math.sin(a) * (R + 26) + 4);
    });
    ctx.font = f(46, 600); ctx.fillStyle = C.ink;
    ctx.fillText(st.speed.toFixed(1), cx - 18, cy + 74);
    ctx.font = f(15); ctx.fillStyle = C.muted; ctx.fillText('MB/s', cx + 62, cy + 74);
    ctx.fillText(st.speed > 0.5 ? 'measured live · encrypted' : 'idle · measures real transfers', cx, cy + 108);
    ctx.textAlign = 'left';

    this.panel(388, 78, 864, 694);
    ctx.fillStyle = C.warm; ctx.fillRect(408, 100, 9, 9);
    ctx.strokeStyle = C.lineStrong; ctx.lineWidth = 1.5; rr(ctx, 430, 90, 120, 30, 15); ctx.stroke();
    ctx.font = f(13, 500); ctx.fillStyle = C.ink; ctx.fillText('TRANSFERS', 450, 110);
    ctx.fillStyle = C.muted; ctx.fillText('INSTRUCTIONS', 572, 110);
    ctx.fillStyle = C.line; ctx.fillRect(388, 128, 864, 1.5);

    ctx.save();
    ctx.beginPath(); ctx.rect(388, 130, 864, 548); ctx.clip();
    if (!st.items.length) {
      ctx.fillStyle = C.accent; ctx.fillRect(764, 300, 112, 56);
      ctx.fillStyle = C.warm; ctx.fillRect(854, 310, 26, 26);
      ctx.font = f(22, 600); ctx.fillStyle = C.ink; ctx.textAlign = 'center'; ctx.fillText('No transfers yet', 820, 406);
      ctx.font = f(16); ctx.fillStyle = C.muted; ctx.fillText('Drop anything here. It lands on your phone.', 820, 446);
      ctx.textAlign = 'left';
    } else {
      conversation(ctx, st.items, 420, 140, 672, 800, 1, 'laptop');
    }
    if (st.ripple > 0 && st.ripple < 1) {
      const e = easeOut(st.ripple);
      ctx.strokeStyle = `rgba(167,207,169,${1 - st.ripple})`;
      ctx.lineWidth = 6;
      ctx.beginPath(); ctx.arc(820, 420, 40 + e * 520, 0, 7); ctx.stroke();
      ctx.fillStyle = `rgba(167,207,169,${0.16 * (1 - st.ripple)})`;
      ctx.fillRect(388, 130, 864, 548);
    }
    ctx.restore();
    this.input(412, 690, 816);
  }
}

// ---------------------------------------------------------------- phone (600 x 1268)

export class PhoneScreen extends Screen {
  constructor(THREE) { super(600, 1268, 1.3, THREE); }

  // st: { mode:'welcome'|'scan'|'chat', scan (0..1 sweep), scanned, items, time }
  draw(st) {
    const sig = [st.mode, st.mode === 'scan' ? st.scan.toFixed(3) : 0, st.scanned.toFixed(2),
      st.items.map((i) => `${i.t.toFixed(2)}:${(i.progress ?? 1).toFixed(2)}`).join(',')].join('|');
    if (!this.begin(sig)) return;
    const { ctx } = this;
    ctx.fillStyle = C.bg; ctx.fillRect(0, 0, 600, 1268);
    if (st.mode === 'welcome') this.welcome();
    else if (st.mode === 'scan') this.scan(st);
    else this.chat(st);
    this.status(st.mode === 'scan');
    this.end(1);
  }

  status(light) {
    const { ctx } = this;
    ctx.font = f(20, 600); ctx.fillStyle = light ? '#fff' : C.ink; ctx.fillText('12:42', 40, 44);
    ctx.fillRect(500, 28, 40, 18);
    ctx.fillRect(541, 33, 4, 8);
    ctx.fillStyle = light ? '#000' : C.bg; ctx.fillRect(503, 31, 8, 12);
    ctx.fillStyle = light ? '#fff' : C.ink;
    [0, 1, 2, 3].forEach((i) => ctx.fillRect(438 + i * 10, 44 - (i + 1) * 4.5, 6, (i + 1) * 4.5));
  }

  welcome() {
    const { ctx } = this;
    ctx.fillStyle = 'rgba(230,227,222,.09)';
    for (let y = 30; y < 1268; y += 30) for (let x = 15; x < 600; x += 30) ctx.fillRect(x, y, 3, 3);
    const x = 36, y = 300, w = 528, h = 640;
    ctx.fillStyle = '#000'; ctx.fillRect(x + 10, y + 10, w, h);
    ctx.fillStyle = C.panel; ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = C.ink; ctx.lineWidth = 2; ctx.strokeRect(x, y, w, h);
    ctx.fillStyle = C.ink;
    for (let i = 0; i < 4; i++) { ctx.fillRect(x + 16, y + 18 + i * 6, 172, 1.5); ctx.fillRect(x + w - 188, y + 18 + i * 6, 172, 1.5); }
    ctx.font = f(22, 600); ctx.textAlign = 'center'; ctx.fillText('Welcome', 300, y + 38); ctx.textAlign = 'left';
    ctx.fillRect(x, y + 56, w, 2);
    ctx.strokeStyle = C.ink; ctx.lineWidth = 3;
    rr(ctx, x + 36, y + 96, 24, 42, 5); ctx.stroke();
    ctx.strokeRect(x + 96, y + 98, 48, 32); ctx.beginPath(); ctx.moveTo(x + 86, y + 138); ctx.lineTo(x + 154, y + 138); ctx.stroke();
    drawArrows(ctx, x + 58, y + 98, 36, C.accent, 10);
    ctx.font = f(46, 600); ctx.fillStyle = C.ink; ctx.fillText('Hello, phone.', x + 36, y + 222);
    ctx.font = f(20); ctx.fillStyle = C.muted;
    ['Scan the code on your laptop', 'screen once. After that, notes', 'and photos move instantly.'].forEach((l, i) => ctx.fillText(l, x + 36, y + 270 + i * 32));
    const steps = ['Start tonefer on the laptop', 'Scan its code with this camera', 'Encrypted end to end'];
    steps.forEach((s, i) => {
      const sy = y + 400 + i * 74;
      ctx.setLineDash([5, 5]); ctx.strokeStyle = C.lineStrong; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(x + 36, sy); ctx.lineTo(x + w - 36, sy); ctx.stroke(); ctx.setLineDash([]);
      ctx.font = f(19); ctx.fillStyle = C.muted; ctx.fillText(`${i + 1}.`, x + 36, sy + 44);
      if (i === 2) { ctx.fillStyle = C.ink; ctx.fillRect(x + 78, sy + 18, 142, 36); ctx.fillStyle = C.bg; ctx.fillText('Encrypted', x + 86, sy + 44); ctx.fillStyle = C.ink; ctx.fillText('end to end', x + 232, sy + 44); }
      else { ctx.fillStyle = C.ink; ctx.fillText(s, x + 82, sy + 44); }
    });
    ctx.fillStyle = C.ink; ctx.fillRect(208, 1010, 48, 48);
    drawArrows(ctx, 208, 1010, 48, C.bg, 9);
    ctx.font = f(30, 600); ctx.fillText('tonefer', 272, 1044);
  }

  scan(st) {
    const { ctx } = this;
    // camera viewfinder looking at the laptop's pairing code
    const g = ctx.createRadialGradient(300, 600, 80, 300, 640, 760);
    g.addColorStop(0, '#24302a'); g.addColorStop(1, '#060a08');
    ctx.fillStyle = g; ctx.fillRect(0, 0, 600, 1268);
    ctx.save();
    ctx.translate(300, 620); ctx.rotate(-0.05);
    ctx.fillStyle = 'rgba(15,25,20,.95)'; ctx.fillRect(-270, -230, 540, 430);
    ctx.fillStyle = C.qr; ctx.fillRect(-150, -150, 300, 300);
    ctx.globalAlpha = 1 - st.scanned * 0.7;
    drawQR(ctx, -132, -132, 264);
    ctx.restore();
    const bx = 110, by = 430, bs = 380, L = 54;
    ctx.strokeStyle = st.scanned > 0 ? C.accent : '#fff'; ctx.lineWidth = 7; ctx.lineCap = 'square';
    [[bx, by, 1, 1], [bx + bs, by, -1, 1], [bx, by + bs, 1, -1], [bx + bs, by + bs, -1, -1]].forEach(([x, y, dx, dy]) => {
      ctx.beginPath(); ctx.moveTo(x, y + dy * L); ctx.lineTo(x, y); ctx.lineTo(x + dx * L, y); ctx.stroke();
    });
    if (st.scanned < 1) {
      const ly = by + bs * st.scan;
      const lg = ctx.createLinearGradient(0, ly - 60, 0, ly);
      lg.addColorStop(0, 'rgba(167,207,169,0)'); lg.addColorStop(1, 'rgba(167,207,169,.45)');
      ctx.fillStyle = lg; ctx.fillRect(bx + 10, ly - 60, bs - 20, 60);
      ctx.fillStyle = C.accent; ctx.fillRect(bx + 10, ly - 2, bs - 20, 4);
    }
    ctx.font = f(30, 600); ctx.fillStyle = '#fff'; ctx.textAlign = 'center';
    ctx.fillText('Scan pairing code', 300, 220);
    ctx.font = f(19); ctx.fillStyle = 'rgba(255,255,255,.66)';
    ctx.fillText('Point at the code on your laptop', 300, 260);
    if (st.scanned > 0) {
      const e = easeOut(st.scanned);
      ctx.fillStyle = `rgba(167,207,169,${0.94 * e})`;
      rr(ctx, 70, 960, 460, 150, 20); ctx.fill();
      ctx.font = f(30, 600); ctx.fillStyle = C.bg; ctx.fillText('Paired', 300, 1024);
      ctx.font = f(18, 500); ctx.fillText('256-bit key received · never uploaded', 300, 1066);
    }
    ctx.textAlign = 'left';
  }

  chat(st) {
    const { ctx } = this;
    logoDot(ctx, 62, 102, 28);
    ctx.font = f(30, 600); ctx.fillStyle = C.ink; ctx.fillText('tonefer', 104, 112);
    ctx.strokeStyle = C.accent; ctx.lineWidth = 2; rr(ctx, 380, 74, 126, 56, 28); ctx.stroke();
    ctx.fillStyle = C.accent; ctx.beginPath(); ctx.arc(408, 102, 7, 0, 7); ctx.fill();
    ctx.font = f(20); ctx.fillStyle = C.ink; ctx.fillText('laptop', 424, 109);
    ctx.fillStyle = C.sunk; ctx.beginPath(); ctx.arc(546, 102, 28, 0, 7); ctx.fill();
    ctx.font = f(22, 600); ctx.fillStyle = C.ink; ctx.textAlign = 'center'; ctx.fillText('?', 546, 110); ctx.textAlign = 'left';
    ctx.fillStyle = C.line; ctx.fillRect(0, 150, 600, 2);
    ctx.save();
    ctx.beginPath(); ctx.rect(0, 152, 600, 980); ctx.clip();
    if (!st.items.length) {
      ctx.fillStyle = C.accent; ctx.fillRect(244, 520, 112, 56);
      ctx.fillStyle = C.warm; ctx.fillRect(334, 530, 26, 26);
      ctx.font = f(28, 600); ctx.fillStyle = C.ink; ctx.textAlign = 'center'; ctx.fillText('Connected.', 300, 640);
      ctx.font = f(19); ctx.fillStyle = C.muted; ctx.fillText('Share anything. It lands', 300, 690); ctx.fillText('on your laptop.', 300, 720);
      ctx.textAlign = 'left';
    } else {
      conversation(ctx, st.items, 24, 170, 1120, 552, 1.25, 'phone');
    }
    ctx.restore();
    ctx.strokeStyle = C.lineStrong; ctx.lineWidth = 2; rr(ctx, 24, 1148, 552, 92, 46); ctx.stroke();
    ctx.fillStyle = C.sunk; ctx.beginPath(); ctx.arc(72, 1194, 34, 0, 7); ctx.fill();
    ctx.fillStyle = C.ink; ctx.fillRect(58, 1193, 28, 3); ctx.fillRect(70.5, 1180, 3, 28);
    ctx.font = f(24); ctx.fillStyle = C.muted; ctx.fillText('Note to laptop…', 124, 1203);
    ctx.fillStyle = C.mine; ctx.beginPath(); ctx.arc(528, 1194, 34, 0, 7); ctx.fill();
    ctx.strokeStyle = C.mineInk; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(528, 1209); ctx.lineTo(528, 1180); ctx.moveTo(517, 1191); ctx.lineTo(528, 1180); ctx.lineTo(539, 1191); ctx.stroke();
  }
}

// Static textures: the keyboard deck and the logos on the devices' backs.
export function keyboardCanvas() {
  const c = document.createElement('canvas');
  c.width = 1500; c.height = 1000;
  const x = c.getContext('2d');
  x.fillStyle = '#222925'; x.fillRect(0, 0, 1500, 1000);
  const rows = [14, 14, 13, 12, 11];
  const kw = 84, gap = 12, startY = 70;
  x.fillStyle = '#0b0f0d';
  // function row
  for (let i = 0; i < 14; i++) { rr(x, 60 + i * (kw + gap) * 0.985, 28, kw, 34, 6); x.fill(); }
  rows.forEach((n, r) => {
    const total = 1380;
    const w = (total - (n - 1) * gap) / n;
    for (let i = 0; i < n; i++) { rr(x, 60 + i * (w + gap), startY + r * (kw + gap), w, kw, 8); x.fill(); }
  });
  // space row
  const sy = startY + 5 * (kw + gap);
  [[60, 110], [182, 110], [304, 120], [436, 560], [1008, 120], [1140, 110], [1262, 178]].forEach(([px, w]) => { rr(x, px, sy, w, kw * 0.9, 8); x.fill(); });
  // trackpad
  x.strokeStyle = 'rgba(255,255,255,.07)'; x.lineWidth = 3;
  x.fillStyle = '#272f2a'; rr(x, 470, 640, 560, 330, 18); x.fill(); x.stroke();
  return c;
}

export function logoCanvas(color = '#a7cfa9') {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const x = c.getContext('2d');
  x.strokeStyle = color; x.lineWidth = 6; x.strokeRect(40, 40, 176, 176);
  drawArrows(x, 40, 40, 176, color, 8);
  return c;
}
