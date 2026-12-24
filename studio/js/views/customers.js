// Customers – list with segments, and the 360° view: profile, value, shoots, documents, receipts,
// prepaid packages, messages and the Tally ledger in one place, all linked to the source records.
import { db, get, upsert, remove } from '../store.js';
import { esc, fmtMoney, fmtDate, fmtDateShort, ageText, openSheet, formData, toast, confirmDialog, emptyState, todayStr, addDays, addMonths, options } from '../util.js';
import { computeAmounts, STATUS } from '../bookings.js';
import { ledgerBalance } from '../accounts.js';
import { DOC_TYPES, ESTIMATE_STATUS, docAmounts, allReceipts, receiptHref } from '../documents.js';
import { planState } from '../plans.js';
import { TEMPLATE_INFO, waLink, openLink } from '../notify.js';
import { bookingRow, initials } from './common.js';
import { planCard, wirePlanCards, sellPlanSheet } from './plans.js';
import { newDocChooser } from './documents.js';
import { go, refresh, back } from '../nav.js';
import { can, maskPhone, canSeeBooking, audit } from '../auth.js';

export const SOURCES = ['Instagram', 'Facebook', 'Google / Maps', 'Walk-in', 'Referral', 'Hospital / doctor', 'Repeat customer', 'Other'];
const DEAD = ['cancelled', 'noshow'];

// Next baby milestone (1–12 months, 18 months, 2 and 3 years) on or after `from`.
export function nextMilestone(dob, from = todayStr()) {
  if (!dob) return null;
  for (const m of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 18, 24, 36]) {
    const date = addMonths(dob, m);
    if (date >= from) return { date, months: m, label: m % 12 === 0 ? `${m / 12} year${m > 12 ? 's' : ''}` : `${m} months`, days: Math.round((new Date(date) - new Date(from)) / 864e5) };
  }
  return null;
}

// One place that computes a customer's relationship numbers (used by the list and the 360 view).
export function customerStats(c) {
  const today = todayStr();
  const bookings = db.bookings.filter((b) => b.customerId === c.id);
  const live = bookings.filter((b) => !DEAD.includes(b.status));
  const docs = db.docs.filter((d) => d.customerId === c.id);
  const sales = docs.filter((d) => d.type !== 'estimate' && d.status !== 'cancelled');
  const plans = db.plans.filter((p) => p.customerId === c.id);
  const billed = live.reduce((s, b) => s + computeAmounts(b).total, 0) + sales.reduce((s, d) => s + docAmounts(d).total, 0);
  const led = db.ledgers.find((l) => l.customerId === c.id);
  const balance = led ? ledgerBalance(led.id) : 0; // the books are the truth: + to collect, − advance held
  const visits = live.filter((b) => b.date < today || ['shot', 'editing', 'delivered'].includes(b.status));
  const upcoming = live.filter((b) => b.date >= today && !['delivered'].includes(b.status)).sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
  const activePlans = plans.filter((p) => planState(p).status === 'active');
  return {
    bookings, live, docs, plans, led, billed, balance, visits: visits.length,
    last: visits.map((b) => b.date).sort().pop() || '', next: upcoming[0] || null,
    credits: activePlans.reduce((n, p) => n + planState(p).left, 0), activePlans,
    openEstimates: docs.filter((d) => d.type === 'estimate' && ['draft', 'sent', 'accepted'].includes(d.status)),
    milestone: nextMilestone(c.babyDob),
  };
}

