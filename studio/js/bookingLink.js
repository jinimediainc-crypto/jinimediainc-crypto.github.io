// Customer self-booking link: studio info + packages are encoded into the URL,
// so the public page works without a server. Requests come back via WhatsApp.
import { db } from './store.js';
import { b64urlEncode, todayStr } from './util.js';

export function appBaseUrl() { return new URL('.', location.href).href.split('#')[0]; }

export function bookingConfig() {
  const s = db.settings;
  const today = todayStr();
  const hours = [0, 1, 2, 3, 4, 5, 6].map((d) => { const h = s.hours[d]; return [h.open ? 1 : 0, h.start, h.end]; });
  const pk = db.packages
    .filter((p) => p.active && !(p.type === 'festival' && p.validTo && p.validTo < today))
    .map((p) => [p.id, p.name, p.type, p.price || 0, p.photos || 0, p.durationMin || 60, p.extraPhotoPrice === '' || p.extraPhotoPrice == null ? s.perPhotoPrice : p.extraPhotoPrice, p.validFrom || '', p.validTo || '', p.sessions || 1, (p.description || '').slice(0, 120)]);
  return {
    v: 1,
    n: s.studioName,
    p: s.shopPhone || s.ownerPhone,
    cc: s.countryCode || '91',
    a: s.address,
    m: s.mapLink,
    h: hours,
    l: [s.lunchBlock.enabled ? 1 : 0, s.lunchBlock.start, s.lunchBlock.end],
    e: [s.editBlock.enabled ? 1 : 0, s.editBlock.start, s.editBlock.end],
    s: Number(s.slotMinutes) || 30,
    k: pk,
    app: appBaseUrl(),
  };
}

export function bookingLinkUrl() { return `${appBaseUrl()}book.html#c=${b64urlEncode(bookingConfig())}`; }
