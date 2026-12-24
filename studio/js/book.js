// Public booking request page. Studio config arrives in the URL (#c=...), request goes back via WhatsApp.
import { esc, b64urlDecode, b64urlEncode, todayStr, addDays, parseDate, toMin, fromMin, fmtTime, fmtDate, toast } from './util.js';

const TYPE = { per_photo: 'Per photo', session: 'Session', monthly: 'Monthly plan', festival: 'Festival special' };
const money = (n) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(n || 0);

function readConfig() {
  const m = location.hash.match(/c=([A-Za-z0-9_-]+)/);
  if (!m) return null;
  try { return b64urlDecode(m[1]); } catch { return null; }
}

const cfg = readConfig();
const view = document.getElementById('view');

if (!cfg) {
  view.innerHTML = `<div class="empty" style="padding-top:20vh"><div class="empty-icon">🔗</div><h3>Booking link incomplete</h3><p>Please ask the studio to send you their booking link again.</p></div>`;
} else {
  document.title = `Book a photoshoot · ${cfg.n}`;
  render();
}

function dayInfo(date) {
  const [open, start, end] = cfg.h[parseDate(date).getDay()] || [0];
  return { open: !!open, start: toMin(start), end: toMin(end) };
}

function slots(date, duration) {
  const d = dayInfo(date);
  if (!d.open) return [];
  const blocks = [cfg.l, cfg.e].filter((b) => b && b[0]).map((b) => [toMin(b[1]), Math.min(1440, toMin(b[2]) >= 1439 ? 1440 : toMin(b[2]))]);
  const out = [];
  const nowMin = date === todayStr() ? new Date().getHours() * 60 + new Date().getMinutes() + 60 : -1;
  for (let t = d.start; t + duration <= d.end; t += cfg.s || 30) {
    if (t < nowMin) continue;
    if (blocks.some(([s, e]) => t < e && s < t + duration)) continue;
    out.push(fromMin(t));
  }
  return out;
}

function pkgValid(p, date) {
  const [, , type, , , , , from, to] = p;
  if (type !== 'festival') return true;
  return (!from || date >= from) && (!to || date <= to);
}

