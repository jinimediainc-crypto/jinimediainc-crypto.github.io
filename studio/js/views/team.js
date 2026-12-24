// Settings → Team & roles (staff logins, roles, permissions), My account, Activity log.
import { db, get, upsert, saveSettings } from '../store.js';
import { esc, toast, openSheet, formData, options, confirmDialog, emptyState, csv, download, todayStr } from '../util.js';
import {
  PERMS, PERM_LABEL, roles, roleById, saveRole, deleteRole, rbacOn, currentUser, currentRole, isOwner, can,
  setStaffPin, checkStaffPin, startSession, endSession, audit, loginUsers,
} from '../auth.js';
import { initials } from './common.js';
import { refresh, applyAccess, go } from '../nav.js';
import { switchUser } from '../lock.js';

const owners = () => db.staff.filter((s) => s.accessRole === 'owner' && s.canLogin !== false && s.pinHash && s.active !== false);
const permGroups = () => [...new Set(PERMS.map((p) => p[2]))];

function pinFields(label = 'PIN') {
  return `<div class="grid-2"><label class="field"><span>${label} (4–6 digits)</span><input name="p1" type="password" inputmode="numeric" maxlength="6" autocomplete="new-password"></label>
    <label class="field"><span>Repeat ${label}</span><input name="p2" type="password" inputmode="numeric" maxlength="6" autocomplete="new-password"></label></div>`;
}
function readPin(d, required) {
  if (!d.p1 && !d.p2 && !required) return null;
  if (!/^\d{4,6}$/.test(d.p1 || '')) throw new Error('PIN must be 4–6 digits');
  if (d.p1 !== d.p2) throw new Error('PINs do not match');
  return d.p1;
}

// ---------- section HTML ----------
export function teamSectionHtml() {
  const on = rbacOn();
  const people = db.staff.filter((s) => s.active !== false);
  return `<div class="stack" data-team>
    <p>Give each person their own login PIN and a <b>role</b>. Roles decide what they can see and do – e.g. photographers only see shoots assigned to them, without prices; reception can take bookings and payments but not see accounts or salaries.</p>
    <div class="banner"><span class="ico">${on ? '🔐' : '👤'}</span><div class="spacer"><b>Staff logins are ${on ? 'ON' : 'OFF'}</b>
      <div class="muted">${on ? `${loginUsers().length} people can sign in. The app asks “Who is using the app?” when it opens and after 5 minutes in the background.` : 'Single-user mode: whoever opens the app has full access.'}</div></div>
      <button class="btn btn-sm ${on ? 'btn-danger-ghost' : 'btn-primary'}" data-rbac>${on ? 'Turn off' : 'Turn on'}</button></div>

    <div class="card card-flush"><div class="card-head"><h3>People & logins</h3><button class="btn btn-sm btn-primary" data-adduser>＋ Add person</button></div>
      <div class="list">${people.length ? people.map((s) => {
        const r = roleById(s.accessRole);
        const ok = r && s.pinHash && s.canLogin !== false;
        return `<button class="item" data-user="${s.id}"><span class="avatar">${initials(s.name)}</span><div class="item-main"><b>${esc(s.name)}</b><div class="item-sub">${esc(s.role || '')}${s.phone ? ' · ' + esc(s.phone) : ''}</div></div>
          <div class="item-side">${r ? `<span class="role-pill">${esc(r.name)}</span>` : '<span class="badge">No access</span>'}<span class="muted">${ok ? '🔑 Can sign in' : s.pinHash ? 'Login disabled' : 'No PIN'}</span></div></button>`;
      }).join('') : emptyState('👥', 'No people yet', 'Add yourself (Owner) and your staff.')}</div></div>

    <div class="card card-flush"><div class="card-head"><h3>Roles & permissions</h3><button class="btn btn-sm btn-soft" data-addrole>＋ New role</button></div>
      <div class="list">${roles().map((r) => {
        const n = db.staff.filter((s) => s.accessRole === r.id && s.active !== false).length;
        return `<button class="item" data-role="${r.id}"><div class="item-main"><b>${esc(r.name)}</b>${r.system ? '' : ' <span class="badge">Custom</span>'}<div class="item-sub" style="white-space:normal">${esc(r.desc || '')}</div></div>
          <div class="item-side"><span class="muted">${r.perms.includes('*') ? 'All' : r.perms.length} permission${r.perms.length === 1 && !r.perms.includes('*') ? '' : 's'}</span><span class="muted">${n} ${n === 1 ? 'person' : 'people'}</span></div></button>`;
      }).join('')}</div></div>
    ${can('audit.view') ? '<a class="btn" href="#/activity">🕵️ Activity log – who did what</a>' : ''}
    <p class="muted">🔒 Note: on this single-device version, permissions control what each person sees and can do in the app. When you move to the cloud version, the same roles are enforced by the database itself (row-level security), so a staff phone only ever downloads the rows that person may see.</p>
  </div>`;
}

