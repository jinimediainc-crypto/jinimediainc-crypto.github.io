// Staff logins, roles & permissions (RBAC) and row-level visibility rules.
// The same permission keys and row rules are enforced in the database by
// supabase/migrations/*_rbac_rls.sql once the app moves to the cloud.
import { db, save, get, uid } from './store.js';
import { sha256 } from './util.js';

export const PERMS = [
  ['bookings.view_all', 'See all bookings (otherwise only shoots assigned to them)', 'Bookings'],
  ['bookings.create', 'Create bookings', 'Bookings'],
  ['bookings.edit', 'Edit & reschedule bookings', 'Bookings'],
  ['bookings.status', 'Update shoot status & photo count', 'Bookings'],
  ['bookings.delete', 'Cancel, no-show & delete bookings', 'Bookings'],
  ['calendar.block', 'Block time on the calendar', 'Bookings'],
  ['customers.contact', 'See customer phone numbers & message customers', 'Customers'],
  ['customers.edit', 'Add & edit customers', 'Customers'],
  ['amounts.view', 'See prices, payments & balances', 'Money'],
  ['payments.receive', 'Receive payments', 'Money'],
  ['payments.delete', 'Delete payments', 'Money'],
  ['expenses.add', 'Add expenses', 'Money'],
  ['accounts.view', 'View accounts & reports', 'Money'],
  ['accounts.edit', 'Create & edit vouchers and ledgers', 'Money'],
  ['hr.view_all', 'See all staff & leave records', 'HR'],
  ['hr.manage', 'Add staff, approve leave, give advances', 'HR'],
  ['payroll.run', 'Run payroll & see everyone’s salary', 'HR'],
  ['packages.manage', 'Manage packages & pricing', 'Admin'],
  ['settings.manage', 'Studio settings, hours & message templates', 'Admin'],
  ['team.manage', 'Team logins, roles & permissions', 'Admin'],
  ['data.manage', 'Backup, restore, export & erase data', 'Admin'],
  ['audit.view', 'View activity log', 'Admin'],
];
export const PERM_LABEL = Object.fromEntries(PERMS.map(([k, l]) => [k, l]));

export const DEFAULT_ROLES = [
  { id: 'owner', name: 'Owner', system: true, perms: ['*'], desc: 'Full access to everything. Cannot be restricted.' },
  {
    id: 'manager', name: 'Manager', system: true, desc: 'Runs the studio day to day. No team, data or payroll admin.',
    perms: ['bookings.view_all', 'bookings.create', 'bookings.edit', 'bookings.status', 'bookings.delete', 'calendar.block', 'customers.contact', 'customers.edit', 'amounts.view', 'payments.receive', 'payments.delete', 'expenses.add', 'accounts.view', 'hr.view_all', 'hr.manage', 'packages.manage', 'audit.view'],
  },
  {
    id: 'reception', name: 'Reception', system: true, desc: 'Takes bookings and payments, messages customers.',
    perms: ['bookings.view_all', 'bookings.create', 'bookings.edit', 'bookings.status', 'calendar.block', 'customers.contact', 'customers.edit', 'amounts.view', 'payments.receive', 'expenses.add'],
  },
  { id: 'photographer', name: 'Photographer', system: true, desc: 'Sees only shoots assigned to them, without prices.', perms: ['bookings.status'] },
  { id: 'editor', name: 'Editor', system: true, desc: 'Sees all shoots and the editing queue, without prices or phone numbers.', perms: ['bookings.view_all', 'bookings.status'] },
  { id: 'accountant', name: 'Accountant', system: true, desc: 'Books and reports. Read-only on bookings.', perms: ['bookings.view_all', 'amounts.view', 'expenses.add', 'accounts.view', 'accounts.edit'] },
];

// ---------- roles ----------
export function ensureRoles() {
  if (!Array.isArray(db.settings.roles)) db.settings.roles = [];
  let changed = false;
  for (const r of DEFAULT_ROLES) {
    if (!db.settings.roles.some((x) => x.id === r.id)) { db.settings.roles.push(structuredClone(r)); changed = true; }
  }
  const owner = db.settings.roles.find((x) => x.id === 'owner');
  if (owner.perms.join() !== '*') { owner.perms = ['*']; changed = true; }
  if (changed) save('settings');
}
export const roles = () => db.settings.roles || [];
export const roleById = (id) => roles().find((r) => r.id === id) || null;

