import { fmtDateShort, todayStr } from '../../core/dates.js';
import { confirmDialog, esc, formData, openSheet, options, toast } from '../../core/dom.js';
import { fmtMoney, num, sum } from '../../core/format.js';
import { go, refresh } from '../../core/router.js';
import { db, get, remove, upsert } from '../../core/store.js';
import { GROUPS, ledgerBalance, ledgerStatement, NATURE_LABEL, natureOf, particulars } from '../../domain/accounts.js';
import { can } from '../../domain/auth.js';
import { openLink, waLink } from '../../services/notify.js';
import { emptyState } from '../../ui/kit.js';
import { wireVoucherRows } from './daybook.js';
import { drcr, fy, rangeBar, shortcuts, wireRange } from './parts.js';

// ---------- ledgers ----------
export function ledgersList(ctx) {
  const actions = ctx.title('Ledgers', { back: true, actions: can('accounts.edit') ? `<button class="btn btn-sm btn-primary" data-add>＋ Ledger</button>` : '' });
  actions.querySelector('[data-add]') && (actions.querySelector('[data-add]').onclick = () => ledgerSheet());
  const byNature = { A: [], L: [], I: [], E: [] };
  db.ledgers.forEach((l) => byNature[natureOf(l)].push({ l, bal: ledgerBalance(l.id, { to: todayStr() }) }));
  ctx.el.innerHTML = `<div class="stack">${Object.entries(byNature).map(([n, rows]) => {
    if (!rows.length) return '';
    const groups = [...new Set(rows.map((r) => r.l.group))].sort();
    return `<div class="card card-flush"><div class="card-head"><h3>${NATURE_LABEL[n]}</h3></div><div class="table-wrap"><table class="table"><tbody>
      ${groups.map((g) => `<tr class="grp"><td colspan="2">${esc(g)}</td></tr>${rows.filter((r) => r.l.group === g).sort((a, b) => a.l.name.localeCompare(b.l.name)).map((r) => `<tr class="click" data-lid="${r.l.id}"><td>${esc(r.l.name)}</td><td class="num">${drcr(r.bal)}</td></tr>`).join('')}`).join('')}
    </tbody></table></div></div>`;
  }).join('')}</div>`;
  ctx.el.querySelectorAll('[data-lid]').forEach((tr) => (tr.onclick = () => go(`accounts/ledger/${tr.dataset.lid}`)));
}

export function ledgerView(ctx) {
  const l = get('ledgers', ctx.params.id);
  if (!l) { ctx.title('Ledger', { back: true }); ctx.el.innerHTML = emptyState('🤷', 'Ledger not found'); return; }
  const f = fy();
  const from = ctx.query.from || f.from, to = ctx.query.to || todayStr();
  const actions = ctx.title(l.name, { back: true, actions: can('accounts.edit') ? `<button class="btn btn-sm btn-ghost" data-edit>Edit</button>` : '' });
  actions.querySelector('[data-edit]') && (actions.querySelector('[data-edit]').onclick = () => ledgerSheet(l));
  const st = ledgerStatement(l.id, from, to);
  const cust = l.customerId && get('customers', l.customerId);
  ctx.el.innerHTML = `<div class="stack">
    <div class="row-wrap"><span class="badge badge-primary">${esc(l.group)}</span>${cust ? `<a class="btn btn-sm btn-ghost" href="#/customer/${cust.id}">Customer profile ›</a>` : ''}</div>
    ${rangeBar(`accounts/ledger/${l.id}`, from, to)}
    <div class="card card-flush"><div class="table-wrap"><table class="table"><thead><tr><th>Date</th><th>Particulars</th><th>Vch</th><th class="num">Debit</th><th class="num">Credit</th><th class="num">Balance</th></tr></thead><tbody>
      <tr><td></td><td class="strong">Opening balance</td><td></td><td></td><td></td><td class="num">${drcr(st.opening)}</td></tr>
      ${st.rows.map((r) => `<tr class="click" data-vid="${r.v.id}"><td class="nowrap">${esc(fmtDateShort(r.v.date))}</td><td>${esc(particulars(r.v, l.id))}${r.v.narration ? `<div class="muted">${esc(r.v.narration)}</div>` : ''}</td><td class="nowrap">${esc(r.v.type)} ${r.v.no}</td><td class="num">${r.dr ? fmtMoney(r.dr) : ''}</td><td class="num">${r.cr ? fmtMoney(r.cr) : ''}</td><td class="num">${drcr(r.running)}</td></tr>`).join('')}
    </tbody><tfoot><tr><td></td><td>Closing balance</td><td></td><td class="num">${fmtMoney(sum(st.rows, (r) => r.dr))}</td><td class="num">${fmtMoney(sum(st.rows, (r) => r.cr))}</td><td class="num">${drcr(st.closing)}</td></tr></tfoot></table></div></div>
    ${cust && st.closing > 0.5 && cust.phone ? `<button class="btn btn-wa" data-remind>Send payment reminder (${fmtMoney(st.closing)})</button>` : ''}
  </div>`;
  wireRange(ctx);
  wireVoucherRows(ctx.el);
  const r = ctx.el.querySelector('[data-remind]');
  if (r) r.onclick = () => openLink(waLink(cust.phone, paymentReminderText(cust, st.closing)));
  return shortcuts(ctx);
}

