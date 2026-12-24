import { db, saveSettings, exportJSON, importJSON, resetAll, flushNow, DEFAULT_TEMPLATES } from '../store.js';
import { esc, todayStr, toast, confirmDialog, openSheet, formData, options, sha256, shareOrDownload, copyText, download, csv, addDays, num } from '../util.js';
import { TEMPLATE_INFO, VARS, fill, qrSvg, openLink, icsFor, vars as varsFor } from '../notify.js';
import { computeAmounts, customerOf } from '../bookings.js';
import { ACTIVE_STATUSES } from '../schedule.js';
import { bookingLinkUrl } from '../bookingLink.js';
import { canPromptInstall, promptInstall, isStandalone, installHelpHtml } from '../pwa.js';
import { loadSampleData } from '../sample.js';
import { refresh } from '../nav.js';
import { lockNow } from '../lock.js';
import { can, rbacOn, currentUser, audit } from '../auth.js';
import { teamSectionHtml, wireTeam, myAccountHtml, wireMyAccount } from './team.js';
import { messagingSectionHtml, wireMessaging } from './messagingSettings.js';
import { appearanceHtml, wireAppearance, documentsSettingsHtml, wireDocumentsSettings, healthHtml, wireHealth } from './settingsExtra.js';

export const APP_VERSION = '1.2.0';
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const card = (id, icon, title, body, open = false) =>
  `<details class="guide" id="s-${id}" ${open ? 'open' : ''}><summary><span>${icon}</span>${esc(title)}</summary><div class="g-body">${body}</div></details>`;

