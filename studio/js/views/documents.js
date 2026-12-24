// Documents: estimates, invoices, cash memos and receipts – list, editor, printable view.
import { db, get } from '../store.js';
import { esc, fmtMoney, fmtDate, fmtDateShort, toast, confirmDialog, emptyState, openSheet, formData, num, todayStr, options, copyText } from '../util.js';
import { DOC_TYPES, ITEM_KINDS, ESTIMATE_STATUS, newDoc, docAmounts, saveDoc, setDocStatus, deleteDoc, addDocPayment, deleteDocPayment,
  paperForDoc, paperForBooking, paperForReceipt, allReceipts, receiptHref, findPayment, inWords, partyName, partyPhone } from '../documents.js';
import { findOrCreateCustomer } from '../bookings.js';
import { PAY_MODES, modeLabel } from '../accounts.js';
import { waLink, openLink, qrSvg, upiLink } from '../notify.js';
import { can, maskPhone, canSeeBooking } from '../auth.js';
import { go, refresh } from '../nav.js';
import { initials } from './common.js';

const hasMoney = () => can('amounts.view');

// ---------- printable paper ----------
export function paperHtml(m) {
  const s = db.settings;
  const t = m.totals || {};
  const half = t.gstRate / 2;
  const split = s.gstin && t.gst > 0;
  const stamp = m.status === 'cancelled' ? '<span class="stamp cancelled">CANCELLED</span>' : m.paid || (m.showBalance && t.total > 0 && t.balance <= 0.5) ? '<span class="stamp paid">PAID</span>' : '';
  const showQr = s.docs?.showQr !== false && s.upiId && m.upiAmount > 0.5 && m.status !== 'cancelled';
  return `<div class="doc-wrap"><div class="doc print-area" style="--doc-accent:var(--primary)">
    <div class="doc-head">
      <div class="spacer"><h2>${esc(s.studioName)}</h2>
        <div class="muted">${esc(s.address || '')}</div>
        <div class="muted">${esc(s.shopPhone || s.ownerPhone || '')}${s.gstin ? ` · GSTIN ${esc(s.gstin)}` : ''}</div></div>
      <div><div class="doc-title">${esc(m.title)}</div>
        <div class="doc-meta"><span>No.</span><b>${esc(m.no)}</b><span>Date</span><span>${esc(fmtDate(m.date, { day: 'numeric', month: 'short', year: 'numeric' }))}</span>
        ${(m.meta || []).map(([k, v, kind]) => `<span>${esc(k)}</span><span>${esc(kind === 'date' ? fmtDate(v, { day: 'numeric', month: 'short', year: 'numeric' }) : v)}</span>`).join('')}</div></div>
    </div>
    <div class="doc-party"><div><b class="lbl">${m.type === 'receipt' ? 'Received from' : m.type === 'estimate' ? 'Prepared for' : 'Bill to'}</b>
      <b>${esc(m.party.name || '—')}</b>${m.party.phone ? `<br>${esc(m.party.phone)}` : ''}${m.party.baby ? `<br>Baby: ${esc(m.party.baby)}` : ''}${m.party.address ? `<br>${esc(m.party.address)}` : ''}${m.party.gstin ? `<br>GSTIN ${esc(m.party.gstin)}` : ''}</div>
      <div style="text-align:right">${stamp}</div></div>
    <table><thead><tr><th>#</th><th>Description</th><th class="r">Qty</th><th class="r">Rate</th><th class="r">Amount</th></tr></thead><tbody>
      ${m.lines.map((l, i) => `<tr><td>${i + 1}</td><td>${esc(l.desc)}${l.sub ? `<div class="muted">${esc(l.sub)}</div>` : ''}</td><td class="r">${esc(l.qty)}</td><td class="r">${fmtMoney(l.rate)}</td><td class="r">${fmtMoney(l.amount)}</td></tr>`).join('')}
    </tbody></table>
    <div class="doc-totals">
      ${t.discount || t.gst ? `<span>Subtotal</span><span class="r">${fmtMoney(t.subtotal)}</span>` : ''}
      ${t.discount ? `<span>Discount</span><span class="r">− ${fmtMoney(t.discount)}</span>` : ''}
      ${t.gst ? (split ? `<span>CGST @ ${half}%</span><span class="r">${fmtMoney(t.gst / 2)}</span><span>SGST @ ${half}%</span><span class="r">${fmtMoney(t.gst - t.gst / 2)}</span>` : `<span>GST @ ${t.gstRate}%</span><span class="r">${fmtMoney(t.gst)}</span>`) : ''}
      <span class="grand">${m.type === 'receipt' ? 'Amount received' : 'Total'}</span><span class="grand r">${fmtMoney(t.total)}</span>
      ${m.showBalance ? `<span>Paid</span><span class="r">${fmtMoney(t.paid)}</span><span><b>Balance due</b></span><span class="r"><b>${fmtMoney(Math.max(0, t.balance))}</b></span>` : ''}
      ${m.type === 'receipt' && m.receiptBalance != null ? `<span>Balance after this</span><span class="r">${fmtMoney(Math.max(0, m.receiptBalance))}</span>` : ''}
    </div>
    <div class="words">${esc(inWords(t.total))}</div>
    ${m.payments && m.payments.length ? `<table style="margin-top:10px"><thead><tr><th>Receipt</th><th>Date</th><th>Mode</th><th class="r">Amount</th></tr></thead><tbody>
      ${m.payments.map((p) => `<tr><td>${esc(p.receiptNo || '—')}</td><td>${esc(fmtDateShort(p.date))}</td><td>${esc(modeLabel(p.mode))}${p.ref ? ' · ' + esc(p.ref) : ''}</td><td class="r">${fmtMoney(p.amount)}</td></tr>`).join('')}</tbody></table>` : ''}
    ${showQr ? `<div class="row" style="margin-top:12px"><div style="width:110px">${qrSvg(upiLink(m.upiAmount, m.upiNote), 110)}</div><div class="muted">Scan with any UPI app to pay ${fmtMoney(m.upiAmount)}<br>UPI: ${esc(s.upiId)}</div></div>` : ''}
    ${m.notes ? `<p style="margin-top:10px">${esc(m.notes)}</p>` : ''}
    ${m.type !== 'receipt' && s.docs?.terms ? `<div class="terms"><b>Terms</b>\n${esc(s.docs.terms)}</div>` : ''}
    <div class="sign">For <b>${esc(s.studioName)}</b><br><br>${esc(s.docs?.signName || 'Authorised signatory')}</div>
    ${s.docs?.footer ? `<p class="muted" style="text-align:center;margin-top:12px">${esc(s.docs.footer)}</p>` : ''}
  </div></div>`;
}

