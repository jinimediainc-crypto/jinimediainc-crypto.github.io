import qrcode from '../vendor/qrcode.js';
import { ageText, fmtDate, fmtTime, pad, parseDate, toMin } from '../core/dates.js';
import { fmtMoney } from '../core/format.js';
import { db } from '../core/store.js';
import { computeAmounts, customerOf, STATUS } from '../domain/bookings.js';
import { shareOrDownload, toast } from '../core/dom.js';

export const TEMPLATE_INFO = {
  confirm: { label: 'Booking confirmation', to: 'customer' },
  payment: { label: 'Advance / payment request', to: 'customer' },
  receipt: { label: 'Payment receipt', to: 'customer' },
  reminder: { label: 'Reminder (day before)', to: 'customer' },
  delivered: { label: 'Photos ready / delivered', to: 'customer' },
  thanks: { label: 'Thank you + review', to: 'customer' },
  cancel: { label: 'Cancellation', to: 'customer' },
  owner: { label: 'Alert to owner', to: 'owner' },
  shop: { label: 'Alert to shop / reception', to: 'shop' },
  milestone: { label: 'Milestone offer', to: 'customer' },
};

export const VARS = ['customer', 'phone', 'baby', 'baby_age', 'date', 'time', 'end_time', 'package', 'photos', 'amount', 'paid',
  'balance', 'advance_due', 'booking_no', 'status', 'notes', 'studio', 'owner', 'address', 'map', 'upi', 'upi_link',
  'calendar_link', 'review_link', 'milestone'];

export function normPhone(p) {
  let d = String(p || '').replace(/\D/g, '');
  if (!d) return '';
  if (d.startsWith('0')) d = d.replace(/^0+/, '');
  if (d.length <= 10) d = (db.settings.countryCode || '91') + d;
  return d;
}

export function upiLink(amount, note = '') {
  const s = db.settings;
  if (!s.upiId) return '';
  const q = new URLSearchParams({ pa: s.upiId, pn: s.upiName || s.studioName, cu: 'INR' });
  if (amount > 0) q.set('am', Number(amount).toFixed(2));
  if (note) q.set('tn', note.slice(0, 40));
  return `upi://pay?${q.toString().replace(/\+/g, '%20')}`;
}

function gcalStamp(date, time) { return `${date.replace(/-/g, '')}T${time.replace(':', '')}00`; }

function gcalLink(b, { title, details } = {}) {
  const s = db.settings;
  const c = customerOf(b);
  const q = new URLSearchParams({
    action: 'TEMPLATE',
    text: title || `${c?.babyName ? c.babyName + "'s " : ''}photoshoot – ${s.studioName}`,
    dates: `${gcalStamp(b.date, b.start)}/${gcalStamp(b.date, b.end)}`,
    details: details || `Booking ${b.no} · ${b.pkgName}`,
    location: s.address || s.studioName,
    ctz: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata',
  });
  return `https://calendar.google.com/calendar/render?${q}`;
}

export function vars(b, extra = {}) {
  const s = db.settings;
  const c = customerOf(b) || {};
  const a = computeAmounts(b);
  return {
    customer: c.name || 'there',
    phone: c.phone || '',
    baby: c.babyName || 'your little one',
    baby_age: c.babyDob ? `(${ageText(c.babyDob, b.date)})` : '',
    date: fmtDate(b.date),
    time: fmtTime(b.start),
    end_time: fmtTime(b.end),
    package: b.pkgName || '',
    photos: a.photos,
    amount: fmtMoney(a.total),
    paid: fmtMoney(a.paid),
    balance: fmtMoney(Math.max(0, a.balance)),
    advance_due: fmtMoney(a.advanceDue || a.balance),
    booking_no: b.no,
    status: STATUS[b.status]?.label || b.status,
    notes: b.notes || '-',
    studio: s.studioName,
    owner: s.ownerName,
    address: s.address,
    map: s.mapLink,
    upi: s.upiId || '(ask at studio)',
    upi_link: upiLink(a.advanceDue || a.balance, b.no),
    calendar_link: gcalLink(b),
    review_link: s.reviewLink || '',
    milestone: '',
    ...extra,
  };
}

export function fill(tpl, v) {
  return String(tpl || '')
    .replace(/\{(\w+)\}/g, (m, k) => (k in v ? String(v[k] ?? '') : m))
    .replace(/\n{3,}/g, '\n\n')
    .split('\n').map((l) => l.replace(/\s+$/, '')).join('\n')
    .trim();
}