export function wireTeam(root) {
  const box = root.querySelector('[data-team]');
  if (!box) return;
  box.querySelector('[data-rbac]').onclick = () => (rbacOn() ? turnOff() : turnOn());
  box.querySelector('[data-adduser]').onclick = () => userSheet(null);
  box.querySelectorAll('[data-user]').forEach((b) => (b.onclick = () => userSheet(get('staff', b.dataset.user))));
  box.querySelector('[data-addrole]').onclick = () => roleSheet(null);
  box.querySelectorAll('[data-role]').forEach((b) => (b.onclick = () => roleSheet(roleById(b.dataset.role))));
}

// ---------- turn on / off ----------
function turnOn() {
  const existing = owners();
  if (existing.length) return enable(existing[0]);
  const sh = openSheet({ title: 'Create your owner login', body: `<form class="form">
    <p class="muted">First, a login for you with full access. Then add staff and give each a role.</p>
    <label class="field"><span>Your name</span><input name="name" value="${esc(db.settings.ownerName || '')}" required></label>
    <label class="field"><span>WhatsApp (optional)</span><input name="phone" type="tel" value="${esc(db.settings.ownerPhone || '')}"></label>
    ${pinFields('Your PIN')}
    <div class="btn-row"><button class="btn btn-primary">Create & turn on</button></div></form>` });
  sh.el.querySelector('form').onsubmit = async (e) => {
    e.preventDefault();
    const d = formData(e.target);
    try {
      if (!d.name.trim()) throw new Error('Enter your name');
      const pin = readPin(d, true);
      // The PIN hash is salted with the staff id, so create the record first.
      const saved = upsert('staff', { name: d.name.trim(), phone: d.phone, role: 'Owner', salary: 0, paidLeaves: 0, active: true, accessRole: 'owner', canLogin: true, noPayroll: true, joinDate: todayStr() });
      await setStaffPin(saved, pin);
      upsert('staff', saved);
      sh.close();
      enable(saved);
    } catch (err) { toast(err.message, 'err'); }
  };
}

function enable(owner) {
  saveSettings({ rbacEnabled: true });
  startSession(owner.id);
  audit('team.rbac_on', 'Staff logins turned on');
  toast(`Staff logins on – signed in as ${owner.name}`);
  applyAccess(); refresh();
}

async function turnOff() {
  if (!isOwner()) return toast('Only an Owner can turn staff logins off', 'err');
  if (!(await confirmDialog('Turn off staff logins? Anyone who opens the app on this device will have full access again.', { ok: 'Turn off', danger: true }))) return;
  audit('team.rbac_off', 'Staff logins turned off');
  endSession();
  saveSettings({ rbacEnabled: false });
  toast('Staff logins off');
  applyAccess(); refresh();
}

