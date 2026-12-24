// Prepaid packages: sell to a customer, show credits left, book (redeem) the next session.
import { db, get } from '../store.js';
import { esc, fmtMoney, fmtDate, fmtDateShort, openSheet, formData, toast, confirmDialog, options, todayStr, addDays, num, emptyState } from '../util.js';
import { PACKAGE_TYPES } from '../bookings.js';
import { PAY_MODES } from '../accounts.js';
import { sellPlan, planState, cancelPlan, extendPlan, validityDays, sessionsOf } from '../plans.js';
import { docAmounts } from '../documents.js';
import { waLink, openLink } from '../notify.js';
import { can } from '../auth.js';
import { go, refresh } from '../nav.js';
import { customerPicker, resolveCustomer, docPaymentSheet } from './documents.js';
import { statusBadge } from './common.js';

export const sellable = (p) => p.active && p.type !== 'per_photo';

export function sellPlanSheet({ customerId = '', packageId = '' } = {}) {
  if (!(can('bookings.create') && can('payments.receive'))) return toast('Your role cannot sell packages', 'err');
  const list = db.packages.filter(sellable);
  if (!list.length) return toast('Add a session or monthly package first (Packages → Add)', 'err');
  const st = { customerId: customerId || null, locked: !!customerId };
  let pkg = get('packages', packageId) || list.find((p) => p.type === 'monthly') || list[0];
  const s = db.settings;
  const sh = openSheet({ title: 'Sell prepaid package', body: `<form class="form">
    <div class="callout">The customer pays once and books sessions whenever they like. Each booking uses one credit; cancelling a booking gives the credit back.</div>
    <div class="field"><span>Customer</span><div data-cust></div></div>
    <label class="field"><span>Package</span><select name="packageId">${list.map((p) => `<option value="${p.id}" ${p.id === pkg.id ? 'selected' : ''}>${esc(p.name)} – ${fmtMoney(p.price)} · ${sessionsOf(p)} session${sessionsOf(p) > 1 ? 's' : ''}</option>`).join('')}</select></label>
    <div class="muted" data-info></div>
    <div class="grid-2"><label class="field"><span>Starts</span><input type="date" name="start" value="${todayStr()}"></label>
      <label class="field"><span>Valid till</span><input type="date" name="expiry"></label></div>
    <div class="grid-2"><label class="field"><span>Price (₹)</span><input type="number" name="price" min="0" inputmode="decimal"></label>
      <label class="field"><span>Received now (₹)</span><input type="number" name="paidNow" min="0" inputmode="decimal" placeholder="0"></label></div>
    <div class="grid-2"><label class="field"><span>Mode</span><select name="mode">${options(PAY_MODES, s.upiId ? 'upi' : 'cash')}</select></label>
      <label class="field"><span>Ref / UTR</span><input name="ref"></label></div>
    <div class="btn-row"><button type="button" class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-primary">Sell & create invoice</button></div>
  </form>` });
  const f = sh.el.querySelector('form');
  customerPicker(sh.el.querySelector('[data-cust]'), st);
  const sync = (resetPrice = true) => {
    pkg = get('packages', f.packageId.value);
    f.expiry.value = addDays(f.start.value || todayStr(), validityDays(pkg));
    if (resetPrice) f.price.value = num(pkg.price);
    sh.el.querySelector('[data-info]').textContent = [PACKAGE_TYPES[pkg.type], `${sessionsOf(pkg)} session${sessionsOf(pkg) > 1 ? 's' : ''}`, pkg.photos ? `${pkg.photos} edited photos each` : '', `valid ${validityDays(pkg)} days`, pkg.description].filter(Boolean).join(' · ');
  };
  sync();
  f.packageId.onchange = () => sync(true);
  f.start.onchange = () => sync(false);
  sh.el.querySelector('[data-close]').onclick = sh.close;
  f.onsubmit = (e) => {
    e.preventDefault();
    try {
      const v = formData(f);
      const cid = resolveCustomer(st);
      if (v.expiry && v.expiry < v.start) throw new Error('“Valid till” must be after the start date');
      const { plan, invoice } = sellPlan({ customerId: cid, packageId: v.packageId, start: v.start, expiry: v.expiry, price: v.price, paidNow: v.paidNow, mode: v.mode, ref: v.ref });
      sh.close();
      toast(`${plan.name} sold · ${invoice.no}`);
      go(`customer/${cid}?tab=packages`);
    } catch (err) { toast(err.message, 'err'); }
  };
}