export function paperText(m) {
  const s = db.settings;
  const t = m.totals;
  const lines = m.lines.map((l) => `• ${l.desc}${l.qty > 1 ? ` (${l.qty} × ${fmtMoney(l.rate)})` : ''}: ${fmtMoney(l.amount)}`);
  return [`*${s.studioName}* – ${m.title.toLowerCase().replace(/^./, (c) => c.toUpperCase())} ${m.no}`, `Date: ${fmtDate(m.date)}`, '', ...lines,
    t.discount ? `Discount: − ${fmtMoney(t.discount)}` : '', t.gst ? `GST ${t.gstRate}%: ${fmtMoney(t.gst)}` : '',
    `*${m.type === 'receipt' ? 'Received' : 'Total'}: ${fmtMoney(t.total)}*`,
    m.showBalance ? `Paid: ${fmtMoney(t.paid)}\n*Balance: ${fmtMoney(Math.max(0, t.balance))}*` : '',
    m.type === 'estimate' && m.meta?.[0] ? `Valid till ${fmtDate(m.meta[0][1])}` : '',
    m.upiAmount > 0.5 && s.upiId ? `Pay by UPI: ${upiLink(m.upiAmount, m.upiNote)}` : '',
    s.docs?.footer || ''].filter((x) => x !== '').join('\n');
}