// ---------- list ----------
export function customersList(ctx) {
  const q = (ctx.query.q || '').toLowerCase();
  const seg = ctx.query.seg || 'all';
  const money = can('amounts.view');
  const contact = can('customers.contact');
  const actions = ctx.title('Customers', { actions: can('customers.edit') ? `<button class="btn btn-primary btn-sm" data-add>＋ Add</button>` : '' });
  actions.querySelector('[data-add]') && (actions.querySelector('[data-add]').onclick = () => customerSheet());
  const rows = db.customers.map((c) => ({ c, s: customerStats(c) }));
  const SEGS = [
    ['all', 'All', () => true],
    ['upcoming', 'Upcoming shoot', (r) => !!r.s.next],
    money && ['due', 'Dues', (r) => r.s.balance > 0.5],
    ['credits', 'Prepaid credit', (r) => r.s.credits > 0],
    ['milestone', 'Milestone in 30 days', (r) => r.s.milestone && r.s.milestone.days <= 30],
    ['estimate', 'Open estimate', (r) => r.s.openEstimates.length > 0],
    ['inactive', 'No visit 6 months', (r) => r.s.last && r.s.last < addDays(todayStr(), -180) && !r.s.next],
  ].filter(Boolean);
  const segFn = (SEGS.find((x) => x[0] === seg) || SEGS[0])[2];
  let list = rows.filter(segFn);
  if (q) list = list.filter(({ c }) => [c.name, contact ? c.phone : '', c.babyName, contact ? c.email : '', c.source, (c.tags || []).join(' ')].join(' ').toLowerCase().includes(q));
  const sort = ctx.query.sort || 'name';
  list.sort((a, b) => sort === 'value' ? b.s.billed - a.s.billed : sort === 'recent' ? (b.s.next?.date || b.s.last || '').localeCompare(a.s.next?.date || a.s.last || '') : a.c.name.localeCompare(b.c.name));
  const totalDue = rows.reduce((s, r) => s + Math.max(0, r.s.balance), 0);
  ctx.el.innerHTML = `<div class="stack">
    <div class="kpis">
      <div class="kpi"><small>Customers</small><b>${db.customers.length}</b></div>
      <div class="kpi"><small>Repeat customers</small><b>${rows.filter((r) => r.s.visits > 1).length}</b><span class="kpi-sub">2+ shoots</span></div>
      ${money ? `<div class="kpi"><small>To collect</small><b class="${totalDue > 0.5 ? 'danger-t' : ''}">${fmtMoney(totalDue)}</b></div>` : ''}
      <div class="kpi"><small>Prepaid sessions owed</small><b>${rows.reduce((n, r) => n + r.s.credits, 0)}</b></div>
    </div>
    <div class="seg">${SEGS.map(([k, l]) => `<button data-seg="${k}" class="${k === seg ? 'on' : ''}">${l}</button>`).join('')}</div>
    <div class="row"><div class="search spacer"><input type="search" placeholder="Search name, phone, baby, tag…" value="${esc(ctx.query.q || '')}" data-q></div>
      <select data-sort aria-label="Sort" style="width:auto">${options([['name', 'A–Z'], ['recent', 'Recent'], ...(money ? [['value', 'Top value']] : [])], sort)}</select></div>
    <div class="card card-flush"><div class="list">${list.length ? list.map(({ c, s }) => `<a class="item" href="#/customer/${c.id}">
      <div class="avatar">${initials(c.name)}</div>
      <div class="item-main"><b>${esc(c.name)}</b><div class="item-sub">${esc(maskPhone(c.phone))}${c.babyName ? ` · 👶 ${esc(c.babyName)}${c.babyDob ? ` (${esc(ageText(c.babyDob))})` : ''}` : ''}</div></div>
      <div class="item-side">${money && s.balance > 0.5 ? `<span class="badge pay-unpaid">${fmtMoney(s.balance)} due</span>` : s.next ? `<span class="badge st-confirmed">${esc(fmtDateShort(s.next.date))}</span>` : ''}
        <span class="muted">${s.credits ? `🎟️ ${s.credits} · ` : ''}${s.live.length} shoot${s.live.length === 1 ? '' : 's'}</span></div></a>`).join('')
      : emptyState('👶', q || seg !== 'all' ? 'No match' : 'No customers yet', 'Customers are added automatically when you create a booking, estimate or package sale.')}</div></div>
    <p class="muted">${list.length} of ${db.customers.length} customers</p>
  </div>`;
  const keep = (extra) => { const p = new URLSearchParams({ seg, sort, q: ctx.query.q || '', ...extra }); return `customers?${p}`; };
  ctx.el.querySelectorAll('[data-seg]').forEach((b) => (b.onclick = () => go(keep({ seg: b.dataset.seg }), { replace: true })));
  ctx.el.querySelector('[data-sort]').onchange = (e) => go(keep({ sort: e.target.value }), { replace: true });
  const input = ctx.el.querySelector('[data-q]');
  let t;
  input.oninput = () => { clearTimeout(t); t = setTimeout(() => go(keep({ q: input.value }), { replace: true }), 300); };
  if (q) { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }
}

