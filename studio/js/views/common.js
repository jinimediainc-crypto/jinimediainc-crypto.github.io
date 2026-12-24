// Shared view fragments and sheets.
import { db, upsert, remove } from '../store.js';
import { esc, fmtTime, fmtMoney, fmtDate, relDay, openSheet, toast, formData, options, todayStr, addDays, num, shareOrDownload, copyText } from '../util.js';
import { STATUS, computeAmounts, payStatus, customerOf, addPayment, logNotification } from '../bookings.js';
import { TEMPLATE_INFO, messageFor, waLink, smsLink, openLink, gcalLink, icsFor, upiLink, qrSvg } from '../notify.js';
import { PAY_MODES, GROUPS, postVoucher, modeLedger, L } from '../accounts.js';
import { refresh } from '../nav.js';
import { can, audit } from '../auth.js';
import { sendManual, isAuto } from '../messaging.js';

export const statusBadge = (s) => `<span class="badge ${STATUS[s]?.cls || ''}">${esc(STATUS[s]?.label || s)}</span>`;
export const payBadge = (b) => { const p = payStatus(b); return `<span class="badge ${p.cls}">${p.label}</span>`; };
export const initials = (name) => esc(String(name || '?').trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase());

export function bookingRow(b, { showDate = false } = {}) {
  const c = customerOf(b) || {};
  const a = computeAmounts(b);
  const who = [c.name, c.babyName && `👶 ${c.babyName}`].filter(Boolean).join(' · ');
  return `<a class="item" href="#/booking/${b.id}">
    <div class="time-box">${showDate ? `<small>${esc(relDay(b.date))}</small>` : ''}${esc(fmtTime(b.start).replace(' ', '\u00a0'))}</div>
    <div class="item-main"><b>${esc(who || 'Customer')}</b><div class="item-sub">${esc(b.pkgName)}${b.seriesTotal > 1 ? ` · ${b.seriesIndex}/${b.seriesTotal}` : ''} · ${esc(b.no)}</div></div>
    <div class="item-side">${statusBadge(b.status)}${can('amounts.view') ? `<span class="muted">${a.balance > 0.5 ? `Bal ${fmtMoney(a.balance)}` : payStatus(b).label}</span>` : ''}</div>
  </a>`;
}