function wirePaperActions(el, m, phone, onShared = null) {
  const pr = el.querySelector('[data-print]');
  if (pr) pr.onclick = () => window.print();
  const wa = el.querySelector('[data-wa]');
  if (wa) wa.onclick = () => { openLink(waLink(phone, paperText(m))); onShared && onShared(); };
  const cp = el.querySelector('[data-copy]');
  if (cp) cp.onclick = async () => { await copyText(paperText(m)); toast('Copied'); };
}
const paperButtons = (phone) => `<button class="btn" data-copy>Copy text</button>${phone && can('customers.contact') ? '<button class="btn btn-wa" data-wa>WhatsApp</button>' : ''}<button class="btn btn-primary" data-print>Print / PDF</button>`;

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
  const sales = monthDocs.filter((d) => d.type !== 'estimate').reduce((s, d) => s + docAmounts(d).total, 0);
  const openEst = db.docs.filter((d) => d.type === 'estimate' && ['draft', 'sent', 'accepted'].includes(d.status));
  const due = db.docs.filter((d) => d.type === 'invoice' && d.status !== 'cancelled').reduce((s, d) => s + Math.max(0, docAmounts(d).balance), 0);

  ctx.el.innerHTML = `<div class="stack">
    <div class="kpis">
      <div class="kpi"><small>Counter & package sales</small><b>${fmtMoney(sales)}</b><span class="kpi-sub">this month (not counting bookings)</span></div>
      <div class="kpi"><small>Open estimates</small><b>${openEst.length}</b><span class="kpi-sub">${fmtMoney(openEst.reduce((s, d) => s + docAmounts(d).total, 0))} quoted</span></div>
      <div class="kpi"><small>Invoices due</small><b class="${due > 0.5 ? 'danger-t' : ''}">${fmtMoney(due)}</b><span class="kpi-sub">package & other invoices</span></div>
      <a class="kpi" href="#/accounts/outstanding"><small>All dues</small><b>›</b><span class="kpi-sub">incl. bookings (Accounts)</span></a>
    </div>
    <div class="seg">${[['all', 'All'], ['estimate', 'Estimates'], ['invoice', 'Invoices'], ['cashmemo', 'Cash memos'], ['receipt', 'Receipts']].map(([k, l]) => `<button data-t="${k}" class="${k === t ? 'on' : ''}">${l}</button>`).join('')}</div>
    <div class="search"><input type="search" placeholder="Search number, customer, item…" value="${esc(ctx.query.q || '')}" data-q></div>
    <div class="card card-flush"><div class="list">${rows.length ? rows.slice(0, 300).map((r) => `<a class="item" href="${r.href}">
      <span style="font-size:22px">${r.icon}</span>
      <div class="item-main"><b>${esc(r.title)}</b><div class="item-sub">${esc(fmtDateShort(r.date))} · ${esc(r.sub)}</div></div>
      <div class="item-side"><b class="num">${fmtMoney(r.amount)}</b><span class="badge ${r.badge[1]}">${esc(r.badge[0])}</span></div></a>`).join('')
      : emptyState('🧾', q ? 'No match' : 'No documents yet', 'Create an estimate for an enquiry, a cash memo for a counter sale, or sell a prepaid package. Booking invoices and receipts appear automatically.')}</div></div>
    <p class="muted">Booking invoices open from each booking (🧾 Invoice). Every payment gets a numbered receipt automatically.</p>
  </div>`;
  ctx.el.querySelectorAll('[data-t]').forEach((b) => (b.onclick = () => go(`docs?t=${b.dataset.t}`, { replace: true })));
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
  const sh = openSheet({ title: 'Create', body: `<div class="list">${items.map(([k, i, t, d]) => `<button class="item" data-k="${k}"><span style="font-size:24px">${i}</span><div class="item-main"><b>${t}</b><div class="item-sub" style="white-space:normal">${d}</div></div><span class="muted">›</span></button>`).join('')}</div>` });
  sh.el.querySelectorAll('[data-k]').forEach((b) => (b.onclick = async () => {
    sh.close();
    if (b.dataset.k === 'plan') { const { sellPlanSheet } = await import('./plans.js'); sellPlanSheet({ customerId }); }
    else go(`doc/new?type=${b.dataset.k}${c}`);
  }));
}