export function saveRole(role) {
  if (role.id === 'owner') throw new Error('The Owner role always has full access');
  const list = roles();
  const i = list.findIndex((r) => r.id === role.id);
  if (i >= 0) list[i] = role; else list.push({ ...role, id: role.id || 'r_' + uid() });
  save('settings');
}
export function deleteRole(id) {
  const r = roleById(id);
  if (!r || r.system) throw new Error('Built-in roles cannot be deleted');
  if (db.staff.some((s) => s.accessRole === id)) throw new Error('Move staff off this role first');
  db.settings.roles = roles().filter((x) => x.id !== id);
  save('settings');
}

// ---------- session ----------
let session = null; // { staffId, at }
export const rbacOn = () => !!db.settings.rbacEnabled;
export const currentUser = () => (rbacOn() && session ? get('staff', session.staffId) : null);
export const myStaffId = () => currentUser()?.id || null;
export const currentRole = () => roleById(currentUser()?.accessRole);
export const isOwner = () => !rbacOn() || currentRole()?.id === 'owner';

export function can(perm) {
  if (!rbacOn()) return true; // single-user mode: the device owner can do everything
  const r = currentRole();
  if (!r || currentUser()?.active === false || currentUser()?.canLogin === false) return false;
  return r.perms.includes('*') || r.perms.includes(perm);
}
export const canAny = (...perms) => perms.some(can);
export function need(perm) {
  if (!can(perm)) throw new Error(`You don’t have permission to: ${PERM_LABEL[perm] || perm}`);
}

export const loginUsers = () => db.staff.filter((s) => s.active !== false && s.canLogin !== false && s.pinHash && roleById(s.accessRole));

const pinKey = (staffId, pin) => sha256(`studio-desk:${staffId}:${pin}`);
export async function setStaffPin(staff, pin) {
  staff.pinHash = await pinKey(staff.id, pin);
  staff.pinLength = String(pin).length;
}
export async function checkStaffPin(staff, pin) { return !!staff?.pinHash && (await pinKey(staff.id, pin)) === staff.pinHash; }

export function startSession(staffId) {
  session = { staffId, at: Date.now() };
  audit('login', '');
}
export function endSession() {
  if (session) audit('logout', '');
  session = null;
}

// ---------- row-level rules (mirror of the database RLS policies) ----------
export function canSeeBooking(b) {
  if (!b) return false;
  return can('bookings.view_all') || (b.staffIds || []).includes(myStaffId());
}
export const visibleBookings = () => (rbacOn() ? db.bookings.filter(canSeeBooking) : db.bookings);
export function canSeeStaff(s) { return can('hr.view_all') || s?.id === myStaffId(); }
export function canSeeSalary(s) { return can('payroll.run') || s?.id === myStaffId(); }
export function canSeeLeave(l) { return can('hr.view_all') || l?.staffId === myStaffId(); }
export function canEditLeave(l) { return can('hr.manage') || (l?.staffId === myStaffId() && l?.status === 'pending'); }
export function canSeePayroll(p) { return can('payroll.run') || p?.staffId === myStaffId(); }

export function maskPhone(p) {
  const d = String(p || '');
  return can('customers.contact') ? d : d ? `••••••${d.replace(/\D/g, '').slice(-2)}` : '';
}

// ---------- activity log ----------
const AUDIT_MAX = 3000;
export function audit(action, detail = '', ref = null) {
  if (!Array.isArray(db.audit)) db.audit = [];
  const u = currentUser();
  db.audit.push({ id: uid(), at: new Date().toISOString(), by: u?.id || null, byName: u?.name || (rbacOn() ? 'Unknown' : 'Owner'), action, detail: String(detail).slice(0, 300), ref });
  if (db.audit.length > AUDIT_MAX) db.audit.splice(0, db.audit.length - AUDIT_MAX);
  save('audit');
}
