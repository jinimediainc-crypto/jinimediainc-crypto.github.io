import { ageText, fmtDate, fmtDuration, fmtTime, toMin } from '../../core/dates.js';
import { confirmDialog, esc, openSheet, toast } from '../../core/dom.js';
import { fmtMoney, num } from '../../core/format.js';
import { back, go, refresh } from '../../core/router.js';
import { db, get } from '../../core/store.js';
import { modeLabel } from '../../domain/accounts.js';
import { can, canSeeBooking, maskPhone } from '../../domain/auth.js';
import { computeAmounts, customerOf, deleteBooking, deletePayment, NEXT_STEP, PIPELINE, saveBooking, setStatus, STATUS } from '../../domain/bookings.js';
import { sessionIndex } from '../../domain/plans.js';
import { staffOnLeave } from '../../domain/schedule.js';
import { queueNow } from '../../services/messaging.js';
import { emptyState, payBadge, statusBadge } from '../../ui/kit.js';
import { notifySheet } from './notifySheet.js';
import { paymentSheet } from './paymentSheet.js';
import { bookingRow } from './row.js';
import { sendNowSheet } from '../messages.js';
import { settlementRows, summaryBox, taxRows } from '../../ui/money.js';

export function bookingDetail(ctx) {
  const b = get('bookings', ctx.params.id);
  if (!b || !canSeeBooking(b)) { ctx.title('Booking', { back: true }); ctx.el.innerHTML = b ? emptyState('🔒', 'Not assigned to you', 'You can only open shoots you are assigned to.') : emptyState('🤷', 'Booking not found'); return; }
  const P = { edit: can('bookings.edit'), status: can('bookings.status'), del: can('bookings.delete'), money: can('amounts.view'), pay: can('payments.receive'), delpay: can('payments.delete'), contact: can('customers.contact'), cust: can('customers.contact') || can('customers.edit') };
  const c = customerOf(b) || {};
  const a = computeAmounts(b);
  const next = NEXT_STEP[b.status];
  const pipeIdx = PIPELINE.indexOf(b.status);
  const series = b.seriesId ? db.bookings.filter((x) => x.seriesId === b.seriesId).sort((x, y) => x.seriesIndex - y.seriesIndex) : [];
  const staff = (b.staffIds || []).map((id) => get('staff', id)).filter(Boolean);
  ctx.title(b.no, { back: true, actions: P.edit ? `<a class="btn btn-sm btn-ghost" href="#/booking/${b.id}/edit">Edit</a>` : '' });

  ctx.el.innerHTML = `<div class="cols-2">
    <div class="stack">
      <div class="card">
        <div class="row items-start">
          <div class="avatar">👶</div>
          <div class="item-main"><h2 style="font-size:19px">${esc(c.name || 'Customer')}</h2>
            <div class="muted">${c.babyName ? `Baby ${esc(c.babyName)}${c.babyDob ? ` · ${esc(ageText(c.babyDob, b.date))} on shoot day` : ''}` : ''}</div>
            <div class="row-wrap mt-2">${statusBadge(b.status)} ${P.money ? payBadge(b) : ''} ${b.seriesTotal > 1 ? `<span class="badge badge-primary">Session ${b.seriesIndex}/${b.seriesTotal}</span>` : ''}${b.planId && get('plans', b.planId) ? `<a class="badge badge-primary" href="#/customer/${b.customerId}?tab=packages">🎟️ Prepaid ${sessionIndex(b) || '–'}/${get('plans', b.planId).sessions}</a>` : ''}</div>
          </div>
        </div>
        ${pipeIdx >= 0 ? `<div class="stepper mt-4">${PIPELINE.map((st, i) => `<div class="${i <= pipeIdx ? 'done' : ''}">${STATUS[st].label}</div>`).join('')}</div>` : ''}
        <hr>
        <dl class="kv">
          <dt>Date</dt><dd>${esc(fmtDate(b.date))}</dd>
          <dt>Time</dt><dd>${esc(fmtTime(b.start))} – ${esc(fmtTime(b.end))} (${fmtDuration(toMin(b.end) - toMin(b.start))})</dd>
          <dt>Package</dt><dd>${esc(b.pkgName)}</dd>
          <dt>Photos</dt><dd>${a.photos}${b.photosIncluded ? ` (incl. ${b.photosIncluded}${a.extraPhotos ? `, +${a.extraPhotos} extra` : ''})` : ''} ${P.status ? '<button class="btn btn-sm btn-ghost" data-photos>Update</button>' : ''}</dd>
          <dt>Phone</dt><dd>${c.phone ? (P.contact ? `<a href="tel:${esc(c.phone)}">${esc(c.phone)}</a>` : esc(maskPhone(c.phone))) : '—'}</dd>
          ${staff.length ? `<dt>Team</dt><dd>${staff.map((s) => esc(s.name) + (staffOnLeave(s.id, b.date) ? ' ⚠️ on leave' : '')).join(', ')}</dd>` : ''}
          ${b.editingDue && ['shot', 'editing'].includes(b.status) ? `<dt>Deliver by</dt><dd>${esc(fmtDate(b.editingDue))}</dd>` : ''}
          ${b.notes ? `<dt>Notes</dt><dd>${esc(b.notes)}</dd>` : ''}
        </dl>
        <div class="btn-row start">
          ${next && P.status ? `<button class="btn btn-primary" data-next="${next[0]}">${next[1]} →</button>` : ''}
          ${P.contact ? '<button class="btn btn-wa" data-notify>WhatsApp / Notify</button>' : ''}
          ${c.id && P.cust ? `<a class="btn" href="#/customer/${c.id}">Customer</a>` : ''}
        </div>
      </div>

      ${series.length > 1 ? `<div class="card card-flush"><div class="card-head"><h3>Plan sessions (${series.filter((x) => x.status === 'delivered').length}/${series.length} done)</h3></div><div class="list">${series.map((x) => bookingRow(x, { showDate: true })).join('')}</div></div>` : ''}
    </div>

    <div class="stack">
      ${P.money ? `<div class="card">
        <div class="card-head"><h3>Payment</h3><button class="btn btn-sm btn-ghost" data-invoice>🧾 Invoice</button></div>
        ${summaryBox([
          b.basePrice && [b.pkgName, b.basePrice],
          a.extraPhotos && [`${b.basePrice ? 'Extra' : 'Edited'} photos ${a.extraPhotos} × ${fmtMoney(b.extraPhotoPrice)}`, a.extraPhotos * b.extraPhotoPrice],
          a.addons && [b.addonsNote || 'Add-ons', a.addons],
          ...taxRows(a),
          ['Total', a.total, { total: true }],
          ...settlementRows(a).slice(1),
        ])}
        ${a.advanceDue > 0 && b.status !== 'cancelled' ? `<div class="alert mt-3">Advance pending: <b>${fmtMoney(a.advanceDue)}</b> (${db.settings.advanceType === 'fixed' ? 'fixed' : db.settings.advanceValue + '%'})</div>` : ''}
        <div class="list" style="margin:10px -16px 0">${(b.payments || []).map((p) => `<div class="item"><div class="item-main"><b>${fmtMoney(p.amount)}</b> <a class="muted" href="#/receipt/${b.id}/${p.id}">${esc(p.receiptNo || 'Receipt')} ›</a><div class="item-sub">${esc(fmtDate(p.date))} · ${esc(modeLabel(p.mode))}${p.ref ? ' · ' + esc(p.ref) : ''}${p.note ? ' · ' + esc(p.note) : ''}</div></div>${P.delpay ? `<button class="icon-btn" data-delpay="${p.id}" aria-label="Delete payment">🗑️</button>` : ''}</div>`).join('')}</div>
        <div class="btn-row start">
          ${b.status !== 'cancelled' && P.pay ? `<button class="btn btn-primary" data-pay>💰 Receive payment</button>` : ''}
          ${a.balance > 0.5 && c.phone && P.contact ? `<button class="btn" data-payreq>Request on WhatsApp</button>` : ''}
        </div>
      </div>` : ''}

      <div class="card">
        <div class="card-head"><h3>More</h3></div>
        <div class="btn-row start mt-0">
          ${P.edit ? `<a class="btn" href="#/booking/${b.id}/edit">📅 Reschedule / edit</a>` : ''}
          ${!P.del ? '' : ['cancelled', 'noshow', 'delivered'].includes(b.status) ? (b.status !== 'delivered' ? `<button class="btn" data-restore>↩︎ Restore</button>` : '') : `<button class="btn" data-noshow>No-show</button><button class="btn btn-danger-ghost" data-cancel>Cancel booking</button>`}
          ${P.del ? '<button class="btn btn-danger-ghost" data-delete>Delete</button>' : ''}
          ${!P.edit && !P.del ? '<p class="muted">Ask the studio owner or manager to reschedule or cancel.</p>' : ''}
        </div>
        ${(b.notifications || []).length ? `<hr><div class="muted">Messages sent: ${b.notifications.slice(-6).map((n) => `${esc(n.kind)} → ${esc(n.to)} (${new Date(n.at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })})`).join(' · ')}</div>` : ''}
      </div>
    </div>
  </div>`;

  const $ = (s) => ctx.el.querySelector(s);
  $('[data-notify]') && ($('[data-notify]').onclick = () => notifySheet(b, { kind: b.status === 'delivered' ? 'delivered' : b.status === 'cancelled' ? 'cancel' : 'confirm' }));
  $('[data-invoice]') && ($('[data-invoice]').onclick = () => go(`invoice/${b.id}`));
  $('[data-pay]') && ($('[data-pay]').onclick = () => paymentSheet(b, refresh));
  $('[data-payreq]') && ($('[data-payreq]').onclick = () => sendNowSheet(queueNow('payment_due', [b]), { bookingId: b.id, title: 'Request payment' }));
  $('[data-photos]') && ($('[data-photos]').onclick = () => photosSheet(b));
  $('[data-next]') && ($('[data-next]').onclick = () => {
    const st = $('[data-next]').dataset.next;
    setStatus(b, st);
    toast(`${STATUS[st].label} ✓`);
    refresh();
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
  });
  $('[data-noshow]') && ($('[data-noshow]').onclick = async () => {
    if (await confirmDialog('Mark as no-show? The sale is removed; any advance stays as received.', { ok: 'Mark no-show' })) { setStatus(b, 'noshow'); refresh(); }
  });
  $('[data-restore]') && ($('[data-restore]').onclick = () => { setStatus(b, 'confirmed'); toast('Restored'); refresh(); });
  $('[data-delete]') && ($('[data-delete]').onclick = async () => {
    if (!(await confirmDialog(`Permanently delete ${b.no} with its payments and accounting entries? This cannot be undone.`, { ok: 'Delete', danger: true }))) return;
    deleteBooking(b); toast('Deleted'); back('bookings');
  });
}

