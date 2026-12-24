import { db, get } from '../store.js';
import { esc, fmtMoney, fmtDate, fmtTime, todayStr, monthKey, ageText, toast, confirmDialog, openSheet, emptyState, fmtDuration, toMin, num } from '../util.js';
import { STATUS, NEXT_STEP, PIPELINE, computeAmounts, customerOf, setStatus, deleteBooking, deletePayment, saveBooking } from '../bookings.js';
import { modeLabel } from '../accounts.js';
import { staffOnLeave } from '../schedule.js';
import { messageFor, waLink, openLink } from '../notify.js';
import { bookingRow, statusBadge, payBadge, notifySheet, paymentSheet, invoiceSheet } from './common.js';
import { go, refresh, back } from '../nav.js';

const FILTERS = [
  ['upcoming', 'Upcoming'], ['today', 'Today'], ['editing', 'Editing'], ['unpaid', 'Unpaid'],
  ['month', 'This month'], ['done', 'Delivered'], ['cancelled', 'Cancelled'], ['all', 'All'],
];

export function bookingsList(ctx) {
  const f = ctx.query.f || 'upcoming';
  const q = (ctx.query.q || '').toLowerCase();
  const today = todayStr();
  ctx.title('Bookings', { actions: `<a class="btn btn-primary btn-sm" href="#/bookings/new">＋ New</a>` });
  const test = {
    upcoming: (b) => b.date >= today && !['cancelled', 'noshow', 'delivered'].includes(b.status),
    today: (b) => b.date === today,
    editing: (b) => b.status === 'shot' || b.status === 'editing',
    unpaid: (b) => !['cancelled', 'noshow'].includes(b.status) && computeAmounts(b).balance > 0.5,
    month: (b) => monthKey(b.date) === monthKey(today) && b.status !== 'cancelled',
    done: (b) => b.status === 'delivered',
    cancelled: (b) => b.status === 'cancelled' || b.status === 'noshow',
    all: () => true,
  }[f] || (() => true);
  let list = db.bookings.filter(test);
  if (q) list = list.filter((b) => {
    const c = customerOf(b) || {};
    return [b.no, c.name, c.phone, c.babyName, b.pkgName].join(' ').toLowerCase().includes(q);
  });
  const asc = ['upcoming', 'today', 'editing'].includes(f);
  list.sort((a, b) => (asc ? 1 : -1) * (a.date + a.start).localeCompare(b.date + b.start));

  // group by date
  let html = '', last = '';
  for (const b of list.slice(0, 300)) {
    if (b.date !== last) { html += `<div class="section-title" style="padding:12px 16px 4px">${esc(fmtDate(b.date))}</div>`; last = b.date; }
    html += bookingRow(b);
  }

  ctx.el.innerHTML = `<div class="stack">
    <div class="search"><input type="search" placeholder="Search name, phone, baby, booking no…" value="${esc(ctx.query.q || '')}" data-q></div>
    <div class="seg">${FILTERS.map(([k, l]) => `<button data-f="${k}" class="${k === f ? 'on' : ''}">${l}</button>`).join('')}</div>
    <div class="card card-flush"><div class="list">${html || emptyState('📸', 'No bookings here', f === 'upcoming' ? 'New bookings will show up here.' : '', '<a class="btn btn-primary" href="#/bookings/new">＋ New booking</a>')}</div></div>
    ${list.length > 300 ? '<p class="muted">Showing first 300 – use search to narrow down.</p>' : ''}
  </div>`;
  ctx.el.querySelectorAll('[data-f]').forEach((b) => (b.onclick = () => go(`bookings?f=${b.dataset.f}${q ? '&q=' + encodeURIComponent(q) : ''}`, { replace: true })));
  const input = ctx.el.querySelector('[data-q]');
  let t;
  input.oninput = () => { clearTimeout(t); t = setTimeout(() => go(`bookings?f=${f}&q=${encodeURIComponent(input.value)}`, { replace: true }), 300); };
  if (q) { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }
}