// ---------- customer picker (shared with the package sale sheet) ----------
export function customerPicker(box, st, { walkin = false, onChange = () => {} } = {}) {
  const contact = can('customers.contact');
  function draw() {
    const c = st.customerId && get('customers', st.customerId);
    if (c) {
      box.innerHTML = `<div class="chip-sel"><div class="avatar">${initials(c.name)}</div><div class="item-main"><b>${esc(c.name)}</b><div class="item-sub">${esc(maskPhone(c.phone))}${c.babyName ? ` · 👶 ${esc(c.babyName)}` : ''}</div></div>${st.locked ? '' : '<button type="button" class="btn btn-sm btn-ghost" data-change>Change</button>'}</div>`;
      const ch = box.querySelector('[data-change]');
      if (ch) ch.onclick = () => { st.customerId = null; draw(); onChange(); };
      return;
    }
    box.innerHTML = `<div class="search"><input type="search" data-cq placeholder="Search existing customer…" autocomplete="off"></div>
      <div class="list" data-cres></div>
      <div class="grid-2" style="margin-top:8px"><label class="field"><span>${walkin ? 'Name (optional)' : 'Or new customer name'}</span><input data-nn value="${esc(st.newName || '')}" autocomplete="off"></label>
      <label class="field"><span>WhatsApp${walkin ? ' (optional – links it to the customer)' : ''}</span><input data-np type="tel" value="${esc(st.newPhone || '')}" autocomplete="off"></label></div>`;
    const qi = box.querySelector('[data-cq]');
    const res = box.querySelector('[data-cres]');
    qi.oninput = () => {
      const q = qi.value.trim().toLowerCase();
      const digits = q.replace(/\D/g, '');
      const list = q ? db.customers.filter((x) => `${x.name} ${x.babyName || ''}`.toLowerCase().includes(q) || (contact && digits.length >= 3 && String(x.phone || '').includes(digits))).slice(0, 6) : [];
      res.innerHTML = list.map((x) => `<button type="button" class="item" data-pick="${x.id}"><div class="avatar">${initials(x.name)}</div><div class="item-main"><b>${esc(x.name)}</b><div class="item-sub">${esc(maskPhone(x.phone))}${x.babyName ? ` · 👶 ${esc(x.babyName)}` : ''}</div></div></button>`).join('');
      res.querySelectorAll('[data-pick]').forEach((b) => (b.onclick = () => { st.customerId = b.dataset.pick; draw(); onChange(); }));
    };
    box.querySelector('[data-nn]').oninput = (e) => { st.newName = e.target.value; };
    box.querySelector('[data-np]').oninput = (e) => { st.newPhone = e.target.value; };
  }
  draw();
  return { redraw: draw };
}
// Resolve the picker into a customer id (creates the customer if new details were typed).
export function resolveCustomer(st, { required = true } = {}) {
  if (st.customerId) return st.customerId;
  const name = String(st.newName || '').trim();
  const phone = String(st.newPhone || '').trim();
  if (phone.replace(/\D/g, '').length >= 10) {
    if (!name) throw new Error('Enter the customer name');
    return findOrCreateCustomer({ name, phone }).id;
  }
  if (required) throw new Error('Choose a customer, or enter a new name and a valid WhatsApp number');
  if (phone) throw new Error('Enter a valid WhatsApp number (10 digits) or leave it empty');
  return null;
}

// ---------- editor ----------
const QUICK_ITEMS = () => [
  ...db.packages.filter((p) => p.active && p.type !== 'per_photo').slice(0, 6).map((p) => ({ desc: p.name, rate: p.price, kind: 'photo', packageId: p.id, label: `🎁 ${p.name}` })),
  { desc: 'Extra edited photo', rate: db.settings.perPhotoPrice, kind: 'photo', label: `📷 Extra photo ${fmtMoney(db.settings.perPhotoPrice)}` },
  { desc: 'Photo album', rate: '', kind: 'product', label: '📔 Album' },
  { desc: 'Photo frame', rate: '', kind: 'product', label: '🖼️ Frame' },
  { desc: 'Prints', rate: '', kind: 'product', label: '🖨️ Prints' },
  { desc: 'All soft copies (pendrive / Drive)', rate: '', kind: 'product', label: '💾 Soft copies' },
];

