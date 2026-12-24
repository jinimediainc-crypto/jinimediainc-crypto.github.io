// Message delivery + automation.
//  Providers:  link    – WhatsApp click-to-chat (wa.me); a person taps Send (default, free)
//              cloud   – WhatsApp Business Cloud API (Meta), sends automatically
//              webhook – any HTTP API: Interakt, AiSensy, Gupshup, Make/Zapier/n8n, your own server
//  Automation: rules turn events (booking created, payment, status) and schedules (day-before
//  reminder, payment due, thank-you, milestones) into outbox items. With an API provider the outbox
//  sends itself; with WhatsApp links the items wait in Messages → To send for one-tap sending.
import { db, save, uid, get } from './store.js';
import { todayStr, addDays, dayDiff, toMin, num } from './util.js';
import { messageFor, vars, recipientPhone, normPhone, waLink, openLink, TEMPLATE_INFO } from './notify.js';
import { computeAmounts, customerOf, logNotification, upcomingMilestones } from './bookings.js';
import { audit } from './auth.js';
import { on } from './events.js';

export const PROVIDERS = {
  link: { label: 'WhatsApp link (tap to send)', auto: false },
  cloud: { label: 'WhatsApp Business Cloud API (Meta)', auto: true },
  webhook: { label: 'Other API / webhook (Interakt, AiSensy, Make, n8n…)', auto: true },
};

export const RULES = [
  { id: 'booking_confirm', event: 'booking.created', kind: 'confirm', to: 'customer', label: 'Booking confirmation → customer', on: true },
  { id: 'booking_owner', event: 'booking.created', kind: 'owner', to: 'owner', label: 'New booking alert → owner', on: true },
  { id: 'booking_shop', event: 'booking.created', kind: 'shop', to: 'shop', label: 'New booking alert → shop / reception', on: false },
  { id: 'reschedule', event: 'booking.rescheduled', kind: 'confirm', to: 'customer', label: 'Updated date/time → customer', on: true },
  { id: 'payment_receipt', event: 'payment.added', kind: 'receipt', to: 'customer', label: 'Payment receipt → customer', on: true },
  { id: 'delivered', event: 'status.delivered', kind: 'delivered', to: 'customer', label: 'Photos ready → customer', on: true },
  { id: 'cancelled', event: 'status.cancelled', kind: 'cancel', to: 'customer', label: 'Cancellation → customer', on: true },
  { id: 'reminder', schedule: 'reminder', kind: 'reminder', to: 'customer', label: 'Reminder the day before → customer', on: true, at: '18:00' },
  { id: 'payment_due', schedule: 'payment_due', kind: 'payment', to: 'customer', label: 'Balance reminder after the shoot → customer', on: false, days: 2 },
  { id: 'thanks', schedule: 'thanks', kind: 'thanks', to: 'customer', label: 'Thank-you & review request after delivery', on: true, days: 2 },
  { id: 'milestone', schedule: 'milestone', kind: 'milestone', to: 'customer', label: 'Baby milestone offer (3 days before)', on: false },
];

export const DEFAULT_MESSAGING = {
  provider: 'link',
  rules: {},              // { [ruleId]: { on, at, days } } – overrides RULES defaults
  quietFrom: '21:30',     // automatic sends wait until quietTo
  quietTo: '08:30',
  cloud: { phoneNumberId: '', apiVersion: 'v23.0', lang: 'en', templates: {} }, // templates[kind] = { name, lang, params }
  webhook: { url: '', method: 'POST', headers: '{\n  "Content-Type": "application/json"\n}', body: '', simple: false, preset: 'generic' },
};

// Template parameters sent to the WhatsApp Cloud API / webhook ({{params_json}}), per message kind.
export const DEFAULT_PARAMS = {
  confirm: 'customer,baby,date,time,package,booking_no',
  payment: 'customer,advance_due,booking_no,upi',
  receipt: 'customer,paid,balance,booking_no',
  reminder: 'customer,baby,date,time,address',
  delivered: 'customer,baby,photos,balance',
  thanks: 'customer,baby,review_link',
  cancel: 'customer,date,time,booking_no',
  owner: 'customer,phone,date,time,package,booking_no',
  shop: 'customer,phone,date,time,package,booking_no',
  milestone: 'customer,baby,milestone',
};

