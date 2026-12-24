import { addDays, dayDiff, fmtDate, fmtDateShort, monthEnd, monthKey, monthStart, todayStr } from '../core/dates.js';
import { esc, toast } from '../core/dom.js';
import { fmtMoney } from '../core/format.js';
import { refresh } from '../core/router.js';
import { db, saveSettings } from '../core/store.js';
import { customerCollections, receivables } from '../domain/accounts.js';
import { can, currentUser, isOwner, rbacOn, visibleBookings } from '../domain/auth.js';
import { activeFestivals, computeAmounts, customerOf, isLive, upcomingMilestones } from '../domain/bookings.js';
import { dayHours, freeSlotCount } from '../domain/schedule.js';
import { failedItems, isAuto, pendingItems, queueNow } from '../services/messaging.js';
import { fill, openLink, vars, waLink } from '../services/notify.js';
import { canPromptInstall, isStandalone, onInstallChange, promptInstall } from '../services/pwa.js';
import { emptyState } from '../ui/kit.js';
import { expenseSheet } from './accounts/vouchers.js';
import { bookingRow } from './bookings/row.js';
import { blockSheet } from './calendar/blockSheet.js';
import { sendNowSheet } from './messages.js';

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}


export function homeView(ctx) {
  const s = db.settings;
  const today = todayStr();
  const tomorrow = addDays(today, 1);
  const ym = monthKey(today);
  ctx.title(s.studioName || 'Home', { actions: can('bookings.create') ? `<a class="btn btn-primary btn-sm" href="#/bookings/new">＋ Booking</a>` : '' });
  const P = { money: can('amounts.view'), contact: can('customers.contact'), create: can('bookings.create'), block: can('calendar.block'), expense: can('expenses.add'), accounts: can('accounts.view'), all: can('bookings.view_all'), owner: isOwner() || can('settings.manage') };
  const mine = visibleBookings();

  const todays = mine.filter((b) => b.date === today && isLive(b)).sort((a, b) => a.start.localeCompare(b.start));
  const tomorrows = mine.filter((b) => b.date === tomorrow && isLive(b) && b.status !== 'delivered');
  const editing = mine.filter((b) => b.status === 'shot' || b.status === 'editing')
    .sort((a, b) => (a.editingDue || a.date).localeCompare(b.editingDue || b.date));
  const monthBookings = db.bookings.filter((b) => monthKey(b.date) === ym && isLive(b));
  const bookedValue = monthBookings.reduce((sum, b) => sum + computeAmounts(b).total, 0);
  const collected = customerCollections(monthStart(ym), monthEnd(ym));
  const due = receivables().filter((r) => r.bal > 0).reduce((sum, r) => sum + r.bal, 0);
  const hrs = dayHours(today);
  const free = hrs.open ? freeSlotCount(today) : 0;
  const fests = P.contact ? activeFestivals(today) : [];
  const miles = P.contact ? upcomingMilestones(7) : [];
  const msgWaiting = !P.contact ? 0 : isAuto() ? failedItems().length : pendingItems().filter((m) => m.dueAt <= Date.now()).length;
  const unpaidDone = !P.money ? [] : mine.filter((b) => ['shot', 'editing', 'delivered'].includes(b.status) && computeAmounts(b).balance > 0.5);

  const checklist = [
    ['Studio profile & WhatsApp numbers', !!(s.ownerPhone && s.address), '#/settings?open=profile'],
    ['Working hours & editing time block', !!s.hoursReviewed, '#/settings?open=hours'],
    ['UPI ID for advance payments', !!s.upiId, '#/settings?open=pricing'],
    ['Review your packages', !!s.packagesReviewed, '#/packages'],
    ['Add staff (for leave & payroll)', db.staff.length > 0, '#/hr'],
    ['Create your first booking', db.bookings.length > 0, '#/bookings/new'],
    ['Install the app on your phone', isStandalone() || !!s.installed, '#/settings?open=install'],
    ['Take your first backup', !!s.lastBackup, '#/settings?open=backup'],
  ];
  const doneCount = checklist.filter((c) => c[1]).length;
  const showChecklist = P.owner && !s.checklistDismissed && doneCount < checklist.length;
  const backupStale = can('data.manage') && (db.bookings.length > 0) && (!s.lastBackup || dayDiff(s.lastBackup.slice(0, 10), today) > 7);

  ctx.el.innerHTML = `<div class="stack">
    <div><h2 class="fs-24">${greeting()}${(rbacOn() && currentUser() ? currentUser().name : s.ownerName) ? `, ${esc((rbacOn() && currentUser() ? currentUser().name : s.ownerName).split(' ')[0])}` : ''} 👋</h2>
      <p class="muted">${esc(fmtDate(today, { weekday: 'long', day: 'numeric', month: 'long' }))} · ${hrs.open ? `${todays.length} shoot${todays.length === 1 ? '' : 's'} today, ${free} free slot${free === 1 ? '' : 's'}` : 'Studio closed today (weekly off)'}</p></div>

    <div data-install></div>

    ${msgWaiting ? `<div class="banner"><span class="ico">💬</span><div class="spacer"><b>${msgWaiting} message${msgWaiting > 1 ? 's' : ''} ${isAuto() ? 'could not be sent' : 'waiting to be sent'}</b><div class="muted">${isAuto() ? 'Check the error and retry, or send on WhatsApp.' : 'Reminders & updates from your automation rules.'}</div></div><a class="btn btn-sm btn-primary" href="#/messages${isAuto() ? '?t=failed' : ''}">Open</a></div>` : ''}

    <div class="kpis">
      <a class="kpi" href="#/calendar"><small>Today</small><b>${todays.length} shoot${todays.length === 1 ? '' : 's'}</b><small>${P.all ? `${free} slots free` : 'assigned to you'}</small></a>
      ${P.money ? `<a class="kpi" href="#/bookings?f=month"><small>Booked this month</small><b>${fmtMoney(bookedValue)}</b><small>${monthBookings.length} bookings</small></a>` : `<a class="kpi" href="#/bookings?f=editing"><small>Editing queue</small><b>${editing.length}</b><small>to deliver</small></a>`}
      ${P.accounts ? `<a class="kpi" href="#/accounts/daybook"><small>Collected this month</small><b class="ok">${fmtMoney(collected)}</b><small>from customers</small></a>
      <a class="kpi" href="#/accounts/outstanding"><small>To collect</small><b class="${due > 0 ? 'danger-t' : ''}">${fmtMoney(due)}</b><small>outstanding</small></a>` : ''}
    </div>

    ${showChecklist ? `<div class="card"><div class="card-head"><h3>🚀 Getting started (${doneCount}/${checklist.length})</h3><button class="btn btn-ghost btn-sm" data-dismiss>Hide</button></div>
      <ul class="checklist">${checklist.map(([t, d, href]) => `<li class="${d ? 'done' : ''}"><span class="tick">${d ? '✓' : ''}</span><a href="${href}"><span>${esc(t)}</span></a></li>`).join('')}</ul></div>` : ''}

    ${backupStale ? `<div class="banner"><span class="ico">💾</span><div class="spacer"><b>Back up your data</b><div class="muted">${s.lastBackup ? `Last backup ${esc(fmtDateShort(s.lastBackup.slice(0, 10)))}` : 'No backup yet'} – data lives on this device.</div></div><a class="btn btn-sm btn-primary" href="#/settings?open=backup">Backup</a></div>` : ''}

    <div class="row-wrap">
      ${P.create ? '<a class="btn btn-soft btn-sm" href="#/bookings/new">📸 New booking</a>' : ''}
      ${P.block ? '<button class="btn btn-soft btn-sm" data-block>⛔ Block time</button>' : ''}
      ${P.expense ? '<button class="btn btn-soft btn-sm" data-expense>💸 Add expense</button>' : ''}
      ${P.accounts ? '<a class="btn btn-soft btn-sm" href="#/accounts">📒 Accounts</a>' : ''}
      <a class="btn btn-soft btn-sm" href="#/hr?tab=leaves">🌴 Leave</a>
    </div>

    <div class="cols-2">
      <div class="stack">
        <div class="card card-flush"><div class="card-head"><h3>${P.all ? "Today's schedule" : 'Your shoots today'}</h3><a class="btn btn-ghost btn-sm" href="#/calendar">Calendar ›</a></div>
          <div class="list mt-2">${todays.length ? todays.map((b) => bookingRow(b)).join('') : emptyState('🌤️', hrs.open ? 'No shoots today' : 'Weekly off', hrs.open ? `${free} slots are free – share your booking link to fill them.` : 'Enjoy the day!')}</div>
        </div>

        <div class="card card-flush"><div class="card-head"><h3>🎨 Editing queue (${editing.length})</h3></div>
          <div class="list mt-2">${editing.length ? editing.slice(0, 8).map((b) => {
            const c = customerOf(b) || {};
            const late = b.editingDue && b.editingDue < today;
            return `<a class="item" href="#/booking/${b.id}"><div class="item-main"><b>${esc(c.name || '')}${c.babyName ? ' · 👶 ' + esc(c.babyName) : ''}</b><div class="item-sub">${esc(b.pkgName)} · shot ${esc(fmtDateShort(b.date))} · ${computeAmounts(b).photos} photos</div></div>
              <div class="item-side"><span class="badge ${late ? 'st-cancelled' : 'st-editing'}">${b.editingDue ? (late ? 'Overdue ' : 'Due ') + esc(fmtDateShort(b.editingDue)) : 'Editing'}</span></div></a>`;
          }).join('') : emptyState('✨', 'All caught up', 'Shoots marked “done” appear here until delivered.')}</div>
        </div>
      </div>

      <div class="stack">
        ${tomorrows.length && P.contact ? `<div class="card"><div class="card-head"><h3>⏰ Tomorrow: ${tomorrows.length} shoot${tomorrows.length > 1 ? 's' : ''}</h3></div>
          <p class="muted">Send WhatsApp reminders so nobody forgets.</p><button class="btn btn-wa btn-block" data-remind>Send reminders</button></div>` : ''}

        ${unpaidDone.length ? `<div class="card card-flush"><div class="card-head"><h3>💰 Payment pending</h3><a class="btn btn-ghost btn-sm" href="#/accounts/outstanding">All ›</a></div>
          <div class="list mt-2">${unpaidDone.slice(0, 5).map((b) => bookingRow(b, { showDate: true })).join('')}</div></div>` : ''}

        ${fests.length ? `<div class="card"><div class="card-head"><h3>🎉 Festival offers</h3><a class="btn btn-ghost btn-sm" href="#/packages">Edit ›</a></div>
          <div class="stack">${fests.map((p) => `<div class="row"><div class="item-main"><b>${esc(p.name)} · ${fmtMoney(p.price)}</b><div class="item-sub">${p.validFrom ? esc(fmtDateShort(p.validFrom)) : ''} – ${p.validTo ? esc(fmtDateShort(p.validTo)) : ''}</div></div><button class="btn btn-sm btn-wa" data-offer="${p.id}">Share</button></div>`).join('')}</div></div>` : ''}

        ${miles.length ? `<div class="card"><div class="card-head"><h3>🎂 Milestones this week</h3></div><p class="muted">Babies turning a new month – perfect time to offer a shoot.</p>
          <div class="stack">${miles.map((m) => `<div class="row"><div class="item-main"><b>${esc(m.c.babyName || m.c.name)} turns ${esc(m.label)}</b><div class="item-sub">${esc(fmtDateShort(m.date))} · ${esc(m.c.name)}</div></div>${m.c.phone ? `<button class="btn btn-sm btn-wa" data-mile="${m.c.id}" data-label="${esc(m.label)}">Offer</button>` : ''}</div>`).join('')}</div></div>` : ''}
      </div>
    </div>
  </div>`;

  // install banner
  const renderInstall = () => {
    const box = ctx.el.querySelector('[data-install]');
    if (!box) return;
    box.innerHTML = canPromptInstall() && !isStandalone()
      ? `<div class="banner"><span class="ico">📲</span><div class="spacer"><b>Install Studio Desk</b><div class="muted">Works offline, opens like a normal app.</div></div><button class="btn btn-primary btn-sm">Install</button></div>`
      : '';
    const b = box.querySelector('button');
    if (b) b.onclick = async () => { if (await promptInstall()) { saveSettings({ installed: true }); toast('Installed 🎉'); } };
  };
  renderInstall();
  const off = onInstallChange(renderInstall);

  const q = (sel) => ctx.el.querySelector(sel);
  q('[data-dismiss]') && (q('[data-dismiss]').onclick = () => { saveSettings({ checklistDismissed: true }); refresh(); });
  q('[data-block]') && (q('[data-block]').onclick = () => blockSheet({ date: today }));
  q('[data-expense]') && (q('[data-expense]').onclick = () => expenseSheet());
  q('[data-remind]') && (q('[data-remind]').onclick = () => reminderSheet(tomorrows));
  ctx.el.querySelectorAll('[data-offer]').forEach((btn) => (btn.onclick = () => {
    const p = db.packages.find((x) => x.id === btn.dataset.offer);
    const txt = `🎉 *${p.name}* at ${s.studioName}\n${p.description || ''}\n💰 Only ${fmtMoney(p.price)}${p.photos ? ` · ${p.photos} edited photos` : ''}\n📅 Valid ${p.validFrom ? fmtDateShort(p.validFrom) : ''} – ${p.validTo ? fmtDateShort(p.validTo) : ''}\nReply to book your slot! 📸`;
    openLink(`https://wa.me/?text=${encodeURIComponent(txt)}`);
  }));
  ctx.el.querySelectorAll('[data-mile]').forEach((btn) => (btn.onclick = () => {
    const c = db.customers.find((x) => x.id === btn.dataset.mile);
    const v = { ...vars({ customerId: c.id, date: today, start: '10:00', end: '11:00', payments: [] }), milestone: btn.dataset.label };
    openLink(waLink(c.phone, fill(s.templates.milestone, v)));
  }));
  return off;
}

function reminderSheet(list) {
  sendNowSheet(queueNow('reminder', list.filter((b) => customerOf(b)?.phone)), { title: 'Tomorrow’s reminders' });
}