export function messageFor(kind, b, extra) { return fill(db.settings.templates[kind], vars(b, extra)); }

export function recipientPhone(to, b) {
  if (to === 'owner') return db.settings.ownerPhone;
  if (to === 'shop') return db.settings.shopPhone || db.settings.ownerPhone;
  return customerOf(b)?.phone;
}

export function waLink(phone, text) {
  const p = normPhone(phone);
  return `https://wa.me/${p}?text=${encodeURIComponent(text)}`;
}

export function smsLink(phone, text) {
  const p = normPhone(phone);
  return `sms:${p ? '+' + p : ''}?&body=${encodeURIComponent(text)}`;
}

export function openLink(url) {
  const w = window.open(url, '_blank', 'noopener');
  if (!w) location.href = url;
}

// ---------- ICS ----------
function icsEsc(s) { return String(s || '').replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;'); }
function icsUtc(date, time) {
  const d = parseDate(date);
  const m = toMin(time);
  d.setHours(Math.floor(m / 60), m % 60, 0, 0);
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}00Z`;
}
function fold(line) {
  const out = [];
  while (line.length > 74) { out.push(line.slice(0, 74)); line = ' ' + line.slice(74); }
  out.push(line);
  return out.join('\r\n');
}

export function icsFor(bookings, { audience = 'customer' } = {}) {
  const s = db.settings;
  const now = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Studio Desk//Bookings//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH'];
  for (const b of bookings) {
    const c = customerOf(b) || {};
    const a = computeAmounts(b);
    const summary = audience === 'customer'
      ? `${c.babyName ? c.babyName + "'s " : ''}photoshoot at ${s.studioName}`
      : `📸 ${c.name || ''}${c.babyName ? ' – ' + c.babyName : ''} (${b.pkgName})`;
    const desc = audience === 'customer'
      ? `Booking ${b.no}\nPackage: ${b.pkgName}\nTotal: ${fmtMoney(a.total)} · Balance: ${fmtMoney(Math.max(0, a.balance))}\n${s.mapLink || ''}`
      : `Booking ${b.no} · ${c.phone || ''}\nPackage: ${b.pkgName} · ${a.photos} photos\nBalance: ${fmtMoney(Math.max(0, a.balance))}\n${b.notes || ''}`;
    lines.push(
      'BEGIN:VEVENT',
      `UID:${b.id}@studio-desk`,
      `DTSTAMP:${now}`,
      `DTSTART:${icsUtc(b.date, b.start)}`,
      `DTEND:${icsUtc(b.date, b.end)}`,
      fold(`SUMMARY:${icsEsc(summary)}`),
      fold(`DESCRIPTION:${icsEsc(desc)}`),
      fold(`LOCATION:${icsEsc(s.address || s.studioName)}`),
      `STATUS:${b.status === 'cancelled' ? 'CANCELLED' : b.status === 'tentative' ? 'TENTATIVE' : 'CONFIRMED'}`,
      'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Photoshoot reminder', 'TRIGGER:-PT2H', 'END:VALARM',
      'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Photoshoot tomorrow', 'TRIGGER:-P1D', 'END:VALARM',
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}

// ---------- QR ----------
export function qrSvg(text, size = 220) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  const cell = size / (n + 8);
  let path = '';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) path += `M${(c + 4) * cell},${(r + 4) * cell}h${cell}v${cell}h-${cell}z`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" role="img" aria-label="QR code"><rect width="100%" height="100%" fill="#fff"/><path d="${path}" fill="#111"/></svg>`;
}

/** Give the customer a calendar invite (.ics): native share sheet, or a download to attach in WhatsApp. */
export async function shareInvite(b) {
  const r = await shareOrDownload(`${b.no}-photoshoot.ics`, icsFor([b], { audience: 'customer' }), 'text/calendar', `Photoshoot ${fmtDate(b.date)} ${fmtTime(b.start)}`);
  if (r === 'downloaded') toast('Invite downloaded – attach it in WhatsApp');
}
/** Open Google Calendar with the shoot pre-filled (owner's calendar). */
export function addToGoogleCalendar(b) {
  const c = customerOf(b) || {};
  openLink(gcalLink(b, { title: `📸 ${c.name || ''}${c.babyName ? ' – ' + c.babyName : ''} (${b.pkgName})`, details: messageFor('owner', b) }));
}
