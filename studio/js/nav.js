import { closeAllSheets, esc } from './util.js';
import { can, rbacOn, currentUser, currentRole } from './auth.js';
import { pendingItems, failedItems, isAuto } from './messaging.js';
// Tiny hash router shared by all views.
const routes = [];
let current = null;
let cleanup = null;
const afterRender = [];
// Run fn once the next screen has rendered (or soon, if nothing navigates).
export function afterNextRender(fn) {
  afterRender.push(fn);
  setTimeout(() => { const i = afterRender.indexOf(fn); if (i >= 0) { afterRender.splice(i, 1); fn(); } }, 700);
}
let depth = 0; // in-app forward navigations, so Back never leaves the app

export function route(pattern, handler, meta = {}) {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
  routes.push({ pattern, re, keys, handler, meta });
}

export function parseHash() {
  const raw = location.hash.replace(/^#\/?/, '').split('#')[0] || 'home';
  const [path, qs = ''] = raw.split('?');
  return { path, query: Object.fromEntries(new URLSearchParams(qs)) };
}

export function go(path, { replace = false } = {}) {
  const h = '#/' + path.replace(/^#?\/?/, '');
  if (replace) { history.replaceState(null, '', h); render(); return; }
  if (location.hash === h) { render(); return; }
  depth++;
  location.hash = h; // hashchange -> render()
}

export function back(fallback = 'home') {
  if (depth > 0) { depth--; history.back(); }
  else go(fallback, { replace: true });
}

export function refresh() { render({ keepScroll: true }); }

export function render({ keepScroll = false } = {}) {
  const { path, query } = parseHash();
  let match = null, params = {};
  for (const r of routes) {
    const m = path.match(r.re);
    if (m) { match = r; r.keys.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1]))); break; }
  }
  if (!match) { go('home', { replace: true }); return; }
  closeAllSheets();
  const el = document.getElementById('view');
  const scroll = keepScroll ? window.scrollY : 0;
  if (cleanup) { try { cleanup(); } catch {} cleanup = null; }
  current = { path, params, query, meta: match.meta };
  document.querySelectorAll('[data-nav]').forEach((a) => {
    const n = a.dataset.nav;
    a.classList.toggle('active', path === n || path.startsWith(n + '/') || (match.meta.tab && match.meta.tab === n));
  });
  const tabbar = document.querySelector('.tabbar');
  if (tabbar && !tabbar.querySelector('a.active')) tabbar.querySelector('[data-nav=more]')?.classList.add('active');
  const ctx = {
    el, params, query, path,
    title(t, { back: showBack = !!match.meta.back, actions = '' } = {}) {
      document.getElementById('title').textContent = t;
      document.title = `${t} · Studio Desk`;
      document.getElementById('back-btn').hidden = !showBack;
      const a = document.getElementById('top-actions');
      a.innerHTML = actions;
      return a;
    },
  };
  applyAccess();
  el.innerHTML = '';
  const perms = [].concat(match.meta.perm || []);
  if (perms.length && !perms.some(can)) {
    ctx.title('No access', { back: true });
    el.innerHTML = `<div class="empty"><div class="empty-icon">🔒</div><h3>You don’t have access to this</h3><p>Ask the owner to give your role permission in Settings → Team & roles.</p><a class="btn btn-primary" href="#/home">Go home</a></div>`;
    return;
  }
  const res = match.handler(ctx);
  if (typeof res === 'function') cleanup = res;
  window.scrollTo(0, scroll);
  afterRender.splice(0).forEach((fn) => setTimeout(fn, 0));
}

export const currentRoute = () => current;

// Show/hide navigation by permission and refresh the signed-in user chip.
export function applyAccess() {
  document.querySelectorAll('[data-perm]').forEach((n) => { n.hidden = !n.dataset.perm.split(' ').some(can); });
  const n = isAuto() ? failedItems().length : pendingItems().filter((m) => m.dueAt <= Date.now()).length;
  document.querySelectorAll('[data-msgcount]').forEach((b) => { b.hidden = !n || !can('customers.contact'); b.textContent = n; });
  const u = currentUser();
  document.querySelectorAll('[data-userchip]').forEach((chip) => {
    chip.hidden = !(rbacOn() && u);
    if (u) chip.innerHTML = `<span class="avatar">${esc(u.name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase())}</span><span class="uc-text"><b>${esc(u.name)}</b><small>${esc(currentRole()?.name || '')}</small></span>`;
  });
}