// ---------- notify ----------
export function notifySheet(b, { kind = 'confirm', title = 'Send updates' } = {}) {
  const c = customerOf(b) || {};
  const s = db.settings;
  const custKinds = Object.entries(TEMPLATE_INFO).filter(([, v]) => v.to === 'customer');
  const body = `
    <div class="stack">
      <section class="stack">
        <div class="row"><div class="avatar">${initials(c.name)}</div><div class="item-main"><b>${esc(c.name || 'Customer')}</b><div class="item-sub">${esc(c.phone || 'No phone saved')}</div></div></div>
        <label class="field"><span>Message</span><select name="kind">${options(custKinds.map(([k, v]) => [k, v.label]), kind)}</select></label>
        <textarea name="msg" rows="9"></textarea>
        <div class="btn-grid">
          <button class="btn btn-wa" data-send="wa" ${c.phone ? '' : 'disabled'}>${isAuto() ? '🤖 Send WhatsApp' : 'WhatsApp customer'}</button>
          <button class="btn" data-send="sms" ${c.phone ? '' : 'disabled'}>SMS</button>
          ${isAuto() && c.phone ? '<button class="btn btn-ghost" data-send="app">Open in WhatsApp app</button>' : ''}
        </div>
        <button class="btn btn-ghost btn-sm" data-copy>Copy message</button>
      </section>
      <hr>
      <section class="stack">
        <h3 style="font-size:15px">Alert your team</h3>
        <div class="btn-grid">
          <button class="btn btn-soft" data-team="owner" ${s.ownerPhone ? '' : 'disabled'}>📲 Owner${s.ownerName ? ` (${esc(s.ownerName)})` : ''}</button>
          <button class="btn btn-soft" data-team="shop" ${s.shopPhone || s.ownerPhone ? '' : 'disabled'}>🏪 Shop / reception</button>
        </div>
        ${s.ownerPhone ? '' : '<p class="muted">Add owner & shop WhatsApp numbers in Settings → Studio profile.</p>'}
      </section>
      <hr>
      <section class="stack">
        <h3 style="font-size:15px">Calendar</h3>
        <div class="btn-grid">
          <button class="btn" data-cal="share">📆 Share invite (.ics)</button>
          <button class="btn" data-cal="gcal">➕ Google Calendar</button>
        </div>
        <p class="muted">Share invite → send the .ics file on WhatsApp so the customer's phone calendar blocks the time. Google Calendar adds it to your own calendar (syncs to your phone).</p>
      </section>
    </div>`;
  const sh = openSheet({ title, body });
  const el = sh.el;
  const ta = el.querySelector('[name=msg]');
  const sel = el.querySelector('[name=kind]');
  const setMsg = () => { ta.value = messageFor(sel.value, b); };
  setMsg();
  sel.onchange = setMsg;
  const send = async (kind, to, text, btn) => {
    try {
      btn.disabled = true;
      const r = await sendManual({ kind, to, booking: b, text });
      toast(r === 'sent' ? 'WhatsApp sent ✓' : 'Opening WhatsApp…');
    } catch (err) { toast(err.message, 'err', 6000); } finally { btn.disabled = false; }
  };
  el.querySelector('[data-send=wa]').onclick = (e) => send(sel.value, 'customer', ta.value, e.currentTarget);
  const app = el.querySelector('[data-send=app]');
  if (app) app.onclick = () => { openLink(waLink(c.phone, ta.value)); logNotification(b, sel.value, 'customer'); };
  el.querySelector('[data-send=sms]').onclick = () => { openLink(smsLink(c.phone, ta.value)); logNotification(b, sel.value, 'customer-sms'); };
  el.querySelector('[data-copy]').onclick = () => copyText(ta.value);
  el.querySelectorAll('[data-team]').forEach((btn) => (btn.onclick = () => send(btn.dataset.team, btn.dataset.team, messageFor(btn.dataset.team, b), btn)));
  el.querySelector('[data-cal=share]').onclick = async () => {
    const r = await shareOrDownload(`${b.no}-photoshoot.ics`, icsFor([b], { audience: 'customer' }), 'text/calendar', `Photoshoot ${fmtDate(b.date)} ${fmtTime(b.start)}`);
    if (r === 'downloaded') toast('Invite downloaded – attach it in WhatsApp');
  };
  el.querySelector('[data-cal=gcal]').onclick = () => {
    const cc = customerOf(b) || {};
    openLink(gcalLink(b, { title: `📸 ${cc.name || ''}${cc.babyName ? ' – ' + cc.babyName : ''} (${b.pkgName})`, details: messageFor('owner', b) }));
  };
  return sh;
}

