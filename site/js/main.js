// Tonefer website: page behaviour. The 3D story lives in story.js and is loaded only when WebGL works.

import { buildPicker, setTheme, currentTheme } from './themes.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const body = document.body;

// ------------------------------------------------------------------ colour theme (Moss / Klein / Dusk)
buildPicker(document.querySelector('.themes'));
setTheme(currentTheme()); // syncs the browser bar colour with a saved choice

// ------------------------------------------------------------------ downloads for this device
const REL = 'https://github.com/pankqx/tonefer/releases/latest/download/';
const APK = 'https://github.com/pankqx/tonefer-android/releases/latest/download/tonefer.apk';
const ua = navigator.userAgent;
const os = /Android/i.test(ua) ? 'android'
  : /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) ? 'ios'
  : /Windows/i.test(ua) ? 'windows'
  : /CrOS/i.test(ua) ? 'other'
  : /Linux|X11/i.test(ua) ? 'linux'
  : /Mac/i.test(ua) ? 'mac' : 'other';
const DIRECT = {
  android: ['Download for Android', APK],
  windows: ['Download for Windows', REL + 'ToneferSetup.exe'],
  linux: ['Download for Ubuntu', REL + 'tonefer.deb'],
};
if (DIRECT[os]) {
  $$('[data-dl]').forEach((a) => {
    a.href = DIRECT[os][1];
    $('[data-dl-label]', a).textContent = DIRECT[os][0];
  });
}
const yours = { android: 'android', windows: 'windows', linux: 'linux', ios: 'browser' }[os];
if (yours) $(`.dl[data-os="${yours}"]`)?.classList.add('is-yours');

// ------------------------------------------------------------------ decrypting text
const GLYPHS = '<>/\\[]{}=+*#%&01ABCDEF▓▒░';
function scramble(el, duration = 1000) {
  const final = el.dataset.text ?? (el.dataset.text = el.textContent);
  if (reduced) { el.textContent = final; return; }
  const start = performance.now();
  const at = [...final].map((_, i) => (i / final.length) * 0.55 + Math.random() * 0.45);
  (function tick(now) {
    const t = Math.min(1, (now - start) / duration);
    let out = '';
    for (let i = 0; i < final.length; i++) {
      const ch = final[i];
      out += ch === ' ' || t >= at[i] ? ch : GLYPHS[(Math.random() * GLYPHS.length) | 0];
    }
    el.textContent = out;
    if (t < 1) requestAnimationFrame(tick);
  })(start);
}
const h1 = $('h1');
if (h1) h1.setAttribute('aria-label', 'Phone to laptop. Nothing in between.');

// ------------------------------------------------------------------ loader → page
const t0 = performance.now();
let revealed = false;
function reveal() {
  if (revealed) return;
  revealed = true;
  const wait = reduced ? 0 : Math.max(0, 1200 - (performance.now() - t0));
  setTimeout(() => {
    body.classList.remove('is-loading');
    $$('.hero [data-scramble]').forEach((el, i) => setTimeout(() => scramble(el, 1100), 250 + i * 260));
  }, wait);
}
setTimeout(reveal, 5000); // never keep anyone waiting on a slow connection
const lw = $('[data-scramble-loader]');
if (lw) scramble(lw, 900);

// ------------------------------------------------------------------ 3D story (or a still fallback)
function webglOK() {
  try {
    const c = document.createElement('canvas');
    return !!(window.WebGL2RenderingContext && c.getContext('webgl2'));
  } catch { return false; }
}
const story = $('.story');
if (webglOK()) {
  import('./story.js')
    .then((m) => m.start({ canvas: $('.gl'), stage: $('.stage'), section: story, reduced, onReady: reveal }))
    .catch((err) => { console.warn('Tonefer: 3D unavailable, showing stills', err); body.classList.add('no-gl'); reveal(); });
} else {
  body.classList.add('no-gl');
  document.fonts.ready.then(reveal);
}

// Jump to a point inside the story (e.g. "How it works" → chapter 1).
$$('[data-goto]').forEach((a) => a.addEventListener('click', (e) => {
  if (body.classList.contains('no-gl')) return;
  e.preventDefault();
  const top = story.offsetTop + (story.offsetHeight - innerHeight) * parseFloat(a.dataset.goto);
  scrollTo({ top, behavior: reduced ? 'auto' : 'smooth' });
}));

// ------------------------------------------------------------------ reveal on scroll
const io = new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (!e.isIntersecting) continue;
    e.target.classList.add('in');
    $$('[data-scramble]', e.target).forEach((el) => scramble(el, 1000));
    io.unobserve(e.target);
  }
}, { threshold: 0.18 });
$$('.reveal, .foot-word').forEach((el) => io.observe(el));

// tiles keep their little animations running only while visible
const tileIO = new IntersectionObserver((entries) => entries.forEach((e) => e.target.classList.toggle('in', e.isIntersecting)), { threshold: 0.1 });
$$('.tile').forEach((t) => tileIO.observe(t));

// ciphertext ticker in the "encrypted" tile
$$('[data-hex]').forEach((el) => {
  const n = +el.dataset.hex;
  const tile = el.closest('.tile');
  const hx = () => '0123456789abcdef'[(Math.random() * 16) | 0];
  const draw = () => {
    let s = '';
    for (let i = 0; i < n; i++) s += Math.random() < 0.06 ? `<b>${hx()}</b>` : hx();
    el.innerHTML = s;
  };
  draw();
  if (!reduced) setInterval(() => { if (tile.classList.contains('in')) draw(); }, 140);
});

// footer wordmark decrypts on hover
const fw = $('[data-scramble-hover]');
fw?.addEventListener('mouseenter', () => scramble(fw, 700));

// ------------------------------------------------------------------ scroll-linked bits (nav, screens strip)
const nav = $('.nav');
const screens = $('.screens');
const track = $('.screens-track');
const bar = $('.screens-bar');
let ticking = false;
function onScroll() {
  ticking = false;
  const storyEnd = story.offsetTop + story.offsetHeight - innerHeight;
  nav.classList.toggle('is-solid', body.classList.contains('no-gl') ? scrollY > 40 : scrollY > storyEnd - 20);
  if (innerWidth > 760 && screens && track) {
    const r = screens.getBoundingClientRect();
    const p = clamp(-r.top / Math.max(1, r.height - innerHeight));
    const max = Math.max(0, track.scrollWidth - innerWidth);
    track.style.setProperty('--x', `${(-max * p).toFixed(1)}px`);
    bar?.style.setProperty('--sp', p.toFixed(4));
  }
}
addEventListener('scroll', () => { if (!ticking) { ticking = true; requestAnimationFrame(onScroll); } }, { passive: true });
addEventListener('resize', onScroll);
onScroll();

$$('[data-year]').forEach((el) => { el.textContent = Math.max(2026, new Date().getFullYear()); });