export function settingsView(ctx) {
  const s = db.settings;
  const open = ctx.query.open || '';
  ctx.title('Settings');

  const profile = `<form class="form" data-sec="profile">
    <label class="field"><span>Studio name</span><input name="studioName" value="${esc(s.studioName)}" required></label>
    <div class="grid-2"><label class="field"><span>Owner name</span><input name="ownerName" value="${esc(s.ownerName)}"></label>
    <label class="field"><span>Country code</span><input name="countryCode" value="${esc(s.countryCode)}" inputmode="numeric" maxlength="4"></label></div>
    <div class="grid-2"><label class="field"><span>Owner WhatsApp</span><input name="ownerPhone" type="tel" value="${esc(s.ownerPhone)}" placeholder="98xxxxxxxx"><span class="hint">Gets new-booking alerts</span></label>
    <label class="field"><span>Shop / reception WhatsApp</span><input name="shopPhone" type="tel" value="${esc(s.shopPhone)}"><span class="hint">Gets studio-prep alerts & customer requests</span></label></div>
    <label class="field"><span>Studio address</span><textarea name="address" rows="2">${esc(s.address)}</textarea></label>
    <div class="grid-2"><label class="field"><span>Google Maps link</span><input name="mapLink" type="url" value="${esc(s.mapLink)}" placeholder="https://maps.app.goo.gl/…"></label>
    <label class="field"><span>Google review link</span><input name="reviewLink" type="url" value="${esc(s.reviewLink)}"></label></div>
    <label class="field"><span>GSTIN (optional)</span><input name="gstin" value="${esc(s.gstin)}"></label>
    <div class="btn-row"><button class="btn btn-primary">Save profile</button></div></form>`;

  const hours = `<form class="form" data-sec="hours">
    <div class="table-wrap"><table class="table"><thead><tr><th>Day</th><th>Open</th><th>From</th><th>To</th></tr></thead><tbody>
    ${[1, 2, 3, 4, 5, 6, 0].map((d) => `<tr><td>${DAYS[d]}</td><td><input type="checkbox" name="open_${d}" ${s.hours[d].open ? 'checked' : ''}></td><td><input type="time" name="start_${d}" value="${esc(s.hours[d].start)}"></td><td><input type="time" name="end_${d}" value="${esc(s.hours[d].end)}"></td></tr>`).join('')}
    </tbody></table></div>
    <fieldset><legend>Daily blocked time</legend>
      <label class="check"><input type="checkbox" name="lunch_en" ${s.lunchBlock.enabled ? 'checked' : ''}> 🍱 Lunch break</label>
      <div class="grid-2"><input type="time" name="lunch_s" value="${esc(s.lunchBlock.start)}" aria-label="Lunch from"><input type="time" name="lunch_e" value="${esc(s.lunchBlock.end)}" aria-label="Lunch to"></div>
      <label class="check"><input type="checkbox" name="edit_en" ${s.editBlock.enabled ? 'checked' : ''}> 🎨 Editing time (never bookable)</label>
      <div class="grid-2"><input type="time" name="edit_s" value="${esc(s.editBlock.start)}" aria-label="Editing from"><input type="time" name="edit_e" value="${esc(s.editBlock.end)}" aria-label="Editing to"></div>
      <p class="muted">For one-off blocks (holiday, outdoor shoot) use Calendar → ⛔ Block.</p>
    </fieldset>
    <div class="grid-2">
      <label class="field"><span>Slot interval (min)</span><select name="slotMinutes">${options([15, 30, 45, 60], s.slotMinutes)}</select></label>
      <label class="field"><span>Buffer between shoots (min)</span><select name="bufferMinutes">${options([0, 10, 15, 20, 30, 45, 60], s.bufferMinutes)}</select></label>
    </div>
    <div class="grid-2">
      <label class="field"><span>Default shoot length (min)</span><input type="number" name="defaultDuration" min="15" step="15" value="${esc(s.defaultDuration)}"></label>
      <label class="field"><span>Deliver photos within (days)</span><input type="number" name="editingDays" min="1" value="${esc(s.editingDays)}"></label>
    </div>
    <div class="btn-row"><button class="btn btn-primary">Save hours</button></div></form>`;

  const pricing = `<form class="form" data-sec="pricing">
    <label class="field"><span>Base price per edited photo (₹)</span><input type="number" name="perPhotoPrice" min="0" value="${esc(s.perPhotoPrice)}"></label>
    <div class="grid-2"><label class="field"><span>Advance to confirm</span><select name="advanceType">${options([['percent', '% of total'], ['fixed', 'Fixed amount (₹)']], s.advanceType)}</select></label>
    <label class="field"><span>Advance value</span><input type="number" name="advanceValue" min="0" value="${esc(s.advanceValue)}"></label></div>
    <div class="grid-2"><label class="field"><span>UPI ID</span><input name="upiId" value="${esc(s.upiId)}" placeholder="studio@okhdfcbank"></label>
    <label class="field"><span>UPI payee name</span><input name="upiName" value="${esc(s.upiName)}"></label></div>
    <div class="grid-2"><label class="field"><span>GST % on bookings</span><select name="gstRate">${options([[0, 'No GST'], [5, '5%'], [12, '12%'], [18, '18%']], s.gstRate)}</select><span class="hint">Only if GST-registered</span></label>
    <label class="field"><span>Payroll per-day basis</span><select name="payrollBasis">${options([['calendar', 'Days in month'], ['30', '30 days'], ['26', '26 working days']], s.payrollBasis)}</select></label></div>
    <div class="btn-row"><button class="btn btn-primary">Save pricing</button></div></form>`;

  const tplKeys = Object.keys(TEMPLATE_INFO);
  const templates = `<div class="form" data-sec="templates">
    <label class="field"><span>Template</span><select data-tpl>${options(tplKeys.map((k) => [k, `${TEMPLATE_INFO[k].label} → ${TEMPLATE_INFO[k].to}`]), 'confirm')}</select></label>
    <textarea rows="10" data-tpltext></textarea>
    <div class="row-wrap">${VARS.map((v) => `<button type="button" class="badge" data-var="${v}" style="border:0;cursor:pointer">{${v}}</button>`).join('')}</div>
    <div class="field"><span>Preview (sample booking)</span><pre data-preview style="white-space:pre-wrap;background:var(--surface-2);padding:12px;border-radius:10px;margin:0;font:inherit;font-size:14px"></pre></div>
    <div class="btn-row"><button type="button" class="btn btn-ghost" data-tplreset>Reset to default</button><button type="button" class="btn btn-primary" data-tplsave>Save template</button></div></div>`;

  const link = `<div class="stack">
    <p>Share this link on Instagram, WhatsApp status or Google Business profile. Customers pick a package, date and time, and their request comes to the shop WhatsApp with a one-tap import link.</p>
    ${!(s.shopPhone || s.ownerPhone) ? '<div class="alert">Add a shop or owner WhatsApp number in Studio profile first.</div>' : ''}
    <div class="btn-row start"><button class="btn btn-primary" data-link="copy">Copy link</button><button class="btn btn-wa" data-link="wa">Share on WhatsApp</button><button class="btn" data-link="open">Open</button><button class="btn" data-link="qr">Show QR for counter</button></div>
    <p class="muted">Re-share the link after you change packages or hours – the link carries them.</p></div>`;

  const security = rbacOn() ? `<div class="stack"><p>🔐 Staff logins are on – everyone signs in with their own PIN (see Team & roles). The single app PIN is not used.</p></div>` : `<div class="stack">
    <p>${s.pinHash ? '🔒 App PIN is <b>on</b>. The app asks for it every time it opens.' : 'Protect accounts & payroll with a 4-digit PIN.'}</p>
    <div class="btn-row start"><button class="btn btn-primary" data-pin="set">${s.pinHash ? 'Change PIN' : 'Set PIN'}</button>${s.pinHash ? '<button class="btn" data-pin="lock">Lock now</button><button class="btn btn-danger-ghost" data-pin="off">Remove PIN</button>' : ''}</div></div>`;

  const backup = `<div class="stack">
    <p>All data is stored <b>on this device</b> (works offline). Take a backup weekly and keep it in Google Drive / email. Restore it on a new phone.</p>
    <p class="muted">${s.lastBackup ? `Last backup: ${esc(new Date(s.lastBackup).toLocaleString('en-IN'))}` : 'No backup taken yet.'}</p>
    <div class="btn-row start"><button class="btn btn-primary" data-bk="export">⬇ Backup now</button><label class="btn">⬆ Restore backup<input type="file" accept=".json,application/json" data-bk="import" hidden></label></div>
    <hr><h3 style="font-size:15px">Exports</h3>
    <div class="btn-row start"><button class="btn" data-bk="ics">📆 Upcoming bookings → calendar (.ics)</button><button class="btn" data-bk="csv">📄 Bookings (CSV / Excel)</button><button class="btn" data-bk="custcsv">👶 Customers (CSV)</button></div>
    <hr><h3 style="font-size:15px">Demo & reset</h3>
    <div class="btn-row start"><button class="btn" data-bk="sample">Load sample data</button><button class="btn btn-danger-ghost" data-bk="reset">Erase everything</button></div></div>`;

  const install = `<div class="stack">${isStandalone() ? '<div class="alert alert-ok">✓ You are using the installed app.</div>' : ''}
    ${canPromptInstall() ? '<button class="btn btn-primary" data-install>📲 Install app</button>' : ''}${installHelpHtml()}</div>`;

  const S = can('settings.manage'), T = can('team.manage'), D = can('data.manage');
  const me = rbacOn() && currentUser();
  ctx.el.innerHTML = `<div class="stack" style="max-width:820px">
    ${me ? card('account', '👤', 'My account', myAccountHtml(), open === 'account' || (!open && !S)) : ''}
    ${S ? card('profile', '🏪', 'Studio profile & WhatsApp numbers', profile, open === 'profile' || !open) : ''}
    ${S ? card('hours', '🕘', 'Working hours & time blocks', hours, open === 'hours') : ''}
    ${S ? card('pricing', '💰', 'Pricing, advance, UPI & payroll', pricing, open === 'pricing') : ''}
    ${S ? card('messaging', '🤖', 'Messaging & automation (WhatsApp link / Business API)', messagingSectionHtml(), open === 'messaging') : ''}
    ${S ? card('templates', '💬', 'WhatsApp message templates', templates, open === 'templates') : ''}
    ${S ? card('docs', '🧾', 'Invoices, receipts & numbering', documentsSettingsHtml(), open === 'docs') : ''}
    ${S ? card('link', '🔗', 'Customer booking link', link, open === 'link') : ''}
    ${T ? card('team', '🔐', 'Team & roles (staff logins, permissions)', teamSectionHtml(), open === 'team') : ''}
    ${S && !rbacOn() ? card('security', '🔒', 'App lock (PIN)', security, open === 'security') : ''}
    ${D ? card('backup', '💾', 'Backup, restore & export', backup, open === 'backup') : ''}
    ${D ? card('health', '🩺', 'Data health check (links & accounts)', open === 'health' ? healthHtml() : '<div data-health-lazy><button class="btn" data-health-open>Run check</button></div>', open === 'health') : ''}
    ${card('appearance', '🎨', 'Appearance (colour, dark mode, contrast)', appearanceHtml(), open === 'appearance')}
    ${card('install', '📲', 'Install on phone / computer', install, open === 'install')}
    ${!S && !T && !D ? '<p class="muted">Studio settings are managed by the owner.</p>' : ''}
    <p class="muted" style="text-align:center">Studio Desk v${APP_VERSION} · data on this device · <a href="#/help">Guide</a></p>
  </div>`;

  if (open) setTimeout(() => ctx.el.querySelector(`#s-${open}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);

  wireMyAccount(ctx.el);
  wireTeam(ctx.el);
  wireMessaging(ctx.el);
  wireAppearance(ctx.el);
  if (S) wireDocumentsSettings(ctx.el);
  if (D) {
    wireHealth(ctx.el);
    const ho = ctx.el.querySelector('[data-health-open]');
    if (ho) ho.onclick = () => { const box = ctx.el.querySelector('[data-health-lazy]'); box.outerHTML = healthHtml(); wireHealth(ctx.el); };
  }
  if (S) wireStudioSettings(ctx);
  if (D) wireBackup(ctx);
  const inst = ctx.el.querySelector('[data-install]');
  if (inst) inst.onclick = async () => { if (await promptInstall()) { saveSettings({ installed: true }); toast('Installed 🎉'); refresh(); } };
}

function wireStudioSettings(ctx) {
  // profile
  ctx.el.querySelector('[data-sec=profile]').onsubmit = (e) => {
    e.preventDefault();
    const d = formData(e.target);
    if (!d.studioName) return toast('Studio name is required', 'err');
    saveSettings(d); document.getElementById('brand-name').textContent = d.studioName; audit('settings.change', 'Studio profile'); toast('Profile saved');
  };
  // hours
  ctx.el.querySelector('[data-sec=hours]').onsubmit = (e) => {
    e.preventDefault();
    const d = formData(e.target);
    const hoursObj = {};
    for (const day of [0, 1, 2, 3, 4, 5, 6]) {
      if (d[`end_${day}`] <= d[`start_${day}`] && d[`open_${day}`]) return toast(`${DAYS[day]}: closing must be after opening`, 'err');
      hoursObj[day] = { open: d[`open_${day}`], start: d[`start_${day}`], end: d[`end_${day}`] };
    }
    saveSettings({
      hours: hoursObj,
      lunchBlock: { enabled: d.lunch_en, start: d.lunch_s, end: d.lunch_e },
      editBlock: { enabled: d.edit_en, start: d.edit_s, end: d.edit_e },
      slotMinutes: Number(d.slotMinutes), bufferMinutes: Number(d.bufferMinutes), defaultDuration: num(d.defaultDuration) || 60, editingDays: num(d.editingDays) || 3,
      hoursReviewed: true,
    });
    audit('settings.change', 'Working hours & time blocks');
    toast('Hours saved');
  };
  // pricing
  ctx.el.querySelector('[data-sec=pricing]').onsubmit = (e) => {
    e.preventDefault();
    const d = formData(e.target);
    const before = db.settings.perPhotoPrice;
    saveSettings({ ...d, perPhotoPrice: num(d.perPhotoPrice), advanceValue: num(d.advanceValue), gstRate: Number(d.gstRate) });
    audit('settings.change', `Pricing${before !== num(d.perPhotoPrice) ? `: per photo ₹${before} → ₹${num(d.perPhotoPrice)}` : ''}`);
    toast('Pricing saved');
  };
  // templates
  const sel = ctx.el.querySelector('[data-tpl]'), ta = ctx.el.querySelector('[data-tpltext]'), pre = ctx.el.querySelector('[data-preview]');
  const sample = db.bookings.find((b) => b.status !== 'cancelled');
  const preview = () => {
    const v = sample ? null : { customer: 'Priya', baby: 'Aarav', baby_age: '(6 months)', date: 'Sat, 2 Jan 2027', time: '11:00 AM', end_time: '12:00 PM', package: 'Newborn Session', photos: 8, amount: '₹4,999', paid: '₹1,500', balance: '₹3,499', advance_due: '₹1,500', booking_no: 'BK-0001', studio: db.settings.studioName, address: db.settings.address, map: db.settings.mapLink, upi: db.settings.upiId, upi_link: 'upi://pay?…', calendar_link: 'https://calendar.google.com/…', review_link: db.settings.reviewLink, status: 'Confirmed', notes: '-', phone: '98xxxxxx10', owner: db.settings.ownerName, milestone: '6 months' };
    pre.textContent = sample ? fill(ta.value, { ...varsFor(sample), milestone: '6 months' }) : fill(ta.value, v);
  };
  const loadTpl = () => { ta.value = db.settings.templates[sel.value] || ''; preview(); };
  sel.onchange = loadTpl; ta.oninput = preview; loadTpl();
  ctx.el.querySelectorAll('[data-var]').forEach((b) => (b.onclick = () => {
    const pos = ta.selectionStart ?? ta.value.length;
    ta.value = ta.value.slice(0, pos) + `{${b.dataset.var}}` + ta.value.slice(ta.selectionEnd ?? pos);
    ta.focus(); preview();
  }));
  ctx.el.querySelector('[data-tplsave]').onclick = () => { saveSettings({ templates: { ...db.settings.templates, [sel.value]: ta.value } }); audit('settings.change', `Template: ${TEMPLATE_INFO[sel.value].label}`); toast('Template saved'); };
  ctx.el.querySelector('[data-tplreset]').onclick = () => { ta.value = DEFAULT_TEMPLATES[sel.value]; preview(); };
  // booking link
  ctx.el.querySelectorAll('[data-link]').forEach((b) => (b.onclick = () => {
    const url = bookingLinkUrl();
    const a = b.dataset.link;
    if (a === 'copy') copyText(url);
    else if (a === 'open') openLink(url);
    else if (a === 'wa') openLink(`https://wa.me/?text=${encodeURIComponent(`📸 Book your baby's photoshoot with ${db.settings.studioName}:\n${url}`)}`);
    else openSheet({ title: 'Scan to book', body: `<div class="qr print-area">${qrSvg(url, 320)}</div><p class="muted" style="text-align:center;margin-top:8px">Print and keep at the counter</p><div class="btn-row"><button class="btn btn-primary" onclick="window.print()">Print</button></div>` });
  }));
  // security
  ctx.el.querySelectorAll('[data-pin]').forEach((b) => (b.onclick = async () => {
    const a = b.dataset.pin;
    if (a === 'lock') return lockNow();
    if (a === 'off') { if (await confirmDialog('Remove the app PIN?', { ok: 'Remove' })) { saveSettings({ pinHash: '' }); toast('PIN removed'); refresh(); } return; }
    pinSheet();
  }));
}

