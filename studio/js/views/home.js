import { db, saveSettings } from '../store.js';
import { esc, fmtTime, fmtMoney, fmtDate, todayStr, addDays, monthKey, monthStart, monthEnd, dayDiff, fmtDateShort, openSheet, toast, emptyState } from '../util.js';
import { computeAmounts, activeFestivals, upcomingMilestones, customerOf, logNotification } from '../bookings.js';
import { receivables, customerCollections } from '../accounts.js';
import { freeSlotCount, dayHours } from '../schedule.js';
import { messageFor, waLink, openLink, fill, vars } from '../notify.js';
import { bookingRow, blockSheet, expenseSheet } from './common.js';
import { canPromptInstall, promptInstall, isStandalone, onInstallChange } from '../pwa.js';
import { refresh } from '../nav.js';

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

const live = (b) => !['cancelled', 'noshow'].includes(b.status);

export function homeView(ctx) {
  const s = db.settings;
  const today = todayStr();
  const tomorrow = addDays(today, 1);
  const ym = monthKey(today);
  ctx.title(s.studioName || 'Home', { actions: `<a class="btn btn-primary btn-sm" href="#/bookings/new">＋ Booking</a>` });

  const todays = db.bookings.filter((b) => b.date === today && live(b)).sort((a, b) => a.start.localeCompare(b.start));
  const tomorrows = db.bookings.filter((b) => b.date === tomorrow && live(b) && b.status !== 'delivered');
  const editing = db.bookings.filter((b) => b.status === 'shot' || b.status === 'editing')
    .sort((a, b) => (a.editingDue || a.date).localeCompare(b.editingDue || b.date));
  const monthBookings = db.bookings.filter((b) => monthKey(b.date) === ym && live(b));
  const bookedValue = monthBookings.reduce((sum, b) => sum + computeAmounts(b).total, 0);
  const collected = customerCollections(monthStart(ym), monthEnd(ym));
  const due = receivables().filter((r) => r.bal > 0).reduce((sum, r) => sum + r.bal, 0);
  const hrs = dayHours(today);
  const free = hrs.open ? freeSlotCount(today) : 0;
  const fests = activeFestivals(today);
  const miles = upcomingMilestones(7);
  const unpaidDone = db.bookings.filter((b) => ['shot', 'editing', 'delivered'].includes(b.status) && computeAmounts(b).balance > 0.5);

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
  const showChecklist = !s.checklistDismissed && doneCount < checklist.length;
  const backupStale = (db.bookings.length > 0) && (!s.lastBackup || dayDiff(s.lastBackup.slice(0, 10), today) > 7);

  ctx.el.innerHTML = `<div class="stack">
    <div><h2 style="font-size:22px">${greeting()}${s.ownerName ? `, ${esc(s.ownerName.split(' ')[0])}` : ''} 👋</h2>
      <p class="muted">${esc(fmtDate(today, { weekday: 'long', day: 'numeric', month: 'long' }))} · ${hrs.open ? `${todays.length} shoot${todays.length === 1 ? '' : 's'} today, ${free} free slot${free === 1 ? '' : 's'}` : 'Studio closed today (weekly off)'}</p></div>

    <div data-install></div>

    <div class="kpis">
      <a class="kpi" href="#/calendar"><small>Today</small><b>${todays.length} shoot${todays.length === 1 ? '' : 's'}</b><small>${free} slots free</small></a>
      <a class="kpi" href="#/bookings?f=month"><small>Booked this month</small><b>${fmtMoney(bookedValue)}</b><small>${monthBookings.length} bookings</small></a>
      <a class="kpi" href="#/accounts/daybook"><small>Collected this month</small><b class="ok">${fmtMoney(collected)}</b><small>from customers</small></a>
      <a class="kpi" href="#/accounts/outstanding"><small>To collect</small><b class="${due > 0 ? 'danger-t' : ''}">${fmtMoney(due)}</b><small>outstanding</small></a>
    </div>

    ${showChecklist ? `<div class="card"><div class="card-head"><h3>🚀 Getting started (${doneCount}/${checklist.length})</h3><button class="btn btn-ghost btn-sm" data-dismiss>Hide</button></div>
      <ul class="checklist">${checklist.map(([t, d, href]) => `<li class="${d ? 'done' : ''}"><span class="tick">${d ? '✓' : ''}</span><a href="${href}"><span>${esc(t)}</span></a></li>`).join('')}</ul></div>` : ''}

    ${backupStale ? `<div class="banner"><span class="ico">💾</span><div class="spacer"><b>Back up your data</b><div class="muted">${s.lastBackup ? `Last backup ${esc(fmtDateShort(s.lastBackup.slice(0, 10)))}` : 'No backup yet'} – data lives on this device.</div></div><a class="btn btn-sm btn-primary" href="#/settings?open=backup">Backup</a></div>` : ''}

    <div class="row-wrap">
      <a class="btn btn-soft btn-sm" href="#/bookings/new">📸 New booking</a>
      <button class="btn btn-soft btn-sm" data-block>⛔ Block time</button>
      <button class="btn btn-soft btn-sm" data-expense>💸 Add expense</button>
      <a class="btn btn-soft btn-sm" href="#/accounts">📒 Accounts</a>
    </div>

    <div class="cols-2">
      <div class="stack">
        <div class="card card-flush"><div class="card-head"><h3>Today's schedule</h3><a class="btn btn-ghost btn-sm" href="#/calendar">Calendar ›</a></div>
          <div class="list" style="margin-top:8px">${todays.length ? todays.map((b) => bookingRow(b)).join('') : emptyState('🌤️', hrs.open ? 'No shoots today' : 'Weekly off', hrs.open ? `${free} slots are free – share your booking link to fill them.` : 'Enjoy the day!')}</div>
        </div>

        <div class="card card-flush"><div class="card-head"><h3>🎨 Editing queue (${editing.length})</h3></div>
          <div class="list" style="margin-top:8px">${editing.length ? editing.slice(0, 8).map((b) => {
            const c = customerOf(b) || {};
            const late = b.editingDue && b.editingDue < today;
            return `<a class="item" href="#/booking/${b.id}"><div class="item-main"><b>${esc(c.name || '')}${c.babyName ? ' · 👶 ' + esc(c.babyName) : ''}</b><div class="item-sub">${esc(b.pkgName)} · shot ${esc(fmtDateShort(b.date))} · ${computeAmounts(b).photos} photos</div></div>
              <div class="item-side"><span class="badge ${late ? 'st-cancelled' : 'st-editing'}">${b.editingDue ? (late ? 'Overdue ' : 'Due ') + esc(fmtDateShort(b.editingDue)) : 'Editing'}</span></div></a>`;
          }).join('') : emptyState('✨', 'All caught up', 'Shoots marked “done” appear here until delivered.')}</div>
        </div>
      </div>

      <div class="stack">
        ${tomorrows.length ? `<div class="card"><div class="card-head"><h3>⏰ Tomorrow: ${tomorrows.length} shoot${tomorrows.length > 1 ? 's' : ''}</h3></div>
          <p class="muted">Send WhatsApp reminders so nobody forgets.</p><button class="btn btn-wa btn-block" data-remind>Send reminders</button></div>` : ''}

        ${unpaidDone.length ? `<div class="card card-flush"><div class="card-head"><h3>💰 Payment pending</h3><a class="btn btn-ghost btn-sm" href="#/accounts/outstanding">All ›</a></div>
          <div class="list" style="margin-top:8px">${unpaidDone.slice(0, 5).map((b) => bookingRow(b, { showDate: true })).join('')}</div></div>` : ''}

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
  q('[data-block]').onclick = () => blockSheet({ date: today });
  q('[data-expense]').onclick = () => expenseSheet();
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
  const body = `<div class="list">${list.map((b) => {
    const c = customerOf(b) || {};
    const sent = (b.notifications || []).some((n) => n.kind === 'reminder');
    return `<div class="item"><div class="item-main"><b>${esc(c.name || '')}</b><div class="item-sub">${esc(fmtTime(b.start))} · ${esc(b.pkgName)}</div></div>
      <button class="btn btn-sm ${sent ? '' : 'btn-wa'}" data-id="${b.id}" ${c.phone ? '' : 'disabled'}>${sent ? 'Sent ✓ again' : 'WhatsApp'}</button></div>`;
  }).join('')}</div>`;
  const sh = openSheet({ title: 'Tomorrow’s reminders', body });
  sh.el.querySelectorAll('[data-id]').forEach((btn) => (btn.onclick = () => {
    const b = db.bookings.find((x) => x.id === btn.dataset.id);
    openLink(waLink(customerOf(b).phone, messageFor('reminder', b)));
    logNotification(b, 'reminder', 'customer');
    btn.textContent = 'Sent ✓ again';
    btn.classList.remove('btn-wa');
  }));
}
