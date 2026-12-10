// The website's three colour themes. The page colours live in site.css (:root[data-theme="…"]);
// this file holds what the 3D scene needs for each theme and builds the picker in the top bar.
// A visitor's choice is remembered in this browser only (localStorage), nothing is sent anywhere.

export const THEMES = {
  moss: {
    label: 'Moss',
    swatch: { bg: '#0a1a12', accent: '#9fd9a3', glow: '#ffbd59' },
    scene: {
      up: '#9fd9a3', down: '#ff9d84', key: '#ffbd59',
      rimA: 0x8fc79a, rimB: 0xf2bb68, keyLight: 0xe9f0e5, hemi: 0xbfe0c4,
      metal: 0x2a302c, phone: 0x141b17, screenLight: 0xbfe0c4,
    },
    // the app's own dark colours, drawn on the 3D screens (same as web/static/tonefer.css)
    screen: {
      bg: '#0f1914', panel: '#15221b', sunk: '#1c2b23', ink: '#e5ede2', muted: '#93a596',
      line: 'rgba(229,237,226,.10)', lineStrong: 'rgba(229,237,226,.24)',
      accent: '#a7cfa9', accentSoft: 'rgba(167,207,169,.14)', mine: '#2c5a44', mineInk: '#eef6f0',
      mineMuted: 'rgba(238,246,240,.66)', warm: '#e8a48c', glow: '#f2bb68', qr: '#dfe7dc',
    },
  },
  klein: {
    label: 'Klein',
    swatch: { bg: '#1b27c4', accent: '#ffc76a', glow: '#f5f6ff' },
    scene: {
      up: '#ffc76a', down: '#ff8466', key: '#f5f6ff',
      rimA: 0x8f98ff, rimB: 0xffc76a, keyLight: 0xf5f6ff, hemi: 0xc9ceff,
      metal: 0x262b52, phone: 0x13173d, screenLight: 0xc9ceff,
    },
    screen: {
      bg: '#0e1240', panel: '#141a56', sunk: '#1a2060', ink: '#e9ebff', muted: '#a3aae6',
      line: 'rgba(233,235,255,.10)', lineStrong: 'rgba(233,235,255,.24)',
      accent: '#ffc76a', accentSoft: 'rgba(255,199,106,.14)', mine: '#2a36c9', mineInk: '#f6f7ff',
      mineMuted: 'rgba(246,247,255,.68)', warm: '#ff8466', glow: '#ffc76a', qr: '#e3e6ff',
    },
  },
  dusk: {
    label: 'Dusk',
    swatch: { bg: '#160d20', accent: '#c4b3ff', glow: '#ffab80' },
    scene: {
      up: '#c4b3ff', down: '#ff7a9a', key: '#ffab80',
      rimA: 0xc4b3ff, rimB: 0xffab80, keyLight: 0xfbeff2, hemi: 0xe6d3f0,
      metal: 0x2e2535, phone: 0x1b1222, screenLight: 0xe6d3f0,
    },
    screen: {
      bg: '#1d1326', panel: '#241830', sunk: '#2b1d35', ink: '#f3e8f4', muted: '#b79fb8',
      line: 'rgba(243,232,244,.10)', lineStrong: 'rgba(243,232,244,.24)',
      accent: '#c4b3ff', accentSoft: 'rgba(196,179,255,.14)', mine: '#4b2f6e', mineInk: '#f6efff',
      mineMuted: 'rgba(246,239,255,.66)', warm: '#ff7a9a', glow: '#ffab80', qr: '#efe4f4',
    },
  },
};

const KEY = 'tonefer.site.theme';

export function currentTheme() {
  const t = document.documentElement.dataset.theme;
  return THEMES[t] ? t : 'moss';
}

export function setTheme(name) {
  if (!THEMES[name]) return;
  document.documentElement.dataset.theme = name;
  try { localStorage.setItem(KEY, name); } catch { /* private mode: still switches, just not remembered */ }
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = THEMES[name].swatch.bg;
  document.dispatchEvent(new CustomEvent('tonefer:theme', { detail: name }));
}

// Radio-style swatches: click or use the arrow keys.
export function buildPicker(group) {
  if (!group) return;
  const names = Object.keys(THEMES);
  const buttons = names.map((name) => {
    const t = THEMES[name];
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'theme-btn';
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-label', `${t.label} theme`);
    b.title = t.label;
    b.style.setProperty('--sw-bg', t.swatch.bg);
    b.style.setProperty('--sw-ac', t.swatch.accent);
    b.style.setProperty('--sw-gl', t.swatch.glow);
    b.addEventListener('click', () => setTheme(name));
    b.addEventListener('keydown', (e) => {
      const dir = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
      if (!dir) return;
      e.preventDefault();
      const next = names[(names.indexOf(currentTheme()) + dir + names.length) % names.length];
      setTheme(next);
      buttons[names.indexOf(next)].focus();
    });
    group.appendChild(b);
    return b;
  });
  const sync = () => buttons.forEach((b, i) => {
    const on = names[i] === currentTheme();
    b.setAttribute('aria-checked', String(on));
    b.tabIndex = on ? 0 : -1;
  });
  document.addEventListener('tonefer:theme', sync);
  sync();
}
