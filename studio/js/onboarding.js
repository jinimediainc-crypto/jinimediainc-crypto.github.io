// First-run setup wizard.
import { db, saveSettings } from './store.js';
import { esc, formData, options, toast } from './util.js';
import { seedPackages, loadSampleData } from './sample.js';
import { installHelpHtml } from './pwa.js';

const DAYS = [['-1', 'No weekly off'], ['0', 'Sunday'], ['1', 'Monday'], ['2', 'Tuesday'], ['3', 'Wednesday'], ['4', 'Thursday'], ['5', 'Friday'], ['6', 'Saturday']];

export function runOnboarding() {
  return new Promise((resolve) => {
    const s = db.settings;
    const root = document.getElementById('overlay-root');
    const el = document.createElement('div');
    el.className = 'overlay';
    root.appendChild(el);
    let step = 0;
    const off = Object.keys(s.hours).find((d) => !s.hours[d].open) ?? '-1';

    const steps = [
      () => `<div class="hero-ico">📸</div><h2>Welcome to Studio Desk</h2>
        <p class="muted">Bookings, time blocking, WhatsApp alerts, payments, accounts and payroll for your baby & kids photo studio. Let's set it up in 1 minute.</p>
        <form class="form">
          <label class="field"><span>Studio name *</span><input name="studioName" value="${esc(s.studioName === 'My Baby Studio' ? '' : s.studioName)}" placeholder="e.g. Little Moments Studio" required></label>
          <label class="field"><span>Owner name</span><input name="ownerName" value="${esc(s.ownerName)}"></label>
          <div class="grid-2"><label class="field"><span>Owner WhatsApp</span><input name="ownerPhone" type="tel" inputmode="tel" value="${esc(s.ownerPhone)}" placeholder="10-digit mobile"></label>
          <label class="field"><span>Shop / reception WhatsApp</span><input name="shopPhone" type="tel" inputmode="tel" value="${esc(s.shopPhone)}"></label></div>
          <label class="field"><span>Studio address</span><input name="address" value="${esc(s.address)}"></label>
          <div class="btn-row"><button class="btn btn-primary btn-block">Next →</button></div></form>`,
      () => `<div class="hero-ico">🕘</div><h2>Working hours</h2>
        <p class="muted">Shoots are booked only inside these hours. Your evening editing time is blocked automatically so nobody books it.</p>
        <form class="form">
          <div class="grid-2"><label class="field"><span>Studio opens</span><input type="time" name="start" value="${esc(s.hours[1].start)}"></label>
          <label class="field"><span>Last shoot ends</span><input type="time" name="end" value="${esc(s.hours[1].end)}"></label></div>
          <label class="field"><span>Weekly off</span><select name="off">${options(DAYS, off)}</select></label>
          <fieldset><legend>🎨 Editing time (blocked)</legend><div class="grid-2"><input type="time" name="edit_s" value="${esc(s.editBlock.start)}" aria-label="Editing from"><input type="time" name="edit_e" value="${esc(s.editBlock.end)}" aria-label="Editing to"></div></fieldset>
          <label class="check"><input type="checkbox" name="lunch" ${s.lunchBlock.enabled ? 'checked' : ''}> Block lunch ${esc(s.lunchBlock.start)}–${esc(s.lunchBlock.end)}</label>
          <div class="grid-2"><label class="field"><span>Gap between shoots</span><select name="buffer">${options([[0, 'None'], [10, '10 min'], [15, '15 min'], [30, '30 min']], s.bufferMinutes)}</select></label>
          <label class="field"><span>Slot every</span><select name="slot">${options([[15, '15 min'], [30, '30 min'], [60, '1 hour']], s.slotMinutes)}</select></label></div>
          <div class="btn-row"><button type="button" class="btn btn-ghost" data-back>← Back</button><span class="spacer"></span><button class="btn btn-primary">Next →</button></div></form>`,
      () => `<div class="hero-ico">💰</div><h2>Pricing & payments</h2>
        <p class="muted">You can create monthly and festival packages later in Packages.</p>
        <form class="form">
          <label class="field"><span>Price per edited photo (₹)</span><input type="number" name="perPhotoPrice" min="0" value="${esc(s.perPhotoPrice)}"></label>
          <label class="field"><span>Advance to confirm a booking (%)</span><input type="number" name="advanceValue" min="0" max="100" value="${esc(s.advanceType === 'percent' ? s.advanceValue : 30)}"></label>
          <label class="field"><span>UPI ID for payments (optional)</span><input name="upiId" value="${esc(s.upiId)}" placeholder="yourname@okaxis"><span class="hint">Shows a scan-to-pay QR and adds the UPI ID to WhatsApp payment messages.</span></label>
          <div class="btn-row"><button type="button" class="btn btn-ghost" data-back>← Back</button><span class="spacer"></span><button class="btn btn-primary">Next →</button></div></form>`,
      () => `<div class="hero-ico">🎉</div><h2>You're all set!</h2>
        <p>We added ready-made packages (Per photo, Newborn, Milestone, Monthly plan, Christmas, Diwali, Janmashtami) – edit them anytime.</p>
        <details class="guide" style="margin:12px 0"><summary>📲 Install on your phone</summary><div class="g-body">${installHelpHtml()}</div></details>
        <div class="stack">
          <button class="btn btn-primary btn-block" data-finish="fresh">Start using my studio</button>
          <button class="btn btn-block" data-finish="sample">Explore with sample data first</button>
          <button type="button" class="btn btn-ghost btn-block" data-back>← Back</button>
        </div>`,
    ];

    const render = () => {
      el.innerHTML = `<div class="overlay-card card"><div class="wiz-steps">${steps.map((_, i) => `<i class="${i <= step ? 'on' : ''}"></i>`).join('')}</div>${steps[step]()}</div>`;
      el.scrollTop = 0;
      const f = el.querySelector('form');
      el.querySelectorAll('[data-back]').forEach((b) => (b.onclick = () => { step--; render(); }));
      if (f) f.onsubmit = (e) => {
        e.preventDefault();
        const d = formData(f);
        if (step === 0) {
          if (!d.studioName) return toast('Enter your studio name', 'err');
          saveSettings(d);
        } else if (step === 1) {
          if (d.end <= d.start) return toast('Closing time must be after opening', 'err');
          const hours = {};
          for (let i = 0; i < 7; i++) hours[i] = { open: String(i) !== d.off, start: d.start, end: d.end };
          saveSettings({ hours, editBlock: { enabled: true, start: d.edit_s, end: d.edit_e }, lunchBlock: { ...s.lunchBlock, enabled: d.lunch }, bufferMinutes: Number(d.buffer), slotMinutes: Number(d.slot), hoursReviewed: true });
        } else if (step === 2) {
          saveSettings({ perPhotoPrice: Number(d.perPhotoPrice) || 0, advanceType: 'percent', advanceValue: Number(d.advanceValue) || 0, upiId: d.upiId, upiName: d.upiId ? s.studioName : '' });
        }
        step++; render();
      };
      el.querySelectorAll('[data-finish]').forEach((b) => (b.onclick = () => {
        saveSettings({ onboarded: true });
        seedPackages();
        if (b.dataset.finish === 'sample') loadSampleData();
        el.remove();
        resolve();
      }));
      const first = el.querySelector('input');
      if (first && window.matchMedia('(pointer:fine)').matches) first.focus();
    };
    render();
  });
}
