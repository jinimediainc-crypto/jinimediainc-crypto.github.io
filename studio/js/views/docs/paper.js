import { fmtDate, fmtDateShort } from '../../core/dates.js';
import { copyText, esc, toast } from '../../core/dom.js';
import { fmtMoney } from '../../core/format.js';
import { db } from '../../core/store.js';
import { modeLabel } from '../../domain/accounts.js';
import { can } from '../../domain/auth.js';
import { inWords } from '../../domain/documents.js';
import { openLink, qrSvg, upiLink, waLink } from '../../services/notify.js';

export const hasMoney = () => can('amounts.view');

// ---------- printable paper ----------
export function paperHtml(m) {
  const s = db.settings;
  const t = m.totals || {};
  const half = t.gstRate / 2;
  const split = s.gstin && t.gst > 0;
  const stamp = m.status === 'cancelled' ? '<span class="stamp cancelled">CANCELLED</span>' : m.paid || (m.showBalance && t.total > 0 && t.balance <= 0.5) ? '<span class="stamp paid">PAID</span>' : '';
  const showQr = s.docs?.showQr !== false && s.upiId && m.upiAmount > 0.5 && m.status !== 'cancelled';
  return `<div class="doc-wrap"><div class="doc print-area" style="--doc-accent:var(--primary)">
    <div class="doc-head">
      <div class="spacer"><h2>${esc(s.studioName)}</h2>
        <div class="muted">${esc(s.address || '')}</div>
        <div class="muted">${esc(s.shopPhone || s.ownerPhone || '')}${s.gstin ? ` · GSTIN ${esc(s.gstin)}` : ''}</div></div>
      <div><div class="doc-title">${esc(m.title)}</div>
        <div class="doc-meta"><span>No.</span><b>${esc(m.no)}</b><span>Date</span><span>${esc(fmtDate(m.date, { day: 'numeric', month: 'short', year: 'numeric' }))}</span>
        ${(m.meta || []).map(([k, v, kind]) => `<span>${esc(k)}</span><span>${esc(kind === 'date' ? fmtDate(v, { day: 'numeric', month: 'short', year: 'numeric' }) : v)}</span>`).join('')}</div></div>
    </div>
    <div class="doc-party"><div><b class="lbl">${m.type === 'receipt' ? 'Received from' : m.type === 'estimate' ? 'Prepared for' : 'Bill to'}</b>
      <b>${esc(m.party.name || '—')}</b>${m.party.phone ? `<br>${esc(m.party.phone)}` : ''}${m.party.baby ? `<br>Baby: ${esc(m.party.baby)}` : ''}${m.party.address ? `<br>${esc(m.party.address)}` : ''}${m.party.gstin ? `<br>GSTIN ${esc(m.party.gstin)}` : ''}</div>
      <div class="text-right">${stamp}</div></div>
    <table><thead><tr><th>#</th><th>Description</th><th class="r">Qty</th><th class="r">Rate</th><th class="r">Amount</th></tr></thead><tbody>
      ${m.lines.map((l, i) => `<tr><td>${i + 1}</td><td>${esc(l.desc)}${l.sub ? `<div class="muted">${esc(l.sub)}</div>` : ''}</td><td class="r">${esc(l.qty)}</td><td class="r">${fmtMoney(l.rate)}</td><td class="r">${fmtMoney(l.amount)}</td></tr>`).join('')}
    </tbody></table>
    <div class="doc-totals">
      ${t.discount || t.gst ? `<span>Subtotal</span><span class="r">${fmtMoney(t.subtotal)}</span>` : ''}
      ${t.discount ? `<span>Discount</span><span class="r">− ${fmtMoney(t.discount)}</span>` : ''}
      ${t.gst ? (split ? `<span>CGST @ ${half}%</span><span class="r">${fmtMoney(t.gst / 2)}</span><span>SGST @ ${half}%</span><span class="r">${fmtMoney(t.gst - t.gst / 2)}</span>` : `<span>GST @ ${t.gstRate}%</span><span class="r">${fmtMoney(t.gst)}</span>`) : ''}
      <span class="grand">${m.type === 'receipt' ? 'Amount received' : 'Total'}</span><span class="grand r">${fmtMoney(t.total)}</span>
      ${m.showBalance ? `<span>Paid</span><span class="r">${fmtMoney(t.paid)}</span><span><b>Balance due</b></span><span class="r"><b>${fmtMoney(Math.max(0, t.balance))}</b></span>` : ''}
      ${m.type === 'receipt' && m.receiptBalance != null ? `<span>Balance after this</span><span class="r">${fmtMoney(Math.max(0, m.receiptBalance))}</span>` : ''}
    </div>
    <div class="words">${esc(inWords(t.total))}</div>
    ${m.payments && m.payments.length ? `<table class="mt-3"><thead><tr><th>Receipt</th><th>Date</th><th>Mode</th><th class="r">Amount</th></tr></thead><tbody>
      ${m.payments.map((p) => `<tr><td>${esc(p.receiptNo || '—')}</td><td>${esc(fmtDateShort(p.date))}</td><td>${esc(modeLabel(p.mode))}${p.ref ? ' · ' + esc(p.ref) : ''}</td><td class="r">${fmtMoney(p.amount)}</td></tr>`).join('')}</tbody></table>` : ''}
    ${showQr ? `<div class="row mt-3"><div style="width:110px">${qrSvg(upiLink(m.upiAmount, m.upiNote), 110)}</div><div class="muted">Scan with any UPI app to pay ${fmtMoney(m.upiAmount)}<br>UPI: ${esc(s.upiId)}</div></div>` : ''}
    ${m.notes ? `<p class="mt-3">${esc(m.notes)}</p>` : ''}
    ${m.type !== 'receipt' && s.docs?.terms ? `<div class="terms"><b>Terms</b>\n${esc(s.docs.terms)}</div>` : ''}
    <div class="sign">For <b>${esc(s.studioName)}</b><br><br>${esc(s.docs?.signName || 'Authorised signatory')}</div>
    ${s.docs?.footer ? `<p class="muted text-center mt-3">${esc(s.docs.footer)}</p>` : ''}
  </div></div>`;
}