export const WEBHOOK_PRESETS = {
  generic: {
    label: 'Generic webhook (Make, Zapier, n8n, Pabbly, own server)',
    url: '',
    headers: '{\n  "Content-Type": "application/json"\n}',
    body: '{\n  "to": "{{to}}",\n  "message": "{{text}}",\n  "kind": "{{kind}}",\n  "template": "{{template}}",\n  "params": {{params_json}},\n  "booking": "{{booking_no}}",\n  "customer": "{{customer}}"\n}',
  },
  supabase: {
    label: 'Studio Desk relay (Supabase Edge Function – keeps the token on the server)',
    url: 'https://YOUR-PROJECT.supabase.co/functions/v1/send-whatsapp',
    headers: '{\n  "Content-Type": "application/json",\n  "x-relay-key": "{{api_key}}"\n}',
    body: '{\n  "to": "{{to}}",\n  "text": "{{text}}",\n  "kind": "{{kind}}",\n  "template": "{{template_name}}",\n  "lang": "{{lang}}",\n  "params": {{params_json}}\n}',
  },
  interakt: {
    label: 'Interakt (check field names against your Interakt API docs)',
    url: 'https://api.interakt.ai/v1/public/message/',
    headers: '{\n  "Content-Type": "application/json",\n  "Authorization": "Basic {{api_key}}"\n}',
    body: '{\n  "countryCode": "+{{country_code}}",\n  "phoneNumber": "{{to_local}}",\n  "type": "Template",\n  "template": {\n    "name": "{{template}}",\n    "languageCode": "{{lang}}",\n    "bodyValues": {{params_json}}\n  }\n}',
  },
  aisensy: {
    label: 'AiSensy (check field names against your AiSensy API docs)',
    url: 'https://backend.aisensy.com/campaign/t1/api/v2',
    headers: '{\n  "Content-Type": "application/json"\n}',
    body: '{\n  "apiKey": "{{api_key}}",\n  "campaignName": "{{template}}",\n  "destination": "{{to}}",\n  "userName": "{{customer}}",\n  "templateParams": {{params_json}}\n}',
  },
};

// ---------- settings ----------
export function msgSettings() {
  const m = db.settings.messaging || (db.settings.messaging = structuredClone(DEFAULT_MESSAGING));
  for (const [k, v] of Object.entries(DEFAULT_MESSAGING)) if (m[k] === undefined) m[k] = structuredClone(v);
  m.cloud = { ...DEFAULT_MESSAGING.cloud, ...m.cloud };
  m.webhook = { ...DEFAULT_MESSAGING.webhook, ...m.webhook };
  if (!m.webhook.body) m.webhook.body = WEBHOOK_PRESETS.generic.body;
  return m;
}
// API keys live outside the backup file (see store.exportJSON).
export function secrets() { return db.settings.secrets || (db.settings.secrets = {}); }
export const provider = () => msgSettings().provider || 'link';
export const isAuto = () => !!PROVIDERS[provider()]?.auto;
export function rule(id) {
  const base = RULES.find((r) => r.id === id);
  return base ? { ...base, ...(msgSettings().rules[id] || {}) } : null;
}
export const ruleOn = (id) => !!rule(id)?.on;

// ---------- outbox ----------
const outbox = () => db.outbox;
const OUTBOX_KEEP_DAYS = 60;

function enqueue({ ruleId, kind, to, booking, customer = null, key, dueAt = Date.now(), extra = null, scheduled = false }) {
  if (key && outbox().some((m) => m.key === key)) return null; // already queued or sent
  const c = customer || (booking ? customerOf(booking) : null);
  const phone = to === 'customer' ? c?.phone : recipientPhone(to, booking);
  const item = {
    id: uid(), key: key || null, rule: ruleId || null, kind, to,
    bookingId: booking?.id || null, customerId: c?.id || null, phone: phone || '',
    name: to === 'customer' ? c?.name || '' : to === 'owner' ? db.settings.ownerName || 'Owner' : 'Shop',
    extra, scheduled, status: phone ? 'pending' : 'failed', error: phone ? '' : 'No phone number',
    attempts: 0, createdAt: new Date().toISOString(), dueAt, sentAt: null, via: null, providerId: '',
  };
  outbox().push(item);
  save('outbox');
  return item;
}

