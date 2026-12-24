import { esc } from '../../core/dom.js';
import { get } from '../../core/store.js';
import { canSeeBooking } from '../../domain/auth.js';
import { findPayment, paperForBooking, paperForReceipt } from '../../domain/documents.js';
import { emptyState } from '../../ui/kit.js';
import { hasMoney, paperButtons, paperHtml, wirePaperActions } from './paper.js';

// ---------- booking invoice & receipts ----------
export function bookingInvoiceView(ctx) {
  const b = get('bookings', ctx.params.id);
  if (!b || !canSeeBooking(b) || !hasMoney()) { ctx.title('Invoice', { back: true }); ctx.el.innerHTML = emptyState('🔒', b ? 'No access' : 'Booking not found'); return; }
  const m = paperForBooking(b);
  const c = get('customers', b.customerId);
  ctx.title(`Invoice ${m.no}`, { back: true });
  ctx.el.innerHTML = `<div class="cols-2"><div class="stack">${paperHtml(m)}</div><div class="stack"><div class="card">
    <p class="muted">This invoice is generated from booking <a href="#/booking/${b.id}">${esc(b.no)}</a> and its Sales entry in Accounts, so it always matches the booking. Edit the booking to change it.</p>
    <div class="links-row"><a href="#/booking/${b.id}">📸 ${esc(b.no)}</a>${c ? `<a href="#/customer/${c.id}">👶 ${esc(c.name)}</a>` : ''}${(b.payments || []).map((p) => `<a href="#/receipt/${b.id}/${p.id}">✅ ${esc(p.receiptNo || 'Receipt')}</a>`).join('')}</div>
    <div class="btn-row start">${paperButtons(c?.phone)}</div></div></div></div>`;
  wirePaperActions(ctx.el, m, c?.phone);
}

export function receiptView(ctx) {
  const hit = findPayment(ctx.params.src, ctx.params.pid);
  if (!hit || !hasMoney() || (hit.src.start && !canSeeBooking(hit.src))) { ctx.title('Receipt', { back: true }); ctx.el.innerHTML = emptyState('🔒', hit ? 'No access' : 'Receipt not found'); return; }
  const m = paperForReceipt(hit.src, hit.p);
  const c = get('customers', hit.src.customerId);
  const srcHref = hit.src.start ? `#/booking/${hit.src.id}` : `#/doc/${hit.src.id}`;
  ctx.title(`Receipt ${m.no}`, { back: true });
  ctx.el.innerHTML = `<div class="cols-2"><div class="stack">${paperHtml(m)}</div><div class="stack"><div class="card">
    <div class="links-row"><a href="${srcHref}">↩ ${esc(hit.src.no)}</a>${c ? `<a href="#/customer/${c.id}">👶 ${esc(c.name)}</a>` : ''}</div>
    <div class="btn-row start">${paperButtons(c?.phone)}</div></div></div></div>`;
  wirePaperActions(ctx.el, m, c?.phone);
}
