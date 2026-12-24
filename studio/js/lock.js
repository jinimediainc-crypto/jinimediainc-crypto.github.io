// PIN lock screen.
import { db } from './store.js';
import { sha256, esc } from './util.js';

let open = false;
let hiddenAt = 0;
const AUTO_LOCK_MS = 5 * 60 * 1000;

export function lockNow() {
  if (!db.settings.pinHash || open) return Promise.resolve();
  open = true;
  return new Promise((resolve) => {
    const root = document.getElementById('overlay-root');
    const el = document.createElement('div');
    el.className = 'overlay';
    el.innerHTML = `<div class="overlay-card lock">
      <img src="icons/icon-192.png" width="64" height="64" alt="" style="border-radius:16px">
      <h2 style="margin-top:12px">${esc(db.settings.studioName)}</h2><p class="muted">Enter PIN to unlock</p>
      <div class="pin-dots">${'<i></i>'.repeat(4)}</div>
      <div class="keypad">${[1, 2, 3, 4, 5, 6, 7, 8, 9, '', 0, '⌫'].map((k) => k === '' ? '<span></span>' : `<button data-k="${k}" aria-label="${k === '⌫' ? 'Delete' : k}">${k}</button>`).join('')}</div>
      <p class="muted" style="margin-top:18px">Forgot PIN? Reinstall and restore your backup file.</p></div>`;
    root.appendChild(el);
    let pin = '';
    const len = Number(db.settings.pinLength) || 4;
    const dots = el.querySelector('.pin-dots');
    const draw = () => {
      const n = len;
      dots.innerHTML = Array.from({ length: n }, (_, i) => `<i class="${i < pin.length ? 'on' : ''}"></i>`).join('');
    };
    const tryPin = async () => {
      if (pin.length < len) return;
      if ((await sha256('studio-desk:' + pin)) === db.settings.pinHash) {
        el.remove(); open = false; document.removeEventListener('keydown', onKey); resolve();
      } else {
        dots.classList.add('shake'); setTimeout(() => dots.classList.remove('shake'), 400); pin = ''; draw();
      }
    };
    const press = (k) => {
      if (k === '⌫') pin = pin.slice(0, -1);
      else if (pin.length < len) pin += k;
      draw(); tryPin();
    };
    el.querySelectorAll('[data-k]').forEach((b) => (b.onclick = () => press(b.dataset.k)));
    const onKey = (e) => { if (/^\d$/.test(e.key)) press(e.key); else if (e.key === 'Backspace') press('⌫'); };
    document.addEventListener('keydown', onKey);
    draw();
  });
}

export function setupAutoLock() {
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) hiddenAt = Date.now();
    else if (hiddenAt && Date.now() - hiddenAt > AUTO_LOCK_MS) lockNow();
  });
}
