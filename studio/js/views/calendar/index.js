import { addDays, fmtDate, fmtMonth, fmtTime, fromMin, pad, parseDate, todayStr } from '../../core/dates.js';
import { esc, shareOrDownload, toast } from '../../core/dom.js';
import { go } from '../../core/router.js';
import { db } from '../../core/store.js';
import { can, canSeeBooking, visibleBookings } from '../../domain/auth.js';
import { activeFestivals, customerOf, STATUS } from '../../domain/bookings.js';
import { ACTIVE_STATUSES, busyIntervals, dayHours, freeSlotCount } from '../../domain/schedule.js';
import { icsFor } from '../../services/notify.js';
import { emptyState } from '../../ui/kit.js';
import { bookingRow } from '../bookings/row.js';
import { blockSheet } from './blockSheet.js';

const PPM = 1.1; // pixels per minute

export function calendarView(ctx) {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(ctx.query.date || '') ? ctx.query.date : todayStr();
  const ym = (ctx.query.m && /^\d{4}-\d{2}$/.test(ctx.query.m)) ? ctx.query.m : date.slice(0, 7);
  const actions = ctx.title('Calendar', { actions: `${can('calendar.block') ? '<button class="btn btn-sm btn-soft" data-block>⛔ Block</button>' : ''}<button class="btn btn-sm btn-ghost" data-export title="Export to phone calendar">📤</button>` });

  const [y, m] = ym.split('-').map(Number);
  const first = new Date(y, m - 1, 1);
  const lead = (first.getDay() + 6) % 7; // Monday first
  const gridStart = todayStr(new Date(y, m - 1, 1 - lead));
  const today = todayStr();
  const counts = {};
  db.bookings.forEach((b) => { if (ACTIVE_STATUSES.includes(b.status)) counts[b.date] = (counts[b.date] || 0) + 1; });
  const blockedDays = new Set(db.blocks.filter((b) => b.allDay).map((b) => b.date));

  let cells = '';
  for (let i = 0; i < 42; i++) {
    const d = addDays(gridStart, i);
    if (i === 35 && d.slice(0, 7) !== ym) break;
    const h = dayHours(d);
    const n = counts[d] || 0;
    const cls = ['mday', d.slice(0, 7) !== ym && 'other', (!h.open || blockedDays.has(d)) && 'closed', d === today && 'today', d === date && 'sel'].filter(Boolean).join(' ');
    cells += `<button class="${cls}" data-day="${d}" aria-label="${esc(fmtDate(d))}${n ? `, ${n} bookings` : ''}"><span>${parseDate(d).getDate()}</span><span class="dots">${'<i></i>'.repeat(Math.min(3, n))}</span></button>`;
  }
  const prevM = todayStr(new Date(y, m - 2, 1)).slice(0, 7);
  const nextM = todayStr(new Date(y, m, 1)).slice(0, 7);

  const hrs = dayHours(date);
  const dayBookings = visibleBookings().filter((b) => b.date === date && b.status !== 'cancelled').sort((a, b) => a.start.localeCompare(b.start));
  const fest = activeFestivals(date).filter((p) => (!p.validFrom || p.validFrom <= date) && (!p.validTo || p.validTo >= date));

  ctx.el.innerHTML = `<div class="cols-2">
    <div class="stack">
      <div class="card">
        <div class="cal-head"><button class="icon-btn" data-m="${prevM}" aria-label="Previous month">‹</button><h3>${esc(fmtMonth(ym))}</h3>
          <button class="btn btn-sm btn-ghost" data-today>Today</button><button class="icon-btn" data-m="${nextM}" aria-label="Next month">›</button></div>
        <div class="month-grid">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => `<div class="dow">${d}</div>`).join('')}${cells}</div>
      </div>
      <div class="card card-flush"><div class="card-head"><h3>${esc(fmtDate(date, { weekday: 'long', day: 'numeric', month: 'short' }))}</h3>${can('bookings.create') ? `<a class="btn btn-sm btn-primary" href="#/bookings/new?date=${date}">＋ Book</a>` : ''}</div>
        <p class="muted" style="padding:0 16px">${hrs.open ? `Open ${fmtTime(fromMin(hrs.start))}–${fmtTime(fromMin(hrs.end))} · ${freeSlotCount(date)} free slots` : 'Closed (weekly off)'}${fest.length ? ` · 🎉 ${fest.map((p) => esc(p.name)).join(', ')}` : ''}</p>
        <div class="list">${dayBookings.length ? dayBookings.map((b) => bookingRow(b)).join('') : emptyState('🗓️', 'No bookings', 'Tap an empty time on the timeline to book it.')}</div>
      </div>
    </div>
    <div class="card"><div class="card-head"><h3>Day timeline</h3><span class="muted">tap empty time to book</span></div>${timeline(date)}</div>
  </div>`;

  ctx.el.querySelectorAll('[data-day]').forEach((b) => (b.onclick = () => go(`calendar?date=${b.dataset.day}`, { replace: true })));
  ctx.el.querySelectorAll('[data-m]').forEach((b) => (b.onclick = () => go(`calendar?date=${date}&m=${b.dataset.m}`, { replace: true })));
  ctx.el.querySelector('[data-today]').onclick = () => go(`calendar?date=${today}`, { replace: true });
  actions.querySelector('[data-block]') && (actions.querySelector('[data-block]').onclick = () => blockSheet({ date }));
  actions.querySelector('[data-export]').onclick = async () => {
    const list = visibleBookings().filter((b) => b.date >= addDays(today, -1) && ACTIVE_STATUSES.includes(b.status) && b.status !== 'delivered');
    if (!list.length) return toast('No upcoming bookings to export');
    const r = await shareOrDownload('studio-bookings.ics', icsFor(list, { audience: 'owner' }), 'text/calendar');
    if (r !== 'cancelled') toast(`${list.length} bookings exported – open the file to add to your calendar`);
  };

  const tl = ctx.el.querySelector('.timeline');
  if (tl) {
    if (can('bookings.create')) tl.querySelector('.tl-click').onclick = (e) => {
      const rect = tl.getBoundingClientRect();
      const startMin = Number(tl.dataset.start);
      const step = Number(db.settings.slotMinutes) || 30;
      const t = Math.floor((startMin + (e.clientY - rect.top) / PPM) / step) * step;
      go(`bookings/new?date=${date}&time=${fromMin(t)}`);
    };
    tl.querySelectorAll('[data-booking]').forEach((el) => (el.onclick = () => go(`booking/${el.dataset.booking}`)));
    if (can('calendar.block')) tl.querySelectorAll('[data-blockid]').forEach((el) => (el.onclick = () => blockSheet({ block: db.blocks.find((b) => b.id === el.dataset.blockid) })));
  }
}