export function planCard(plan, { showCustomer = false } = {}) {
  const s = planState(plan);
  const c = get('customers', plan.customerId);
  const inv = plan.docId && get('docs', plan.docId);
  const due = inv && inv.status !== 'cancelled' ? Math.max(0, docAmounts(inv).balance) : 0;
  const pct = Math.min(100, Math.round((s.used / plan.sessions) * 100));
  const next = s.uses.find((b) => b.date >= todayStr() && !['delivered', 'noshow'].includes(b.status));
  const canBook = s.status === 'active' && can('bookings.create');
  return `<div class="card" data-plan="${plan.id}">
    <div class="row" style="align-items:flex-start"><span style="font-size:24px">🎟️</span>
      <div class="item-main"><b style="white-space:normal">${esc(plan.name)}</b>
        <div class="item-sub" style="white-space:normal">${showCustomer && c ? `<a href="#/customer/${c.id}?tab=packages">${esc(c.name)}</a> · ` : ''}${fmtMoney(plan.price)} · valid ${esc(fmtDateShort(plan.start))} – ${esc(fmtDate(plan.expiry, { day: 'numeric', month: 'short', year: 'numeric' }))}</div></div>
      <span class="badge ${s.cls}">${esc(s.label)}</span></div>
    <div class="row" style="margin-top:12px"><div class="spacer"><div class="meter" role="progressbar" aria-valuenow="${s.used}" aria-valuemax="${plan.sessions}" aria-label="Sessions used"><i style="width:${pct}%"></i></div></div>
      <b class="nowrap">${s.left} of ${plan.sessions} left</b></div>
    ${s.over ? '<div class="alert" style="margin-top:8px">More sessions booked than the package includes – check the bookings below.</div>' : ''}
    ${next ? `<p class="muted" style="margin:8px 0 0">Next: <a href="#/booking/${next.id}">${esc(fmtDate(next.date))}</a></p>` : ''}
    ${s.uses.length ? `<details style="margin-top:8px"><summary class="muted">Sessions used (${s.uses.length})</summary><div class="list">${s.uses.map((b, i) => `<a class="item" href="#/booking/${b.id}"><b style="width:28px">${i + 1}</b><div class="item-main"><b>${esc(fmtDate(b.date))}</b><div class="item-sub">${esc(b.no)}</div></div>${statusBadge(b.status)}</a>`).join('')}</div></details>` : ''}
    <div class="btn-row start">
      ${canBook ? `<a class="btn btn-primary btn-sm" href="#/bookings/new?customer=${plan.customerId}&plan=${plan.id}">📅 Book next session</a>` : ''}
      ${inv ? `<a class="btn btn-sm" href="#/doc/${inv.id}">🧾 ${esc(inv.no)}${due > 0.5 ? ` · ${fmtMoney(due)} due` : ''}</a>` : ''}
      ${due > 0.5 && can('payments.receive') ? `<button class="btn btn-sm btn-soft" data-plan-pay="${plan.id}">₹ Collect</button>` : ''}
      ${can('customers.contact') && c?.phone ? `<button class="btn btn-sm btn-ghost" data-plan-wa="${plan.id}">WhatsApp balance</button>` : ''}
      ${plan.status !== 'cancelled' && can('bookings.edit') ? `<button class="btn btn-sm btn-ghost" data-plan-extend="${plan.id}">Extend</button>` : ''}
      ${plan.status !== 'cancelled' && !s.used && can('payments.delete') ? `<button class="btn btn-sm btn-danger-ghost" data-plan-cancel="${plan.id}">Cancel</button>` : ''}
    </div>
  </div>`;
}

export function wirePlanCards(el) {
  el.querySelectorAll('[data-plan-pay]').forEach((b) => (b.onclick = () => { const p = get('plans', b.dataset.planPay); docPaymentSheet(get('docs', p.docId)); }));
  el.querySelectorAll('[data-plan-wa]').forEach((b) => (b.onclick = () => {
    const p = get('plans', b.dataset.planWa);
    const c = get('customers', p.customerId);
    const s = planState(p);
    openLink(waLink(c.phone, `Hi ${c.name}! Your *${p.name}* at ${db.settings.studioName}: ${s.left} of ${p.sessions} sessions left, valid till ${fmtDate(p.expiry)}. Reply with a date that suits you for the next shoot 📸`));
  }));
  el.querySelectorAll('[data-plan-extend]').forEach((b) => (b.onclick = () => {
    const p = get('plans', b.dataset.planExtend);
    const sh = openSheet({ title: `Extend ${p.name}`, body: `<form class="form"><label class="field"><span>New “valid till” date</span><input type="date" name="expiry" value="${esc(addDays(p.expiry || todayStr(), 30))}" min="${esc(p.start)}"></label><div class="btn-row"><button class="btn btn-primary">Save</button></div></form>` });
    sh.el.querySelector('form').onsubmit = (e) => { e.preventDefault(); try { extendPlan(p, formData(e.target).expiry); sh.close(); toast('Validity extended'); refresh(); } catch (err) { toast(err.message, 'err'); } };
  }));
  el.querySelectorAll('[data-plan-cancel]').forEach((b) => (b.onclick = async () => {
    const p = get('plans', b.dataset.planCancel);
    if (!(await confirmDialog(`Cancel ${p.name}? The package invoice is cancelled too.`, { ok: 'Cancel package', danger: true }))) return;
    try { cancelPlan(p); toast('Package cancelled'); refresh(); } catch (err) { toast(err.message, 'err'); }
  }));
}

export function soldPlansHtml() {
  const plans = [...db.plans].sort((a, b) => {
    const order = { active: 0, expired: 1, used: 2, cancelled: 3 };
    return order[planState(a).status] - order[planState(b).status] || (a.expiry || '').localeCompare(b.expiry || '');
  });
  const active = plans.filter((p) => planState(p).status === 'active');
  const credits = active.reduce((n, p) => n + planState(p).left, 0);
  const soon = active.filter((p) => p.expiry && p.expiry <= addDays(todayStr(), 30)).length;
  return `<div class="kpis">
      <div class="kpi"><small>Active packages</small><b>${active.length}</b></div>
      <div class="kpi"><small>Sessions owed</small><b>${credits}</b><span class="kpi-sub">to be booked</span></div>
      <div class="kpi"><small>Expiring in 30 days</small><b class="${soon ? 'warn-t' : ''}">${soon}</b></div>
      <div class="kpi"><small>Sold (all time)</small><b>${fmtMoney(plans.filter((p) => p.status !== 'cancelled').reduce((s, p) => s + num(p.price), 0))}</b></div>
    </div>
    <div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(300px,1fr))">${plans.length ? plans.map((p) => planCard(p, { showCustomer: true })).join('')
      : emptyState('🎟️', 'No prepaid packages sold yet', 'Tap “Sell” on a package to sell it to a customer.')}</div>`;
}