export function docEditor(ctx) {
  const editing = ctx.params.id ? get('docs', ctx.params.id) : null;
  if (ctx.params.id && !editing) { ctx.title('Document', { back: true }); ctx.el.innerHTML = emptyState('🤷', 'Document not found'); return; }
  const from = ctx.query.from ? get('docs', ctx.query.from) : null;
  const type = editing?.type || (DOC_TYPES[ctx.query.type] && ctx.query.type !== 'receipt' ? ctx.query.type : 'estimate');
  if (!can(type === 'estimate' ? 'bookings.create' : 'payments.receive')) { ctx.title('Document', { back: true }); ctx.el.innerHTML = emptyState('🔒', 'No access', 'Your role cannot create this document.'); return; }
  const d = editing ? structuredClone(editing) : newDoc(type, from ? { customerId: from.customerId, items: structuredClone(from.items), discount: from.discount, gstRate: from.gstRate, notes: from.notes, fromDocId: from.id } : { customerId: ctx.query.customer || null });
  if (!d.items.length) d.items.push({ id: 'n1', desc: '', qty: 1, rate: '', kind: 'photo' });
  d.items.forEach((i, n) => (i.id = i.id || `i${n}`));
  const st = { customerId: d.customerId, newName: d.walkin?.name || '', newPhone: d.walkin?.phone || '' };
  const T = DOC_TYPES[type];
  ctx.title(editing ? `Edit ${editing.no}` : `New ${T.label.toLowerCase()}`, { back: true });

  ctx.el.innerHTML = `<form class="cols-2" novalidate>
    <div class="stack">
      <div class="card"><div class="card-head"><h3>${type === 'cashmemo' ? 'Customer (optional)' : 'Customer'}</h3></div><div data-cust></div></div>
      <div class="card"><div class="card-head"><h3>Items</h3></div>
        <div class="doc-lines" data-lines></div>
        <div class="row-wrap" style="margin-top:10px"><button type="button" class="btn btn-sm btn-soft" data-addline>＋ Add item</button></div>
        <div class="row-wrap" style="margin-top:10px">${QUICK_ITEMS().map((q, i) => `<button type="button" class="chip" data-quick="${i}">${esc(q.label)}</button>`).join('')}</div>
      </div>
      <div class="card"><label class="field"><span>Note on the ${T.label.toLowerCase()} (optional)</span><textarea name="notes" rows="2" placeholder="${type === 'estimate' ? 'Theme, props, delivery time…' : 'Order details…'}">${esc(d.notes || '')}</textarea></label></div>
    </div>
    <div class="stack">
      <div class="card form">
        <div class="grid-2"><label class="field"><span>Date</span><input type="date" name="date" value="${esc(d.date)}" required></label>
        ${type === 'estimate' ? `<label class="field"><span>Valid till</span><input type="date" name="validTill" value="${esc(d.validTill || '')}"></label>` : '<span></span>'}</div>
        <div class="grid-2"><label class="field"><span>Discount (₹)</span><input type="number" name="discount" min="0" inputmode="decimal" value="${esc(d.discount || '')}"></label>
        <label class="field"><span>GST %</span><input type="number" name="gstRate" min="0" max="28" step="0.01" inputmode="decimal" value="${esc(d.gstRate || 0)}"></label></div>
        ${type === 'cashmemo' ? `<div class="field"><span>Paid by</span><div class="seg" data-mode>${PAY_MODES.map(([k, l]) => `<button type="button" data-v="${k}" class="${k === d.mode ? 'on' : ''}">${l}</button>`).join('')}</div></div>
          <label class="field"><span>Ref / UTR (optional)</span><input name="ref" value="${esc(d.ref || '')}"></label>` : ''}
        ${type === 'invoice' && !editing ? `<div class="grid-2"><label class="field"><span>Received now (₹)</span><input type="number" name="paidNow" min="0" inputmode="decimal" placeholder="0"></label>
          <label class="field"><span>Mode</span><select name="paidMode">${options(PAY_MODES, db.settings.upiId ? 'upi' : 'cash')}</select></label></div>` : ''}
        <div class="summary-box" data-sum></div>
        <div class="muted" data-words></div>
        <div class="btn-row"><button type="button" class="btn btn-ghost" data-cancel>Cancel</button><button class="btn btn-primary">${editing ? 'Save changes' : type === 'cashmemo' ? 'Save cash memo (paid)' : `Save ${T.label.toLowerCase()}`}</button></div>
        <p class="muted">${type === 'estimate' ? 'Estimates do not touch your accounts.' : type === 'cashmemo' ? 'Posts a Sales entry straight to Cash / UPI / Bank.' : 'Posts a Sales entry to the customer’s account; payments are adjusted against it.'}</p>
      </div>
    </div>
  </form>`;
  const f = ctx.el.querySelector('form');
  const $ = (s) => ctx.el.querySelector(s);
  customerPicker($('[data-cust]'), st, { walkin: type === 'cashmemo' });

  const lineHtml = (i) => `<div class="doc-line" data-id="${i.id}">
      <input data-f="desc" value="${esc(i.desc)}" placeholder="Description" aria-label="Description">
      <input data-f="qty" type="number" min="0" step="any" inputmode="decimal" value="${esc(i.qty ?? 1)}" aria-label="Quantity">
      <input data-f="rate" type="number" min="0" step="any" inputmode="decimal" value="${esc(i.rate)}" placeholder="Rate ₹" aria-label="Rate">
      <button type="button" class="icon-btn" data-rm aria-label="Remove item">×</button>
      <select data-f="kind" class="kind" aria-label="Sales ledger">${options(Object.entries(ITEM_KINDS).map(([k, v]) => [k, v.label]), i.kind || 'photo')}</select>
    </div>`;
  const drawLines = () => {
    $('[data-lines]').innerHTML = d.items.map(lineHtml).join('');
    $('[data-lines]').querySelectorAll('.doc-line').forEach((row) => {
      const it = d.items.find((x) => x.id === row.dataset.id);
      row.querySelectorAll('[data-f]').forEach((inp) => (inp.oninput = inp.onchange = () => { it[inp.dataset.f] = inp.value; sum(); }));
      row.querySelector('[data-rm]').onclick = () => { d.items = d.items.filter((x) => x !== it); if (!d.items.length) d.items.push({ id: 'n' + Date.now(), desc: '', qty: 1, rate: '', kind: 'photo' }); drawLines(); sum(); };
    });
  };
  const sum = () => {
    const a = docAmounts({ ...d, type, discount: f.discount.value, gstRate: f.gstRate.value, payments: d.payments || [] });
    $('[data-sum]').innerHTML = `<span>Subtotal</span><span class="num">${fmtMoney(a.subtotal)}</span>
      ${a.discount ? `<span>Discount</span><span class="num">− ${fmtMoney(a.discount)}</span>` : ''}
      ${a.gst ? `<span>GST ${a.gstRate}%</span><span class="num">${fmtMoney(a.gst)}</span>` : ''}
      <span class="total">Total</span><span class="total num">${fmtMoney(a.total)}</span>`;
    $('[data-words]').textContent = a.total ? inWords(a.total) : '';
  };
  drawLines(); sum();
  $('[data-addline]').onclick = () => { d.items.push({ id: 'n' + Date.now(), desc: '', qty: 1, rate: '', kind: 'photo' }); drawLines(); sum(); $('[data-lines] .doc-line:last-child input').focus(); };
  ctx.el.querySelectorAll('[data-quick]').forEach((b) => (b.onclick = () => {
    const q = QUICK_ITEMS()[Number(b.dataset.quick)];
    const blank = d.items.find((x) => !String(x.desc).trim() && !num(x.rate));
    const item = { id: 'n' + Date.now(), desc: q.desc, qty: 1, rate: q.rate, kind: q.kind, packageId: q.packageId };
    if (blank) Object.assign(blank, item, { id: blank.id }); else d.items.push(item);
    drawLines(); sum();
    if (q.rate === '') $(`[data-lines] .doc-line[data-id="${(blank || item).id}"] [data-f=rate]`)?.focus();
  }));
  f.discount.oninput = sum; f.gstRate.oninput = sum;
  ctx.el.querySelectorAll('[data-mode] button').forEach((b) => (b.onclick = () => { d.mode = b.dataset.v; ctx.el.querySelectorAll('[data-mode] button').forEach((x) => x.classList.toggle('on', x === b)); }));
  $('[data-cancel]').onclick = () => history.back();

  f.onsubmit = (e) => {
    e.preventDefault();
    try {
      const v = formData(f);
      d.customerId = resolveCustomer(st, { required: type !== 'cashmemo' });
      d.walkin = d.customerId ? null : { name: String(st.newName || '').trim(), phone: '' };
      Object.assign(d, { date: v.date || todayStr(), discount: num(v.discount), gstRate: num(v.gstRate), notes: v.notes || '' });
      if (type === 'estimate') d.validTill = v.validTill || '';
      if (type === 'cashmemo') d.ref = v.ref || '';
      d.items = d.items.map((i) => ({ ...i, desc: String(i.desc || '').trim(), qty: num(i.qty) || 1, rate: num(i.rate) }));
      const saved = saveDoc(d);
      if (type === 'invoice' && !editing && num(v.paidNow) > 0) addDocPayment(saved, { amount: v.paidNow, mode: v.paidMode });
      if (from && from.type === 'estimate') { try { saveDoc({ ...from, status: 'converted', convertedTo: saved.id }); } catch { /* role cannot edit estimates */ } }
      toast(`${saved.no} saved`);
      go(`doc/${saved.id}`, { replace: true });
    } catch (err) { toast(err.message, 'err'); }
  };
}

