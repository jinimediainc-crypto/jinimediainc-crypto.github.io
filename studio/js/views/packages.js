import { db, get, upsert, remove, saveSettings } from '../store.js';
import { esc, fmtMoney, fmtDateShort, openSheet, formData, toast, confirmDialog, options, todayStr, addDays, fmtDuration, num, emptyState } from '../util.js';
import { PACKAGE_TYPES } from '../bookings.js';
import { go, refresh } from '../nav.js';
import { can, audit } from '../auth.js';
import { sellPlanSheet, soldPlansHtml, wirePlanCards, sellable } from './plans.js';
import { planState, validityDays, DEFAULT_VALIDITY } from '../plans.js';

export function packagesView(ctx) {
  if (!db.settings.packagesReviewed) saveSettings({ packagesReviewed: true });
  const f = ctx.query.t || 'all';
  const M = can('packages.manage');
  const actions = ctx.title('Packages & pricing', { actions: M ? `<button class="btn btn-primary btn-sm" data-add>＋ Add</button>` : '' });
  actions.querySelector('[data-add]') && (actions.querySelector('[data-add]').onclick = () => packageSheet(null, f !== 'all' ? f : 'session'));
  const today = todayStr();
  const list = db.packages.filter((p) => (f === 'all' || p.type === f) && (M || p.active))
    .sort((a, b) => (b.active - a.active) || Object.keys(PACKAGE_TYPES).indexOf(a.type) - Object.keys(PACKAGE_TYPES).indexOf(b.type) || a.name.localeCompare(b.name));
  const used = {};
  db.bookings.forEach((b) => (used[b.packageId] = (used[b.packageId] || 0) + 1));
  const sold = {};
  db.plans.filter((x) => x.status !== 'cancelled').forEach((x) => (sold[x.packageId] = (sold[x.packageId] || 0) + 1));
  const canSell = can('bookings.create') && can('payments.receive');
  const tabs = `<div class="seg">${[['all', 'All'], ...Object.entries(PACKAGE_TYPES), ['sold', `🎟️ Sold${db.plans.length ? ` (${db.plans.filter((x) => planState(x).status === 'active').length})` : ''}`]].map(([k, l]) => `<button data-t="${k}" class="${k === f ? 'on' : ''}">${l}</button>`).join('')}</div>`;
  if (f === 'sold') {
    ctx.el.innerHTML = `<div class="stack">${tabs}
      <div class="banner"><span class="ico">🎟️</span><div class="spacer"><b>Prepaid packages</b><div class="muted">Sold once, redeemed session by session. Book a session from the card, or pick the customer in a new booking – the credit is offered automatically.</div></div>${canSell ? '<button class="btn btn-primary btn-sm" data-sell>Sell</button>' : ''}</div>
      ${soldPlansHtml()}</div>`;
    ctx.el.querySelectorAll('[data-t]').forEach((b) => (b.onclick = () => go(`packages?t=${b.dataset.t}`, { replace: true })));
    const sb = ctx.el.querySelector('[data-sell]');
    if (sb) sb.onclick = () => sellPlanSheet();
    wirePlanCards(ctx.el);
    return;
  }

  ctx.el.innerHTML = `<div class="stack">
    <div class="banner"><span class="ico">💡</span><div class="spacer"><b>Base rate: ${fmtMoney(db.settings.perPhotoPrice)} per photo</b><div class="muted">Used for “Per photo” bookings and extra photos beyond a package.${M ? ' Change in Settings → Pricing.' : ''}</div></div></div>
    ${tabs}
    <div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(280px,1fr))">
      ${list.length ? list.map((p) => {
        const expired = p.type === 'festival' && p.validTo && p.validTo < today;
        const live = p.type === 'festival' && (!p.validFrom || p.validFrom <= today) && !expired;
        return `<div class="card" style="${p.active ? '' : 'opacity:.6'}">
          <div class="row" style="align-items:flex-start"><div class="item-main"><b style="font-size:16px">${esc(p.name)}</b>
            <div class="row-wrap" style="margin-top:4px"><span class="badge badge-primary">${esc(PACKAGE_TYPES[p.type])}</span>
            ${!p.active ? '<span class="badge">Hidden</span>' : expired ? '<span class="badge st-cancelled">Expired</span>' : live ? '<span class="badge st-delivered">Live now</span>' : p.type === 'festival' ? '<span class="badge st-confirmed">Upcoming</span>' : ''}</div></div>
            <div class="right"><b style="font-size:18px">${p.type === 'per_photo' ? fmtMoney(p.extraPhotoPrice || db.settings.perPhotoPrice) : fmtMoney(p.price)}</b><div class="muted">${p.type === 'per_photo' ? 'per photo' : p.type === 'monthly' ? `${p.sessions} sessions` : 'per session'}</div></div></div>
          <p class="muted" style="margin:8px 0">${[p.photos ? `${p.photos} edited photos${p.type === 'monthly' ? ' / session' : ''}` : '', fmtDuration(num(p.durationMin) || 60), p.type !== 'per_photo' ? `extra ${fmtMoney(p.extraPhotoPrice === '' || p.extraPhotoPrice == null ? db.settings.perPhotoPrice : p.extraPhotoPrice)}/photo` : '', p.type === 'festival' && (p.validFrom || p.validTo) ? `${p.validFrom ? fmtDateShort(p.validFrom) : '…'} – ${p.validTo ? fmtDateShort(p.validTo) : '…'}` : ''].filter(Boolean).map(esc).join(' · ')}</p>
          ${p.description ? `<p style="font-size:14px">${esc(p.description)}</p>` : ''}
          ${canSell && sellable(p) ? `<div class="row" style="margin-bottom:8px"><button class="btn btn-sm btn-primary" data-sell="${p.id}">🎟️ Sell prepaid</button><span class="muted">${sold[p.id] ? `${sold[p.id]} sold · ` : ''}valid ${validityDays(p)} days</span></div>` : ''}
          ${M ? `<div class="row"><span class="muted spacer">${used[p.id] || 0} booking${used[p.id] === 1 ? '' : 's'}</span>
            <button class="btn btn-sm btn-ghost" data-toggle="${p.id}">${p.active ? 'Hide' : 'Show'}</button>
            <button class="btn btn-sm btn-ghost" data-dup="${p.id}">Copy</button>
            <button class="btn btn-sm btn-soft" data-edit="${p.id}">Edit</button></div>` : ''}
        </div>`;
      }).join('') : emptyState('🎁', 'No packages', 'Add a package to start taking bookings.')}
    </div>
  </div>`;
  ctx.el.querySelectorAll('[data-t]').forEach((b) => (b.onclick = () => go(`packages?t=${b.dataset.t}`, { replace: true })));
  ctx.el.querySelectorAll('[data-edit]').forEach((b) => (b.onclick = () => packageSheet(get('packages', b.dataset.edit))));
  ctx.el.querySelectorAll('[data-sell]').forEach((b) => (b.onclick = () => sellPlanSheet({ packageId: b.dataset.sell })));
  ctx.el.querySelectorAll('[data-dup]').forEach((b) => (b.onclick = () => {
    const p = get('packages', b.dataset.dup);
    const { id, createdAt, updatedAt, ...rest } = p;
    packageSheet({ ...rest, name: `${p.name} (copy)` });
  }));
  ctx.el.querySelectorAll('[data-toggle]').forEach((b) => (b.onclick = () => {
    const p = get('packages', b.dataset.toggle);
    upsert('packages', { ...p, active: !p.active }); refresh();
  }));
}

