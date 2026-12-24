// Tiny in-app event bus (booking/payment/status events feed the automation engine).
const subs = new Map();

export function on(event, fn) {
  if (!subs.has(event)) subs.set(event, new Set());
  subs.get(event).add(fn);
  return () => subs.get(event).delete(fn);
}

let muted = 0;
// Run fn without firing events (used when loading sample data).
export function silently(fn) {
  muted++;
  try { return fn(); } finally { muted--; }
}

export function emit(event, payload) {
  if (muted) return;
  for (const fn of subs.get(event) || []) {
    try { fn(payload); } catch (e) { console.error(`[event ${event}]`, e); }
  }
}
