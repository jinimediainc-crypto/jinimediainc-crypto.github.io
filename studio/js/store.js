// Local-first data store: in-memory state, persisted to IndexedDB (localStorage fallback).
// Every collection is an array of plain objects with an `id`.

export const COLLECTIONS = ['customers', 'packages', 'bookings', 'blocks', 'ledgers', 'vouchers', 'staff', 'leaves', 'payroll', 'audit', 'outbox', 'docs', 'plans'];

const DB_NAME = 'studio-desk';
const KV = 'kv';
const LS_PREFIX = 'studio-desk:';

export const DEFAULT_TEMPLATES = {
  confirm:
`Hi {customer} 👋
Your baby photoshoot with *{studio}* is confirmed! 📸

👶 Baby: {baby}
📅 Date: {date}
⏰ Time: {time} – {end_time}
🎁 Package: {package}
💰 Total: {amount} | Paid: {paid} | Balance: {balance}

📍 {address}
{map}

📆 Add to your calendar: {calendar_link}

Please arrive 10 min early, bring 2–3 outfits and make sure baby is fed & rested 😊
Booking ID: {booking_no}`,
  payment:
`Hi {customer}, to lock your slot on {date} at {time} please pay the advance of *{advance_due}*.

UPI: {upi}
Pay link: {upi_link}

Total {amount} · Paid {paid} · Balance {balance}
Thank you! – {studio}`,
  receipt:
`✅ Payment received – thank you {customer}!
Booking {booking_no} · {date} {time}
Paid so far: {paid}
Balance: {balance}
– {studio}`,
  reminder:
`Hi {customer} 👋 Gentle reminder of {baby}'s photoshoot at *{studio}*
📅 {date} ⏰ {time}
📍 {address} {map}
Balance payable: {balance}
See you soon! 📸`,
  delivered:
`Hi {customer} 🎉 {baby}'s photos are ready!
Photos: {photos}
Balance due: {balance}
UPI: {upi}
Thank you for choosing {studio} ❤️`,
  thanks:
`Thank you {customer} for visiting {studio} 🙏
We loved photographing {baby}! If you liked our work, please leave us a review: {review_link}
Book {baby}'s next milestone shoot anytime 📸`,
  cancel:
`Hi {customer}, your booking {booking_no} on {date} at {time} has been cancelled. Reply here to reschedule anytime. – {studio}`,
  owner:
`🆕 Booking {booking_no} ({status})
👤 {customer} ({phone})
👶 {baby} {baby_age}
📅 {date} ⏰ {time}–{end_time}
🎁 {package} · {photos} photos
💰 Total {amount} · Paid {paid} · Bal {balance}
📝 {notes}`,
  shop:
`📸 Studio prep – {booking_no}
📅 {date} ⏰ {time}–{end_time}
👶 {baby} {baby_age} · {package}
Customer: {customer} ({phone})
Notes: {notes}`,
  milestone:
`Hi {customer} 👋 {baby} is turning {milestone} soon! 🎂
Capture this milestone with *{studio}* 📸
Reply to book your slot.`,
};

export const DEFAULT_SETTINGS = {
  onboarded: false,
  studioName: 'My Baby Studio',
  ownerName: '',
  ownerPhone: '',
  shopPhone: '',
  countryCode: '91',
  address: '',
  mapLink: '',
  reviewLink: '',
  gstin: '',
  gstRate: 0,
  currency: 'INR',
  perPhotoPrice: 800,
  advanceType: 'percent', // percent | fixed
  advanceValue: 30,
  slotMinutes: 30,
  bufferMinutes: 15,
  defaultDuration: 60,
  editingDays: 3, // days to deliver after shoot
  // 0 = Sunday ... 6 = Saturday
  hours: {
    0: { open: true, start: '10:00', end: '19:00' },
    1: { open: true, start: '10:00', end: '19:00' },
    2: { open: false, start: '10:00', end: '19:00' },
    3: { open: true, start: '10:00', end: '19:00' },
    4: { open: true, start: '10:00', end: '19:00' },
    5: { open: true, start: '10:00', end: '19:00' },
    6: { open: true, start: '10:00', end: '19:00' },
  },
  lunchBlock: { enabled: true, start: '13:30', end: '14:30' },
  editBlock: { enabled: true, start: '19:30', end: '23:59' },
  upiId: '',
  upiName: '',
  payrollBasis: 'calendar', // calendar | 26 | 30
  templates: { ...DEFAULT_TEMPLATES },
  pinHash: '',
  rbacEnabled: false, // staff logins with roles & permissions
  roles: [],          // filled with built-in roles by auth.ensureRoles()
  lastBackup: '',
  checklistDismissed: false,
  theme: { accent: '#8e3b6b' }, // studio brand colour; dark mode & contrast are per device (js/theme.js)
  docs: {
    terms: 'Advance confirms your slot and is adjustable against a new date within 3 months.\nEdited photos are delivered on WhatsApp / Google Drive within the promised days.',
    footer: 'Thank you for choosing us!',
    signName: '',
    estimateValidDays: 15,
    showQr: true,
  },
  docPrefix: {},        // override EST / INV / CM / RCT
  docSeq: {},           // running numbers per type and financial year, never reused
  noShowUsesCredit: true, // a no-show uses up a prepaid package session
};