export function renderText(item) {
  if (item.customText) return item.customText;
  const b = item.bookingId ? get('bookings', item.bookingId) : null;
  if (b) return messageFor(item.kind, b, item.extra || {});
  const c = item.customerId ? get('customers', item.customerId) : null;
  return messageFor(item.kind, pseudoBooking(c), item.extra || {});
}
// Messages about a customer without a booking (milestone offers).
function pseudoBooking(c) {
  return { id: '', no: '', customerId: c?.id, date: todayStr(), start: '10:00', end: '11:00', pkgName: '', payments: [], status: 'confirmed', basePrice: 0 };
}

// Is the message still relevant right before sending? (e.g. a reminder for a cancelled booking is not)
function stillValid(item) {
  const b = item.bookingId ? get('bookings', item.bookingId) : null;
  if (item.bookingId && !b) return 'Booking deleted';
  const dead = b && ['cancelled', 'noshow'].includes(b.status);
  if (item.rule === 'reminder' && (dead || item.extra?.date !== b.date)) return 'Booking cancelled or moved';
  if (item.rule === 'payment_due' && (dead || computeAmounts(b).balance <= 0.5)) return 'Already paid';
  if (['booking_confirm', 'booking_owner', 'booking_shop', 'reschedule', 'payment_receipt', 'delivered'].includes(item.rule) && dead) return 'Booking cancelled';
  return '';
}

export const pendingItems = () => outbox().filter((m) => m.status === 'pending').sort((a, b) => a.dueAt - b.dueAt);
export const failedItems = () => outbox().filter((m) => m.status === 'failed');

export function markSent(item, via, providerId = '') {
  item.status = 'sent'; item.sentAt = new Date().toISOString(); item.via = via; item.providerId = providerId; item.error = '';
  const b = item.bookingId && get('bookings', item.bookingId);
  if (b) logNotification(b, item.kind, via === 'link' ? item.to : `${item.to} (${via})`);
  save('outbox');
}
export function skipItem(item, why = 'Skipped') { item.status = 'skipped'; item.error = why; save('outbox'); }
export function retryItem(item) { item.status = 'pending'; item.attempts = 0; item.error = ''; item.dueAt = Date.now(); save('outbox'); }

// Open one queued message in WhatsApp (link mode, or manual fallback).
export function sendViaLink(item) {
  const text = renderText(item);
  openLink(waLink(item.phone, text));
  markSent(item, 'link');
}

// ---------- providers ----------
function paramValues(kind, v) {
  const m = msgSettings();
  const raw = String(m.cloud.templates?.[kind]?.params || '').trim();
  // blank = default parameters for this message; "none" = template without parameters
  const list = raw.toLowerCase() === 'none' ? [] : (raw || DEFAULT_PARAMS[kind] || '').split(',').map((x) => x.trim()).filter(Boolean);
  // WhatsApp template parameters may not contain new lines, tabs or 4+ spaces.
  return list.map((k) => String(v[k] ?? '').replace(/[\r\n\t]+/g, ' ').replace(/ {4,}/g, '   ').trim() || '-');
}
function templateFor(kind) {
  const t = msgSettings().cloud.templates?.[kind] || {};
  return { name: (t.name || '').trim(), lang: (t.lang || msgSettings().cloud.lang || 'en').trim() };
}
function itemVars(item) {
  const b = item.bookingId ? get('bookings', item.bookingId) : pseudoBooking(item.customerId ? get('customers', item.customerId) : null);
  return vars(b, item.extra || {});
}

