import { esc } from '../core/dom.js';
import { db, get } from '../core/store.js';
import { can, maskPhone } from '../domain/auth.js';
import { findOrCreateCustomer } from '../domain/bookings.js';
import { avatar } from './kit.js';

// ---------- customer picker (shared with the package sale sheet) ----------
export function customerPicker(box, st, { walkin = false, onChange = () => {} } = {}) {
  const contact = can('customers.contact');
  function draw() {
    const c = st.customerId && get('customers', st.customerId);
    if (c) {
      box.innerHTML = `<div class="chip-sel">${avatar(c.name)}<div class="item-main"><b>${esc(c.name)}</b><div class="item-sub">${esc(maskPhone(c.phone))}${c.babyName ? ` · 👶 ${esc(c.babyName)}` : ''}</div></div>${st.locked ? '' : '<button type="button" class="btn btn-sm btn-ghost" data-change>Change</button>'}</div>`;
      const ch = box.querySelector('[data-change]');
      if (ch) ch.onclick = () => { st.customerId = null; draw(); onChange(); };
      return;
    }
    box.innerHTML = `<div class="search"><input type="search" data-cq placeholder="Search existing customer…" autocomplete="off"></div>
      <div class="list" data-cres></div>
      <div class="grid-2 mt-2"><label class="field"><span>${walkin ? 'Name (optional)' : 'Or new customer name'}</span><input data-nn value="${esc(st.newName || '')}" autocomplete="off"></label>
      <label class="field"><span>WhatsApp${walkin ? ' (optional – links it to the customer)' : ''}</span><input data-np type="tel" value="${esc(st.newPhone || '')}" autocomplete="off"></label></div>`;
    const qi = box.querySelector('[data-cq]');
    const res = box.querySelector('[data-cres]');
    qi.oninput = () => {
      const q = qi.value.trim().toLowerCase();
      const digits = q.replace(/\D/g, '');
      const list = q ? db.customers.filter((x) => `${x.name} ${x.babyName || ''}`.toLowerCase().includes(q) || (contact && digits.length >= 3 && String(x.phone || '').includes(digits))).slice(0, 6) : [];
      res.innerHTML = list.map((x) => `<button type="button" class="item" data-pick="${x.id}">${avatar(x.name)}<div class="item-main"><b>${esc(x.name)}</b><div class="item-sub">${esc(maskPhone(x.phone))}${x.babyName ? ` · 👶 ${esc(x.babyName)}` : ''}</div></div></button>`).join('');
      res.querySelectorAll('[data-pick]').forEach((b) => (b.onclick = () => { st.customerId = b.dataset.pick; draw(); onChange(); }));
    };
    box.querySelector('[data-nn]').oninput = (e) => { st.newName = e.target.value; };
    box.querySelector('[data-np]').oninput = (e) => { st.newPhone = e.target.value; };
  }
  draw();
  return { redraw: draw };
}
// Resolve the picker into a customer id (creates the customer if new details were typed).
export function resolveCustomer(st, { required = true } = {}) {
  if (st.customerId) return st.customerId;
  const name = String(st.newName || '').trim();
  const phone = String(st.newPhone || '').trim();
  if (phone.replace(/\D/g, '').length >= 10) {
    if (!name) throw new Error('Enter the customer name');
    return findOrCreateCustomer({ name, phone }).id;
  }
  if (required) throw new Error('Choose a customer, or enter a new name and a valid WhatsApp number');
  if (phone) throw new Error('Enter a valid WhatsApp number (10 digits) or leave it empty');
  return null;
}