function photosSheet(b) {
  const a = computeAmounts(b);
  const sh = openSheet({ title: 'Final photo count', body: `<form class="form">
    <p class="muted">${!can('amounts.view') ? (b.photosIncluded ? `${b.photosIncluded} photos included in the package.` : 'Enter the number of edited photos.') : b.photosIncluded ? `${b.photosIncluded} photos included in the package. Extra photos are charged at ${fmtMoney(b.extraPhotoPrice)} each.` : `Charged at ${fmtMoney(b.extraPhotoPrice)} per edited photo.`}</p>
    <label class="field"><span>Number of edited photos the customer selected</span><input type="number" name="photos" min="0" inputmode="numeric" value="${a.photos}"></label>
    ${can('amounts.view') ? `<div class="summary-box"><span>New total</span><b class="num" data-total>${fmtMoney(a.total)}</b></div>` : '<span data-total hidden></span>'}
    <div class="btn-row"><button class="btn btn-primary">Save</button></div></form>` });
  const f = sh.el.querySelector('form');
  f.photos.oninput = () => { sh.el.querySelector('[data-total]').textContent = fmtMoney(computeAmounts({ ...b, photos: num(f.photos.value) }).total); };
  f.onsubmit = (e) => { e.preventDefault(); b.photos = num(f.photos.value); saveBooking(b); sh.close(); toast('Updated – invoice & accounts adjusted'); refresh(); };
}