// ---------- payment ----------
export function paymentSheet(b, onDone) {
  const a = computeAmounts(b);
  const def = a.advanceDue > 0 ? a.advanceDue : Math.max(0, a.balance);
  const s = db.settings;
  const body = `<form class="form">
    <div class="summary-box"><span>Total</span><b class="num">${fmtMoney(a.total)}</b><span>Paid</span><b class="num">${fmtMoney(a.paid)}</b><span>Balance</span><b class="num">${fmtMoney(a.balance)}</b></div>
    <label class="field"><span>Amount received</span><input name="amount" type="number" inputmode="decimal" min="1" step="any" value="${def || ''}" required></label>
    <div class="field"><span>Mode</span><div class="seg" data-mode>${PAY_MODES.map(([k, l], i) => `<button type="button" data-v="${k}" class="${i === (s.upiId ? 1 : 0) ? 'on' : ''}">${l}</button>`).join('')}</div></div>
    <div class="grid-2">
      <label class="field"><span>Date</span><input name="date" type="date" value="${todayStr()}" required></label>
      <label class="field"><span>Ref / UTR (optional)</span><input name="ref" placeholder="UPI txn id"></label>
    </div>
    <label class="field"><span>Note (optional)</span><input name="note" placeholder="Advance, final payment…"></label>
    <div data-qr class="${s.upiId ? '' : 'hidden'}"><div class="qr"></div><p class="muted" style="text-align:center;margin-top:6px">Customer scans with any UPI app · ${esc(s.upiId)}</p></div>
    <div class="btn-row"><button type="button" class="btn btn-ghost" data-close-sheet>Cancel</button><button class="btn btn-primary">Save payment</button></div>
  </form>`;
  const sh = openSheet({ title: `Receive payment · ${b.no}`, body });
  const f = sh.el.querySelector('form');
  let mode = s.upiId ? 'upi' : 'cash';
  const qrBox = sh.el.querySelector('[data-qr]');
  const drawQr = () => {
    if (!s.upiId) return;
    qrBox.classList.toggle('hidden', mode !== 'upi');
    const amt = num(f.amount.value);
    qrBox.querySelector('.qr').innerHTML = qrSvg(upiLink(amt, b.no));
  };
  drawQr();
  f.amount.oninput = drawQr;
  sh.el.querySelectorAll('[data-mode] button').forEach((btn) => (btn.onclick = () => {
    mode = btn.dataset.v;
    sh.el.querySelectorAll('[data-mode] button').forEach((x) => x.classList.toggle('on', x === btn));
    drawQr();
  }));
  sh.el.querySelector('[data-close-sheet]').onclick = sh.close;
  f.onsubmit = (e) => {
    e.preventDefault();
    const d = formData(f);
    try {
      addPayment(b, { ...d, mode });
      sh.close();
      toast(`Payment of ${fmtMoney(d.amount)} saved`);
      onDone && onDone(); // the receipt is sent by the "Payment receipt" automation rule
    } catch (err) { toast(err.message, 'err'); }
  };
}

// ---------- time blocks ----------
export const BLOCK_REASONS = ['Editing', 'Personal', 'Holiday / Festival off', 'Outdoor shoot', 'Studio maintenance', 'Other'];

