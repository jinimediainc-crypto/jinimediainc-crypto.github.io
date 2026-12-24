import { db, get, uid } from '../store.js';
import { esc, fmtMoney, fmtTime, fmtDate, todayStr, addMonths, toMin, fromMin, num, toast, confirmDialog, options, b64urlDecode, fmtDuration, ageText, openSheet } from '../util.js';
import { PACKAGE_TYPES, packageAvailableOn, pricingFromPackage, computeAmounts, saveBooking, addPayment, findOrCreateCustomer } from '../bookings.js';
import { slotsFor, findConflicts, staffOnLeave } from '../schedule.js';
import { PAY_MODES } from '../accounts.js';
import { initials } from './common.js';
import { emit } from '../events.js';
import { can } from '../auth.js';
import { go } from '../nav.js';
import { usablePlans, redeemPricing, planState } from '../plans.js';
import { saveDoc } from '../documents.js';

const DURATIONS = [30, 45, 60, 75, 90, 120, 150, 180, 240];

export function bookingForm(ctx) {
  const s = db.settings;
  const editing = ctx.params.id ? get('bookings', ctx.params.id) : null;
  if (ctx.params.id && !editing) { ctx.title('Booking', { back: true }); ctx.el.innerHTML = '<p>Not found</p>'; return; }
  ctx.title(editing ? `Edit ${editing.no}` : 'New booking', { back: true });

  let req = null;
  if (ctx.query.req) { try { req = b64urlDecode(ctx.query.req); } catch { toast('Could not read booking request link', 'err'); } }

  const firstPkg = db.packages.find((p) => packageAvailableOn(p, ctx.query.date || todayStr())) || db.packages[0];
  const st = editing ? {
    customerId: editing.customerId,
    packageId: editing.packageId,
    date: editing.date,
    start: editing.start,
    duration: toMin(editing.end) - toMin(editing.start),
    photos: editing.photos,
    addons: editing.addons || '',
    addonsNote: editing.addonsNote || '',
    discount: editing.discount || '',
    status: editing.status,
    notes: editing.notes || '',
    staffIds: editing.staffIds || [],
    planId: editing.planId || null,
  } : {
    customerId: ctx.query.customer || null,
    packageId: (req?.k && get('packages', req.k)?.id) || firstPkg?.id || '',
    date: req?.dt || ctx.query.date || todayStr(),
    start: req?.t || ctx.query.time || '',
    duration: 0,
    photos: '',
    addons: '', addonsNote: '', discount: '',
    status: 'confirmed',
    notes: req?.no || '',
    staffIds: db.staff.filter((x) => x.active !== false && x.defaultOnShoots).map((x) => x.id),
    series: true,
    advance: '', advanceMode: s.upiId ? 'upi' : 'cash',
    planId: ctx.query.plan || null,
  };
  // "Book it" from an estimate: carry over customer, package, add-ons and discount
  const est = !editing && ctx.query.estimate ? get('docs', ctx.query.estimate) : null;
  let estExtraPhotos = 0;
  if (est) {
    if (est.customerId) st.customerId = est.customerId;
    const pi = est.items.find((i) => i.packageId && get('packages', i.packageId));
    if (pi) st.packageId = pi.packageId;
    const prods = est.items.filter((i) => !i.packageId && i.kind !== 'photo');
    st.addons = prods.reduce((sum, i) => sum + num(i.qty || 1) * num(i.rate), 0) || '';
    st.addonsNote = prods.map((i) => i.desc).join(', ');
    st.discount = num(est.discount) || '';
    estExtraPhotos = est.items.filter((i) => !i.packageId && i.kind === 'photo').reduce((n, i) => n + num(i.qty || 1), 0);
    st.notes = [est.notes, `From estimate ${est.no}`].filter(Boolean).join(' · ');
  }
  const newCust = { name: req?.n || '', phone: req?.p || '', babyName: req?.b || '', babyDob: req?.d || '' };
  if (!editing && req?.p) {
    const digits = String(req.p).replace(/\D/g, '').slice(-10);
    const ex = db.customers.find((c) => String(c.phone || '').replace(/\D/g, '').slice(-10) === digits);
    if (ex) st.customerId = ex.id;
  }
  const pkg = () => get('packages', st.packageId);
  const initPkg = pkg();
  if (!editing && initPkg) {
    st.duration = num(initPkg.durationMin) || num(s.defaultDuration) || 60;
    st.photos = initPkg.photos || (initPkg.type === 'per_photo' ? 10 : 0);
  }
  if (!st.duration) st.duration = num(s.defaultDuration) || 60;
  if (estExtraPhotos) st.photos = num(st.photos) + estExtraPhotos;

  ctx.el.innerHTML = `<form class="form" novalidate data-form>
    ${est ? `<div class="alert alert-info">📝 Booking from estimate <b>${esc(est.no)}</b> – customer, package, add-ons and discount are filled in. The estimate is marked “Converted” when you save.</div>` : ''}
    ${req ? `<div class="alert alert-info">📥 Booking request from <b>${esc(req.n || 'customer')}</b> imported from WhatsApp. Check the details, choose a free slot and save.</div>` : ''}
    <div class="cols-2">
      <div class="stack">
        <div class="card"><div class="card-head"><h3>👤 Customer</h3>${editing ? '' : '<button type="button" class="btn btn-ghost btn-sm" data-paste>📋 Paste request</button>'}</div><div data-cust></div></div>

        <div class="card"><div class="card-head"><h3>🎁 Package</h3>${can('packages.manage') ? '<a class="btn btn-ghost btn-sm" href="#/packages">Manage</a>' : ''}</div>
          <div class="form">
            <div data-credit></div>
            <label class="field"><span>Package</span><select name="packageId" data-pkg></select></label>
            <div class="muted" data-pkginfo></div>
            <div class="grid-2">
              <label class="field"><span data-photolabel>Edited photos</span><input type="number" name="photos" min="0" inputmode="numeric" value="${esc(st.photos)}"></label>
              <label class="field"><span>Discount (₹)</span><input type="number" name="discount" min="0" inputmode="decimal" value="${esc(st.discount)}" placeholder="0"></label>
            </div>
            <div class="grid-2">
              <label class="field"><span>Add-ons (₹)</span><input type="number" name="addons" min="0" inputmode="decimal" value="${esc(st.addons)}" placeholder="Album, frames…"></label>
              <label class="field"><span>Add-on details</span><input name="addonsNote" value="${esc(st.addonsNote)}" placeholder="e.g. 12x18 album"></label>
            </div>
            <div data-series></div>
          </div>
        </div>
      </div>

      <div class="stack">
        <div class="card"><div class="card-head"><h3>📅 Date & time</h3></div>
          <div class="form">
            <div class="grid-2">
              <label class="field"><span>Date</span><input type="date" name="date" value="${esc(st.date)}" required></label>
              <label class="field"><span>Duration</span><select name="duration">${options([...new Set([...DURATIONS, st.duration])].sort((a, b) => a - b).map((d) => [d, fmtDuration(d)]), st.duration)}</select></label>
            </div>
            <div class="field"><span>Pick a free slot</span><div class="slots" data-slots></div></div>
            <div class="grid-2">
              <label class="field"><span>Start time</span><input type="time" name="start" value="${esc(st.start)}" required></label>
              <label class="field"><span>Ends at</span><input type="text" data-end readonly tabindex="-1"></label>
            </div>
            <div data-conflicts></div>
          </div>
        </div>

        <div class="card ${can('amounts.view') ? '' : 'hidden'}"><div class="card-head"><h3>💰 Amount</h3></div>
          <div class="summary-box" data-summary></div>
          ${editing || !can('payments.receive') ? '' : `<div class="form" style="margin-top:12px">
            <div class="grid-2">
              <label class="field"><span>Advance received now</span><input type="number" name="advance" min="0" inputmode="decimal" placeholder="0" value="${esc(st.advance)}"></label>
              <label class="field"><span>Mode</span><select name="advanceMode">${options(PAY_MODES, st.advanceMode)}</select></label>
            </div></div>`}
        </div>

        <div class="card"><div class="card-head"><h3>📝 Details</h3></div>
          <div class="form">
            <label class="field"><span>Status</span><select name="status">${options(editing ? [['tentative', 'Tentative (on hold)'], ['confirmed', 'Confirmed'], ['shot', 'Shoot done'], ['editing', 'Editing'], ['delivered', 'Delivered'], ['cancelled', 'Cancelled'], ['noshow', 'No-show']] : [['confirmed', 'Confirmed'], ['tentative', 'Tentative (on hold, awaiting advance)']], st.status)}</select></label>
            ${db.staff.filter((x) => x.active !== false).length ? `<div class="field"><span>Team on this shoot</span><div data-staff class="stack" style="gap:4px"></div></div>` : ''}
            <label class="field"><span>Notes (theme, outfits, props, allergies…)</span><textarea name="notes" rows="3">${esc(st.notes)}</textarea></label>
          </div>
        </div>
      </div>
    </div>
    <div class="btn-row" style="position:sticky;bottom:calc(var(--tabbar-h) + var(--safe-b) + 8px);background:var(--bg);padding:8px 0;margin-top:0;z-index:5">
      <button type="button" class="btn btn-ghost" data-cancel>Cancel</button>
      <button class="btn btn-primary" style="min-width:160px">${editing ? 'Save changes' : 'Save booking'}</button>
    </div>
  </form>`;

  const f = ctx.el.querySelector('[data-form]');
  const $ = (sel) => ctx.el.querySelector(sel);

  // ---------- customer ----------
  // ---------- prepaid credit (redeem) ----------
  function renderCredit() {
    const box = $('[data-credit]');
    if (!box) return;
    const plans = st.customerId ? usablePlans(st.customerId, st.date, editing?.planId) : [];
    if (st.planId && !plans.some((x) => x.id === st.planId)) st.planId = null;
    f.packageId.disabled = !!st.planId;
    if (!plans.length) { box.innerHTML = ''; return; }
    box.innerHTML = `<div class="callout" style="margin-bottom:4px"><b>🎟️ This customer has prepaid credit</b>
      <label class="check"><input type="radio" name="planPick" value="" ${st.planId ? '' : 'checked'}> Don’t use – charge this booking normally</label>
      ${plans.map((x) => { const ps = planState(x, st.date); const mine = editing && editing.planId === x.id; return `<label class="check"><input type="radio" name="planPick" value="${x.id}" ${st.planId === x.id ? 'checked' : ''}> <span>Use <b>${esc(x.name)}</b> – ${mine ? 'this booking uses it · ' : ''}${ps.left} of ${x.sessions} left · valid till ${esc(fmtDate(x.expiry))}</span></label>`; }).join('')}
    </div>`;
    box.querySelectorAll('[name=planPick]').forEach((r) => (r.onchange = () => { st.planId = r.value || null; applyPlan(); }));
  }
  function applyPlan() {
    const plan = st.planId && get('plans', st.planId);
    if (plan && get('packages', plan.packageId)) {
      st.packageId = plan.packageId;
      st.duration = num(plan.durationMin) || st.duration;
      if (![...f.duration.options].some((o) => Number(o.value) === st.duration)) f.duration.insertAdjacentHTML('beforeend', `<option value="${st.duration}">${fmtDuration(st.duration)}</option>`);
      f.duration.value = st.duration;
      st.photos = num(plan.photosPerSession); f.photos.value = st.photos;
    }
    f.packageId.disabled = !!plan;
    renderPackages(); renderSlots(); renderSummary();
  }

  function renderCustomer() {
    renderCredit();
    const box = $('[data-cust]');
    const c = st.customerId && get('customers', st.customerId);
    if (c) {
      box.innerHTML = `<div class="chip-sel"><div class="avatar">${initials(c.name)}</div><div class="item-main"><b>${esc(c.name)}</b><div class="item-sub">${esc(c.phone || '')}${c.babyName ? ` · 👶 ${esc(c.babyName)}` : ''}${c.babyDob ? ` (${esc(ageText(c.babyDob, st.date))})` : ''}</div></div>${editing ? '' : '<button type="button" class="btn btn-sm btn-ghost" data-change>Change</button>'}</div>`;
      const ch = box.querySelector('[data-change]');
      if (ch) ch.onclick = () => { st.customerId = null; renderCustomer(); };
      return;
    }
    box.innerHTML = `<div class="form">
      ${db.customers.length ? `<div class="search"><input type="search" placeholder="Search existing customer…" data-csearch autocomplete="off"></div><div class="cust-results hidden" data-cres></div><div class="muted" style="text-align:center">— or add new —</div>` : ''}
      <div class="grid-2">
        <label class="field"><span>Parent name *</span><input name="c_name" value="${esc(newCust.name)}" autocomplete="name" required></label>
        <label class="field"><span>WhatsApp number *</span><input name="c_phone" type="tel" inputmode="tel" value="${esc(newCust.phone)}" autocomplete="tel" required></label>
      </div>
      <div class="grid-2">
        <label class="field"><span>Baby / kid name</span><input name="c_baby" value="${esc(newCust.babyName)}"></label>
        <label class="field"><span>Date of birth</span><input name="c_dob" type="date" value="${esc(newCust.babyDob)}"></label>
      </div>
      <div data-phonematch></div>
    </div>`;
    const search = box.querySelector('[data-csearch]');
    const res = box.querySelector('[data-cres]');
    if (search) search.oninput = () => {
      const q = search.value.trim().toLowerCase();
      if (!q) { res.classList.add('hidden'); return; }
      const hits = db.customers.filter((c) => [c.name, c.phone, c.babyName].join(' ').toLowerCase().includes(q)).slice(0, 6);
      res.classList.toggle('hidden', !hits.length);
      res.innerHTML = hits.map((c) => `<button type="button" data-pick="${c.id}"><b>${esc(c.name)}</b> <span class="muted">${esc(c.phone || '')}${c.babyName ? ' · 👶 ' + esc(c.babyName) : ''}</span></button>`).join('');
      res.querySelectorAll('[data-pick]').forEach((b) => (b.onclick = () => { st.customerId = b.dataset.pick; renderCustomer(); }));
    };
    ['c_name', 'c_phone', 'c_baby', 'c_dob'].forEach((n, i) => {
      const key = ['name', 'phone', 'babyName', 'babyDob'][i];
      f[n].oninput = () => {
        newCust[key] = f[n].value;
        if (n === 'c_phone') {
          const d = f[n].value.replace(/\D/g, '').slice(-10);
          const ex = d.length === 10 && db.customers.find((c) => String(c.phone || '').replace(/\D/g, '').slice(-10) === d);
          box.querySelector('[data-phonematch]').innerHTML = ex ? `<div class="alert alert-info">Existing customer: <b>${esc(ex.name)}</b> <button type="button" class="btn btn-sm btn-soft" data-use="${ex.id}">Use</button></div>` : '';
          const u = box.querySelector('[data-use]');
          if (u) u.onclick = () => { st.customerId = u.dataset.use; renderCustomer(); };
        }
      };
    });
  }

  // ---------- package ----------
  function renderPackages() {
    const list = db.packages.filter((p) => packageAvailableOn(p, st.date) || p.id === st.packageId);
    const sel = $('[data-pkg]');
    if (!list.length) { sel.innerHTML = '<option value="">No packages – add one first</option>'; return; }
    if (!list.some((p) => p.id === st.packageId)) st.packageId = list[0].id;
    const groups = Object.entries(PACKAGE_TYPES).map(([t, label]) => {
      const ps = list.filter((p) => p.type === t);
      return ps.length ? `<optgroup label="${esc(label)}">${ps.map((p) => `<option value="${p.id}" ${p.id === st.packageId ? 'selected' : ''}>${esc(p.name)} – ${p.type === 'per_photo' ? fmtMoney(p.extraPhotoPrice || s.perPhotoPrice) + '/photo' : fmtMoney(p.price)}${packageAvailableOn(p, st.date) ? '' : ' (not valid on this date)'}</option>`).join('')}</optgroup>` : '';
    }).join('');
    sel.innerHTML = groups;
    renderPkgInfo();
  }

  function renderPkgInfo() {
    const p = pkg();
    if (!p) return;
    const per = p.extraPhotoPrice === '' || p.extraPhotoPrice == null ? s.perPhotoPrice : p.extraPhotoPrice;
    $('[data-pkginfo]').textContent = [
      PACKAGE_TYPES[p.type],
      p.type === 'per_photo' ? `${fmtMoney(per)} per edited photo` : `${fmtMoney(p.price)}${p.photos ? ` incl. ${p.photos} photos` : ''}`,
      p.type !== 'per_photo' && per ? `extra ${fmtMoney(per)}/photo` : '',
      p.sessions > 1 ? `${p.sessions} sessions` : '',
      fmtDuration(num(p.durationMin) || 60),
      p.description,
    ].filter(Boolean).join(' · ');
    $('[data-photolabel]').textContent = p.type === 'per_photo' ? 'Edited photos (estimate, final after shoot)' : 'Edited photos';
    const box = $('[data-series]');
    if (!editing && !st.planId && p.type === 'monthly' && num(p.sessions) > 1) {
      box.innerHTML = `<label class="check"><input type="checkbox" name="series" ${st.series ? 'checked' : ''}> Auto-schedule all ${p.sessions} monthly sessions (same date & time each month)</label>`;
      f.series.onchange = () => { st.series = f.series.checked; renderSummary(); };
    } else box.innerHTML = '';
  }

  // ---------- slots & conflicts ----------
  function renderSlots() {
    const slots = slotsFor(st.date, st.duration, editing?.id);
    const box = $('[data-slots]');
    if (!slots.length) { box.innerHTML = `<div class="alert">Studio closed on ${esc(fmtDate(st.date))}. You can still type a time below.</div>`; }
    else {
      box.innerHTML = slots.map((x) => `<button type="button" class="slot ${x.free ? '' : 'busy'} ${x.start === st.start ? 'sel' : ''}" data-t="${x.start}" ${x.free ? '' : `title="${esc(x.reason)}"`}>${esc(fmtTime(x.start))}</button>`).join('');
      box.querySelectorAll('.slot').forEach((b) => (b.onclick = () => {
        if (b.classList.contains('busy')) { toast(b.title || 'Busy', 'err'); return; }
        st.start = b.dataset.t; f.start.value = st.start; renderSlots(); renderConflicts();
      }));
    }
    renderConflicts();
  }

  function endTime() { return st.start ? fromMin(Math.min(1439, toMin(st.start) + st.duration)) : ''; }

  function renderConflicts() {
    $('[data-end]').value = st.start ? fmtTime(endTime()) : '';
    const box = $('[data-conflicts]');
    const probs = st.start ? findConflicts(st.date, st.start, endTime(), editing?.id) : [];
    const staffWarn = st.staffIds.map((id) => get('staff', id)).filter((x) => x && staffOnLeave(x.id, st.date)).map((x) => `${x.name} is on leave this day`);
    const all = [...probs, ...staffWarn];
    box.innerHTML = all.length ? `<div class="alert">⚠️ <b>Check this:</b><ul>${all.map((p) => `<li>${esc(p)}</li>`).join('')}</ul></div>`
      : st.start ? `<div class="alert alert-ok">✓ ${esc(fmtTime(st.start))}–${esc(fmtTime(endTime()))} is free</div>` : '';
  }

  function renderStaff() {
    const box = $('[data-staff]');
    if (!box) return;
    box.innerHTML = db.staff.filter((x) => x.active !== false).map((x) => {
      const leave = staffOnLeave(x.id, st.date);
      return `<label class="check"><input type="checkbox" name="staffIds" data-multi="1" value="${x.id}" ${st.staffIds.includes(x.id) ? 'checked' : ''}> ${esc(x.name)} <span class="muted">${esc(x.role || '')}${leave ? ' · ⚠️ on leave' : ''}</span></label>`;
    }).join('');
    box.querySelectorAll('input').forEach((i) => (i.onchange = () => {
      st.staffIds = [...box.querySelectorAll('input:checked')].map((x) => x.value);
      renderConflicts();
    }));
  }

  // ---------- money ----------
  function draft() {
    const p = pkg();
    const plan = st.planId && get('plans', st.planId);
    const keepSnapshot = editing && editing.packageId === st.packageId && (editing.planId || null) === (st.planId || null);
    const pricing = keepSnapshot ? {
      packageId: editing.packageId, pkgName: editing.pkgName, pkgType: editing.pkgType, basePrice: editing.basePrice,
      photosIncluded: editing.photosIncluded, extraPhotoPrice: editing.extraPhotoPrice, planId: editing.planId || null,
    } : plan ? redeemPricing(plan) : p ? { ...pricingFromPackage(p, { seriesChild: editing && editing.seriesIndex > 1 }), planId: null } : {};
    return { ...(editing || {}), ...pricing, photos: num(st.photos), addons: num(st.addons), addonsNote: st.addonsNote, discount: num(st.discount), gstRate: editing?.gstRate ?? num(s.gstRate) };
  }

  function renderSummary() {
    const d = draft();
    const a = computeAmounts({ ...d, payments: editing?.payments || [] });
    const p = pkg();
    const seriesN = !editing && !st.planId && p?.type === 'monthly' && st.series ? num(p.sessions) : 0;
    $('[data-summary]').innerHTML = `
      ${d.planId ? `<span>🎟️ ${esc(d.pkgName)} (prepaid credit)</span><span class="num">${fmtMoney(0)}</span>` : ''}
      ${d.basePrice ? `<span>${esc(d.pkgName)}</span><span class="num">${fmtMoney(d.basePrice)}</span>` : ''}
      ${a.extraPhotos ? `<span>${d.basePrice ? 'Extra photos' : 'Photos'} ${a.extraPhotos} × ${fmtMoney(d.extraPhotoPrice)}</span><span class="num">${fmtMoney(a.extraPhotos * d.extraPhotoPrice)}</span>` : ''}
      ${a.addons ? `<span>Add-ons</span><span class="num">${fmtMoney(a.addons)}</span>` : ''}
      ${a.discount ? `<span>Discount</span><span class="num">− ${fmtMoney(a.discount)}</span>` : ''}
      ${a.gst ? `<span>GST ${a.gstRate}%</span><span class="num">${fmtMoney(a.gst)}</span>` : ''}
      <span class="total">Total${seriesN ? ` (covers all ${seriesN} sessions)` : ''}</span><span class="total num">${fmtMoney(a.total)}</span>
      ${editing ? `<span>Paid</span><span class="num">${fmtMoney(a.paid)}</span><span>Balance</span><span class="num strong">${fmtMoney(a.balance)}</span>`
        : `<span>Advance required</span><span class="num strong">${fmtMoney(a.advanceRequired)}</span>`}`;
    if (!editing && f.advance && !f.advance.dataset.touched) f.advance.placeholder = a.advanceRequired ? `${a.advanceRequired} suggested` : '0';
  }

  // ---------- wiring ----------
  renderCustomer(); renderPackages(); renderSlots(); renderStaff(); renderSummary();
  if (st.planId && !editing) applyPlan();

  f.packageId.onchange = () => {
    st.packageId = f.packageId.value;
    const p = pkg();
    if (p) {
      st.duration = num(p.durationMin) || st.duration;
      if (![...f.duration.options].some((o) => Number(o.value) === st.duration)) f.duration.insertAdjacentHTML('beforeend', `<option value="${st.duration}">${fmtDuration(st.duration)}</option>`);
      f.duration.value = st.duration;
      st.photos = p.photos || (p.type === 'per_photo' ? 10 : 0);
      f.photos.value = st.photos;
    }
    renderPkgInfo(); renderSlots(); renderSummary();
  };
  f.date.onchange = () => { st.date = f.date.value || todayStr(); renderPackages(); renderSlots(); renderStaff(); renderSummary(); if (st.customerId) renderCustomer(); };
  f.duration.onchange = () => { st.duration = Number(f.duration.value); renderSlots(); };
  f.start.oninput = () => { st.start = f.start.value; renderSlots(); };
  ['photos', 'addons', 'discount'].forEach((n) => (f[n].oninput = () => { st[n] = f[n].value; renderSummary(); }));
  f.addonsNote.oninput = () => (st.addonsNote = f.addonsNote.value);
  f.notes.oninput = () => (st.notes = f.notes.value);
  f.status.onchange = () => (st.status = f.status.value);
  if (f.advance) f.advance.oninput = () => { f.advance.dataset.touched = '1'; };
  $('[data-cancel]').onclick = () => history.back();
  const paste = $('[data-paste]');
  if (paste) paste.onclick = () => pasteRequest();

  f.onsubmit = async (e) => {
    e.preventDefault();
    const p = pkg();
    if (!p && !editing) return toast('Add a package first (Packages)', 'err');
    if (!st.customerId) {
      if (!newCust.name.trim()) { f.c_name.focus(); return toast('Enter the parent / customer name', 'err'); }
      if (String(newCust.phone).replace(/\D/g, '').length < 10) { f.c_phone.focus(); return toast('Enter a valid WhatsApp number', 'err'); }
    }
    if (!st.start) { f.start.focus(); return toast('Choose a time slot', 'err'); }
    const end = endTime();
    const probs = findConflicts(st.date, st.start, end, editing?.id);
    if (probs.length && !(await confirmDialog(`This time has issues:\n• ${probs.join('\n• ')}\n\nSave anyway?`, { ok: 'Save anyway' }))) return;

    const customer = st.customerId ? get('customers', st.customerId) : findOrCreateCustomer(newCust);
    const base = { ...draft(), customerId: customer.id, date: st.date, start: st.start, end, status: st.status, notes: st.notes, staffIds: st.staffIds };

    if (editing) {
      const moved = editing.date !== st.date || editing.start !== st.start;
      const saved = saveBooking(base);
      toast('Booking updated');
      if (moved) emit('booking.rescheduled', { booking: saved });
      go(`booking/${saved.id}`, { replace: true });
      return;
    }

    if (st.planId && (!editing || editing.planId !== st.planId)) {
      const ps = planState(get('plans', st.planId), st.date);
      if (ps.status !== 'active') return toast('That prepaid package has no sessions left or has expired', 'err');
    }
    const seriesN = !st.planId && p.type === 'monthly' && st.series ? Math.max(1, num(p.sessions)) : 1;
    const seriesId = seriesN > 1 ? uid() : null;
    const created = [];
    const clashes = [];
    for (let i = 0; i < seriesN; i++) {
      const date = addMonths(st.date, i);
      // a redeemed prepaid session keeps the credit pricing (₹0 base), never the package price
      const plan = st.planId && get('plans', st.planId);
      const pricing = plan ? redeemPricing(plan) : { ...pricingFromPackage(p, { seriesChild: i > 0 }), planId: null };
      const b = {
        ...base, ...pricing, date,
        addons: i === 0 ? base.addons : 0, discount: i === 0 ? base.discount : 0, addonsNote: i === 0 ? base.addonsNote : '',
        payments: [], notifications: [], statusLog: [{ status: st.status, at: new Date().toISOString() }],
        seriesId, seriesIndex: seriesId ? i + 1 : undefined, seriesTotal: seriesId ? seriesN : undefined,
      };
      if (i > 0 && findConflicts(date, st.start, end).length) clashes.push(fmtDate(date));
      created.push(saveBooking(b));
    }
    const first = created[0];
    emit('booking.created', { booking: first, series: created });
    const adv = num(f.advance?.value);
    if (adv > 0) addPayment(first, { amount: adv, mode: f.advanceMode.value, note: 'Advance' });
    toast(seriesN > 1 ? `${seriesN} sessions booked 🎉` : 'Booking saved 🎉');
    if (clashes.length) setTimeout(() => toast(`Check clashes on: ${clashes.join(', ')}`, 'err', 6000), 800);
    if (est) { try { saveDoc({ ...est, status: 'converted', bookingId: first.id }); } catch { /* keep going */ } }
    go(`booking/${first.id}`, { replace: true });
  };
}

function pasteRequest() {
  const sh = openSheet({ title: 'Paste booking request', body: `<form class="form">
    <p class="muted">Customers who book from your booking link send you a WhatsApp message. Long-press it → Copy, and paste it here.</p>
    <textarea name="t" rows="6" placeholder="Paste the WhatsApp message"></textarea>
    <div class="btn-row"><button class="btn btn-primary">Import</button></div></form>` });
  const f = sh.el.querySelector('form');
  f.onsubmit = (e) => {
    e.preventDefault();
    const m = f.t.value.match(/req=([A-Za-z0-9_-]+)/);
    if (!m) return toast('No booking request found in that text', 'err');
    try { b64urlDecode(m[1]); } catch { return toast('The request code is incomplete', 'err'); }
    sh.close();
    go(`bookings/new?req=${m[1]}`, { replace: true });
  };
}