// ---------- 360 view ----------
export function customerDetail(ctx) {
  const c = get('customers', ctx.params.id);
  if (!c) { ctx.title('Customer', { back: true }); ctx.el.innerHTML = emptyState('🤷', 'Customer not found'); return; }
  const P = {
    edit: can('customers.edit'), contact: can('customers.contact'), money: can('amounts.view'), book: can('bookings.create'),
    sell: can('payments.receive'), ledger: can('accounts.view'),
  };
  const tab = ctx.query.tab || 'timeline';
  const actions = ctx.title(c.name, { back: true, actions: P.edit ? `<button class="btn btn-sm btn-ghost" data-edit>Edit</button>` : '' });
  actions.querySelector('[data-edit]') && (actions.querySelector('[data-edit]').onclick = () => customerSheet(c));
  const s = customerStats(c);
  const bookings = s.bookings.filter(canSeeBooking).sort((a, b) => (b.date + b.start).localeCompare(a.date + a.start));
  const receipts = P.money ? allReceipts().filter((r) => r.customerId === c.id && (r.kind === 'doc' || canSeeBooking(r.src))) : [];
  const ms = s.milestone;

  const quick = [
    P.book && `<a href="#/bookings/new?customer=${c.id}"><span>📅</span>Book</a>`,
    P.contact && c.phone && `<button data-wa><span>💬</span>WhatsApp</button>`,
    P.contact && c.phone && `<a href="tel:${esc(c.phone)}"><span>📞</span>Call</a>`,
    P.book && `<a href="#/doc/new?type=estimate&customer=${c.id}"><span>📝</span>Estimate</a>`,
    P.book && P.sell && `<button data-sell><span>🎟️</span>Sell package</button>`,
    P.sell && `<a href="#/doc/new?type=cashmemo&customer=${c.id}"><span>💵</span>Cash memo</a>`,
    P.sell && `<a href="#/doc/new?type=invoice&customer=${c.id}"><span>🧾</span>Invoice</a>`,
    P.ledger && s.led && `<a href="#/accounts/ledger/${s.led.id}"><span>📒</span>Ledger</a>`,
  ].filter(Boolean);

  const stats = [
    P.money && ['Lifetime value', fmtMoney(s.billed), `${s.visits} visit${s.visits === 1 ? '' : 's'}${s.visits ? ` · avg ${fmtMoney(s.billed / Math.max(1, s.visits))}` : ''}`, ''],
    P.money && ['Account', s.balance > 0.5 ? fmtMoney(s.balance) : s.balance < -0.5 ? fmtMoney(-s.balance) : 'Settled', s.balance > 0.5 ? 'to collect' : s.balance < -0.5 ? 'advance with us' : 'nothing due', s.balance > 0.5 ? 'danger-t' : 'ok'],
    ['Next shoot', s.next ? fmtDateShort(s.next.date) : '—', s.next ? s.next.pkgName : s.last ? `last visit ${fmtDateShort(s.last)}` : 'not booked', ''],
    ['Prepaid credit', s.credits ? `${s.credits} session${s.credits > 1 ? 's' : ''}` : '—', s.activePlans.length ? s.activePlans.map((p) => p.name).join(', ') : 'no active package', ''],
  ].filter(Boolean);

  // ----- timeline: every linked record, newest first -----
  const ev = [];
  for (const b of bookings) ev.push({ d: b.date, t: b.start, ico: '📸', html: `<a href="#/booking/${b.id}"><b>${esc(b.pkgName)}</b></a>`, sub: `${esc(b.no)} · ${esc(STATUS[b.status]?.label || b.status)}${b.planId ? ' · 🎟️ prepaid' : ''}`, amt: P.money ? computeAmounts(b).total : null });
  for (const r of receipts) ev.push({ d: r.p.date, t: '99', ico: '✅', html: `<a href="${receiptHref(r)}"><b>Paid ${fmtMoney(r.p.amount)}</b></a>`, sub: `${esc(r.p.receiptNo || 'Receipt')} · ${esc(r.against)}` });
  if (P.money) for (const d of s.docs) ev.push({ d: d.date, t: '50', ico: DOC_TYPES[d.type].icon, html: `<a href="#/doc/${d.id}"><b>${esc(DOC_TYPES[d.type].label)} ${esc(d.no)}</b></a>`, sub: d.type === 'estimate' ? esc((ESTIMATE_STATUS[d.status] || ESTIMATE_STATUS.draft)[0]) : d.status === 'cancelled' ? 'Cancelled' : '', amt: docAmounts(d).total });
  for (const p of s.plans) ev.push({ d: p.soldOn || p.start, t: '40', ico: '🎟️', html: `<a href="#/customer/${c.id}?tab=packages"><b>Bought ${esc(p.name)}</b></a>`, sub: `${p.sessions} sessions · valid till ${esc(fmtDateShort(p.expiry))}`, amt: P.money ? p.price : null });
  if (P.contact) for (const m of db.outbox.filter((o) => o.status === 'sent' && o.to === 'customer' && (o.customerId === c.id || bookings.some((b) => b.id === o.bookingId)))) ev.push({ d: (m.sentAt || m.createdAt).slice(0, 10), t: (m.sentAt || '').slice(11, 16), ico: '💬', html: `<b>WhatsApp: ${esc(TEMPLATE_INFO[m.kind]?.label || m.kind)}</b>`, sub: m.via ? `via ${esc(m.via)}` : '' });
  if (ms && ms.days <= 45) ev.push({ d: ms.date, t: '00', ico: '🎂', html: `<b>${esc(c.babyName || 'Baby')} turns ${esc(ms.label)}</b>`, sub: 'Milestone – a good time for a shoot' });
  if (c.createdAt) ev.push({ d: c.createdAt.slice(0, 10), t: '00', ico: '👋', html: '<b>Became a customer</b>', sub: c.source ? `via ${esc(c.source)}` : '' });
  ev.sort((a, b) => (b.d + b.t).localeCompare(a.d + a.t));
  const today = todayStr();

  const tabs = [['timeline', 'Timeline'], ['shoots', `Shoots (${bookings.length})`], P.money && ['money', 'Money'], ['packages', `Packages${s.plans.length ? ` (${s.plans.length})` : ''}`], ['profile', 'Profile']].filter(Boolean);
  let body = '';
  if (tab === 'timeline') {
    body = `<div class="card card-flush"><ul class="timeline">${ev.length ? ev.map((e) => `<li><span class="tl-ico">${e.ico}</span><div class="tl-main">${e.html}${e.sub ? `<div class="item-sub">${e.sub}</div>` : ''}</div>
      <div class="right"><div class="tl-date">${e.d > today ? '🔜 ' : ''}${esc(fmtDateShort(e.d))}</div>${e.amt != null ? `<div class="num" style="font-size:13px">${fmtMoney(e.amt)}</div>` : ''}</div></li>`).join('') : `<li>${emptyState('🕐', 'Nothing yet')}</li>`}</ul></div>`;
  } else if (tab === 'shoots') {
    body = `<div class="card card-flush"><div class="list">${bookings.length ? bookings.map((b) => bookingRow(b, { showDate: true })).join('') : emptyState('📸', 'No shoots yet')}</div></div>`;
  } else if (tab === 'money' && P.money) {
    const docs = [...s.docs].sort((a, b) => (b.date + b.no).localeCompare(a.date + a.no));
    const invs = bookings.filter((b) => !DEAD.includes(b.status) && computeAmounts(b).total > 0);
    body = `<div class="stack">
      <div class="card card-flush"><div class="card-head"><h3>Bills</h3>${P.sell || P.book ? '<button class="btn btn-sm btn-soft" data-newdoc>＋ New</button>' : ''}</div><div class="list">
        ${invs.map((b) => { const a = computeAmounts(b); return `<a class="item" href="#/invoice/${b.id}"><span style="font-size:20px">🧾</span><div class="item-main"><b>${esc(b.invoiceNo || 'Invoice')} · ${esc(b.no)}</b><div class="item-sub">${esc(fmtDate(b.date))} · ${esc(b.pkgName)}</div></div><div class="item-side"><b class="num">${fmtMoney(a.total)}</b>${a.balance > 0.5 ? `<span class="badge pay-unpaid">${fmtMoney(a.balance)} due</span>` : '<span class="badge pay-paid">Paid</span>'}</div></a>`; }).join('')}
        ${docs.map((d) => { const a = docAmounts(d); return `<a class="item" href="#/doc/${d.id}"><span style="font-size:20px">${DOC_TYPES[d.type].icon}</span><div class="item-main"><b>${esc(DOC_TYPES[d.type].label)} ${esc(d.no)}</b><div class="item-sub">${esc(fmtDate(d.date))} · ${esc((d.items || []).map((i) => i.desc).join(', '))}</div></div><div class="item-side"><b class="num">${fmtMoney(a.total)}</b>${d.status === 'cancelled' ? '<span class="badge st-cancelled">Cancelled</span>' : d.type === 'estimate' ? `<span class="badge ${(ESTIMATE_STATUS[d.status] || ESTIMATE_STATUS.draft)[1]}">${(ESTIMATE_STATUS[d.status] || ESTIMATE_STATUS.draft)[0]}</span>` : d.type === 'invoice' && a.balance > 0.5 ? `<span class="badge pay-unpaid">${fmtMoney(a.balance)} due</span>` : '<span class="badge pay-paid">Paid</span>'}</div></a>`; }).join('')}
        ${!invs.length && !docs.length ? emptyState('🧾', 'No bills yet') : ''}</div></div>
      <div class="card card-flush"><div class="card-head"><h3>Receipts</h3></div><div class="list">${receipts.length ? receipts.map((r) => `<a class="item" href="${receiptHref(r)}"><span style="font-size:20px">✅</span><div class="item-main"><b>${esc(r.p.receiptNo || 'Receipt')}</b><div class="item-sub">${esc(fmtDate(r.p.date))} · ${esc(r.against)}</div></div><b class="num">${fmtMoney(r.p.amount)}</b></a>`).join('') : emptyState('✅', 'No payments yet')}</div></div>
      ${s.led && P.ledger ? `<a class="btn" href="#/accounts/ledger/${s.led.id}">📒 Full ledger statement (Tally style)</a>` : ''}
    </div>`;
  } else if (tab === 'packages') {
    body = `<div class="stack">${P.book && P.sell ? '<button class="btn btn-primary" data-sell>🎟️ Sell a prepaid package</button>' : ''}
      ${s.plans.length ? s.plans.slice().sort((a, b) => (b.soldOn || '').localeCompare(a.soldOn || '')).map((p) => planCard(p)).join('') : emptyState('🎟️', 'No prepaid packages', 'Sell a package (e.g. Baby’s first year – 12 sessions). The customer pays once and books sessions whenever they like.')}</div>`;
  } else {
    body = `<div class="card"><dl class="kv">
      <dt>Parent</dt><dd>${esc(c.name)}</dd>
      <dt>WhatsApp</dt><dd>${esc(maskPhone(c.phone))}</dd>
      ${c.email && P.contact ? `<dt>Email</dt><dd>${esc(c.email)}</dd>` : ''}
      ${c.babyName ? `<dt>Baby</dt><dd>${esc(c.babyName)}</dd>` : ''}
      ${c.babyDob ? `<dt>Born</dt><dd>${esc(fmtDate(c.babyDob))} · ${esc(ageText(c.babyDob))} old</dd>` : ''}
      ${c.source ? `<dt>Came via</dt><dd>${esc(c.source)}</dd>` : ''}
      ${(c.tags || []).length ? `<dt>Tags</dt><dd>${c.tags.map((t) => `<span class="chip">${esc(t)}</span>`).join(' ')}</dd>` : ''}
      ${c.address && P.contact ? `<dt>Address</dt><dd>${esc(c.address)}</dd>` : ''}
      ${c.notes ? `<dt>Notes</dt><dd>${esc(c.notes)}</dd>` : ''}
      ${c.createdAt ? `<dt>Customer since</dt><dd>${esc(fmtDate(c.createdAt.slice(0, 10)))}</dd>` : ''}
    </dl>${P.edit ? '<div class="btn-row start"><button class="btn btn-soft" data-edit2>Edit profile</button></div>' : ''}</div>`;
  }

  ctx.el.innerHTML = `<div class="stack">
    <div class="card hero"><div class="hero-band"></div><div class="hero-body">
      <div class="avatar">${initials(c.name)}</div>
      <h2>${esc(c.name)}</h2>
      <div class="muted">${esc(maskPhone(c.phone))}${c.babyName ? ` · 👶 ${esc(c.babyName)}${c.babyDob ? `, ${esc(ageText(c.babyDob))}` : ''}` : ''}</div>
      <div class="chips">${s.visits > 1 ? '<span class="chip">⭐ Repeat</span>' : s.visits === 0 ? '<span class="chip">🆕 New</span>' : ''}${c.source ? `<span class="chip">📍 ${esc(c.source)}</span>` : ''}${(c.tags || []).map((t) => `<span class="chip">${esc(t)}</span>`).join('')}${s.openEstimates.length ? `<span class="chip">📝 ${s.openEstimates.length} open estimate</span>` : ''}</div>
      ${quick.length ? `<div class="quick">${quick.join('')}</div>` : ''}
    </div></div>
    <div class="stat-strip">${stats.map(([k, v, sub, cls]) => `<div class="kpi"><small>${k}</small><b class="${cls}">${esc(v)}</b><span class="kpi-sub">${esc(sub)}</span></div>`).join('')}</div>
    ${ms && ms.days <= 30 ? `<div class="callout row"><span style="font-size:24px">🎂</span><div class="spacer"><b>${esc(c.babyName || 'Baby')} turns ${esc(ms.label)} on ${esc(fmtDate(ms.date))}</b><div class="muted">${ms.days === 0 ? 'Today!' : `In ${ms.days} day${ms.days > 1 ? 's' : ''}`} – offer a milestone shoot${s.credits ? ' (they have prepaid credit)' : ''}.</div></div>
      ${P.book ? `<a class="btn btn-sm btn-primary" href="#/bookings/new?customer=${c.id}&date=${ms.date}${s.activePlans[0] ? `&plan=${s.activePlans[0].id}` : ''}">Book</a>` : ''}</div>` : ''}
    <div class="seg">${tabs.map(([k, l]) => `<button data-tab="${k}" class="${k === tab ? 'on' : ''}">${l}</button>`).join('')}</div>
    ${body}
  </div>`;
  const $ = (sel) => ctx.el.querySelector(sel);
  ctx.el.querySelectorAll('[data-tab]').forEach((b) => (b.onclick = () => go(`customer/${c.id}?tab=${b.dataset.tab}`, { replace: true })));
  ctx.el.querySelectorAll('[data-sell]').forEach((b) => (b.onclick = () => sellPlanSheet({ customerId: c.id })));
  if ($('[data-wa]')) $('[data-wa]').onclick = () => openLink(waLink(c.phone, `Hi ${c.name}, `));
  if ($('[data-newdoc]')) $('[data-newdoc]').onclick = () => newDocChooser(c.id);
  if ($('[data-edit2]')) $('[data-edit2]').onclick = () => customerSheet(c);
  wirePlanCards(ctx.el);
}