// ---------- person ----------
function userSheet(s) {
  const x = s || { name: '', phone: '', role: 'Assistant', accessRole: 'photographer', canLogin: true, active: true, salary: 0, paidLeaves: 1, joinDate: todayStr() };
  const lastOwner = s && s.accessRole === 'owner' && owners().filter((o) => o.id !== s.id).length === 0;
  const roleOpts = roles().filter((r) => r.id !== 'owner' || isOwner()).map((r) => [r.id, r.name]);
  const sh = openSheet({ title: s ? `Access · ${s.name}` : 'Add person', body: `<form class="form">
    ${s ? '' : `<div class="grid-2"><label class="field"><span>Name *</span><input name="name" required></label>
      <label class="field"><span>Job title</span><input name="role" value="Photographer" list="jobtitles"><datalist id="jobtitles"><option>Photographer</option><option>Assistant</option><option>Editor</option><option>Reception</option><option>Manager</option><option>Accountant</option></datalist></label></div>
      <label class="field"><span>WhatsApp</span><input name="phone" type="tel"></label>`}
    <label class="field"><span>App role</span><select name="accessRole" ${lastOwner ? 'disabled' : ''}>${options([['', '— No app access —'], ...roleOpts], x.accessRole || '')}</select>
      ${lastOwner ? '<span class="hint">This is the only Owner – add another Owner before changing this role.</span>' : ''}</label>
    <div class="muted" data-roledesc></div>
    <label class="check"><input type="checkbox" name="canLogin" ${x.canLogin !== false ? 'checked' : ''} ${lastOwner ? 'disabled' : ''}> Allowed to sign in</label>
    ${pinFields(s?.pinHash ? 'New PIN (leave blank to keep)' : 'Login PIN')}
    <p class="muted">Tell the person their PIN in person. They can change it later in Settings → My account.</p>
    <div class="btn-row">${s ? '<a class="btn btn-ghost" href="#/hr">Salary & leave in HR ›</a><span class="spacer"></span>' : ''}<button class="btn btn-primary">Save</button></div></form>` });
  const f = sh.el.querySelector('form');
  const desc = () => { sh.el.querySelector('[data-roledesc]').textContent = roleById(f.accessRole.value)?.desc || 'Cannot sign in – kept for HR & payroll only.'; };
  f.accessRole.onchange = desc; desc();
  sh.el.querySelector('a')?.addEventListener('click', () => sh.close());
  f.onsubmit = async (e) => {
    e.preventDefault();
    const d = formData(f);
    try {
      const pin = readPin(d, !s?.pinHash && !!d.accessRole && d.canLogin !== false);
      const rec = s ? { ...s } : { ...x, name: (d.name || '').trim(), role: d.role, phone: d.phone };
      if (!rec.name) throw new Error('Enter a name');
      if (!lastOwner) { rec.accessRole = d.accessRole || ''; rec.canLogin = !!d.canLogin; }
      if (rec.accessRole === 'owner' && !isOwner()) throw new Error('Only an Owner can give Owner access');
      const saved = upsert('staff', rec);
      if (pin) { await setStaffPin(saved, pin); upsert('staff', saved); }
      audit(s ? 'team.user_edit' : 'team.user_add', `${saved.name} → ${roleById(saved.accessRole)?.name || 'no access'}${pin ? ' · PIN set' : ''}${saved.canLogin === false ? ' · login disabled' : ''}`, saved.id);
      sh.close(); toast('Saved'); applyAccess(); refresh();
    } catch (err) { toast(err.message, 'err'); }
  };
}