export function packageSheet(p = null, type = 'session') {
  const x = p || { name: '', type, price: '', photos: '', sessions: 1, durationMin: db.settings.defaultDuration || 60, extraPhotoPrice: '', validFrom: todayStr(), validTo: addDays(todayStr(), 30), description: '', active: true };
  const isEdit = !!(p && p.id);
  const sh = openSheet({ title: isEdit ? 'Edit package' : 'New package', body: `<form class="form">
    <label class="field"><span>Package name *</span><input name="name" value="${esc(x.name)}" required placeholder="e.g. Newborn Deluxe"></label>
    <label class="field"><span>Type</span><select name="type">${options(Object.entries(PACKAGE_TYPES), x.type)}</select></label>
    <div class="grid-2">
      <label class="field" data-show="price"><span>Package price (₹)</span><input name="price" type="number" min="0" inputmode="decimal" value="${esc(x.price)}"></label>
      <label class="field"><span data-pplabel>Extra photo price (₹)</span><input name="extraPhotoPrice" type="number" min="0" inputmode="decimal" value="${esc(x.extraPhotoPrice)}" placeholder="${esc(db.settings.perPhotoPrice)} (default)"></label>
    </div>
    <div class="grid-2">
      <label class="field" data-show="photos"><span data-phlabel>Edited photos included</span><input name="photos" type="number" min="0" inputmode="numeric" value="${esc(x.photos)}"></label>
      <label class="field"><span>Session length (min)</span><input name="durationMin" type="number" min="15" step="15" inputmode="numeric" value="${esc(x.durationMin)}"></label>
    </div>
    <label class="field" data-show="sessions"><span>Number of monthly sessions</span><input name="sessions" type="number" min="1" max="36" inputmode="numeric" value="${esc(x.sessions || 12)}"><span class="hint">e.g. 12 for “Baby’s first year” – sessions are auto-scheduled monthly. The price covers all sessions.</span></label>
    <label class="field" data-show="validity"><span>Prepaid validity (days)</span><input name="validityDays" type="number" min="1" max="1825" inputmode="numeric" value="${esc(x.validityDays || '')}" placeholder="${esc(DEFAULT_VALIDITY[x.type] || 180)} (default)"><span class="hint">When sold as a prepaid package, sessions must be booked within this many days of purchase.</span></label>
    <div class="grid-2" data-show="dates">
      <label class="field"><span>Valid from</span><input name="validFrom" type="date" value="${esc(x.validFrom || '')}"></label>
      <label class="field"><span>Valid till</span><input name="validTo" type="date" value="${esc(x.validTo || '')}"></label>
    </div>
    <label class="field"><span>Description (shown to customers)</span><textarea name="description" rows="2" placeholder="Theme, props, outfits, what’s included…">${esc(x.description)}</textarea></label>
    <label class="check"><input type="checkbox" name="active" ${x.active ? 'checked' : ''}> Available for booking</label>
    <div class="btn-row">${isEdit ? '<button type="button" class="btn btn-danger-ghost" data-del>Delete</button><span class="spacer"></span>' : ''}<button class="btn btn-primary">Save package</button></div>
  </form>` });
  const f = sh.el.querySelector('form');
  const sync = () => {
    const t = f.type.value;
    sh.el.querySelector('[data-show=price]').classList.toggle('hidden', t === 'per_photo');
    sh.el.querySelector('[data-show=photos]').classList.toggle('hidden', t === 'per_photo');
    sh.el.querySelector('[data-show=sessions]').classList.toggle('hidden', t !== 'monthly');
    sh.el.querySelector('[data-show=dates]').classList.toggle('hidden', t !== 'festival');
    sh.el.querySelector('[data-show=validity]').classList.toggle('hidden', t === 'per_photo');
    f.validityDays.placeholder = `${DEFAULT_VALIDITY[t] || 180} (default)`;
    sh.el.querySelector('[data-pplabel]').textContent = t === 'per_photo' ? 'Price per edited photo (₹)' : 'Extra photo price (₹)';
    sh.el.querySelector('[data-phlabel]').textContent = t === 'monthly' ? 'Edited photos per session' : 'Edited photos included';
  };
  f.type.onchange = sync; sync();
  f.onsubmit = (e) => {
    e.preventDefault();
    const d = formData(f);
    if (!d.name) return toast('Enter a package name', 'err');
    if (d.type === 'per_photo') { d.price = 0; d.photos = 0; }
    if (d.type !== 'monthly') d.sessions = 1;
    if (d.type !== 'festival') { d.validFrom = ''; d.validTo = ''; }
    if (d.type === 'festival' && d.validFrom && d.validTo && d.validTo < d.validFrom) return toast('“Valid till” must be after “Valid from”', 'err');
    const saved = upsert('packages', { ...x, ...d, price: num(d.price), photos: num(d.photos), sessions: Math.max(1, num(d.sessions)), durationMin: num(d.durationMin) || 60, validityDays: num(d.validityDays) || '' });
    audit(p?.id ? 'package.edit' : 'package.create', `${saved.name} · ₹${saved.price}`, saved.id);
    sh.close(); toast('Package saved'); refresh();
  };
  const del = sh.el.querySelector('[data-del]');
  if (del) del.onclick = async () => {
    const plans = db.plans.filter((x) => x.packageId === p.id && x.status !== 'cancelled').length;
    if (plans) return toast(`${plans} customer${plans > 1 ? 's have' : ' has'} bought this as a prepaid package – use “Hide” instead of deleting`, 'err', 5000);
    const n = db.bookings.filter((b) => b.packageId === p.id).length;
    if (await confirmDialog(n ? `${n} bookings used this package. They keep their price, but you may prefer “Hide”. Delete anyway?` : `Delete “${p.name}”?`, { ok: 'Delete', danger: true })) {
      remove('packages', p.id); audit('package.delete', p.name, p.id); sh.close(); toast('Deleted'); refresh();
    }
  };
}