export function paperText(m) {
  const s = db.settings;
  const t = m.totals;
  const lines = m.lines.map((l) => `• ${l.desc}${l.qty > 1 ? ` (${l.qty} × ${fmtMoney(l.rate)})` : ''}: ${fmtMoney(l.amount)}`);
  return [`*${s.studioName}* – ${m.title.toLowerCase().replace(/^./, (c) => c.toUpperCase())} ${m.no}`, `Date: ${fmtDate(m.date)}`, '', ...lines,
    t.discount ? `Discount: − ${fmtMoney(t.discount)}` : '', t.gst ? `GST ${t.gstRate}%: ${fmtMoney(t.gst)}` : '',
    `*${m.type === 'receipt' ? 'Received' : 'Total'}: ${fmtMoney(t.total)}*`,
    m.showBalance ? `Paid: ${fmtMoney(t.paid)}\n*Balance: ${fmtMoney(Math.max(0, t.balance))}*` : '',
    m.type === 'estimate' && m.meta?.[0] ? `Valid till ${fmtDate(m.meta[0][1])}` : '',
    m.upiAmount > 0.5 && s.upiId ? `Pay by UPI: ${upiLink(m.upiAmount, m.upiNote)}` : '',
    s.docs?.footer || ''].filter((x) => x !== '').join('\n');
}

export function wirePaperActions(el, m, phone, onShared = null) {
  const pr = el.querySelector('[data-print]');
  if (pr) pr.onclick = () => window.print();
  const wa = el.querySelector('[data-wa]');
  if (wa) wa.onclick = () => { openLink(waLink(phone, paperText(m))); onShared && onShared(); };
  const cp = el.querySelector('[data-copy]');
  if (cp) cp.onclick = async () => { await copyText(paperText(m)); toast('Copied'); };
}
export const paperButtons = (phone) => `<button class="btn" data-copy>Copy text</button>${phone && can('customers.contact') ? '<button class="btn btn-wa" data-wa>WhatsApp</button>' : ''}<button class="btn btn-primary" data-print>Print / PDF</button>`;
