// Messages: outbox (to send / sent / failed) and the "send now" sheet used after bookings & payments.
import { db, get } from '../store.js';
import { esc, toast, openSheet, emptyState, fmtDate, fmtTime, shareOrDownload } from '../util.js';
import { TEMPLATE_INFO, gcalLink, icsFor, messageFor, openLink } from '../notify.js';
import { customerOf } from '../bookings.js';
import { PROVIDERS, provider, isAuto, pendingItems, renderText, sendViaLink, sendViaApi, markSent, skipItem, retryItem, processOutbox } from '../messaging.js';
import { can, maskPhone } from '../auth.js';
import { go, refresh } from '../nav.js';

const when = (iso) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const kindLabel = (k) => TEMPLATE_INFO[k]?.label || k;
const toLabel = (m) => (m.to === 'customer' ? `👤 ${m.name || 'Customer'}` : m.to === 'owner' ? `📲 ${m.name || 'Owner'}` : '🏪 Shop');

function itemRow(m, { actions = true } = {}) {
  const b = m.bookingId && get('bookings', m.bookingId);
  const sub = [kindLabel(m.kind), b ? `${b.no} · ${fmtDate(b.date, { day: 'numeric', month: 'short' })} ${fmtTime(b.start)}` : '', maskPhone(m.phone)].filter(Boolean).join(' · ');
  const status = m.status === 'sent' ? `<span class="badge st-delivered">Sent${m.via && m.via !== 'link' ? ' · API' : ''}</span>`
    : m.status === 'failed' ? '<span class="badge st-cancelled">Failed</span>'
      : m.status === 'skipped' ? '<span class="badge">Skipped</span>'
        : `<span class="badge st-tentative">${m.dueAt > Date.now() + 60000 ? 'Scheduled' : 'To send'}</span>`;
  let btns = '';
  if (actions && m.status === 'pending') {
    btns = `<button class="btn btn-sm btn-wa" data-link="${m.id}" ${m.phone ? '' : 'disabled'}>WhatsApp</button>
      ${isAuto() ? `<button class="btn btn-sm" data-api="${m.id}">Send now</button>` : ''}
      <button class="btn btn-sm btn-ghost" data-skip="${m.id}">Skip</button>`;
  } else if (actions && m.status === 'failed') {
    btns = `${m.phone ? `<button class="btn btn-sm btn-wa" data-link="${m.id}">WhatsApp</button>` : ''}${isAuto() && m.phone ? `<button class="btn btn-sm" data-retry="${m.id}">Retry</button>` : ''}`;
  }
  return `<div class="item msg-item" data-item="${m.id}">
    <div class="item-main"><b>${esc(toLabel(m))}</b><div class="item-sub">${esc(sub)}</div>
      ${m.error ? `<div class="item-sub ${m.status === 'failed' ? 'danger-t' : ''}">${esc(m.error)}</div>` : ''}
      <details><summary class="muted">Preview · ${esc(when(m.sentAt || m.createdAt))}</summary><pre class="msg-preview">${esc(renderText(m))}</pre></details>
    </div>
    <div class="item-side">${status}<div class="row-wrap" style="justify-content:flex-end">${btns}</div></div>
  </div>`;
}

function wire(root, after) {
  const find = (id) => db.outbox.find((x) => x.id === id);
  root.querySelectorAll('[data-link]').forEach((btn) => (btn.onclick = () => { sendViaLink(find(btn.dataset.link)); after(); }));
  root.querySelectorAll('[data-skip]').forEach((btn) => (btn.onclick = () => { skipItem(find(btn.dataset.skip)); after(); }));
  root.querySelectorAll('[data-retry]').forEach((btn) => (btn.onclick = async () => { retryItem(find(btn.dataset.retry)); btn.disabled = true; await processOutbox({ force: true }); after(); }));
  root.querySelectorAll('[data-api]').forEach((btn) => (btn.onclick = async () => {
    const m = find(btn.dataset.api);
    btn.disabled = true; btn.textContent = 'Sending…';
    try { markSent(m, provider(), await sendViaApi(m)); toast('Sent ✓'); } catch (e) { m.error = e.message; toast(e.message, 'err', 6000); }
    after();
  }));
}

