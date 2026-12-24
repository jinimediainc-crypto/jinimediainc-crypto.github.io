import { copyText, esc, openSheet, options, toast } from '../../core/dom.js';
import { db } from '../../core/store.js';
import { customerOf, logNotification } from '../../domain/bookings.js';
import { isAuto, sendManual } from '../../services/messaging.js';
import { addToGoogleCalendar, messageFor, openLink, shareInvite, smsLink, TEMPLATE_INFO, waLink } from '../../services/notify.js';
import { avatar } from '../../ui/kit.js';

// ---------- notify ----------
export function notifySheet(b, { kind = 'confirm', title = 'Send updates' } = {}) {
  const c = customerOf(b) || {};
  const s = db.settings;
  const custKinds = Object.entries(TEMPLATE_INFO).filter(([, v]) => v.to === 'customer');
  const body = `
    <div class="stack">
      <section class="stack">
        <div class="row">${avatar(c.name)}<div class="item-main"><b>${esc(c.name || 'Customer')}</b><div class="item-sub">${esc(c.phone || 'No phone saved')}</div></div></div>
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
        <h3 class="fs-15">Alert your team</h3>
        <div class="btn-grid">
          <button class="btn btn-soft" data-team="owner" ${s.ownerPhone ? '' : 'disabled'}>📲 Owner${s.ownerName ? ` (${esc(s.ownerName)})` : ''}</button>
          <button class="btn btn-soft" data-team="shop" ${s.shopPhone || s.ownerPhone ? '' : 'disabled'}>🏪 Shop / reception</button>
        </div>
        ${s.ownerPhone ? '' : '<p class="muted">Add owner & shop WhatsApp numbers in Settings → Studio profile.</p>'}
      </section>
      <hr>
      <section class="stack">
        <h3 class="fs-15">Calendar</h3>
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
  const send = async (msgKind, to, text, btn) => {
    try {
      btn.disabled = true;
      const r = await sendManual({ kind: msgKind, to, booking: b, text });
      toast(r === 'sent' ? 'WhatsApp sent ✓' : 'Opening WhatsApp…');
    } catch (err) { toast(err.message, 'err', 6000); } finally { btn.disabled = false; }
  };
  el.querySelector('[data-send=wa]').onclick = (e) => send(sel.value, 'customer', ta.value, e.currentTarget);
  const app = el.querySelector('[data-send=app]');
  if (app) app.onclick = () => { openLink(waLink(c.phone, ta.value)); logNotification(b, sel.value, 'customer'); };
  el.querySelector('[data-send=sms]').onclick = () => { openLink(smsLink(c.phone, ta.value)); logNotification(b, sel.value, 'customer-sms'); };
  el.querySelector('[data-copy]').onclick = () => copyText(ta.value);
  el.querySelectorAll('[data-team]').forEach((btn) => (btn.onclick = () => send(btn.dataset.team, btn.dataset.team, messageFor(btn.dataset.team, b), btn)));
  el.querySelector('[data-cal=share]').onclick = () => shareInvite(b);
  el.querySelector('[data-cal=gcal]').onclick = () => addToGoogleCalendar(b);
  return sh;
}