// ---------- add / edit ----------
export function customerSheet(c = null) {
  const x = c || { name: '', phone: '', email: '', babyName: '', babyDob: '', notes: '', source: '', tags: [], address: '' };
  const sh = openSheet({ title: c ? 'Edit customer' : 'Add customer', body: `<form class="form">
    <label class="field"><span>Parent name *</span><input name="name" value="${esc(x.name)}" required></label>
    <div class="grid-2"><label class="field"><span>WhatsApp number *</span><input name="phone" type="tel" value="${esc(x.phone)}" required></label>
    <label class="field"><span>Email</span><input name="email" type="email" value="${esc(x.email)}"></label></div>
    <div class="grid-2"><label class="field"><span>Baby / kid name</span><input name="babyName" value="${esc(x.babyName)}"></label>
    <label class="field"><span>Date of birth</span><input name="babyDob" type="date" value="${esc(x.babyDob)}"></label></div>
    <div class="grid-2"><label class="field"><span>Came via</span><select name="source"><option value="">—</option>${options(SOURCES.map((v) => [v, v]), x.source)}</select></label>
    <label class="field"><span>Tags (comma separated)</span><input name="tags" value="${esc((x.tags || []).join(', '))}" placeholder="VIP, twins, outdoor"></label></div>
    <label class="field"><span>Address</span><input name="address" value="${esc(x.address || '')}"></label>
    <label class="field"><span>Notes</span><textarea name="notes" rows="2">${esc(x.notes)}</textarea></label>
    <div class="btn-row">${c ? '<button type="button" class="btn btn-danger-ghost" data-del>Delete</button><span class="spacer"></span>' : ''}<button class="btn btn-primary">Save</button></div></form>` });
  const f = sh.el.querySelector('form');
  f.onsubmit = (e) => {
    e.preventDefault();
    const d = formData(f);
    if (!d.name || d.phone.replace(/\D/g, '').length < 10) return toast('Name and a valid phone are required', 'err');
    const digits = d.phone.replace(/\D/g, '').slice(-10);
    const dup = db.customers.find((o) => o.id !== x.id && String(o.phone || '').replace(/\D/g, '').slice(-10) === digits);
    if (dup) return toast(`${dup.name} already has this number – open that customer instead`, 'err', 4000);
    d.tags = String(d.tags || '').split(',').map((t) => t.trim()).filter(Boolean);
    const saved = upsert('customers', { ...x, ...d, createdAt: x.createdAt || new Date().toISOString() });
    audit(c ? 'customer.edit' : 'customer.create', saved.name, saved.id);
    const led = db.ledgers.find((l) => l.customerId === saved.id);
    if (led) { led.name = `${saved.name} (${saved.phone.slice(-4)})`; upsert('ledgers', led); }
    sh.close(); toast('Saved');
    c ? refresh() : go(`customer/${saved.id}`);
  };
  const del = sh.el.querySelector('[data-del]');
  if (del) del.onclick = async () => {
    const links = [
      [db.bookings.filter((b) => b.customerId === c.id).length, 'booking'],
      [db.docs.filter((d) => d.customerId === c.id).length, 'document'],
      [db.plans.filter((p) => p.customerId === c.id).length, 'prepaid package'],
    ].filter(([n]) => n);
    const led = db.ledgers.find((l) => l.customerId === c.id);
    if (led && db.vouchers.some((v) => v.lines.some((l) => l.ledgerId === led.id))) links.push([1, 'accounting entry']);
    if (links.length) return toast(`Linked records exist (${links.map(([n, w]) => `${n} ${w}${n > 1 ? 's' : ''}`).join(', ')}) – a customer with history cannot be deleted`, 'err', 5000);
    if (await confirmDialog(`Delete ${c.name}?`, { ok: 'Delete', danger: true })) {
      if (led) remove('ledgers', led.id);
      remove('customers', c.id); audit('customer.delete', c.name, c.id); sh.close(); toast('Deleted'); back('customers');
    }
  };
}
