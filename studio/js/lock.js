// Lock screen: single app PIN (solo mode) or staff login with personal PINs (team mode).
import { db } from './store.js';
import { sha256, esc } from './util.js';
import { rbacOn, loginUsers, checkStaffPin, startSession, endSession, roleById, currentUser } from './auth.js';
import { render } from './nav.js';

let open = false;
let hiddenAt = 0;
const AUTO_LOCK_MS = 5 * 60 * 1000;
const initials = (n) => esc(String(n || '?').trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase());

function keypad(el, len, check, onBack) {
  let pin = '';
  const dots = el.querySelector('.pin-dots');
  const draw = () => { dots.innerHTML = Array.from({ length: len }, (_, i) => `<i class="${i < pin.length ? 'on' : ''}"></i>`).join(''); };
  let busy = false;
  const tryPin = async () => {
    if (pin.length < len || busy) return;
    busy = true;
    const ok = await check(pin);
    busy = false;
    if (!ok) { dots.classList.add('shake'); setTimeout(() => dots.classList.remove('shake'), 400); pin = ''; draw(); }
  };
  const press = (k) => {
    if (k === '⌫') pin = pin.slice(0, -1);
    else if (pin.length < len) pin += k;
    draw(); tryPin();
  };
  el.querySelectorAll('[data-k]').forEach((b) => (b.onclick = () => press(b.dataset.k)));
  const back = el.querySelector('[data-back]');
  if (back) back.onclick = onBack;
  const onKey = (e) => {
    if (/^\d$/.test(e.key)) press(e.key);
    else if (e.key === 'Backspace') press('⌫');
    else if (e.key === 'Escape' && onBack) onBack();
  };
  document.addEventListener('keydown', onKey);
  draw();
  return () => document.removeEventListener('keydown', onKey);
}

const KEYS = `<div class="keypad">${[1, 2, 3, 4, 5, 6, 7, 8, 9, '', 0, '⌫'].map((k) => k === '' ? '<span></span>' : `<button data-k="${k}" aria-label="${k === '⌫' ? 'Delete' : k}">${k}</button>`).join('')}</div>`;
const header = (sub) => `<img src="icons/icon-192.png" width="64" height="64" alt="" style="border-radius:16px">
  <h2 style="margin-top:12px">${esc(db.settings.studioName)}</h2><p class="muted">${sub}</p>`;

export function lockNow() {
  if (open) return Promise.resolve();
  if (rbacOn()) return staffLogin();
  if (!db.settings.pinHash) return Promise.resolve();
  open = true;
  return new Promise((resolve) => {
    const el = document.createElement('div');
    el.className = 'overlay';
    el.innerHTML = `<div class="overlay-card lock">${header('Enter PIN to unlock')}<div class="pin-dots"></div>${KEYS}
      <p class="muted" style="margin-top:18px">Forgot PIN? Reinstall and restore your backup file.</p></div>`;
    document.getElementById('overlay-root').appendChild(el);
    const off = keypad(el, Number(db.settings.pinLength) || 4, async (pin) => {
      if ((await sha256('studio-desk:' + pin)) !== db.settings.pinHash) return false;
      off(); el.remove(); open = false; resolve(); return true;
    });
  });
}

function staffLogin() {
  open = true;
  return new Promise((resolve) => {
    const el = document.createElement('div');
    el.className = 'overlay';
    document.getElementById('overlay-root').appendChild(el);
    let off = null;
    const pickUser = () => {
      if (off) { off(); off = null; }
      const users = loginUsers();
      el.innerHTML = `<div class="overlay-card lock">${header('Who is using the app?')}
        <div class="user-grid">${users.map((u) => `<button class="user-tile" data-uid="${u.id}"><span class="avatar">${initials(u.name)}</span><b>${esc(u.name)}</b><small>${esc(roleById(u.accessRole)?.name || '')}</small></button>`).join('')}</div>
        ${users.length ? '' : '<div class="alert">No staff can sign in. Restore a backup or reinstall.</div>'}
        <p class="muted" style="margin-top:18px">Ask the owner to add you in Settings → Team & roles.</p></div>`;
      el.querySelectorAll('[data-uid]').forEach((b) => (b.onclick = () => enterPin(users.find((u) => u.id === b.dataset.uid))));
      if (users.length === 1) enterPin(users[0]);
    };
    const enterPin = (u) => {
      el.innerHTML = `<div class="overlay-card lock"><span class="avatar" style="width:64px;height:64px;font-size:22px;margin:0 auto">${initials(u.name)}</span>
        <h2 style="margin-top:12px">${esc(u.name)}</h2><p class="muted">${esc(roleById(u.accessRole)?.name || '')} · enter your PIN</p>
        <div class="pin-dots"></div>${KEYS}
        ${loginUsers().length > 1 ? '<button class="btn btn-ghost" data-back style="margin-top:16px">‹ Not you? Switch user</button>' : ''}
        <p class="muted" style="margin-top:12px">Forgot your PIN? The owner can reset it in Settings → Team & roles.</p></div>`;
      off = keypad(el, Number(u.pinLength) || 4, async (pin) => {
        if (!(await checkStaffPin(u, pin))) return false;
        off(); off = null; el.remove(); open = false;
        startSession(u.id);
        resolve();
        return true;
      }, loginUsers().length > 1 ? pickUser : null);
    };
    pickUser();
  });
}

// End the current session and show the login screen again.
export async function switchUser() {
  endSession();
  render();
  await lockNow();
  render();
}

export function setupAutoLock() {
  document.addEventListener('visibilitychange', async () => {
    if (document.hidden) { hiddenAt = Date.now(); return; }
    if (!hiddenAt || Date.now() - hiddenAt <= AUTO_LOCK_MS) return;
    hiddenAt = 0;
    if (rbacOn() && currentUser()) await switchUser();
    else await lockNow();
  });
}