function render() {
  const st = { date: todayStr(), time: '', pkg: '' };
  // first open day
  for (let i = 0; i < 14 && !dayInfo(st.date).open; i++) st.date = addDays(st.date, 1);

  view.innerHTML = `<div class="stack">
    <div class="hero"><img src="icons/icon-192.png" width="64" height="64" alt=""><h1 style="font-size:24px;margin-top:10px">${esc(cfg.n)}</h1>
      <p class="muted">${esc(cfg.a || '')}${cfg.m ? ` · <a href="${esc(cfg.m)}" target="_blank" rel="noopener">Map</a>` : ''}</p>
      <p>Book your little one's photoshoot 📸</p></div>
    <form class="form" data-f novalidate>
      <div class="card"><div class="card-head"><h3>1. Choose a package</h3></div><div class="stack" data-pk></div></div>
      <div class="card"><div class="card-head"><h3>2. Pick a date & time</h3></div>
        <div class="form"><label class="field"><span>Date</span><input type="date" name="date" min="${todayStr()}" max="${addDays(todayStr(), 180)}" value="${st.date}"></label>
        <div class="field"><span>Preferred time</span><div class="slots" data-slots></div></div>
        <p class="muted">The studio will confirm availability on WhatsApp.</p></div></div>
      <div class="card"><div class="card-head"><h3>3. Your details</h3></div><div class="form">
        <div class="grid-2"><label class="field"><span>Baby / kid name</span><input name="b"></label><label class="field"><span>Date of birth</span><input name="d" type="date" max="${todayStr()}"></label></div>
        <div class="grid-2"><label class="field"><span>Parent name *</span><input name="n" autocomplete="name" required></label><label class="field"><span>WhatsApp number *</span><input name="p" type="tel" inputmode="tel" autocomplete="tel" required></label></div>
        <label class="field"><span>Anything we should know? (theme, outfits…)</span><textarea name="no" rows="2"></textarea></label>
      </div></div>
      <button class="btn btn-wa btn-block" style="min-height:52px;font-size:16px">Send request on WhatsApp</button>
      <p class="muted" style="text-align:center">Opens WhatsApp with your request ready to send to ${esc(cfg.n)}.</p>
    </form></div>`;

  const f = view.querySelector('[data-f]');
  const drawPk = () => {
    const list = cfg.k.filter((p) => pkgValid(p, st.date));
    if (!list.some((p) => p[0] === st.pkg)) st.pkg = list[0]?.[0] || '';
    view.querySelector('[data-pk]').innerHTML = list.length ? list.map(([id, name, type, price, photos, dur, extra, , to, sessions, desc]) => `
      <label class="pk"><input type="radio" name="pkg" value="${esc(id)}" ${id === st.pkg ? 'checked' : ''}>
        <div class="item-main"><div class="row"><b class="spacer">${esc(name)}</b><b>${type === 'per_photo' ? `${money(extra)}/photo` : money(price)}</b></div>
        <div class="muted">${esc(TYPE[type] || '')}${photos ? ` · ${photos} edited photos${type === 'monthly' ? '/session' : ''}` : ''}${sessions > 1 ? ` · ${sessions} sessions` : ''} · ${dur} min${type === 'festival' && to ? ` · till ${esc(fmtDate(to, { day: 'numeric', month: 'short' }))}` : ''}</div>
        ${desc ? `<div style="font-size:14px;margin-top:2px">${esc(desc)}</div>` : ''}</div></label>`).join('') : '<p class="muted">No packages available for this date.</p>';
    view.querySelectorAll('[name=pkg]').forEach((r) => (r.onchange = () => { st.pkg = r.value; drawSlots(); }));
  };
  const drawSlots = () => {
    const p = cfg.k.find((x) => x[0] === st.pkg);
    const list = slots(st.date, p ? p[5] : 60);
    const box = view.querySelector('[data-slots]');
    if (!list.includes(st.time)) st.time = '';
    box.innerHTML = list.length ? list.map((t) => `<button type="button" class="slot ${t === st.time ? 'sel' : ''}" data-t="${t}">${esc(fmtTime(t))}</button>`).join('')
      : `<div class="alert">Studio is closed on ${esc(fmtDate(st.date))}. Please choose another date.</div>`;
    box.querySelectorAll('[data-t]').forEach((b) => (b.onclick = () => { st.time = b.dataset.t; drawSlots(); }));
  };
  drawPk(); drawSlots();
  f.date.onchange = () => { st.date = f.date.value || todayStr(); drawPk(); drawSlots(); };

  f.onsubmit = (e) => {
    e.preventDefault();
    const n = f.n.value.trim(), p = f.p.value.trim();
    if (!st.pkg) return toast('Please choose a package', 'err');
    if (!st.time) return toast('Please choose a time', 'err');
    if (!n) { f.n.focus(); return toast('Please enter your name', 'err'); }
    if (p.replace(/\D/g, '').length < 10) { f.p.focus(); return toast('Please enter a valid WhatsApp number', 'err'); }
    const pk = cfg.k.find((x) => x[0] === st.pkg);
    const req = { n, p, b: f.b.value.trim(), d: f.d.value, dt: st.date, t: st.time, k: st.pkg, no: f.no.value.trim() };
    const msg = `📸 *New booking request*
Name: ${n}
Phone: ${p}${req.b ? `\nBaby: ${req.b}${req.d ? ` (born ${fmtDate(req.d, { day: 'numeric', month: 'short', year: 'numeric' })})` : ''}` : ''}
Package: ${pk ? pk[1] : ''}
Preferred: ${fmtDate(st.date)} at ${fmtTime(st.time)}${req.no ? `\nNotes: ${req.no}` : ''}

Studio: tap to add this booking 👇
${cfg.app}#/bookings/new?req=${b64urlEncode(req)}`;
    let to = String(cfg.p || '').replace(/\D/g, '');
    if (to.length <= 10) to = (cfg.cc || '91') + to;
    const url = `https://wa.me/${to}?text=${encodeURIComponent(msg)}`;
    const w = window.open(url, '_blank', 'noopener');
    if (!w) location.href = url;
  };
}
