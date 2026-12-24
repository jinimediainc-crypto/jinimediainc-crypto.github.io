// Appearance: studio accent colour (brand, saved with the studio settings), plus light/dark
// mode and high contrast (personal, saved on this device). Any accent is adjusted until text
// on it and buttons made from it meet WCAG contrast (4.5:1 normal, 7:1 high contrast).
import { db } from './store.js';

export const ACCENTS = [
  ['#8e3b6b', 'Plum'], ['#c2185b', 'Rose'], ['#d9480f', 'Coral'], ['#b45309', 'Honey'],
  ['#0f766e', 'Teal'], ['#047857', 'Mint'], ['#1d4ed8', 'Ocean'], ['#4338ca', 'Indigo'],
  ['#7c3aed', 'Lavender'], ['#334155', 'Slate'],
];
export const DEFAULT_ACCENT = ACCENTS[0][0];
const KEY = 'sd-theme';

export function prefs() { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } }
export function setPrefs(patch) {
  const p = { ...prefs(), ...patch };
  try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* private mode */ }
  applyTheme();
}

// ---------- colour maths ----------
const hexToRgb = (h) => { const x = String(h).replace('#', ''); const v = x.length === 3 ? x.split('').map((c) => c + c).join('') : x; return [0, 2, 4].map((i) => parseInt(v.slice(i, i + 2), 16) || 0); };
const rgbToHex = (rgb) => '#' + rgb.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
export const mix = (a, b, t) => { const A = hexToRgb(a); const B = hexToRgb(b); return rgbToHex(A.map((v, i) => v + (B[i] - v) * t)); };
function lum(h) {
  return hexToRgb(h).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; })
    .reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
}
export function contrast(a, b) { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); }
// Move `hex` towards black or white until it reaches `ratio` against `bg`.
function fit(hex, bg, ratio, toward) {
  let c = hex;
  for (let i = 1; i <= 20 && contrast(c, bg) < ratio; i++) c = mix(hex, toward, i / 20);
  return c;
}
export const isHex = (v) => /^#[0-9a-f]{6}$/i.test(String(v || ''));

export function palette(accent, { dark = false, high = false } = {}) {
  const a = isHex(accent) ? accent : DEFAULT_ACCENT;
  const surface = dark ? (high ? '#17121a' : '#211a24') : '#ffffff';
  const soft = dark ? mix(a, surface, 0.78) : mix(a, '#ffffff', high ? 0.93 : 0.9);
  const ratio = high ? 7 : 4.6;
  // primary must read on the page AND on its own soft tint (badges, active nav)
  const primary = fit(fit(a, soft, ratio, dark ? '#ffffff' : '#000000'), surface, ratio, dark ? '#ffffff' : '#000000');
  const ink = contrast(primary, '#ffffff') >= contrast(primary, '#160f14') ? '#ffffff' : '#160f14';
  return {
    '--primary': primary,
    '--primary-hover': mix(primary, dark ? '#ffffff' : '#000000', 0.12),
    '--primary-ink': ink,
    '--primary-soft': soft,
    '--primary-glow': mix(a, surface, 0.6),
  };
}

export function resolved() {
  const p = prefs();
  const mode = p.mode || 'system';
  const mq = (q) => typeof matchMedia === 'function' && matchMedia(q).matches;
  return {
    accent: (db.settings.theme && db.settings.theme.accent) || p.accent || DEFAULT_ACCENT,
    mode,
    dark: mode === 'dark' || (mode === 'system' && mq('(prefers-color-scheme: dark)')),
    high: p.contrast === 'more' || (p.contrast !== 'normal' && mq('(prefers-contrast: more)')),
    contrastPref: p.contrast || 'auto',
  };
}

export function applyTheme() {
  const r = resolved();
  const root = document.documentElement;
  root.dataset.theme = r.dark ? 'dark' : 'light';
  root.dataset.contrast = r.high ? 'more' : 'normal';
  const vars = palette(r.accent, r);
  for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
  const meta = document.querySelector('meta[name=theme-color]');
  if (meta) meta.content = r.dark ? (r.high ? '#0d0a0f' : '#17121a') : vars['--primary'];
  // cache for the pre-paint script in index.html (no flash of the default colour)
  try { localStorage.setItem(KEY, JSON.stringify({ ...prefs(), accent: r.accent, vars, vk: (r.dark ? 'd' : 'l') + (r.high ? 'h' : 'n') })); } catch { /* ignore */ }
}

let watching = false;
export function watchSystemTheme() {
  if (watching || typeof matchMedia !== 'function') return;
  watching = true;
  ['(prefers-color-scheme: dark)', '(prefers-contrast: more)'].forEach((q) => matchMedia(q).addEventListener?.('change', applyTheme));
}