export function bookingDetail(ctx) {
  const b = get('bookings', ctx.params.id);
  if (!b) { ctx.title('Booking', { back: true }); ctx.el.innerHTML = emptyState('🤷', 'Booking not found'); return; }
  const c = customerOf(b) || {};
  const a = computeAmounts(b);
  const next = NEXT_STEP[b.status];
  const pipeIdx = PIPELINE.indexOf(b.status);
  const series = b.seriesId ? db.bookings.filter((x) => x.seriesId === b.seriesId).sort((x, y) => x.seriesIndex - y.seriesIndex) : [];
  const staff = (b.staffIds || []).map((id) => get('staff', id)).filter(Boolean);
  ctx.title(b.no, { back: true, actions: `<a class="btn btn-sm btn-ghost" href="#/booking/${b.id}/edit">Edit</a>` });

  ctx.el.innerHTML = `<div class="cols-2">
    <div class="stack">
      <div class="card">
        <div class="row" style="align-items:flex-start">
          <div class="avatar">👶</div>
          <div class="item-main"><h2 style="font-size:19px">${esc(c.name || 'Customer')}</h2>
            <div class="muted">${c.babyName ? `Baby ${esc(c.babyName)}${c.babyDob ? ` · ${esc(ageText(c.babyDob, b.date))} on shoot day` : ''}` : ''}</div>
            <div class="row-wrap" style="margin-top:6px">${statusBadge(b.status)} ${payBadge(b)} ${b.seriesTotal > 1 ? `<span class="badge badge-primary">Session ${b.seriesIndex}/${b.seriesTotal}</span>` : ''}</div>
          </div>
        </div>
        ${pipeIdx >= 0 ? `<div class="stepper" style="margin-top:14px">${PIPELINE.map((st, i) => `<div class="${i <= pipeIdx ? 'done' : ''}">${STATUS[st].label}</div>`).join('')}</div>` : ''}
        <hr>
        <dl class="kv">
          <dt>Date</dt><dd>${esc(fmtDate(b.date))}</dd>
          <dt>Time</dt><dd>${esc(fmtTime(b.start))} – ${esc(fmtTime(b.end))} (${fmtDuration(toMin(b.end) - toMin(b.start))})</dd>
          <dt>Package</dt><dd>${esc(b.pkgName)}</dd>
          <dt>Photos</dt><dd>${a.photos}${b.photosIncluded ? ` (incl. ${b.photosIncluded}${a.extraPhotos ? `, +${a.extraPhotos} extra` : ''})` : ''} <button class="btn btn-sm btn-ghost" data-photos>Update</button></dd>
          <dt>Phone</dt><dd>${c.phone ? `<a href="tel:${esc(c.phone)}">${esc(c.phone)}</a>` : '—'}</dd>
          ${staff.length ? `<dt>Team</dt><dd>${staff.map((s) => esc(s.name) + (staffOnLeave(s.id, b.date) ? ' ⚠️ on leave' : '')).join(', ')}</dd>` : ''}
          ${b.editingDue && ['shot', 'editing'].includes(b.status) ? `<dt>Deliver by</dt><dd>${esc(fmtDate(b.editingDue))}</dd>` : ''}
          ${b.notes ? `<dt>Notes</dt><dd>${esc(b.notes)}</dd>` : ''}
        </dl>
        <div class="btn-row start">
          ${next ? `<button class="btn btn-primary" data-next="${next[0]}">${next[1]} →</button>` : ''}
          <button class="btn btn-wa" data-notify>WhatsApp / Notify</button>
          ${c.id ? `<a class="btn" href="#/customer/${c.id}">Customer</a>` : ''}
        </div>
      </div>

      ${series.length > 1 ? `<div class="card card-flush"><div class="card-head"><h3>Plan sessions (${series.filter((x) => x.status === 'delivered').length}/${series.length} done)</h3></div><div class="list">${series.map((x) => bookingRow(x, { showDate: true })).join('')}</div></div>` : ''}
    </div>

    <div class="stack">
      <div class="card">
        <div class="card-head"><h3>Payment</h3><button class="btn btn-sm btn-ghost" data-invoice>🧾 Invoice</button></div>
        <div class="summary-box">
          ${b.basePrice ? `<span>${esc(b.pkgName)}</span><span class="num">${fmtMoney(b.basePrice)}</span>` : ''}
          ${a.extraPhotos ? `<span>${b.basePrice ? 'Extra' : 'Edited'} photos ${a.extraPhotos} × ${fmtMoney(b.extraPhotoPrice)}</span><span class="num">${fmtMoney(a.extraPhotos * b.extraPhotoPrice)}</span>` : ''}
          ${a.addons ? `<span>${esc(b.addonsNote || 'Add-ons')}</span><span class="num">${fmtMoney(a.addons)}</span>` : ''}
          ${a.discount ? `<span>Discount</span><span class="num">− ${fmtMoney(a.discount)}</span>` : ''}
          ${a.gst ? `<span>GST ${a.gstRate}%</span><span class="num">${fmtMoney(a.gst)}</span>` : ''}
          <span class="total">Total</span><span class="total num">${fmtMoney(a.total)}</span>
          <span>Paid</span><span class="num ok">${fmtMoney(a.paid)}</span>
          <span class="strong">Balance</span><span class="num strong ${a.balance > 0.5 ? 'danger-t' : ''}">${fmtMoney(a.balance)}</span>
        </div>
        ${a.advanceDue > 0 && b.status !== 'cancelled' ? `<div class="alert" style="margin-top:10px">Advance pending: <b>${fmtMoney(a.advanceDue)}</b> (${db.settings.advanceType === 'fixed' ? 'fixed' : db.settings.advanceValue + '%'})</div>` : ''}
        <div class="list" style="margin:10px -16px 0">${(b.payments || []).map((p) => `<div class="item"><div class="item-main"><b>${fmtMoney(p.amount)}</b><div class="item-sub">${esc(fmtDate(p.date))} · ${esc(modeLabel(p.mode))}${p.ref ? ' · ' + esc(p.ref) : ''}${p.note ? ' · ' + esc(p.note) : ''}</div></div><button class="icon-btn" data-delpay="${p.id}" aria-label="Delete payment">🗑️</button></div>`).join('')}</div>
        <div class="btn-row start">
          ${b.status !== 'cancelled' ? `<button class="btn btn-primary" data-pay>💰 Receive payment</button>` : ''}
          ${a.balance > 0.5 && c.phone ? `<button class="btn" data-payreq>Request on WhatsApp</button>` : ''}
        </div>
      </div>

      <div class="card">
        <div class="card-head"><h3>More</h3></div>
        <div class="btn-row start" style="margin-top:0">
          <a class="btn" href="#/booking/${b.id}/edit">📅 Reschedule / edit</a>
          ${['cancelled', 'noshow', 'delivered'].includes(b.status) ? (b.status !== 'delivered' ? `<button class="btn" data-restore>↩︎ Restore</button>` : '') : `<button class="btn" data-noshow>No-show</button><button class="btn btn-danger-ghost" data-cancel>Cancel booking</button>`}
          <button class="btn btn-danger-ghost" data-delete>Delete</button>
        </div>
        ${(b.notifications || []).length ? `<hr><div class="muted">Messages sent: ${b.notifications.slice(-6).map((n) => `${esc(n.kind)} → ${esc(n.to)} (${new Date(n.at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })})`).join(' · ')}</div>` : ''}
      </div>
    </div>
  </div>`;

  const $ = (s) => ctx.el.querySelector(s);
  $('[data-notify]').onclick = () => notifySheet(b, { kind: b.status === 'delivered' ? 'delivered' : b.status === 'cancelled' ? 'cancel' : 'confirm' });
  $('[data-invoice]').onclick = () => invoiceSheet(b);
  $('[data-pay]') && ($('[data-pay]').onclick = () => paymentSheet(b, refresh));
  $('[data-payreq]') && ($('[data-payreq]').onclick = () => openLink(waLink(c.phone, messageFor('payment', b))));
  $('[data-photos]').onclick = () => photosSheet(b);
  $('[data-next]') && ($('[data-next]').onclick = () => {
    const st = $('[data-next]').dataset.next;
    setStatus(b, st);
    toast(`${STATUS[st].label} ✓`);
    refresh();
    if (st === 'delivered' && c.phone) notifySheet(b, { kind: 'delivered', title: 'Tell the customer' });
    if (st === 'shot' && b.pkgType === 'per_photo') photosSheet(b);
  });
  ctx.el.querySelectorAll('[data-delpay]').forEach((btn) => (btn.onclick = async () => {
    if (await confirmDialog('Delete this payment? The receipt voucher will be removed from accounts too.', { ok: 'Delete', danger: true })) {
      deletePayment(b, btn.dataset.delpay); toast('Payment deleted'); refresh();
    }
  }));
  $('[data-cancel]') && ($('[data-cancel]').onclick = async () => {
    if (!(await confirmDialog(`Cancel ${b.no}? The time slot will be freed and the sale removed from accounts.${a.paid ? `\n\n${fmtMoney(a.paid)} was paid – record a refund in Accounts → Payment if you return it.` : ''}`, { ok: 'Cancel booking', cancel: 'Keep', danger: true }))) return;
    setStatus(b, 'cancelled'); toast('Booking cancelled'); refresh();
    if (c.phone) notifySheet(b, { kind: 'cancel', title: 'Inform customer' });
  });
  $('[data-noshow]') && ($('[data-noshow]').onclick = async () => {
    if (await confirmDialog('Mark as no-show? The sale is removed; any advance stays as received.', { ok: 'Mark no-show' })) { setStatus(b, 'noshow'); refresh(); }
  });
  $('[data-restore]') && ($('[data-restore]').onclick = () => { setStatus(b, 'confirmed'); toast('Restored'); refresh(); });
  $('[data-delete]').onclick = async () => {
    if (!(await confirmDialog(`Permanently delete ${b.no} with its payments and accounting entries? This cannot be undone.`, { ok: 'Delete', danger: true }))) return;
    deleteBooking(b); toast('Deleted'); back('bookings');
  };
}

function photosSheet(b) {
  const a = computeAmounts(b);
  const sh = openSheet({ title: 'Final photo count', body: `<form class="form">
    <p class="muted">${b.photosIncluded ? `${b.photosIncluded} photos included in the package. Extra photos are charged at ${fmtMoney(b.extraPhotoPrice)} each.` : `Charged at ${fmtMoney(b.extraPhotoPrice)} per edited photo.`}</p>
    <label class="field"><span>Number of edited photos the customer selected</span><input type="number" name="photos" min="0" inputmode="numeric" value="${a.photos}"></label>
    <div class="summary-box"><span>New total</span><b class="num" data-total>${fmtMoney(a.total)}</b></div>
    <div class="btn-row"><button class="btn btn-primary">Save</button></div></form>` });
  const f = sh.el.querySelector('form');
  f.photos.oninput = () => { sh.el.querySelector('[data-total]').textContent = fmtMoney(computeAmounts({ ...b, photos: num(f.photos.value) }).total); };
  f.onsubmit = (e) => { e.preventDefault(); b.photos = num(f.photos.value); saveBooking(b); sh.close(); toast('Updated – invoice & accounts adjusted'); refresh(); };
}

