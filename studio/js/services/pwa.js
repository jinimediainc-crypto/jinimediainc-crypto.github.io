// Install prompt + service worker registration.
import { emit, on } from '../core/events.js';

let deferred = null;
const changed = () => emit('pwa:install-change');

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferred = e;
  changed();
});
window.addEventListener('appinstalled', () => { deferred = null; changed(); });

export const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
export const canPromptInstall = () => !!deferred;
export const onInstallChange = (f) => on('pwa:install-change', f);

export async function promptInstall() {
  if (!deferred) return false;
  deferred.prompt();
  const { outcome } = await deferred.userChoice;
  deferred = null;
  changed();
  return outcome === 'accepted';
}

export function installHelpHtml() {
  return `<ol>
    <li><b>Android (Chrome):</b> tap <b>Install app</b> below, or Chrome menu <b>⋮</b> → <b>Install app / Add to Home screen</b>.</li>
    <li><b>iPhone / iPad (Safari):</b> tap <b>Share</b> <span aria-hidden="true">⬆️</span> → <b>Add to Home Screen</b> → <b>Add</b>. Open it from the home-screen icon.</li>
    <li><b>Windows / Mac (Chrome or Edge):</b> click the install icon <span aria-hidden="true">⊕</span> in the address bar, or menu → <b>Install Studio Desk</b>.</li>
  </ol>`;
}

export function registerSW(onUpdate) {
  if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;
  navigator.serviceWorker.register('sw.js').then((reg) => {
    if (!reg) return;
    const watch = (w) => w && w.addEventListener('statechange', () => {
      if (w.state === 'installed' && navigator.serviceWorker.controller) onUpdate(() => { w.postMessage('skipWaiting'); });
    });
    if (reg.waiting && navigator.serviceWorker.controller) onUpdate(() => reg.waiting.postMessage('skipWaiting'));
    reg.addEventListener('updatefound', () => watch(reg.installing));
    setInterval(() => reg.update().catch(() => {}), 60 * 60 * 1000);
  }).catch((e) => console.warn('SW registration failed', e));
  // Reload only when an existing worker is replaced (an update), never on the very first install.
  const hadController = !!navigator.serviceWorker.controller;
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController && !reloaded) { reloaded = true; location.reload(); }
  });
}