export function blockSheet({ date = todayStr(), start = '', end = '', block = null } = {}) {
  const bl = block || { date, start: start || '10:00', end: end || '11:00', reason: 'Editing', allDay: false };
  const body = `<form class="form">
    <label class="field"><span>Date</span><input type="date" name="date" value="${esc(bl.date)}" required></label>
    <label class="check"><input type="checkbox" name="allDay" ${bl.allDay ? 'checked' : ''}> Block the whole day</label>
    <div class="grid-2" data-times>
      <label class="field"><span>From</span><input type="time" name="start" value="${esc(bl.start)}"></label>
      <label class="field"><span>To</span><input type="time" name="end" value="${esc(bl.end)}"></label>
    </div>
    <label class="field"><span>Reason</span><select name="reason">${options(BLOCK_REASONS, bl.reason)}</select></label>
    <label class="field"><span>Note (optional)</span><input name="note" value="${esc(bl.note || '')}"></label>
    ${block ? '' : `<div class="grid-2"><label class="field"><span>Repeat</span><select name="repeat">${options([['none', 'Does not repeat'], ['daily', 'Every day'], ['weekly', 'Every week']], 'none')}</select></label>
    <label class="field"><span>Until</span><input type="date" name="until" value="${addDays(bl.date, 6)}"></label></div>`}
    <div data-warn></div>
    <div class="btn-row">${block ? '<button type="button" class="btn btn-danger-ghost" data-del>Delete</button><span class="spacer"></span>' : ''}<button class="btn btn-primary">${block ? 'Save' : 'Block time'}</button></div>
  </form>`;
  const sh = openSheet({ title: block ? 'Edit time block' : 'Block time', body });
  const f = sh.el.querySelector('form');
  const sync = () => {
    sh.el.querySelector('[data-times]').classList.toggle('hidden', f.allDay.checked);
    const d = formData(f);
    const st = d.allDay ? '00:00' : d.start, en = d.allDay ? '23:59' : d.end;
    const clashes = db.bookings.filter((b) => b.date === d.date && !['cancelled', 'noshow'].includes(b.status) && b.start < en && st < b.end);
    sh.el.querySelector('[data-warn]').innerHTML = clashes.length ? `<div class="alert">⚠️ ${clashes.length} booking(s) already in this time: ${clashes.map((b) => esc(b.no)).join(', ')}. Reschedule them separately.</div>` : '';
  };
  f.oninput = sync; sync();
  if (block) sh.el.querySelector('[data-del]').onclick = () => { remove('blocks', block.id); audit('block.delete', `${block.date} ${block.start}–${block.end} ${block.reason}`); sh.close(); toast('Block removed'); refresh(); };
  f.onsubmit = (e) => {
    e.preventDefault();
    const d = formData(f);
    if (!d.allDay && d.end <= d.start) return toast('End time must be after start', 'err');
    const base = { reason: d.reason, note: d.note, allDay: d.allDay, start: d.allDay ? '00:00' : d.start, end: d.allDay ? '23:59' : d.end };
    if (block) { upsert('blocks', { ...block, ...base, date: d.date }); }
    else {
      const dates = [d.date];
      if (d.repeat !== 'none' && d.until > d.date) {
        const step = d.repeat === 'weekly' ? 7 : 1;
        for (let x = addDays(d.date, step); x <= d.until && dates.length < 370; x = addDays(x, step)) dates.push(x);
      }
      dates.forEach((dt) => upsert('blocks', { ...base, date: dt }));
      audit('block.create', `${d.date}${dates.length > 1 ? ` (+${dates.length - 1} more)` : ''} ${base.start}–${base.end} ${base.reason}`);
      toast(`Blocked ${dates.length} day${dates.length > 1 ? 's' : ''}`);
    }
    sh.close();
    refresh();
  };
}

// ---------- quick expense ----------
export function expenseSheet(onDone) {
  const expLedgers = db.ledgers.filter((l) => GROUPS[l.group] === 'E' || l.group === 'Sundry Creditors' || l.key === 'drawings' || l.group === 'Fixed Assets');
  const body = `<form class="form">
    <label class="field"><span>Expense / paid to</span><select name="ledgerId">${options(expLedgers.map((l) => [l.id, `${l.name} · ${l.group}`]), L('misc'))}</select></label>
    <div class="grid-2">
      <label class="field"><span>Amount</span><input name="amount" type="number" inputmode="decimal" min="1" step="any" required></label>
      <label class="field"><span>Date</span><input name="date" type="date" value="${todayStr()}" required></label>
    </div>
    <label class="field"><span>Paid from</span><select name="mode">${options(PAY_MODES, 'cash')}</select></label>
    <label class="field"><span>Note</span><input name="narration" placeholder="e.g. Props for Christmas set"></label>
    <div class="btn-row"><button class="btn btn-primary">Save expense</button></div>
  </form>`;
  const sh = openSheet({ title: 'Add expense', body });
  const f = sh.el.querySelector('form');
  f.onsubmit = (e) => {
    e.preventDefault();
    const d = formData(f);
    try {
      const v = postVoucher({ type: 'Payment', date: d.date, narration: d.narration, lines: [{ ledgerId: d.ledgerId, dr: d.amount }, { ledgerId: modeLedger(d.mode), cr: d.amount }] });
      audit('expense.add', `#${v.no} · ₹${d.amount} · ${d.narration || ''}`, v.id);
      sh.close(); toast('Expense saved'); onDone ? onDone() : refresh();
    } catch (err) { toast(err.message, 'err'); }
  };
}

export function monthPicker(ym, name = 'month') {
  return `<input type="month" name="${name}" value="${esc(ym)}" class="month-input" style="max-width:180px">`;
}

