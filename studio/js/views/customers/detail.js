import { ageText, fmtDate, fmtDateShort, todayStr } from '../../core/dates.js';
import { esc } from '../../core/dom.js';
import { fmtMoney } from '../../core/format.js';
import { go } from '../../core/router.js';
import { db, get } from '../../core/store.js';
import { can, canSeeBooking, maskPhone } from '../../domain/auth.js';
import { DEAD_STATUSES, STATUS, computeAmounts } from '../../domain/bookings.js';
import { customerStats } from '../../domain/customers.js';
import { allReceipts, DOC_TYPES, docAmounts, ESTIMATE_STATUS, receiptHref } from '../../domain/documents.js';
import { openLink, TEMPLATE_INFO, waLink } from '../../services/notify.js';
import { avatar, emptyState } from '../../ui/kit.js';
import { bookingRow } from '../bookings/row.js';
import { customerSheet } from './sheet.js';
import { newDocChooser } from '../docs/list.js';
import { planCard, sellPlanSheet, wirePlanCards } from '../packages/plans.js';
import { onSeg, seg } from '../../ui/seg.js';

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
    body = `<div class="card card-flush"><ul class="history">${ev.length ? ev.map((e) => `<li><span class="hist-ico">${e.ico}</span><div class="hist-main">${e.html}${e.sub ? `<div class="item-sub">${e.sub}</div>` : ''}</div>
      <div class="right"><div class="hist-date">${e.d > today ? '🔜 ' : ''}${esc(fmtDateShort(e.d))}</div>${e.amt != null ? `<div class="num" style="font-size:13px">${fmtMoney(e.amt)}</div>` : ''}</div></li>`).join('') : `<li>${emptyState('🕐', 'Nothing yet')}</li>`}</ul></div>`;
  } else if (tab === 'shoots') {
    body = `<div class="card card-flush"><div class="list">${bookings.length ? bookings.map((b) => bookingRow(b, { showDate: true })).join('') : emptyState('📸', 'No shoots yet')}</div></div>`;
  } else if (tab === 'money' && P.money) {
    const docs = [...s.docs].sort((a, b) => (b.date + b.no).localeCompare(a.date + a.no));
    const invs = bookings.filter((b) => !DEAD_STATUSES.includes(b.status) && computeAmounts(b).total > 0);
    body = `<div class="stack">
      <div class="card card-flush"><div class="card-head"><h3>Bills</h3>${P.sell || P.book ? '<button class="btn btn-sm btn-soft" data-newdoc>＋ New</button>' : ''}</div><div class="list">
        ${invs.map((b) => { const a = computeAmounts(b); return `<a class="item" href="#/invoice/${b.id}"><span class="fs-20">🧾</span><div class="item-main"><b>${esc(b.invoiceNo || 'Invoice')} · ${esc(b.no)}</b><div class="item-sub">${esc(fmtDate(b.date))} · ${esc(b.pkgName)}</div></div><div class="item-side"><b class="num">${fmtMoney(a.total)}</b>${a.balance > 0.5 ? `<span class="badge pay-unpaid">${fmtMoney(a.balance)} due</span>` : '<span class="badge pay-paid">Paid</span>'}</div></a>`; }).join('')}
        ${docs.map((d) => { const a = docAmounts(d); return `<a class="item" href="#/doc/${d.id}"><span class="fs-20">${DOC_TYPES[d.type].icon}</span><div class="item-main"><b>${esc(DOC_TYPES[d.type].label)} ${esc(d.no)}</b><div class="item-sub">${esc(fmtDate(d.date))} · ${esc((d.items || []).map((i) => i.desc).join(', '))}</div></div><div class="item-side"><b class="num">${fmtMoney(a.total)}</b>${d.status === 'cancelled' ? '<span class="badge st-cancelled">Cancelled</span>' : d.type === 'estimate' ? `<span class="badge ${(ESTIMATE_STATUS[d.status] || ESTIMATE_STATUS.draft)[1]}">${(ESTIMATE_STATUS[d.status] || ESTIMATE_STATUS.draft)[0]}</span>` : d.type === 'invoice' && a.balance > 0.5 ? `<span class="badge pay-unpaid">${fmtMoney(a.balance)} due</span>` : '<span class="badge pay-paid">Paid</span>'}</div></a>`; }).join('')}
        ${!invs.length && !docs.length ? emptyState('🧾', 'No bills yet') : ''}</div></div>
      <div class="card card-flush"><div class="card-head"><h3>Receipts</h3></div><div class="list">${receipts.length ? receipts.map((r) => `<a class="item" href="${receiptHref(r)}"><span class="fs-20">✅</span><div class="item-main"><b>${esc(r.p.receiptNo || 'Receipt')}</b><div class="item-sub">${esc(fmtDate(r.p.date))} · ${esc(r.against)}</div></div><b class="num">${fmtMoney(r.p.amount)}</b></a>`).join('') : emptyState('✅', 'No payments yet')}</div></div>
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
      ${avatar(c.name)}
      <h2>${esc(c.name)}</h2>
      <div class="muted">${esc(maskPhone(c.phone))}${c.babyName ? ` · 👶 ${esc(c.babyName)}${c.babyDob ? `, ${esc(ageText(c.babyDob))}` : ''}` : ''}</div>
      <div class="chips">${s.visits > 1 ? '<span class="chip">⭐ Repeat</span>' : s.visits === 0 ? '<span class="chip">🆕 New</span>' : ''}${c.source ? `<span class="chip">📍 ${esc(c.source)}</span>` : ''}${(c.tags || []).map((t) => `<span class="chip">${esc(t)}</span>`).join('')}${s.openEstimates.length ? `<span class="chip">📝 ${s.openEstimates.length} open estimate</span>` : ''}</div>
      ${quick.length ? `<div class="quick">${quick.join('')}</div>` : ''}
    </div></div>
    <div class="stat-strip">${stats.map(([k, v, sub, cls]) => `<div class="kpi"><small>${k}</small><b class="${cls}">${esc(v)}</b><span class="kpi-sub">${esc(sub)}</span></div>`).join('')}</div>
    ${ms && ms.days <= 30 ? `<div class="callout row"><span class="fs-24">🎂</span><div class="spacer"><b>${esc(c.babyName || 'Baby')} turns ${esc(ms.label)} on ${esc(fmtDate(ms.date))}</b><div class="muted">${ms.days === 0 ? 'Today!' : `In ${ms.days} day${ms.days > 1 ? 's' : ''}`} – offer a milestone shoot${s.credits ? ' (they have prepaid credit)' : ''}.</div></div>
      ${P.book ? `<a class="btn btn-sm btn-primary" href="#/bookings/new?customer=${c.id}&date=${ms.date}${s.activePlans[0] ? `&plan=${s.activePlans[0].id}` : ''}">Book</a>` : ''}</div>` : ''}
    ${seg('tab', tabs, tab)}
    ${body}
  </div>`;
  const $ = (sel) => ctx.el.querySelector(sel);
  onSeg(ctx.el, 'tab', (v) => go(`customer/${c.id}?tab=${v}`, { replace: true }));
  ctx.el.querySelectorAll('[data-sell]').forEach((b) => (b.onclick = () => sellPlanSheet({ customerId: c.id })));
  if ($('[data-wa]')) $('[data-wa]').onclick = () => openLink(waLink(c.phone, `Hi ${c.name}, `));
  if ($('[data-newdoc]')) $('[data-newdoc]').onclick = () => newDocChooser(c.id);
  if ($('[data-edit2]')) $('[data-edit2]').onclick = () => customerSheet(c);
  wirePlanCards(ctx.el);
}