function wireBackup(ctx) {
  ctx.el.querySelectorAll('[data-bk]').forEach((el) => {
    const a = el.dataset.bk;
    if (a === 'import') { el.onchange = () => restore(el.files[0]); return; }
    el.onclick = async () => {
      if (a === 'export') {
        await flushNow();
        const r = await shareOrDownload(`studio-desk-backup-${todayStr()}.json`, exportJSON(), 'application/json', 'Studio Desk backup');
        if (r !== 'cancelled') { saveSettings({ lastBackup: new Date().toISOString() }); audit('data.backup', 'Backup file created'); toast('Backup ready ✓'); refresh(); }
      } else if (a === 'ics') {
        const list = db.bookings.filter((b) => b.date >= addDays(todayStr(), -1) && ACTIVE_STATUSES.includes(b.status) && b.status !== 'delivered');
        if (!list.length) return toast('No upcoming bookings');
        shareOrDownload('studio-bookings.ics', icsFor(list, { audience: 'owner' }), 'text/calendar');
      } else if (a === 'csv') {
        const rows = [['Booking', 'Date', 'Start', 'End', 'Status', 'Customer', 'Phone', 'Baby', 'Package', 'Photos', 'Total', 'Paid', 'Balance', 'Notes']];
        db.bookings.slice().sort((x, y) => x.date.localeCompare(y.date)).forEach((b) => { const c = customerOf(b) || {}; const m = computeAmounts(b); rows.push([b.no, b.date, b.start, b.end, b.status, c.name, c.phone, c.babyName, b.pkgName, m.photos, m.total, m.paid, m.balance, b.notes]); });
        download(`bookings-${todayStr()}.csv`, csv(rows), 'text/csv');
      } else if (a === 'custcsv') {
        const rows = [['Name', 'Phone', 'Email', 'Baby', 'DOB', 'Notes']];
        db.customers.forEach((c) => rows.push([c.name, c.phone, c.email, c.babyName, c.babyDob, c.notes]));
        download(`customers-${todayStr()}.csv`, csv(rows), 'text/csv');
      } else if (a === 'sample') {
        if (await confirmDialog('Add sample customers, bookings, staff and accounts so you can explore? You can erase everything later.', { ok: 'Load sample' })) { loadSampleData(); toast('Sample data loaded'); location.hash = '#/home'; }
      } else if (a === 'reset') {
        if (await confirmDialog('Erase ALL bookings, customers, accounts, staff and settings on this device? Take a backup first. This cannot be undone.', { ok: 'Erase everything', danger: true })) {
          resetAll(); await flushNow(); location.hash = '#/home'; location.reload();
        }
      }
    };
  });
}


