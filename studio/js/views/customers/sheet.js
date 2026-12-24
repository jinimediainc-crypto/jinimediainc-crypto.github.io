import { confirmDialog, esc, formData, openSheet, options, toast } from '../../core/dom.js';
import { back, go, refresh } from '../../core/router.js';
import { db, remove, upsert } from '../../core/store.js';
import { audit } from '../../domain/auth.js';
import { SOURCES } from '../../domain/customers.js';

// ---------- add / edit ----------
export function customerSheet(c = null) {
  const x = c || { name: '', phone: '', email: '', babyName: '', babyDob: '', notes: '', source: '', tags: [], address: '' };
  const sh = openSheet({ title: c ? 'Edit customer' : 'Add customer', body: `<form class="form">
    <label class="field"><span>Parent name *</span><input name="name" value="${esc(x.name)}" required></label>
    <div class="grid-2"><label class="field"><span>WhatsApp number *</span><input name="phone" type="tel" value="${esc(x.phone)}" required></label>
    <label class="field"><span>Email</span><input name="email" type="email" value="${esc(x.email)}"></label></div>
    <div class="grid-2"><label class="field"><span>Baby / kid name</span><input name="babyName" value="${esc(x.babyName)}"></label>
    <label class="field"><span>Date of birth</span><input name="babyDob" type="date" value="${esc(x.babyDob)}"></label></div>
    <div class="grid-2"><label class="field"><span>Came via</span><select name="source"><option value="">—</option>${options(SOURCES.map((v) => [v, v]), x.source)}</select></label>
    <label class="field"><span>Tags (comma separated)</span><input name="tags" value="${esc((x.tags || []).join(', '))}" placeholder="VIP, twins, outdoor"></label></div>
    <label class="field"><span>Address</span><input name="address" value="${esc(x.address || '')}"></label>
    <label class="field"><span>Notes</span><textarea name="notes" rows="2">${esc(x.notes)}</textarea></label>
    <div class="btn-row">${c ? '<button type="button" class="btn btn-danger-ghost" data-del>Delete</button><span class="spacer"></span>' : ''}<button class="btn btn-primary">Save</button></div></form>` });
  const f = sh.el.querySelector('form');
  f.onsubmit = (e) => {
    e.preventDefault();
    const d = formData(f);
    if (!d.name || d.phone.replace(/\D/g, '').length < 10) return toast('Name and a valid phone are required', 'err');
    const digits = d.phone.replace(/\D/g, '').slice(-10);
    const dup = db.customers.find((o) => o.id !== x.id && String(o.phone || '').replace(/\D/g, '').slice(-10) === digits);
    if (dup) return toast(`${dup.name} already has this number – open that customer instead`, 'err', 4000);
    d.tags = String(d.tags || '').split(',').map((t) => t.trim()).filter(Boolean);
    const saved = upsert('customers', { ...x, ...d, createdAt: x.createdAt || new Date().toISOString() });
    audit(c ? 'customer.edit' : 'customer.create', saved.name, saved.id);
    const led = db.ledgers.find((l) => l.customerId === saved.id);
    if (led) { led.name = `${saved.name} (${saved.phone.slice(-4)})`; upsert('ledgers', led); }
    sh.close(); toast('Saved');
    c ? refresh() : go(`customer/${saved.id}`);
  };
  const del = sh.el.querySelector('[data-del]');
  if (del) del.onclick = async () => {
    const links = [
      [db.bookings.filter((b) => b.customerId === c.id).length, 'booking'],
      [db.docs.filter((d) => d.customerId === c.id).length, 'document'],
      [db.plans.filter((p) => p.customerId === c.id).length, 'prepaid package'],
    ].filter(([n]) => n);
    const led = db.ledgers.find((l) => l.customerId === c.id);
    if (led && db.vouchers.some((v) => v.lines.some((l) => l.ledgerId === led.id))) links.push([1, 'accounting entry']);
    if (links.length) return toast(`Linked records exist (${links.map(([n, w]) => `${n} ${w}${n > 1 ? 's' : ''}`).join(', ')}) – a customer with history cannot be deleted`, 'err', 5000);
    if (await confirmDialog(`Delete ${c.name}?`, { ok: 'Delete', danger: true })) {
      if (led) remove('ledgers', led.id);
      remove('customers', c.id); audit('customer.delete', c.name, c.id); sh.close(); toast('Deleted'); back('customers');
    }
  };
}
