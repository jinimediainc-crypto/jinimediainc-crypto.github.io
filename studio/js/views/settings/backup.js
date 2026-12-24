import { addDays, todayStr } from '../../core/dates.js';
import { confirmDialog, download, formData, openSheet, shareOrDownload, toast } from '../../core/dom.js';
import { csv, sha256 } from '../../core/encode.js';
import { refresh } from '../../core/router.js';
import { db, exportJSON, flushNow, importJSON, resetAll, saveSettings } from '../../core/store.js';
import { audit } from '../../domain/auth.js';
import { computeAmounts, customerOf } from '../../domain/bookings.js';
import { ACTIVE_STATUSES } from '../../domain/schedule.js';
import { icsFor } from '../../services/notify.js';
import { loadSampleData } from '../../services/sample.js';

export function wireBackup(ctx) {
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

export function pinSheet() {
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
