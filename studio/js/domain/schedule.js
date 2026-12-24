import { fmtTime, fromMin, parseDate, toMin } from '../core/dates.js';
import { db } from '../core/store.js';

// ---------- time blocks ----------
export const BLOCK_REASONS = ['Editing', 'Personal', 'Holiday / Festival off', 'Outdoor shoot', 'Studio maintenance', 'Other'];

export const ACTIVE_STATUSES = ['tentative', 'confirmed', 'shot', 'editing', 'delivered'];

export function dayHours(date) {
  const h = db.settings.hours[parseDate(date).getDay()] || { open: false };
  return { open: !!h.open, start: toMin(h.start || '10:00'), end: toMin(h.end || '19:00') };
}

// Busy intervals for a day: bookings, manual blocks, lunch & editing blocks.
export function busyIntervals(date, { excludeId = null } = {}) {
  const s = db.settings;
  const out = [];
  for (const b of db.bookings) {
    if (b.date !== date || b.id === excludeId || !ACTIVE_STATUSES.includes(b.status)) continue;
    out.push({ s: toMin(b.start), e: toMin(b.end), type: 'booking', ref: b, buffer: true });
  }
  for (const bl of db.blocks) {
    if (bl.date !== date) continue;
    out.push({ s: bl.allDay ? 0 : toMin(bl.start), e: bl.allDay ? 1440 : toMin(bl.end), type: 'block', ref: bl, label: bl.reason || 'Blocked' });
  }
  if (s.lunchBlock.enabled) out.push({ s: toMin(s.lunchBlock.start), e: toMin(s.lunchBlock.end), type: 'lunch', label: 'Lunch break' });
  if (s.editBlock.enabled) {
    const e = toMin(s.editBlock.end);
    out.push({ s: toMin(s.editBlock.start), e: e >= 1439 ? 1440 : e, type: 'editing', label: 'Editing time' });
  }
  return out.sort((a, b) => a.s - b.s);
}

function labelOf(iv) {
  if (iv.type === 'booking') return `Booking ${iv.ref.no} (${fmtTime(iv.ref.start)}–${fmtTime(iv.ref.end)})`;
  return `${iv.label} (${fmtTime(fromMin(iv.s))}–${fmtTime(fromMin(Math.min(iv.e, 1439)))})`;
}

// Returns a list of human-readable problems with booking [start, end) on date.
export function findConflicts(date, start, end, excludeId = null) {
  const s = toMin(start), e = toMin(end);
  const buf = Number(db.settings.bufferMinutes) || 0;
  const problems = [];
  if (e <= s) problems.push('End time must be after start time');
  const hrs = dayHours(date);
  if (!hrs.open) problems.push('Studio is closed on this day (weekly off)');
  else if (s < hrs.start || e > hrs.end) problems.push(`Outside working hours (${fmtTime(fromMin(hrs.start))}–${fmtTime(fromMin(hrs.end))})`);
  for (const iv of busyIntervals(date, { excludeId })) {
    const pad = iv.buffer ? buf : 0;
    const ivEnd = iv.e + pad;
    const myEnd = iv.buffer ? e + buf : e;
    if (s < ivEnd && iv.s < myEnd) problems.push(`Overlaps ${labelOf(iv)}${pad ? ` incl. ${buf} min buffer` : ''}`);
  }
  return problems;
}

// Slot grid for a day: every slotMinutes from opening to closing-duration.
export function slotsFor(date, duration, excludeId = null) {
  const hrs = dayHours(date);
  if (!hrs.open) return [];
  const step = Math.max(5, Number(db.settings.slotMinutes) || 30);
  const slots = [];
  for (let t = hrs.start; t + duration <= hrs.end; t += step) {
    const start = fromMin(t), end = fromMin(t + duration);
    const conflicts = findConflicts(date, start, end, excludeId);
    slots.push({ start, end, free: conflicts.length === 0, reason: conflicts[0] || '' });
  }
  return slots;
}

export function freeSlotCount(date, duration = Number(db.settings.defaultDuration) || 60) {
  return slotsFor(date, duration).filter((x) => x.free).length;
}

export function staffOnLeave(staffId, date) {
  return db.leaves.find((l) => l.staffId === staffId && l.status === 'approved' && l.from <= date && l.to >= date) || null;
}