export function paymentReminderText(c, amt) {
  const s = db.settings;
  return `Hi ${c.name}, a gentle reminder that ${fmtMoney(amt)} is pending with ${s.studioName}.${s.upiId ? `\nUPI: ${s.upiId}` : ''}\nThank you! 🙏`;
}

export function ledgerSheet(l = null) {
  const x = l || { name: '', group: 'Indirect Expenses', opening: 0, openingType: 'Dr' };
  const sh = openSheet({ title: l ? 'Edit ledger' : 'Create ledger', body: `<form class="form">
    <label class="field"><span>Ledger name *</span><input name="name" value="${esc(x.name)}" required ${x.customerId ? 'readonly' : ''}></label>
    <label class="field"><span>Under group</span><select name="group" ${x.system || x.customerId || x.staffId ? 'disabled' : ''}>${options(Object.keys(GROUPS).map((g) => [g, `${g} (${NATURE_LABEL[GROUPS[g]]})`]), x.group)}</select></label>
    <div class="grid-2"><label class="field"><span>Opening balance</span><input name="opening" type="number" min="0" step="any" value="${esc(x.opening || 0)}"></label>
    <label class="field"><span>Dr / Cr</span><select name="openingType">${options([['Dr', 'Dr (asset / we receive)'], ['Cr', 'Cr (liability / we owe)']], x.openingType || 'Dr')}</select></label></div>
    <p class="muted">Tip: enter opening cash in hand, bank balance and capital when you start, so the Balance Sheet matches.</p>
    <div class="btn-row">${l && !l.system ? '<button type="button" class="btn btn-danger-ghost" data-del>Delete</button><span class="spacer"></span>' : ''}<button class="btn btn-primary">Save</button></div></form>` });
  const f = sh.el.querySelector('form');
  f.onsubmit = (e) => {
    e.preventDefault();
    const d = formData(f);
    if (!d.name && !x.customerId) return toast('Name required', 'err');
    upsert('ledgers', { ...x, ...d, group: d.group || x.group, opening: num(d.opening) });
    sh.close(); toast('Ledger saved'); refresh();
  };
  const del = sh.el.querySelector('[data-del]');
  if (del) del.onclick = async () => {
    if (db.vouchers.some((v) => v.lines.some((ln) => ln.ledgerId === l.id))) return toast('Ledger has entries – cannot delete', 'err');
    if (await confirmDialog(`Delete ledger “${l.name}”?`, { ok: 'Delete', danger: true })) { remove('ledgers', l.id); sh.close(); go('accounts/ledgers', { replace: true }); }
  };
}

// ---------- vouchers ----------
export function ledgerOptions(filter, selected) {
  const list = db.ledgers.filter(filter).sort((a, b) => a.group.localeCompare(b.group) || a.name.localeCompare(b.name));
  const groups = [...new Set(list.map((l) => l.group))];
  return groups.map((g) => `<optgroup label="${esc(g)}">${list.filter((l) => l.group === g).map((l) => `<option value="${l.id}" ${l.id === selected ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}</optgroup>`).join('');
}