export function messagesView(ctx) {
  const tab = ctx.query.t || 'pending';
  ctx.title('Messages', { back: true, actions: can('settings.manage') ? '<a class="btn btn-sm btn-ghost" href="#/settings?open=messaging">⚙️ Setup</a>' : '' });
  const all = db.outbox.slice().sort((a, b) => (b.sentAt || b.createdAt).localeCompare(a.sentAt || a.createdAt));
  const lists = {
    pending: pendingItems(),
    sent: all.filter((m) => m.status === 'sent'),
    failed: all.filter((m) => m.status === 'failed' || m.status === 'skipped'),
  };
  const p = provider();
  ctx.el.innerHTML = `<div class="stack">
    <div class="banner"><span class="ico">${isAuto() ? '🤖' : '📲'}</span><div class="spacer"><b>${esc(PROVIDERS[p].label)}</b>
      <div class="muted">${isAuto() ? 'Automatic messages are sent by the app while it is open on any device. Scheduled ones wait for quiet hours to end.' : 'Automatic messages wait here – tap WhatsApp on each to send it from your phone.'}</div></div></div>
    <div class="seg">${[['pending', `To send (${lists.pending.length})`], ['sent', 'Sent'], ['failed', `Failed / skipped (${lists.failed.length})`]].map(([k, l]) => `<button data-t="${k}" class="${k === tab ? 'on' : ''}">${l}</button>`).join('')}</div>
    ${tab === 'pending' && lists.pending.length > 1 && !isAuto() ? '<button class="btn btn-wa" data-next>Send next ›</button>' : ''}
    <div class="card card-flush"><div class="list">${lists[tab].slice(0, 200).map((m) => itemRow(m)).join('') || emptyState(tab === 'pending' ? '✅' : '📭', tab === 'pending' ? 'Nothing waiting' : 'Nothing here yet', tab === 'pending' ? 'Messages from automation rules show up here.' : '')}</div></div>
  </div>`;
  ctx.el.querySelectorAll('[data-t]').forEach((b) => (b.onclick = () => go(`messages?t=${b.dataset.t}`, { replace: true })));
  const next = ctx.el.querySelector('[data-next]');
  if (next) next.onclick = () => { const m = pendingItems().find((x) => x.phone); if (m) { sendViaLink(m); refresh({ keepScroll: true }); } };
  wire(ctx.el, () => refresh({ keepScroll: true }));
}

// Shown right after an action queues messages (link mode): one tap per message.
export function sendNowSheet(items, { bookingId = null, title = 'Send updates' } = {}) {
  if (!items.length || !can('customers.contact')) return null;
  const b = bookingId && get('bookings', bookingId);
  const cal = b && items.some((m) => ['confirm'].includes(m.kind));
  const draw = () => `<div class="stack">
    <p class="muted">${isAuto() ? 'These were queued for automatic sending.' : 'Tap each to open WhatsApp with the message ready, then press Send.'}</p>
    <div class="list" style="margin:0 -16px">${items.map((m) => itemRow(db.outbox.find((x) => x.id === m.id) || m)).join('')}</div>
    ${cal ? `<hr><h3 style="font-size:15px">Calendar</h3><div class="btn-grid"><button class="btn" data-ics>📆 Share invite (.ics)</button><button class="btn" data-gcal>➕ Google Calendar</button></div>
      <p class="muted">Send the invite file to the customer so their phone calendar blocks the time.</p>` : ''}
    <div class="btn-row"><a class="btn btn-ghost" href="#/messages">All messages</a><button class="btn btn-primary" data-done>Done</button></div></div>`;
  const sh = openSheet({ title, body: draw() });
  const bind = () => {
    wire(sh.el, () => { sh.el.innerHTML = draw(); bind(); });
    sh.el.querySelector('[data-done]').onclick = sh.close;
    sh.el.querySelector('a[href="#/messages"]').onclick = sh.close;
    const ics = sh.el.querySelector('[data-ics]');
    if (ics) ics.onclick = async () => {
      const r = await shareOrDownload(`${b.no}-photoshoot.ics`, icsFor([b], { audience: 'customer' }), 'text/calendar', `Photoshoot ${fmtDate(b.date)} ${fmtTime(b.start)}`);
      if (r === 'downloaded') toast('Invite downloaded – attach it in WhatsApp');
    };
    const g = sh.el.querySelector('[data-gcal]');
    if (g) g.onclick = () => {
      const c = customerOf(b) || {};
      openLink(gcalLink(b, { title: `📸 ${c.name || ''}${c.babyName ? ' – ' + c.babyName : ''} (${b.pkgName})`, details: messageFor('owner', b) }));
    };
  };
  bind();
  return sh;
}
