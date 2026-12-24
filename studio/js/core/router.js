import { closeAllSheets } from './dom.js';

// Tiny hash router shared by all views. Knows nothing about users or features:
// the app plugs in access rules and post-navigation work with configureRouter().
const routes = [];
const hooks = { allowed: () => true, denied: () => {}, afterRoute: () => {} };
export function configureRouter(h) { Object.assign(hooks, h); }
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

function parseHash() {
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
  let match = null;
  const params = {};
  for (const r of routes) {
    const m = path.match(r.re);
    if (m) { match = r; r.keys.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1]))); break; }
  }
  if (!match) { go('home', { replace: true }); return; }
  closeAllSheets();
  const el = document.getElementById('view');
  const scroll = keepScroll ? window.scrollY : 0;
  if (cleanup) { try { cleanup(); } catch {} cleanup = null; }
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
  hooks.afterRoute();
  el.innerHTML = '';
  if (!hooks.allowed(match.meta)) { hooks.denied(ctx); return; }
  const res = match.handler(ctx);
  if (typeof res === 'function') cleanup = res;
  window.scrollTo(0, scroll);
  afterRender.splice(0).forEach((fn) => setTimeout(fn, 0));
}
