import { db, get, upsert, remove } from '../store.js';
import { esc, fmtMoney, fmtDate, ageText, openSheet, formData, toast, confirmDialog, emptyState } from '../util.js';
import { computeAmounts } from '../bookings.js';
import { ledgerBalance } from '../accounts.js';
import { waLink, openLink } from '../notify.js';
import { bookingRow, initials } from './common.js';
import { go, refresh, back } from '../nav.js';
import { can, maskPhone, canSeeBooking, audit } from '../auth.js';

export function customersList(ctx) {
  const q = (ctx.query.q || '').toLowerCase();
  const actions = ctx.title('Customers', { actions: can('customers.edit') ? `<button class="btn btn-primary btn-sm" data-add>＋ Add</button>` : '' });
  actions.querySelector('[data-add]') && (actions.querySelector('[data-add]').onclick = () => customerSheet());
  let list = [...db.customers];
  if (q) list = list.filter((c) => [c.name, can('customers.contact') ? c.phone : '', c.babyName, can('customers.contact') ? c.email : ''].join(' ').toLowerCase().includes(q));
  list.sort((a, b) => a.name.localeCompare(b.name));
  const counts = {};
  db.bookings.forEach((b) => (counts[b.customerId] = (counts[b.customerId] || 0) + 1));
  ctx.el.innerHTML = `<div class="stack">
    <div class="search"><input type="search" placeholder="Search name, phone, baby…" value="${esc(ctx.query.q || '')}" data-q></div>
    <div class="card card-flush"><div class="list">${list.length ? list.map((c) => `<a class="item" href="#/customer/${c.id}">
      <div class="avatar">${initials(c.name)}</div>
      <div class="item-main"><b>${esc(c.name)}</b><div class="item-sub">${esc(maskPhone(c.phone))}${c.babyName ? ` · 👶 ${esc(c.babyName)}${c.babyDob ? ` (${esc(ageText(c.babyDob))})` : ''}` : ''}</div></div>
      <div class="item-side"><span class="muted">${counts[c.id] || 0} shoot${counts[c.id] === 1 ? '' : 's'}</span></div></a>`).join('')
      : emptyState('👶', q ? 'No match' : 'No customers yet', 'Customers are added automatically when you create a booking.')}</div></div>
    <p class="muted">${db.customers.length} customers</p>
  </div>`;
  const input = ctx.el.querySelector('[data-q]');
  let t;
  input.oninput = () => { clearTimeout(t); t = setTimeout(() => go(`customers?q=${encodeURIComponent(input.value)}`, { replace: true }), 300); };
  if (q) { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }
}

