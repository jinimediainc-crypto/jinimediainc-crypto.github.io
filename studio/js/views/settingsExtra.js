// Settings sections: Appearance, Invoices & documents, Data health check.
import { db, saveSettings } from '../store.js';
import { esc, toast, formData, num } from '../util.js';
import { ACCENTS, DEFAULT_ACCENT, isHex, setPrefs, applyTheme, resolved, palette, contrast } from '../theme.js';
import { DOC_PREFIX, fyOf } from '../docnum.js';
import { checkData, fixAll } from '../integrity.js';
import { can, audit } from '../auth.js';
import { refresh, go } from '../nav.js';

const reopen = (sec) => { const h = `settings?open=${sec}`; if (location.hash === `#/${h}`) refresh(); else go(h, { replace: true }); };

// ---------- appearance ----------
export function appearanceHtml() {
  const r = resolved();
  const brand = can('settings.manage');
  const p = palette(r.accent, r);
  const ratio = contrast(p['--primary'], p['--primary-ink']).toFixed(1);
  return `<div class="stack" data-appearance>
    <div class="field"><span>Theme (this device)</span><div class="seg" data-ap-mode>${[['system', '📱 Auto'], ['light', '☀️ Light'], ['dark', '🌙 Dark']].map(([k, l]) => `<button type="button" data-v="${k}" class="${r.mode === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>
    <div class="field"><span>Contrast (this device)</span><div class="seg" data-ap-contrast>${[['auto', 'Auto'], ['normal', 'Normal'], ['more', '◐ High contrast']].map(([k, l]) => `<button type="button" data-v="${k}" class="${r.contrastPref === k ? 'on' : ''}">${l}</button>`).join('')}</div>
      <span class="hint">High contrast uses darker text, thicker borders and stronger focus rings – easier in bright studio light and for older eyes.</span></div>
    ${brand ? `<div class="field"><span>Studio accent colour (all devices)</span>
      <div class="swatches">${ACCENTS.map(([hex, name]) => `<button type="button" class="swatch ${hex.toLowerCase() === r.accent.toLowerCase() ? 'on' : ''}" data-accent="${hex}" style="background:${hex}" title="${esc(name)}" aria-label="${esc(name)}"></button>`).join('')}
        <label class="swatch-custom"><input type="color" value="${esc(isHex(r.accent) ? r.accent : DEFAULT_ACCENT)}" data-custom aria-label="Custom colour"><span class="muted">Custom</span></label></div>
      <span class="hint">Pick your logo colour. It is automatically darkened or lightened just enough to keep text readable (WCAG ${r.high ? 'AAA 7:1' : 'AA 4.5:1'}).</span></div>` : ''}
    <div class="preview-row"><button type="button" class="btn btn-primary btn-sm">Primary</button><button type="button" class="btn btn-soft btn-sm">Soft</button><span class="badge badge-primary">Badge</span><span class="badge st-confirmed">Confirmed</span><span class="badge pay-unpaid">Unpaid</span><a href="#/settings?open=appearance">Link</a>
      <span class="muted">Button text contrast ${ratio}:1</span></div>
  </div>`;
}
export function wireAppearance(el) {
  const box = el.querySelector('[data-appearance]');
  if (!box) return;
  box.querySelectorAll('[data-ap-mode] button').forEach((b) => (b.onclick = () => { setPrefs({ mode: b.dataset.v }); reopen('appearance'); }));
  box.querySelectorAll('[data-ap-contrast] button').forEach((b) => (b.onclick = () => { setPrefs({ contrast: b.dataset.v === 'auto' ? undefined : b.dataset.v }); reopen('appearance'); }));
  const setAccent = (hex) => {
    saveSettings({ theme: { ...(db.settings.theme || {}), accent: hex } });
    applyTheme();
    audit('settings.change', `Accent colour ${hex}`);
    reopen('appearance');
  };
  box.querySelectorAll('[data-accent]').forEach((b) => (b.onclick = () => setAccent(b.dataset.accent)));
  const custom = box.querySelector('[data-custom]');
  if (custom) {
    custom.oninput = () => { for (const [k, v] of Object.entries(palette(custom.value, resolved()))) document.documentElement.style.setProperty(k, v); };
    custom.onchange = () => setAccent(custom.value.toLowerCase());
  }
}

// ---------- invoices & documents ----------
export function documentsSettingsHtml() {
  const s = db.settings;
  const d = s.docs || {};
  const fy = fyOf();
  return `<form class="form" data-sec="docs">
    <p class="muted">Used on estimates, invoices, cash memos and receipts. Numbers restart every financial year (April) and are never reused – e.g. ${esc((s.docPrefix || {}).invoice || DOC_PREFIX.invoice)}/${fy}/0001.</p>
    <div class="grid-2">${Object.entries({ estimate: 'Estimate prefix', invoice: 'Invoice prefix', cashmemo: 'Cash memo prefix', receipt: 'Receipt prefix' }).map(([k, l]) =>
      `<label class="field"><span>${l}</span><input name="p_${k}" value="${esc((s.docPrefix || {})[k] || '')}" placeholder="${DOC_PREFIX[k]}" maxlength="8" pattern="[A-Za-z0-9-]*"></label>`).join('')}</div>
    <label class="field"><span>Terms printed on documents</span><textarea name="terms" rows="3">${esc(d.terms || '')}</textarea></label>
    <div class="grid-2"><label class="field"><span>Footer line</span><input name="footer" value="${esc(d.footer || '')}"></label>
      <label class="field"><span>Signatory name</span><input name="signName" value="${esc(d.signName || '')}" placeholder="Authorised signatory"></label></div>
    <div class="grid-2"><label class="field"><span>Estimates valid for (days)</span><input name="estimateValidDays" type="number" min="1" max="365" value="${esc(d.estimateValidDays || 15)}"></label>
      <label class="check" style="align-self:end"><input type="checkbox" name="showQr" ${d.showQr !== false ? 'checked' : ''}> Print UPI QR for the amount due</label></div>
    <label class="check"><input type="checkbox" name="noShowUsesCredit" ${s.noShowUsesCredit !== false ? 'checked' : ''}> A no-show uses up a prepaid package session</label>
    <p class="muted">GSTIN, GST rate and UPI ID are under “Studio profile” and “Pricing”. With a GSTIN and a GST rate the invoice is titled <b>Tax Invoice</b> and shows CGST + SGST.</p>
    <div class="btn-row"><button class="btn btn-primary">Save</button></div>
  </form>`;
}
export function wireDocumentsSettings(el) {
  const f = el.querySelector('[data-sec=docs]');
  if (!f) return;
  f.onsubmit = (e) => {
    e.preventDefault();
    const v = formData(f);
    const docPrefix = {};
    for (const k of Object.keys(DOC_PREFIX)) { const x = String(v[`p_${k}`] || '').trim().toUpperCase().replace(/[^A-Z0-9-]/g, ''); if (x) docPrefix[k] = x; }
    saveSettings({
      docPrefix, noShowUsesCredit: !!v.noShowUsesCredit,
      docs: { ...db.settings.docs, terms: v.terms, footer: v.footer, signName: v.signName, estimateValidDays: num(v.estimateValidDays) || 15, showQr: !!v.showQr },
    });
    audit('settings.change', 'Invoices & documents');
    toast('Saved');
  };
}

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
