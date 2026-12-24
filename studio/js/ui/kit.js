import { esc } from '../core/dom.js';
import { payStatus, STATUS } from '../domain/bookings.js';
import { initials } from '../core/format.js';

export function emptyState(icon, title, text = '', action = '') {
  return `<div class="empty"><div class="empty-icon">${icon}</div><h3>${esc(title)}</h3>${text ? `<p>${esc(text)}</p>` : ''}${action}</div>`;
}

export const statusBadge = (s) => `<span class="badge ${STATUS[s]?.cls || ''}">${esc(STATUS[s]?.label || s)}</span>`;
export const payBadge = (b) => { const p = payStatus(b); return `<span class="badge ${p.cls}">${p.label}</span>`; };
/** Round badge with a person's initials. */
export const avatar = (name, cls = '') => `<span class="avatar${cls ? ' ' + cls : ''}">${esc(initials(name))}</span>`;