// ---------- view ----------
export function docView(ctx) {
  const d = get('docs', ctx.params.id);
  if (!d) { ctx.title('Document', { back: true }); ctx.el.innerHTML = emptyState('🤷', 'Document not found'); return; }
  const T = DOC_TYPES[d.type];
  const m = paperForDoc(d);
  const a = docAmounts(d);
  const phone = partyPhone(d);
  const P = { quote: can('bookings.create'), sell: can('payments.receive'), cancel: can('payments.delete'), ledger: can('accounts.view') };
  ctx.title(d.no, { back: true });
  const plan = d.planId && get('plans', d.planId);
  const booking = d.bookingId && get('bookings', d.bookingId);
  const conv = d.convertedTo && get('docs', d.convertedTo);
  const src = d.fromDocId && get('docs', d.fromDocId);
  const links = [
    d.customerId && `<a href="#/customer/${d.customerId}">👶 ${esc(partyName(d))}</a>`,
    booking && `<a href="#/booking/${booking.id}">📸 ${esc(booking.no)}</a>`,
    plan && `<a href="#/customer/${plan.customerId}?tab=packages">🎟️ ${esc(plan.name)}</a>`,
    conv && `<a href="#/doc/${conv.id}">➡️ ${esc(conv.no)}</a>`,
    src && `<a href="#/doc/${src.id}">⬅️ from ${esc(src.no)}</a>`,
    d.voucherId && P.ledger && `<a href="#/accounts/daybook?date=${d.date}">📒 Sales voucher</a>`,
  ].filter(Boolean);
  const live = d.status !== 'cancelled';
  const btns = [];
  if (d.type === 'estimate') {
    if (P.quote && d.status !== 'converted') btns.push('<a class="btn btn-soft" data-edit>Edit</a>');
    if (P.quote && ['draft', 'sent'].includes(d.status)) btns.push('<button class="btn" data-st="accepted">✓ Accepted</button><button class="btn" data-st="declined">✗ Declined</button>');
    if (P.quote && d.status !== 'converted') btns.push(`<a class="btn btn-primary" href="#/bookings/new?customer=${d.customerId || ''}&estimate=${d.id}">📅 Book it</a>`);
    if (P.sell && d.status !== 'converted') btns.push(`<a class="btn" href="#/doc/new?type=invoice&from=${d.id}">🧾 Make invoice</a>`);
    if (P.quote && d.status !== 'converted') btns.push('<button class="btn btn-danger-ghost" data-del>Delete</button>');
  } else if (live) {
    if (d.type === 'invoice' && P.sell && a.balance > 0.5) btns.push('<button class="btn btn-primary" data-pay>₹ Receive payment</button>');
    if (P.sell && !plan) btns.push('<a class="btn btn-soft" data-edit>Edit</a>');
    if (P.cancel) btns.push('<button class="btn btn-danger-ghost" data-cancel>Cancel</button>');
  }
  ctx.el.innerHTML = `<div class="cols-2">
    <div class="stack">${paperHtml(m)}</div>
    <div class="stack">
      <div class="card">
        <div class="row"><span style="font-size:26px">${T.icon}</span><div class="item-main"><b>${esc(T.label)} ${esc(d.no)}</b><div class="item-sub">${esc(partyName(d))} · ${esc(fmtDate(d.date))}</div></div>
          <b class="num" style="font-size:18px">${fmtMoney(a.total)}</b></div>
        ${d.type === 'invoice' && live ? `<div class="summary-box" style="margin-top:10px"><span>Paid</span><span class="num">${fmtMoney(a.paid)}</span><span class="total">Balance</span><span class="total num">${fmtMoney(Math.max(0, a.balance))}</span></div>` : ''}
        ${links.length ? `<div class="links-row" style="margin-top:12px">${links.join('')}</div>` : ''}
        <div class="btn-row start">${btns.join('')}</div>
        <div class="btn-row start">${paperButtons(phone)}</div>
      </div>
      ${d.type === 'invoice' && (d.payments || []).length ? `<div class="card card-flush"><div class="card-head"><h3>Payments & receipts</h3></div><div class="list">
        ${d.payments.map((p) => `<div class="item"><div class="item-main"><b><a href="#/receipt/${d.id}/${p.id}">${esc(p.receiptNo || 'Receipt')}</a></b><div class="item-sub">${esc(fmtDate(p.date))} · ${esc(modeLabel(p.mode))}${p.ref ? ' · ' + esc(p.ref) : ''}</div></div><b class="num">${fmtMoney(p.amount)}</b>${P.cancel ? `<button class="icon-btn" data-delpay="${p.id}" aria-label="Delete payment">🗑</button>` : ''}</div>`).join('')}</div></div>` : ''}
    </div></div>`;
  wirePaperActions(ctx.el, m, phone, () => { if (d.type === 'estimate' && d.status === 'draft' && P.quote) { saveDoc({ ...d, status: 'sent' }); setTimeout(refresh, 300); } });
  const q = (s) => ctx.el.querySelector(s);
  if (q('[data-edit]')) q('[data-edit]').onclick = () => go(`doc/${d.id}/edit`);
  ctx.el.querySelectorAll('[data-st]').forEach((b) => (b.onclick = () => { setDocStatus(d, b.dataset.st); refresh(); }));
  if (q('[data-pay]')) q('[data-pay]').onclick = () => docPaymentSheet(d);
  if (q('[data-cancel]')) q('[data-cancel]').onclick = async () => {
    if (!(await confirmDialog(`Cancel ${d.no}? Its accounting entry is removed; the number is kept as cancelled.`, { ok: 'Cancel document', danger: true }))) return;
    try { setDocStatus(d, 'cancelled'); toast('Cancelled'); refresh(); } catch (err) { toast(err.message, 'err'); }
  };
  if (q('[data-del]')) q('[data-del]').onclick = async () => {
    if (await confirmDialog(`Delete estimate ${d.no}?`, { ok: 'Delete', danger: true })) { deleteDoc(d); toast('Deleted'); history.back(); }
  };
  ctx.el.querySelectorAll('[data-delpay]').forEach((b) => (b.onclick = async () => {
    if (await confirmDialog('Delete this payment? Its receipt and accounting entry are removed.', { ok: 'Delete', danger: true })) { deleteDocPayment(d, b.dataset.delpay); refresh(); }
  }));
}