async function restore(file) {
  if (!file) return;
  const text = await file.text();
  try {
    const data = JSON.parse(text);
    const n = (data.bookings || []).length;
    if (!(await confirmDialog(`Restore backup from ${data.exportedAt ? new Date(data.exportedAt).toLocaleString('en-IN') : 'file'} with ${n} bookings? Current data on this device will be replaced.`, { ok: 'Restore', danger: true }))) return;
    importJSON(text);
    audit('data.restore', `Backup from ${data.exportedAt || 'file'} restored`);
    await flushNow();
    toast('Backup restored');
    setTimeout(() => location.reload(), 600);
  } catch (e) { toast(e.message || 'Invalid backup file', 'err'); }
}

function pinSheet() {
  const sh = openSheet({ title: 'Set app PIN', body: `<form class="form">
    <label class="field"><span>New PIN (4–6 digits)</span><input name="p1" type="password" inputmode="numeric" pattern="[0-9]{4,6}" maxlength="6" autocomplete="new-password" required></label>
    <label class="field"><span>Repeat PIN</span><input name="p2" type="password" inputmode="numeric" maxlength="6" autocomplete="new-password" required></label>
    <p class="muted">If you forget the PIN you will need your backup file to recover data on a fresh install.</p>
    <div class="btn-row"><button class="btn btn-primary">Save PIN</button></div></form>` });
  sh.el.querySelector('form').onsubmit = async (e) => {
    e.preventDefault();
    const { p1, p2 } = formData(e.target);
    if (!/^\d{4,6}$/.test(p1)) return toast('PIN must be 4–6 digits', 'err');
    if (p1 !== p2) return toast('PINs do not match', 'err');
    saveSettings({ pinHash: await sha256('studio-desk:' + p1), pinLength: p1.length });
    sh.close(); toast('PIN set 🔒'); refresh();
  };
}

