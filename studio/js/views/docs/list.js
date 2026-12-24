import { fmtDateShort, todayStr } from '../../core/dates.js';
import { esc, openSheet } from '../../core/dom.js';
import { fmtMoney, sum } from '../../core/format.js';
import { go } from '../../core/router.js';
import { db, get } from '../../core/store.js';
import { modeLabel } from '../../domain/accounts.js';
import { can, canSeeBooking } from '../../domain/auth.js';
import { allReceipts, DOC_TYPES, docAmounts, ESTIMATE_STATUS, partyName, receiptHref } from '../../domain/documents.js';
import { emptyState } from '../../ui/kit.js';
import { onSeg, seg } from '../../ui/seg.js';

// ---------- list ----------
export function docsView(ctx) {
  const t = ctx.query.t || 'all';
  const q = (ctx.query.q || '').toLowerCase();
  const canSell = can('payments.receive');
  const canQuote = can('bookings.create');
  const actions = ctx.title('Documents', { actions: canQuote || canSell ? `<button class="btn btn-primary btn-sm" data-new>＋ New</button>` : '' });
  const nb = actions.querySelector('[data-new]');
  if (nb) nb.onclick = () => newDocChooser();

  let rows = [];
  if (t !== 'receipt') {
    rows = db.docs.filter((d) => t === 'all' || d.type === t).map((d) => {
      const a = docAmounts(d);
      const st = d.type === 'estimate' ? ESTIMATE_STATUS[d.status] || ESTIMATE_STATUS.draft
        : d.status === 'cancelled' ? ['Cancelled', 'st-cancelled'] : d.type === 'cashmemo' || a.balance <= 0.5 ? ['Paid', 'pay-paid'] : a.paid > 0 ? ['Part paid', 'pay-part'] : ['Unpaid', 'pay-unpaid'];
      return { date: d.date, key: d.no, href: `#/doc/${d.id}`, icon: DOC_TYPES[d.type].icon, title: d.no, sub: `${partyName(d)} · ${DOC_TYPES[d.type].label}`, amount: a.total, badge: st, search: `${d.no} ${partyName(d)} ${(d.items || []).map((i) => i.desc).join(' ')}` };
    });
  }
  if (t === 'all' || t === 'receipt') {
    rows = rows.concat(allReceipts().filter((r) => r.kind === 'doc' ? true : canSeeBooking(r.src)).map((r) => {
      const c = get('customers', r.customerId);
      return { date: r.p.date, key: r.p.receiptNo || '', href: receiptHref(r), icon: '✅', title: r.p.receiptNo || 'Receipt', sub: `${c?.name || '—'} · ${r.against} · ${modeLabel(r.p.mode)}`, amount: r.p.amount, badge: ['Receipt', 'pay-paid'], search: `${r.p.receiptNo} ${c?.name || ''} ${r.against} ${r.p.ref || ''}` };
    }));
  }
  if (q) rows = rows.filter((r) => r.search.toLowerCase().includes(q));
  rows.sort((a, b) => (b.date + b.key).localeCompare(a.date + a.key));
  const month = todayStr().slice(0, 7);
  const monthDocs = db.docs.filter((d) => d.date.startsWith(month) && d.status !== 'cancelled');
  const sales = sum(monthDocs.filter((d) => d.type !== 'estimate'), (d) => docAmounts(d).total);
  const openEst = db.docs.filter((d) => d.type === 'estimate' && ['draft', 'sent', 'accepted'].includes(d.status));
  const due = sum(db.docs.filter((d) => d.type === 'invoice' && d.status !== 'cancelled'), (d) => Math.max(0, docAmounts(d).balance));

  ctx.el.innerHTML = `<div class="stack">
    <div class="kpis">
      <div class="kpi"><small>Counter & package sales</small><b>${fmtMoney(sales)}</b><span class="kpi-sub">this month (not counting bookings)</span></div>
      <div class="kpi"><small>Open estimates</small><b>${openEst.length}</b><span class="kpi-sub">${fmtMoney(sum(openEst, (d) => docAmounts(d).total))} quoted</span></div>
      <div class="kpi"><small>Invoices due</small><b class="${due > 0.5 ? 'danger-t' : ''}">${fmtMoney(due)}</b><span class="kpi-sub">package & other invoices</span></div>
      <a class="kpi" href="#/accounts/outstanding"><small>All dues</small><b>›</b><span class="kpi-sub">incl. bookings (Accounts)</span></a>
    </div>
    ${seg('t', [['all', 'All'], ['estimate', 'Estimates'], ['invoice', 'Invoices'], ['cashmemo', 'Cash memos'], ['receipt', 'Receipts']], t)}
    <div class="search"><input type="search" placeholder="Search number, customer, item…" value="${esc(ctx.query.q || '')}" data-q></div>
    <div class="card card-flush"><div class="list">${rows.length ? rows.slice(0, 300).map((r) => `<a class="item" href="${r.href}">
      <span class="fs-24">${r.icon}</span>
      <div class="item-main"><b>${esc(r.title)}</b><div class="item-sub">${esc(fmtDateShort(r.date))} · ${esc(r.sub)}</div></div>
      <div class="item-side"><b class="num">${fmtMoney(r.amount)}</b><span class="badge ${r.badge[1]}">${esc(r.badge[0])}</span></div></a>`).join('')
      : emptyState('🧾', q ? 'No match' : 'No documents yet', 'Create an estimate for an enquiry, a cash memo for a counter sale, or sell a prepaid package. Booking invoices and receipts appear automatically.')}</div></div>
    <p class="muted">Booking invoices open from each booking (🧾 Invoice). Every payment gets a numbered receipt automatically.</p>
  </div>`;
  onSeg(ctx.el, 't', (v) => go(`docs?t=${v}`, { replace: true }));
  const input = ctx.el.querySelector('[data-q]');
  let tm;
  input.oninput = () => { clearTimeout(tm); tm = setTimeout(() => go(`docs?t=${t}&q=${encodeURIComponent(input.value)}`, { replace: true }), 300); };
  if (q) { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }
}

export function newDocChooser(customerId = '') {
  const c = customerId ? `&customer=${customerId}` : '';
  const items = [
    can('bookings.create') && ['estimate', '📝', 'Estimate / quotation', 'Send a price quote. Converts into a booking or invoice.'],
    can('payments.receive') && ['cashmemo', '💵', 'Cash memo', 'Counter sale paid now – prints, frames, extra photos.'],
    can('payments.receive') && ['invoice', '🧾', 'Invoice', 'Bill a customer, collect later (albums, orders).'],
    can('payments.receive') && can('bookings.create') && ['plan', '🎟️', 'Sell prepaid package', 'Customer pays once, books sessions later.'],
  ].filter(Boolean);
  const sh = openSheet({ title: 'Create', body: `<div class="list">${items.map(([k, i, t, d]) => `<button class="item" data-k="${k}"><span class="fs-24">${i}</span><div class="item-main"><b>${t}</b><div class="item-sub wrap">${d}</div></div><span class="muted">›</span></button>`).join('')}</div>` });
  sh.el.querySelectorAll('[data-k]').forEach((b) => (b.onclick = async () => {
    sh.close();
    if (b.dataset.k === 'plan') { const { sellPlanSheet } = await import('../packages/plans.js'); sellPlanSheet({ customerId }); }
    else go(`doc/new?type=${b.dataset.k}${c}`);
  }));
}