export function docPaymentSheet(d, onDone) {
  const a = docAmounts(d);
  const s = db.settings;
  const sh = openSheet({ title: `Receive payment · ${d.no}`, body: `<form class="form">
    <div class="summary-box"><span>Total</span><b class="num">${fmtMoney(a.total)}</b><span>Paid</span><b class="num">${fmtMoney(a.paid)}</b><span>Balance</span><b class="num">${fmtMoney(a.balance)}</b></div>
    <label class="field"><span>Amount received</span><input name="amount" type="number" inputmode="decimal" min="1" step="any" value="${Math.max(0, a.balance) || ''}" required></label>
    <label class="field"><span>Mode</span><select name="mode">${options(PAY_MODES, s.upiId ? 'upi' : 'cash')}</select></label>
    <div class="grid-2"><label class="field"><span>Date</span><input name="date" type="date" value="${todayStr()}"></label><label class="field"><span>Ref / UTR</span><input name="ref"></label></div>
    <div class="btn-row"><button class="btn btn-primary">Save payment</button></div></form>` });
  const f = sh.el.querySelector('form');
  f.onsubmit = (e) => {
    e.preventDefault();
    try { const p = addDocPayment(d, formData(f)); sh.close(); toast(`Saved · ${p.receiptNo}`); onDone ? onDone() : refresh(); } catch (err) { toast(err.message, 'err'); }
  };
}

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