function timeline(date) {
  const s = db.settings;
  const hrs = dayHours(date);
  const ivs = busyIntervals(date);
  const dayStart = hrs.open ? hrs.start : 600;
  const startH = Math.floor(Math.min(dayStart, ...ivs.filter((i) => i.type === 'booking').map((i) => i.s), 9 * 60) / 60);
  const lastEnd = Math.max(hrs.end, ...ivs.filter((i) => i.type !== 'block' || !i.ref?.allDay).map((i) => i.e), 20 * 60);
  const endH = Math.min(24, Math.ceil(lastEnd / 60));
  const startMin = startH * 60, endMin = endH * 60;
  const H = (endMin - startMin) * PPM;
  const y = (min) => (Math.max(startMin, Math.min(endMin, min)) - startMin) * PPM;

  let html = `<div class="timeline" data-start="${startMin}" style="height:${H}px">`;
  html += `<div class="tl-click" style="top:0;height:${H}px"></div>`;
  for (let h = startH; h <= endH; h++) {
    html += `<div class="tl-line" style="top:${y(h * 60)}px"></div><div class="tl-hour" style="top:${y(h * 60)}px">${h === 24 ? '12 AM' : fmtTime(`${pad(h)}:00`).replace(':00', '')}</div>`;
  }
  if (hrs.open) {
    if (hrs.start > startMin) html += `<div class="tl-closed" style="top:0;height:${y(hrs.start)}px"></div>`;
    html += `<div class="tl-closed" style="top:${y(hrs.end)}px;height:${H - y(hrs.end)}px"></div>`;
  } else html += `<div class="tl-closed" style="top:0;height:${H}px"></div>`;

  // lanes for overlapping bookings
  const bookings = ivs.filter((i) => i.type === 'booking');
  const laneEnds = [];
  bookings.forEach((iv) => {
    let lane = laneEnds.findIndex((e) => e <= iv.s);
    if (lane < 0) { lane = laneEnds.length; laneEnds.push(0); }
    laneEnds[lane] = iv.e;
    iv.lane = lane;
  });
  const lanes = Math.max(1, laneEnds.length);

  for (const iv of ivs) {
    const top = y(iv.s), h = Math.max(26, y(iv.e) - y(iv.s) - 2);
    if (iv.type === 'booking') {
      const b = iv.ref, c = customerOf(b) || {};
      const w = 100 / lanes;
      const pos = `top:${top}px;height:${h}px;left:calc(${iv.lane * w}% + 6px);right:auto;width:calc(${w}% - 12px);z-index:2`;
      html += canSeeBooking(b)
        ? `<div class="tl-ev booking ${STATUS[b.status]?.cls || ''}" data-booking="${b.id}" style="${pos}">
        <b>${esc(c.name || 'Customer')}${c.babyName ? ' · ' + esc(c.babyName) : ''}</b>${esc(fmtTime(b.start))}–${esc(fmtTime(b.end))} · ${esc(b.pkgName)}</div>`
        : `<div class="tl-ev block" style="${pos};pointer-events:none"><b>Booked</b>${esc(fmtTime(b.start))}–${esc(fmtTime(b.end))}</div>`;
    } else {
      const cls = iv.type === 'block' ? 'block' : iv.type;
      const attr = iv.type === 'block' ? `data-blockid="${iv.ref.id}"` : '';
      html += `<div class="tl-ev ${cls}" ${attr} style="top:${top}px;height:${h}px;z-index:1;${iv.type === 'block' ? '' : 'pointer-events:none'}"><b>${iv.type === 'editing' ? '🎨 ' : iv.type === 'lunch' ? '🍱 ' : '⛔ '}${esc(iv.label)}</b>${iv.ref?.note ? esc(iv.ref.note) : ''}</div>`;
    }
  }
  if (date === todayStr()) {
    const n = new Date();
    const mins = n.getHours() * 60 + n.getMinutes();
    if (mins >= startMin && mins <= endMin) html += `<div class="tl-now" style="top:${y(mins)}px"></div>`;
  }
  html += `</div>`;
  if (s.editBlock.enabled) html += `<p class="muted mt-3">🎨 Editing time ${fmtTime(s.editBlock.start)}–${fmtTime(s.editBlock.end)} is blocked from bookings (change in Settings).</p>`;
  return html;
}