// ---------- role ----------
function roleSheet(r) {
  const isOwnerRole = r?.id === 'owner';
  const x = r ? structuredClone(r) : { id: '', name: '', desc: '', perms: ['bookings.view_all'], system: false };
  const groups = permGroups();
  const sh = openSheet({ title: r ? `Role · ${r.name}` : 'New role', body: `<form class="form">
    ${isOwnerRole ? '<div class="alert alert-info">The Owner role always has full access and cannot be changed.</div>' : ''}
    <div class="grid-2"><label class="field"><span>Role name</span><input name="name" value="${esc(x.name)}" ${isOwnerRole ? 'disabled' : ''} required></label>
    ${r ? '' : `<label class="field"><span>Start from</span><select name="copy">${options([['', 'Blank'], ...roles().filter((y) => y.id !== 'owner').map((y) => [y.id, y.name])], '')}</select></label>`}</div>
    <label class="field"><span>Description</span><input name="desc" value="${esc(x.desc || '')}" ${isOwnerRole ? 'disabled' : ''}></label>
    <div data-perms>${groups.map((g) => `<fieldset><legend>${esc(g)}</legend><div class="perm-list">${PERMS.filter((p) => p[2] === g).map(([k, label]) =>
      `<label class="check"><input type="checkbox" name="perm" value="${k}" ${x.perms.includes('*') || x.perms.includes(k) ? 'checked' : ''} ${isOwnerRole ? 'disabled' : ''}> ${esc(label)}</label>`).join('')}</div></fieldset>`).join('')}</div>
    ${isOwnerRole ? '' : `<div class="btn-row">${r && !r.system ? '<button type="button" class="btn btn-danger-ghost" data-del>Delete role</button><span class="spacer"></span>' : ''}<button class="btn btn-primary">Save role</button></div>`}
  </form>`, wide: true });
  const f = sh.el.querySelector('form');
  if (isOwnerRole) return;
  const copy = f.copy;
  if (copy) copy.onchange = () => {
    const src = roleById(copy.value);
    f.querySelectorAll('[name=perm]').forEach((c) => (c.checked = !!src && src.perms.includes(c.value)));
    if (src && !f.name.value) f.name.value = `${src.name} (custom)`;
  };
  f.onsubmit = (e) => {
    e.preventDefault();
    const perms = [...f.querySelectorAll('[name=perm]:checked')].map((c) => c.value);
    const name = f.name.value.trim();
    if (!name) return toast('Enter a role name', 'err');
    const before = new Set(x.perms);
    try {
      saveRole({ ...x, name, desc: f.desc.value.trim(), perms });
      const added = perms.filter((p) => !before.has(p)), removed = [...before].filter((p) => !perms.includes(p));
      audit(r ? 'team.role_edit' : 'team.role_add', `${name}${added.length ? ` +${added.join(', +')}` : ''}${removed.length ? ` −${removed.join(', −')}` : ''}`);
      sh.close(); toast('Role saved'); applyAccess(); refresh();
    } catch (err) { toast(err.message, 'err'); }
  };
  const del = sh.el.querySelector('[data-del]');
  if (del) del.onclick = async () => {
    if (!(await confirmDialog(`Delete role “${r.name}”?`, { ok: 'Delete', danger: true }))) return;
    try { deleteRole(r.id); audit('team.role_delete', r.name); sh.close(); toast('Role deleted'); refresh(); } catch (err) { toast(err.message, 'err'); }
  };
}

// ---------- my account ----------
export function myAccountHtml() {
  const u = currentUser();
  if (!u) return '';
  const r = currentRole();
  return `<div class="stack" data-me>
    <div class="row"><span class="avatar">${initials(u.name)}</span><div class="item-main"><b>${esc(u.name)}</b><div class="item-sub">${esc(r?.name || '')} · ${r?.perms.includes('*') ? 'full access' : `${r?.perms.length || 0} permissions`}</div></div></div>
    ${r && !r.perms.includes('*') ? `<details><summary class="muted">What I can do</summary><ul class="muted" style="margin:6px 0 0 18px">${r.perms.map((p) => `<li>${esc(PERM_LABEL[p] || p)}</li>`).join('')}</ul></details>` : ''}
    <div class="btn-row start"><button class="btn btn-primary" data-mypin>Change my PIN</button><button class="btn" data-switch>Switch user</button></div></div>`;
}

export function wireMyAccount(root) {
  const box = root.querySelector('[data-me]');
  if (!box) return;
  box.querySelector('[data-switch]').onclick = () => switchUser();
  box.querySelector('[data-mypin]').onclick = () => {
    const u = currentUser();
    const sh = openSheet({ title: 'Change my PIN', body: `<form class="form">
      <label class="field"><span>Current PIN</span><input name="cur" type="password" inputmode="numeric" maxlength="6" autocomplete="current-password" required></label>
      ${pinFields('New PIN')}<div class="btn-row"><button class="btn btn-primary">Save</button></div></form>` });
    sh.el.querySelector('form').onsubmit = async (e) => {
      e.preventDefault();
      const d = formData(e.target);
      try {
        if (!(await checkStaffPin(u, d.cur))) throw new Error('Current PIN is wrong');
        const pin = readPin(d, true);
        await setStaffPin(u, pin);
        upsert('staff', u);
        audit('team.pin_change', `${u.name} changed own PIN`, u.id);
        sh.close(); toast('PIN changed');
      } catch (err) { toast(err.message, 'err'); }
    };
  };
}

