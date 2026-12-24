import { esc, formData, toast } from '../../core/dom.js';
import { num } from '../../core/format.js';
import { db, saveSettings } from '../../core/store.js';
import { audit } from '../../domain/auth.js';
import { DOC_PREFIX, fyOf } from '../../domain/docnum.js';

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