export const db = { settings: structuredClone(DEFAULT_SETTINGS) };
COLLECTIONS.forEach((c) => (db[c] = []));

let idb = null;
const listeners = new Set();
const dirty = new Set();
let flushQueued = false;

function openIDB() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) return reject(new Error('no indexedDB'));
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(KV);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function idbGet(key) {
  return new Promise((resolve, reject) => {
    const tx = idb.transaction(KV, 'readonly');
    const r = tx.objectStore(KV).get(key);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

function idbSetMany(entries) {
  return new Promise((resolve, reject) => {
    const tx = idb.transaction(KV, 'readwrite');
    const s = tx.objectStore(KV);
    entries.forEach(([k, v]) => s.put(v, k));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function mergeSettings(saved) {
  const base = structuredClone(DEFAULT_SETTINGS);
  if (!saved) return base;
  const out = { ...base, ...saved };
  out.hours = { ...base.hours, ...(saved.hours || {}) };
  out.lunchBlock = { ...base.lunchBlock, ...(saved.lunchBlock || {}) };
  out.editBlock = { ...base.editBlock, ...(saved.editBlock || {}) };
  out.templates = { ...base.templates, ...(saved.templates || {}) };
  out.docs = { ...base.docs, ...(saved.docs || {}) };
  out.theme = { ...base.theme, ...(saved.theme || {}) };
  return out;
}

export async function load() {
  try {
    idb = await openIDB();
    db.settings = mergeSettings(await idbGet('settings'));
    for (const c of COLLECTIONS) db[c] = (await idbGet(c)) || [];
  } catch (e) {
    console.warn('IndexedDB unavailable, using localStorage', e);
    idb = null;
    const read = (k) => { try { return JSON.parse(localStorage.getItem(LS_PREFIX + k)); } catch { return null; } };
    db.settings = mergeSettings(read('settings'));
    for (const c of COLLECTIONS) db[c] = read(c) || [];
  }
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
}

async function flush() {
  flushQueued = false;
  const keys = [...dirty];
  dirty.clear();
  const entries = keys.map((k) => [k, structuredClone(db[k])]);
  try {
    if (idb) await idbSetMany(entries);
    else entries.forEach(([k, v]) => localStorage.setItem(LS_PREFIX + k, JSON.stringify(v)));
  } catch (e) {
    console.error('Save failed', e);
    window.dispatchEvent(new CustomEvent('store-error', { detail: e }));
  }
}

export function save(key) {
  dirty.add(key);
  if (!flushQueued) {
    flushQueued = true;
    queueMicrotask(flush);
  }
  listeners.forEach((fn) => fn(key));
}

export function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

export function all(coll) { return db[coll]; }
export function get(coll, id) { return db[coll].find((x) => x.id === id) || null; }

export function upsert(coll, obj) {
  if (!obj.id) { obj.id = uid(); obj.createdAt = new Date().toISOString(); }
  obj.updatedAt = new Date().toISOString();
  const i = db[coll].findIndex((x) => x.id === obj.id);
  if (i >= 0) db[coll][i] = obj; else db[coll].push(obj);
  save(coll);
  return obj;
}

export function remove(coll, id) {
  const i = db[coll].findIndex((x) => x.id === id);
  if (i >= 0) { db[coll].splice(i, 1); save(coll); }
}

export function saveSettings(patch) {
  Object.assign(db.settings, patch);
  save('settings');
}

export function exportJSON() {
  // API keys / tokens (settings.secrets) are never written to backup files.
  const out = { app: 'studio-desk', version: 1, exportedAt: new Date().toISOString(), settings: { ...db.settings, secrets: undefined } };
  COLLECTIONS.forEach((c) => (out[c] = db[c]));
  return JSON.stringify(out, null, 2);
}

export function importJSON(text) {
  const data = JSON.parse(text);
  if (data.app !== 'studio-desk') throw new Error('This is not a Studio Desk backup file');
  const keepSecrets = db.settings.secrets;
  db.settings = mergeSettings(data.settings);
  db.settings.secrets = keepSecrets || {};
  save('settings');
  COLLECTIONS.forEach((c) => { db[c] = Array.isArray(data[c]) ? data[c] : []; save(c); });
}

export function resetAll() {
  db.settings = structuredClone(DEFAULT_SETTINGS);
  save('settings');
  COLLECTIONS.forEach((c) => { db[c] = []; save(c); });
}

// Wait for pending writes (used before reload/import).
export function flushNow() { return dirty.size ? flush() : Promise.resolve(); }
