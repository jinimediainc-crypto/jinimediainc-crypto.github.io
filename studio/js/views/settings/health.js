import { esc, toast } from '../../core/dom.js';
import { audit } from '../../domain/auth.js';
import { checkData, fixAll } from '../../domain/integrity.js';
import { reopen } from './reopen.js';

// ---------- data health ----------
const LEVEL = { error: ['⛔', 'danger-t'], warn: ['⚠️', 'warn-t'], info: ['ℹ️', 'muted'] };
export function healthHtml() {
  const r = checkData();
  const c = r.counts;
  const summary = `Checked ${c.customers} customers, ${c.bookings} bookings, ${c.payments} payments, ${c.documents} documents, ${c.packages} prepaid packages and ${c.vouchers} vouchers.`;
  if (!r.issues.length) return `<div class="stack" data-health><div class="alert alert-ok">✓ All records are linked correctly and every amount matches its accounting entry.</div><p class="muted">${summary}</p><div class="btn-row start"><button class="btn" data-health-run>Check again</button></div></div>`;
  return `<div class="stack" data-health>
    <div class="alert ${r.errors ? 'alert-danger' : ''}">${r.errors ? `⛔ ${r.errors} problem${r.errors > 1 ? 's' : ''} need attention` : '⚠️ A few things to tidy up'} · ${r.issues.length} finding${r.issues.length > 1 ? 's' : ''}${r.fixable ? `, ${r.fixable} can be fixed automatically` : ''}.</div>
    <div class="card card-flush">${r.issues.slice(0, 80).map((i) => `<div class="health-item"><span>${LEVEL[i.level][0]}</span><div class="spacer"><b class="${LEVEL[i.level][1]}">${esc(i.area)}</b> · ${esc(i.text)}${i.fix ? ' <span class="badge st-delivered">auto-fix</span>' : ''}</div>${i.href ? `<a class="btn btn-sm btn-ghost" href="${i.href}">Open</a>` : ''}</div>`).join('')}</div>
    <p class="muted">${summary} Take a backup before fixing.</p>
    <div class="btn-row start">${r.fixable ? `<button class="btn btn-primary" data-health-fix>Fix ${r.fixable} automatically</button>` : ''}<button class="btn" data-health-run>Check again</button></div>
  </div>`;
}
export function wireHealth(el) {
  const run = el.querySelector('[data-health-run]');
  if (run) run.onclick = () => { reopen('health'); toast('Checked'); };
  const fix = el.querySelector('[data-health-fix]');
  if (fix) fix.onclick = () => {
    const n = fixAll();
    audit('data.repair', `${n} automatic fixes`);
    toast(`${n} fix${n === 1 ? '' : 'es'} applied`);
    reopen('health');
  };
}
