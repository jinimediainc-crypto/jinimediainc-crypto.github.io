import { addDays, todayStr } from '../../core/dates.js';
import { esc, formData, openSheet, options, toast } from '../../core/dom.js';
import { refresh } from '../../core/router.js';
import { db, remove, upsert } from '../../core/store.js';
import { audit } from '../../domain/auth.js';
import { BLOCK_REASONS } from '../../domain/schedule.js';
import { isDead } from '../../domain/bookings.js';

export function blockSheet({ date = todayStr(), start = '', end = '', block = null } = {}) {
  const bl = block || { date, start: start || '10:00', end: end || '11:00', reason: 'Editing', allDay: false };
  const body = `<form class="form">
    <label class="field"><span>Date</span><input type="date" name="date" value="${esc(bl.date)}" required></label>
    <label class="check"><input type="checkbox" name="allDay" ${bl.allDay ? 'checked' : ''}> Block the whole day</label>
    <div class="grid-2" data-times>
      <label class="field"><span>From</span><input type="time" name="start" value="${esc(bl.start)}"></label>
      <label class="field"><span>To</span><input type="time" name="end" value="${esc(bl.end)}"></label>
    </div>
    <label class="field"><span>Reason</span><select name="reason">${options(BLOCK_REASONS, bl.reason)}</select></label>
    <label class="field"><span>Note (optional)</span><input name="note" value="${esc(bl.note || '')}"></label>
    ${block ? '' : `<div class="grid-2"><label class="field"><span>Repeat</span><select name="repeat">${options([['none', 'Does not repeat'], ['daily', 'Every day'], ['weekly', 'Every week']], 'none')}</select></label>
    <label class="field"><span>Until</span><input type="date" name="until" value="${addDays(bl.date, 6)}"></label></div>`}
    <div data-warn></div>
    <div class="btn-row">${block ? '<button type="button" class="btn btn-danger-ghost" data-del>Delete</button><span class="spacer"></span>' : ''}<button class="btn btn-primary">${block ? 'Save' : 'Block time'}</button></div>
  </form>`;
  const sh = openSheet({ title: block ? 'Edit time block' : 'Block time', body });
  const f = sh.el.querySelector('form');
  const sync = () => {
    sh.el.querySelector('[data-times]').classList.toggle('hidden', f.allDay.checked);
    const d = formData(f);
    const st = d.allDay ? '00:00' : d.start, en = d.allDay ? '23:59' : d.end;
    const clashes = db.bookings.filter((b) => b.date === d.date && !isDead(b) && b.start < en && st < b.end);
    sh.el.querySelector('[data-warn]').innerHTML = clashes.length ? `<div class="alert">⚠️ ${clashes.length} booking(s) already in this time: ${clashes.map((b) => esc(b.no)).join(', ')}. Reschedule them separately.</div>` : '';
  };
  f.oninput = sync; sync();
  if (block) sh.el.querySelector('[data-del]').onclick = () => { remove('blocks', block.id); audit('block.delete', `${block.date} ${block.start}–${block.end} ${block.reason}`); sh.close(); toast('Block removed'); refresh(); };
  f.onsubmit = (e) => {
    e.preventDefault();
    const d = formData(f);
    if (!d.allDay && d.end <= d.start) return toast('End time must be after start', 'err');
    const base = { reason: d.reason, note: d.note, allDay: d.allDay, start: d.allDay ? '00:00' : d.start, end: d.allDay ? '23:59' : d.end };
    if (block) { upsert('blocks', { ...block, ...base, date: d.date }); }
    else {
      const dates = [d.date];
      if (d.repeat !== 'none' && d.until > d.date) {
        const step = d.repeat === 'weekly' ? 7 : 1;
        for (let x = addDays(d.date, step); x <= d.until && dates.length < 370; x = addDays(x, step)) dates.push(x);
      }
      dates.forEach((dt) => upsert('blocks', { ...base, date: dt }));
      audit('block.create', `${d.date}${dates.length > 1 ? ` (+${dates.length - 1} more)` : ''} ${base.start}–${base.end} ${base.reason}`);
      toast(`Blocked ${dates.length} day${dates.length > 1 ? 's' : ''}`);
    }
    sh.close();
    refresh();
  };
}
