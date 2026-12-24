import { todayStr } from '../../core/dates.js';
import { esc, formData, openSheet, toast } from '../../core/dom.js';
import { fmtMoney, num } from '../../core/format.js';
import { db } from '../../core/store.js';
import { PAY_MODES } from '../../domain/accounts.js';
import { addPayment, computeAmounts } from '../../domain/bookings.js';
import { qrSvg, upiLink } from '../../services/notify.js';
import { settlementRows, summaryBox } from '../../ui/money.js';
import { onSeg, seg } from '../../ui/seg.js';

// ---------- payment ----------
export function paymentSheet(b, onDone) {
  const a = computeAmounts(b);
  const def = a.advanceDue > 0 ? a.advanceDue : Math.max(0, a.balance);
  const s = db.settings;
  const body = `<form class="form">
    ${summaryBox(settlementRows(a))}
    <label class="field"><span>Amount received</span><input name="amount" type="number" inputmode="decimal" min="1" step="any" value="${def || ''}" required></label>
    <div class="field"><span>Mode</span>${seg('mode', PAY_MODES, PAY_MODES[s.upiId ? 1 : 0][0])}</div>
    <div class="grid-2">
      <label class="field"><span>Date</span><input name="date" type="date" value="${todayStr()}" required></label>
      <label class="field"><span>Ref / UTR (optional)</span><input name="ref" placeholder="UPI txn id"></label>
    </div>
    <label class="field"><span>Note (optional)</span><input name="note" placeholder="Advance, final payment…"></label>
    <div data-qr class="${s.upiId ? '' : 'hidden'}"><div class="qr"></div><p class="muted text-center mt-2">Customer scans with any UPI app · ${esc(s.upiId)}</p></div>
    <div class="btn-row"><button type="button" class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-primary">Save payment</button></div>
  </form>`;
  const sh = openSheet({ title: `Receive payment · ${b.no}`, body });
  const f = sh.el.querySelector('form');
  let mode = s.upiId ? 'upi' : 'cash';
  const qrBox = sh.el.querySelector('[data-qr]');
  const drawQr = () => {
    if (!s.upiId) return;
    qrBox.classList.toggle('hidden', mode !== 'upi');
    const amt = num(f.amount.value);
    qrBox.querySelector('.qr').innerHTML = qrSvg(upiLink(amt, b.no));
  };
  drawQr();
  f.amount.oninput = drawQr;
  onSeg(sh.el, 'mode', (v) => { mode = v; drawQr(); });
  f.onsubmit = (e) => {
    e.preventDefault();
    const d = formData(f);
    try {
      addPayment(b, { ...d, mode });
      sh.close();
      toast(`Payment of ${fmtMoney(d.amount)} saved`);
      onDone && onDone(); // the receipt is sent by the "Payment receipt" automation rule
    } catch (err) { toast(err.message, 'err'); }
  };
}