// ---------- activity log ----------
const ACTION_LABEL = {
  login: 'Signed in', logout: 'Signed out', 'booking.create': 'Booking created', 'booking.status': 'Status changed', 'booking.delete': 'Booking deleted',
  'payment.add': 'Payment received', 'payment.delete': 'Payment deleted', 'voucher.create': 'Voucher created', 'voucher.edit': 'Voucher edited', 'voucher.delete': 'Voucher deleted',
  'expense.add': 'Expense added', 'block.create': 'Time blocked', 'block.delete': 'Block removed', 'customer.create': 'Customer added', 'customer.edit': 'Customer edited', 'customer.delete': 'Customer deleted',
  'package.create': 'Package added', 'package.edit': 'Package edited', 'package.delete': 'Package deleted', 'staff.create': 'Staff added', 'staff.edit': 'Staff edited', 'staff.delete': 'Staff deleted',
  'leave.request': 'Leave requested', 'leave.create': 'Leave added', 'leave.edit': 'Leave edited', 'leave.approve': 'Leave approved', 'leave.reject': 'Leave rejected', 'leave.delete': 'Leave deleted',
  'payroll.pay': 'Salary paid', 'payroll.undo': 'Salary undone', 'advance.give': 'Advance given', 'message.sent': 'Message sent', 'message.failed': 'Message failed',
  'team.rbac_on': 'Staff logins on', 'team.rbac_off': 'Staff logins off', 'team.user_add': 'Person added', 'team.user_edit': 'Access changed', 'team.role_add': 'Role created', 'team.role_edit': 'Role changed', 'team.role_delete': 'Role deleted', 'team.pin_change': 'PIN changed',
  'settings.change': 'Settings changed', 'data.backup': 'Backup taken', 'data.restore': 'Backup restored', 'data.reset': 'Data erased',
};

export function auditView(ctx) {
  const who = ctx.query.who || '';
  const q = (ctx.query.q || '').toLowerCase();
  const actions = ctx.title('Activity log', { back: true, actions: '<button class="btn btn-sm btn-ghost" data-csv>⬇ CSV</button>' });
  const people = [...new Set((db.audit || []).map((a) => a.byName))].sort();
  const list = (db.audit || []).filter((a) => (!who || a.byName === who) && (!q || `${a.action} ${ACTION_LABEL[a.action] || ''} ${a.detail}`.toLowerCase().includes(q))).slice().reverse();
  let last = '';
  const rows = list.slice(0, 400).map((a) => {
    const day = a.at.slice(0, 10);
    const head = day !== last ? `<div class="section-title" style="padding:12px 16px 4px">${esc(new Date(a.at).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }))}</div>` : '';
    last = day;
    const link = a.ref && get('bookings', a.ref) ? `#/booking/${a.ref}` : '';
    return `${head}<${link ? `a href="${link}"` : 'div'} class="item"><div class="time-box">${esc(new Date(a.at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }))}</div>
      <div class="item-main"><b>${esc(ACTION_LABEL[a.action] || a.action)}</b><div class="item-sub" style="white-space:normal">${esc(a.detail)}</div></div><div class="item-side"><span class="muted">${esc(a.byName)}</span></div></${link ? 'a' : 'div'}>`;
  }).join('');
  ctx.el.innerHTML = `<div class="stack">
    <div class="row-wrap"><select data-who style="max-width:220px">${options([['', 'Everyone'], ...people.map((p) => [p, p])], who)}</select>
      <div class="search spacer"><input type="search" placeholder="Search activity…" value="${esc(ctx.query.q || '')}" data-q></div></div>
    <div class="card card-flush"><div class="list">${rows || emptyState('🕵️', 'No activity yet', 'Bookings, payments, edits and sign-ins are recorded here.')}</div></div>
    <p class="muted">Keeps the latest 3,000 entries on this device.</p></div>`;
  const nav = (w, qq) => go(`activity?who=${encodeURIComponent(w)}&q=${encodeURIComponent(qq)}`, { replace: true });
  ctx.el.querySelector('[data-who]').onchange = (e) => nav(e.target.value, ctx.query.q || '');
  let t;
  const input = ctx.el.querySelector('[data-q]');
  input.oninput = () => { clearTimeout(t); t = setTimeout(() => nav(who, input.value), 350); };
  if (q) { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }
  actions.querySelector('[data-csv]').onclick = () => {
    const out = [['Time', 'Person', 'Action', 'Detail']];
    list.forEach((a) => out.push([a.at, a.byName, ACTION_LABEL[a.action] || a.action, a.detail]));
    download(`activity-${todayStr()}.csv`, csv(out), 'text/csv');
  };
}