async function sendCloud(item, text) {
  const m = msgSettings();
  const token = secrets().cloudToken;
  if (!m.cloud.phoneNumberId || !token) throw new Error('WhatsApp Cloud API: add Phone number ID and access token in Settings → Messaging');
  const t = item.id === 'test' ? { name: m.cloud.testTemplate || 'hello_world', lang: m.cloud.testLang || 'en_US' } : templateFor(item.kind);
  const to = normPhone(item.phone);
  const payload = t.name
    ? {
      messaging_product: 'whatsapp', to, type: 'template',
      template: { name: t.name, language: { code: t.lang }, components: [{ type: 'body', parameters: paramValues(item.kind, itemVars(item)).map((x) => ({ type: 'text', text: x })) }] },
    }
    : { messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'text', text: { preview_url: true, body: text } };
  if (t.name && (item.id === 'test' || !payload.template.components[0].parameters.length)) payload.template.components = [];
  const res = await fetch(`https://graph.facebook.com/${encodeURIComponent(m.cloud.apiVersion || 'v23.0')}/${encodeURIComponent(m.cloud.phoneNumberId)}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = j?.error || {};
    const hint = e.code === 131047 || /24 hours|re-engage/i.test(e.message || '') ? ' – outside the 24-hour window: set an approved template for this message' : '';
    throw new Error(`${e.message || 'HTTP ' + res.status}${e.code ? ` (code ${e.code})` : ''}${hint}`);
  }
  return j?.messages?.[0]?.id || '';
}

// {{placeholder}} filling for the webhook body/headers. Values are JSON-string-escaped, so write
// "text": "{{text}}" in the body; {{params_json}} inserts a JSON array.
export function fillWebhook(tpl, ctx) {
  return String(tpl || '').replace(/\{\{\s*(\w+)\s*\}\}/g, (all, k) => {
    if (k === 'params_json') return JSON.stringify(ctx.params || []);
    if (!(k in ctx)) return all;
    return JSON.stringify(String(ctx[k] ?? '')).slice(1, -1);
  });
}
export function webhookContext(item, text) {
  const v = itemVars(item);
  const t = templateFor(item.kind);
  const to = normPhone(item.phone);
  const cc = String(db.settings.countryCode || '91');
  return {
    ...v,
    to, to_local: to.startsWith(cc) ? to.slice(cc.length) : to, country_code: cc,
    text, kind: item.kind, audience: item.to, template: t.name || item.kind, template_name: t.name, lang: t.lang,
    params: paramValues(item.kind, v), api_key: secrets().webhookKey || '', message_id: item.id,
  };
}

async function sendWebhook(item, text) {
  const w = msgSettings().webhook;
  if (!/^https:\/\//i.test(w.url || '')) throw new Error('Webhook: add an https:// URL in Settings → Messaging');
  const ctx = webhookContext(item, text);
  const body = fillWebhook(w.body || WEBHOOK_PRESETS.generic.body, ctx);
  let headers = {};
  try { headers = JSON.parse(fillWebhook(w.headers || '{}', ctx)); } catch { throw new Error('Webhook headers must be valid JSON'); }
  if (w.simple) {
    // "Simple request" mode for webhooks that don't allow cross-origin calls: the request is sent
    // but the response can't be read, so it is counted as sent.
    await fetch(w.url, { method: w.method || 'POST', mode: 'no-cors', headers: { 'Content-Type': 'text/plain' }, body });
    return '';
  }
  const res = await fetch(w.url, { method: w.method || 'POST', headers, body });
  const txt = await res.text().catch(() => '');
  if (!res.ok) throw new Error(`HTTP ${res.status}${txt ? ': ' + txt.slice(0, 160) : ''}`);
  try { const j = JSON.parse(txt); return j.id || j.messageId || j.messages?.[0]?.id || ''; } catch { return ''; }
}

// Send one message with the active API provider. Throws on failure.
export async function sendViaApi(item, text = renderText(item)) {
  const p = provider();
  if (p === 'cloud') return sendCloud(item, text);
  if (p === 'webhook') return sendWebhook(item, text);
  throw new Error('No API provider selected');
}

// ---------- quiet hours ----------
function inQuiet(d = new Date()) {
  const m = msgSettings();
  if (!m.quietFrom || !m.quietTo) return false;
  const now = d.getHours() * 60 + d.getMinutes();
  const a = toMin(m.quietFrom), b = toMin(m.quietTo);
  return a > b ? now >= a || now < b : now >= a && now < b;
}
function quietEnds(d = new Date()) {
  const [h, mi] = msgSettings().quietTo.split(':').map(Number);
  const t = new Date(d); t.setHours(h, mi, 0, 0);
  if (t <= d) t.setDate(t.getDate() + 1);
  return t.getTime();
}

// ---------- engine ----------
const listeners = new Set();
export function onOutbox(fn) { listeners.add(fn); return () => listeners.delete(fn); }
const notifyListeners = (ev) => listeners.forEach((fn) => { try { fn(ev); } catch (e) { console.error(e); } });

let running = null;
export function processOutbox({ force = false } = {}) {
  if (!isAuto()) return Promise.resolve([]);
  if (running) return running;
  running = (async () => {
    const done = [];
    const now = Date.now();
    for (const item of pendingItems()) {
      if (item.dueAt > now && !force) continue;
      const invalid = stillValid(item);
      if (invalid) { skipItem(item, invalid); continue; }
      if (item.scheduled && inQuiet() && !force) { item.dueAt = quietEnds(); save('outbox'); continue; }
      item.attempts++;
      try {
        const id = await sendViaApi(item);
        markSent(item, provider(), id);
        audit('message.sent', `${TEMPLATE_INFO[item.kind]?.label || item.kind} → ${item.name} (${provider()})`, item.bookingId);
        done.push({ item, ok: true });
      } catch (err) {
        item.error = String(err.message || err).slice(0, 300);
        if (item.attempts >= 3) { item.status = 'failed'; audit('message.failed', `${item.kind} → ${item.name}: ${item.error}`, item.bookingId); }
        else item.dueAt = Date.now() + 2 ** item.attempts * 60_000; // 2, 4 min
        save('outbox');
        done.push({ item, ok: false, error: item.error });
      }
    }
    if (done.length) notifyListeners({ type: 'processed', results: done });
    return done;
  })().finally(() => { running = null; });
  return running;
}

function queueRule(r, booking, { key, extra, customer } = {}) {
  return enqueue({ ruleId: r.id, kind: r.kind, to: r.to, booking, customer, key: key || `${r.id}:${booking?.id}`, extra, scheduled: !!r.schedule });
}

function handleEvent(event, booking, keySuffix = '') {
  const items = RULES.filter((r) => r.event === event && ruleOn(r.id))
    .map((r) => queueRule(r, booking, { key: `${r.id}:${booking.id}${keySuffix}` }))
    .filter(Boolean);
  if (!items.length) return;
  notifyListeners({ type: 'queued', items, bookingId: booking.id });
  if (isAuto()) processOutbox();
}

// Scheduled rules: run on app start and every minute while the app is open.
export function runSchedules(now = new Date()) {
  const today = todayStr();
  const tomorrow = addDays(today, 1);
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const live = (b) => !['cancelled', 'noshow', 'tentative'].includes(b.status);
  const queued = [];
  const push = (x) => x && queued.push(x);
  const sentRecently = (b, kind) => (b.notifications || []).some((n) => n.kind === kind && n.to.startsWith('customer') && Date.now() - Date.parse(n.at) < 36 * 3600_000);

  const rem = rule('reminder');
  if (rem.on) {
    for (const b of db.bookings) {
      if (!live(b) || b.status === 'delivered') continue;
      const due = (b.date === tomorrow && nowMin >= toMin(rem.at || '18:00')) || (b.date === today && nowMin < toMin(b.start) - 60);
      if (due && !sentRecently(b, 'reminder')) push(queueRule(rem, b, { key: `reminder:${b.id}:${b.date}`, extra: { date: b.date } }));
    }
  }
  const pd = rule('payment_due');
  if (pd.on) {
    for (const b of db.bookings) {
      if (!['shot', 'editing', 'delivered'].includes(b.status)) continue;
      const age = dayDiff(b.date, today);
      if (age >= num(pd.days) && age <= 30 && computeAmounts(b).balance > 0.5) push(queueRule(pd, b, { key: `payment_due:${b.id}` }));
    }
  }
  const th = rule('thanks');
  if (th.on) {
    for (const b of db.bookings) {
      if (b.status !== 'delivered' || !b.deliveredAt) continue;
      const age = dayDiff(b.deliveredAt, today);
      if (age >= num(th.days) && age <= num(th.days) + 7) push(queueRule(th, b, { key: `thanks:${b.id}` }));
    }
  }
  const mi = rule('milestone');
  if (mi.on) {
    for (const m of upcomingMilestones(3)) {
      if (!m.c.phone) continue;
      push(queueRule(mi, null, { customer: m.c, key: `milestone:${m.c.id}:${m.months}`, extra: { milestone: m.label } }));
    }
  }
  if (queued.length) notifyListeners({ type: 'queued', items: queued, scheduled: true });
  pruneOutbox();
  return queued;
}

function pruneOutbox() {
  const cutoff = Date.now() - OUTBOX_KEEP_DAYS * 86400_000;
  const before = outbox().length;
  db.outbox = outbox().filter((m) => m.status === 'pending' || Date.parse(m.createdAt) > cutoff);
  if (db.outbox.length !== before) save('outbox');
}

let timer = null;
export function startAutomation() {
  msgSettings();
  on('booking.created', ({ booking }) => handleEvent('booking.created', booking));
  on('booking.rescheduled', ({ booking }) => handleEvent('booking.rescheduled', booking, `:${booking.date}T${booking.start}`));
  on('payment.added', ({ booking, payment }) => handleEvent('payment.added', booking, `:${payment.id}`));
  on('status.delivered', ({ booking }) => handleEvent('status.delivered', booking));
  on('status.cancelled', ({ booking }) => handleEvent('status.cancelled', booking));
  const tick = () => { try { runSchedules(); processOutbox(); } catch (e) { console.error('[automation]', e); } };
  tick();
  clearInterval(timer);
  timer = setInterval(tick, 60_000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
  addEventListener('online', tick);
}

// Send a test message to a number with the active provider.
export async function sendTest(phone) {
  const item = { id: 'test', kind: 'confirm', to: 'customer', phone, bookingId: null, customerId: null, extra: null, name: 'Test' };
  const text = `✅ Test message from ${db.settings.studioName} (Studio Desk). Messaging is set up correctly.`;
  if (!isAuto()) { openLink(waLink(phone, text)); return 'opened'; }
  const id = await sendViaApi(item, text);
  return id || 'sent';
}

// Queue a rule's message for specific bookings now (e.g. "Send reminders" on Home).
// Returns the pending items, including ones that were already waiting.
export function queueNow(ruleId, bookings) {
  const r = rule(ruleId);
  const out = [];
  for (const b of bookings) {
    const key = ruleId === 'reminder' ? `reminder:${b.id}:${b.date}` : `${ruleId}:${b.id}`;
    const existing = outbox().find((m) => m.key === key);
    let item = existing?.status === 'pending' ? existing : null;
    // Already sent or skipped once: queue a fresh copy under a new key so it can be sent again.
    if (!item) item = enqueue({ ruleId, kind: r.kind, to: r.to, booking: b, key: existing ? `${key}:${Date.now()}` : key, extra: ruleId === 'reminder' ? { date: b.date } : null });
    if (item) out.push(item);
  }
  return out;
}

// A message typed/edited by a person (Notify sheet). Link mode opens WhatsApp; API mode sends it.
export async function sendManual({ kind, to, booking, text }) {
  const item = enqueue({ kind, to, booking, key: null });
  if (!item) throw new Error('Could not create the message');
  item.customText = text;
  if (!item.phone) { item.status = 'skipped'; save('outbox'); throw new Error('No phone number saved'); }
  if (!isAuto()) { openLink(waLink(item.phone, text)); markSent(item, 'link'); return 'opened'; }
  item.attempts = 1;
  try {
    markSent(item, provider(), await sendViaApi(item, text));
    audit('message.sent', `${TEMPLATE_INFO[kind]?.label || kind} → ${item.name} (${provider()}, manual)`, booking?.id);
    return 'sent';
  } catch (e) {
    item.status = 'failed'; item.error = String(e.message || e).slice(0, 300); save('outbox');
    throw e;
  }
}
