import { esc } from '../../core/dom.js';
import { db, saveSettings } from '../../core/store.js';
import { audit, can } from '../../domain/auth.js';
import { ACCENTS, applyTheme, contrast, DEFAULT_ACCENT, isHex, palette, resolved, setPrefs } from '../../services/theme.js';
import { reopen } from './reopen.js';
import { onSeg, seg } from '../../ui/seg.js';

// ---------- appearance ----------
export function appearanceHtml() {
  const r = resolved();
  const brand = can('settings.manage');
  const p = palette(r.accent, r);
  const ratio = contrast(p['--primary'], p['--primary-ink']).toFixed(1);
  return `<div class="stack" data-appearance>
    <div class="field"><span>Theme (this device)</span>${seg('ap-mode', [['system', '📱 Auto'], ['light', '☀️ Light'], ['dark', '🌙 Dark']], r.mode)}</div>
    <div class="field"><span>Contrast (this device)</span>${seg('ap-contrast', [['auto', 'Auto'], ['normal', 'Normal'], ['more', '◐ High contrast']], r.contrastPref)}
      <span class="hint">High contrast uses darker text, thicker borders and stronger focus rings – easier in bright studio light and for older eyes.</span></div>
    ${brand ? `<div class="field"><span>Studio accent colour (all devices)</span>
      <div class="swatches">${ACCENTS.map(([hex, name]) => `<button type="button" class="swatch ${hex.toLowerCase() === r.accent.toLowerCase() ? 'on' : ''}" data-accent="${hex}" style="background:${hex}" title="${esc(name)}" aria-label="${esc(name)}"></button>`).join('')}
        <label class="swatch-custom"><input type="color" value="${esc(isHex(r.accent) ? r.accent : DEFAULT_ACCENT)}" data-custom aria-label="Custom colour"><span class="muted">Custom</span></label></div>
      <span class="hint">Pick your logo colour. It is automatically darkened or lightened just enough to keep text readable (WCAG ${r.high ? 'AAA 7:1' : 'AA 4.5:1'}).</span></div>` : ''}
    <div class="preview-row"><button type="button" class="btn btn-primary btn-sm">Primary</button><button type="button" class="btn btn-soft btn-sm">Soft</button><span class="badge badge-primary">Badge</span><span class="badge st-confirmed">Confirmed</span><span class="badge pay-unpaid">Unpaid</span><a href="#/settings?open=appearance">Link</a>
      <span class="muted">Button text contrast ${ratio}:1</span></div>
  </div>`;
}
export function wireAppearance(el) {
  const box = el.querySelector('[data-appearance]');
  if (!box) return;
  onSeg(box, 'ap-mode', (v) => { setPrefs({ mode: v }); reopen('appearance'); });
  onSeg(box, 'ap-contrast', (v) => { setPrefs({ contrast: v === 'auto' ? undefined : v }); reopen('appearance'); });
  const setAccent = (hex) => {
    saveSettings({ theme: { ...(db.settings.theme || {}), accent: hex } });
    applyTheme();
    audit('settings.change', `Accent colour ${hex}`);
    reopen('appearance');
  };
  box.querySelectorAll('[data-accent]').forEach((b) => (b.onclick = () => setAccent(b.dataset.accent)));
  const custom = box.querySelector('[data-custom]');
  if (custom) {
    custom.oninput = () => { for (const [k, v] of Object.entries(palette(custom.value, resolved()))) document.documentElement.style.setProperty(k, v); };
    custom.onchange = () => setAccent(custom.value.toLowerCase());
  }
}
