/** Day names indexed like Date#getDay(): 0 = Sunday. */
export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const pad = (n) => String(n).padStart(2, '0');

// ---------- dates (all local time, 'YYYY-MM-DD') ----------
export function todayStr(d = new Date()) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
export function parseDate(s) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); }
export function addDays(s, n) { const d = parseDate(s); d.setDate(d.getDate() + n); return todayStr(d); }
export function addMonths(s, n) {
  const d = parseDate(s);
  const day = d.getDate();
  const t = new Date(d.getFullYear(), d.getMonth() + n, 1);
  const last = new Date(t.getFullYear(), t.getMonth() + 1, 0).getDate();
  t.setDate(Math.min(day, last));
  return todayStr(t);
}
export function monthKey(s) { return s.slice(0, 7); }
export function monthStart(ym) { return `${ym}-01`; }
export function monthEnd(ym) { const [y, m] = ym.split('-').map(Number); return `${ym}-${pad(new Date(y, m, 0).getDate())}`; }
export function daysInMonth(ym) { const [y, m] = ym.split('-').map(Number); return new Date(y, m, 0).getDate(); }
export function dayDiff(a, b) { return Math.round((parseDate(b) - parseDate(a)) / 86400000); }
export function fmtDate(s, opts = { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) {
  if (!s) return '';
  return parseDate(s).toLocaleDateString('en-IN', opts);
}
export const fmtDateShort = (s) => fmtDate(s, { day: 'numeric', month: 'short' });
export function fmtMonth(ym) { return parseDate(`${ym}-01`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' }); }
export function relDay(s) {
  const d = dayDiff(todayStr(), s);
  if (d === 0) return 'Today';
  if (d === 1) return 'Tomorrow';
  if (d === -1) return 'Yesterday';
  return fmtDate(s, { weekday: 'short', day: 'numeric', month: 'short' });
}

// ---------- time ('HH:MM' <-> minutes) ----------
export function toMin(t) { if (!t) return 0; const [h, m] = t.split(':').map(Number); return h * 60 + m; }
export function fromMin(m) { m = Math.max(0, Math.min(1439, Math.round(m))); return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`; }
export function fmtTime(t) {
  if (!t) return '';
  let [h, m] = t.split(':').map(Number);
  const ap = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${h}:${pad(m)} ${ap}`;
}
export function fmtDuration(min) {
  const h = Math.floor(min / 60), m = min % 60;
  return [h ? `${h} hr` : '', m ? `${m} min` : ''].filter(Boolean).join(' ') || '0 min';
}

// ---------- age ----------
export function ageText(dob, on = todayStr()) {
  if (!dob) return '';
  const a = parseDate(dob), b = parseDate(on);
  if (b < a) return 'not born yet';
  let months = (b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth());
  if (b.getDate() < a.getDate()) months--;
  if (months < 1) { const d = dayDiff(dob, on); return `${d} day${d === 1 ? '' : 's'}`; }
  if (months < 24) return `${months} month${months === 1 ? '' : 's'}`;
  const y = Math.floor(months / 12), m = months % 12;
  return `${y} yr${m ? ` ${m} mo` : ''}`;
}