export function customerDetail(ctx) {
  const c = get('customers', ctx.params.id);
  if (!c) { ctx.title('Customer', { back: true }); ctx.el.innerHTML = emptyState('🤷', 'Customer not found'); return; }
  const P = { edit: can('customers.edit'), contact: can('customers.contact'), money: can('amounts.view'), create: can('bookings.create'), ledger: can('accounts.view') };
  const actions = ctx.title(c.name, { back: true, actions: P.edit ? `<button class="btn btn-sm btn-ghost" data-edit>Edit</button>` : '' });
  actions.querySelector('[data-edit]') && (actions.querySelector('[data-edit]').onclick = () => customerSheet(c));
  const bookings = db.bookings.filter((b) => b.customerId === c.id && canSeeBooking(b)).sort((a, b) => (b.date + b.start).localeCompare(a.date + a.start));
  const led = db.ledgers.find((l) => l.customerId === c.id);
  const bal = led ? ledgerBalance(led.id) : 0;
  const spent = bookings.filter((b) => b.status !== 'cancelled').reduce((s, b) => s + computeAmounts(b).total, 0);
  ctx.el.innerHTML = `<div class="cols-2">
    <div class="stack">
      <div class="card">
        <div class="row"><div class="avatar" style="width:52px;height:52px;font-size:18px">${initials(c.name)}</div>
          <div class="item-main"><h2 style="font-size:19px">${esc(c.name)}</h2><div class="muted">${esc(maskPhone(c.phone))}${c.email && P.contact ? ' · ' + esc(c.email) : ''}</div></div></div>
        <hr>
        <dl class="kv">
          ${c.babyName ? `<dt>Baby</dt><dd>${esc(c.babyName)}</dd>` : ''}
          ${c.babyDob ? `<dt>Born</dt><dd>${esc(fmtDate(c.babyDob))} · ${esc(ageText(c.babyDob))} old</dd>` : ''}
          <dt>Shoots</dt><dd>${bookings.length}</dd>
          ${P.money ? `<dt>Total business</dt><dd>${fmtMoney(spent)}</dd>
          <dt>Account</dt><dd class="${bal > 0.5 ? 'danger-t' : ''}">${bal > 0.5 ? `${fmtMoney(bal)} to collect` : bal < -0.5 ? `${fmtMoney(-bal)} advance with us` : 'Settled'}</dd>` : ''}
          ${c.notes ? `<dt>Notes</dt><dd>${esc(c.notes)}</dd>` : ''}
        </dl>
        <div class="btn-row start">
          ${P.create ? `<a class="btn btn-primary" href="#/bookings/new?customer=${c.id}">＋ New booking</a>` : ''}
          ${c.phone && P.contact ? `<button class="btn btn-wa" data-wa>WhatsApp</button><a class="btn" href="tel:${esc(c.phone)}">Call</a>` : ''}
          ${led && P.ledger ? `<a class="btn" href="#/accounts/ledger/${led.id}">Ledger</a>` : ''}
        </div>
      </div>
    </div>
    <div class="card card-flush"><div class="card-head"><h3>Shoots</h3></div><div class="list">${bookings.length ? bookings.map((b) => bookingRow(b, { showDate: true })).join('') : emptyState('📸', 'No shoots yet')}</div></div>
  </div>`;
  const wa = ctx.el.querySelector('[data-wa]');
  if (wa) wa.onclick = () => openLink(waLink(c.phone, `Hi ${c.name}, `));
}

export function customerSheet(c = null) {
  const x = c || { name: '', phone: '', email: '', babyName: '', babyDob: '', notes: '' };
  const sh = openSheet({ title: c ? 'Edit customer' : 'Add customer', body: `<form class="form">
    <label class="field"><span>Parent name *</span><input name="name" value="${esc(x.name)}" required></label>
    <div class="grid-2"><label class="field"><span>WhatsApp number *</span><input name="phone" type="tel" value="${esc(x.phone)}" required></label>
    <label class="field"><span>Email</span><input name="email" type="email" value="${esc(x.email)}"></label></div>
    <div class="grid-2"><label class="field"><span>Baby / kid name</span><input name="babyName" value="${esc(x.babyName)}"></label>
    <label class="field"><span>Date of birth</span><input name="babyDob" type="date" value="${esc(x.babyDob)}"></label></div>
    <label class="field"><span>Notes</span><textarea name="notes" rows="2">${esc(x.notes)}</textarea></label>
    <div class="btn-row">${c ? '<button type="button" class="btn btn-danger-ghost" data-del>Delete</button><span class="spacer"></span>' : ''}<button class="btn btn-primary">Save</button></div></form>` });
  const f = sh.el.querySelector('form');
  f.onsubmit = (e) => {
    e.preventDefault();
    const d = formData(f);
    if (!d.name || d.phone.replace(/\D/g, '').length < 10) return toast('Name and a valid phone are required', 'err');
    const saved = upsert('customers', { ...x, ...d });
    audit(c ? 'customer.edit' : 'customer.create', saved.name, saved.id);
    const led = db.ledgers.find((l) => l.customerId === saved.id);
    if (led) { led.name = `${saved.name} (${saved.phone.slice(-4)})`; upsert('ledgers', led); }
    sh.close(); toast('Saved');
    c ? refresh() : go(`customer/${saved.id}`);
  };
  const del = sh.el.querySelector('[data-del]');
  if (del) del.onclick = async () => {
    if (db.bookings.some((b) => b.customerId === c.id)) return toast('This customer has bookings – delete those first', 'err');
    if (await confirmDialog(`Delete ${c.name}?`, { ok: 'Delete', danger: true })) {
      remove('customers', c.id); audit('customer.delete', c.name, c.id); sh.close(); toast('Deleted'); back('customers');
    }
  };
}
