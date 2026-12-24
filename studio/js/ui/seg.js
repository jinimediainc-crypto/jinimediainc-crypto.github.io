// Segmented control: pick one of a few options (tabs, filters, payment mode, theme).
import { esc } from '../core/dom.js';

/**
 * options: [[value, label], …] – falsy entries are skipped. Labels are trusted markup (emoji, counts).
 * name: identifies the control for onSeg(); current: the value shown as selected.
 */
export const seg = (name, options, current) => `<div class="seg" data-seg="${name}" role="group">${options.filter(Boolean).map(([v, label]) => {
  const on = String(v) === String(current);
  return `<button type="button" data-v="${esc(v)}" class="${on ? 'on' : ''}" aria-pressed="${on}">${label}</button>`;
}).join('')}</div>`;

/** Run fn(value, button) when an option of control `name` inside root is picked; it is highlighted at once. */
export function onSeg(root, name, fn) {
  root.querySelectorAll(`[data-seg="${name}"] [data-v]`).forEach((b) => (b.onclick = () => {
    b.parentElement.querySelectorAll('[data-v]').forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', x === b); });
    fn(b.dataset.v, b);
  }));
}
