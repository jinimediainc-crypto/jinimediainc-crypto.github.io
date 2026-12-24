// Settings → Messaging: provider (WhatsApp link / Cloud API / any API), automation rules, test.
import { db, save } from '../store.js';
import { esc, toast, options, formData } from '../util.js';
import { TEMPLATE_INFO, VARS } from '../notify.js';
import {
  PROVIDERS, RULES, DEFAULT_PARAMS, WEBHOOK_PRESETS, msgSettings, secrets, rule, sendTest, fillWebhook, webhookContext,
} from '../messaging.js';
import { audit } from '../auth.js';
import { refresh } from '../nav.js';

const masked = (v) => (v ? `saved ••••${String(v).slice(-4)}` : '');

export function messagingSectionHtml() {
  const m = msgSettings();
  const sec = secrets();
  const p = m.provider;
  const tplRows = Object.keys(TEMPLATE_INFO).map((k) => {
    const t = m.cloud.templates?.[k] || {};
    return `<tr><td>${esc(TEMPLATE_INFO[k].label)}</td>
      <td><input name="tpl_${k}" value="${esc(t.name || '')}" placeholder="${p === 'cloud' ? 'free text (24 h only)' : k}" class="mono"></td>
      <td><input name="par_${k}" value="${esc(t.params ?? '')}" placeholder="${esc(DEFAULT_PARAMS[k] || '')}" class="mono"></td></tr>`;
  }).join('');
  return `<form class="form" data-msg>
    <div class="field"><span>How should messages be sent?</span>
      <div class="stack" style="gap:6px">${Object.entries(PROVIDERS).map(([k, v]) => `<label class="check"><input type="radio" name="provider" value="${k}" ${k === p ? 'checked' : ''}> <span><b>${esc(v.label)}</b><br><span class="muted">${{
        link: 'Free. Opens WhatsApp / WhatsApp Business on this phone with the message typed – you tap Send. Automatic messages wait in Messages → To send.',
        cloud: 'Sends by itself through your WhatsApp Business number (Meta). Needs a Meta Business account, a phone number ID, an access token and approved templates. Meta charges per conversation.',
        webhook: 'Sends through any provider that has an HTTP API – Interakt, AiSensy, Gupshup, Wati – or your own automation in Make / Zapier / n8n, or the Studio Desk relay on Supabase.',
      }[k]}</span></span></label>`).join('')}</div></div>

    <fieldset data-show="cloud" class="${p === 'cloud' ? '' : 'hidden'}"><legend>WhatsApp Business Cloud API</legend>
      <div class="grid-2"><label class="field"><span>Phone number ID</span><input name="phoneNumberId" value="${esc(m.cloud.phoneNumberId)}" inputmode="numeric" class="mono"></label>
      <label class="field"><span>Access token</span><input name="cloudToken" type="password" autocomplete="off" placeholder="${esc(masked(sec.cloudToken) || 'Permanent token (System User)')}" class="mono"></label></div>
      <div class="grid-2"><label class="field"><span>Graph API version</span><input name="apiVersion" value="${esc(m.cloud.apiVersion)}" class="mono"><span class="hint">Use the latest version shown in your Meta app dashboard</span></label>
      <label class="field"><span>Template language</span><input name="lang" value="${esc(m.cloud.lang)}" class="mono" placeholder="en"><span class="hint">e.g. en, en_US, hi</span></label></div>
      <details class="muted"><summary>Setup steps</summary><ol style="margin:6px 0 0 18px">
        <li>Create a Meta Business account and an app with the WhatsApp product (developers.facebook.com).</li>
        <li>Add your business phone number. Copy its <b>Phone number ID</b>.</li>
        <li>Create a <b>System User</b> and a permanent access token with <code>whatsapp_business_messaging</code> permission.</li>
        <li>Create message templates (WhatsApp Manager → Templates) for confirmation, reminder, receipt… and wait for approval. Map them below.</li>
        <li>Without a template, only free-text replies within 24 hours of the customer's last message are delivered.</li>
      </ol></details>
    </fieldset>

    <fieldset data-show="webhook" class="${p === 'webhook' ? '' : 'hidden'}"><legend>Other API / webhook</legend>
      <label class="field"><span>Start from</span><select name="preset">${options(Object.entries(WEBHOOK_PRESETS).map(([k, v]) => [k, v.label]), m.webhook.preset || 'generic')}</select></label>
      <div class="grid-2"><label class="field"><span>URL (https)</span><input name="url" type="url" value="${esc(m.webhook.url)}" class="mono" placeholder="https://…"></label>
      <label class="field"><span>Method</span><select name="method">${options(['POST', 'PUT'], m.webhook.method || 'POST')}</select></label></div>
      <label class="field"><span>API key / secret</span><input name="webhookKey" type="password" autocomplete="off" placeholder="${esc(masked(sec.webhookKey) || 'Used as {{api_key}} in headers or body')}" class="mono"></label>
      <label class="field"><span>Headers (JSON)</span><textarea name="headers" rows="4" class="mono">${esc(m.webhook.headers)}</textarea></label>
      <label class="field"><span>Body template (JSON)</span><textarea name="body" rows="9" class="mono">${esc(m.webhook.body)}</textarea>
        <span class="hint">Placeholders: {{to}} {{to_local}} {{country_code}} {{text}} {{kind}} {{template}} {{template_name}} {{lang}} {{params_json}} {{api_key}} ${VARS.map((v) => `{{${v}}}`).join(' ')}</span></label>
      <label class="check"><input type="checkbox" name="simple" ${m.webhook.simple ? 'checked' : ''}> Simple request (for webhooks that block browser calls – response can't be checked, custom headers are not sent)</label>
      <button type="button" class="btn btn-ghost btn-sm" data-hookpreview>Preview request</button>
      <pre class="msg-preview mono hidden" data-hookout></pre>
      <p class="muted">Many provider APIs only accept calls from a server. If a provider refuses calls from the browser, point this at a Make / n8n scenario or the Studio Desk relay (supabase/functions/send-whatsapp), which call the provider for you.</p>
    </fieldset>

    <fieldset data-show="cloud webhook" class="${p === 'link' ? 'hidden' : ''}"><legend>Approved templates & parameters</legend>
      <p class="muted">Template name as approved in WhatsApp Manager / your provider, and the booking details that fill {{1}}, {{2}}… in order. Leave parameters blank for the default shown, or type <code>none</code> for a template without parameters.</p>
      <div class="table-wrap"><table class="table"><thead><tr><th>Message</th><th>Template name</th><th>Parameters (in order)</th></tr></thead><tbody>${tplRows}</tbody></table></div>
    </fieldset>

    <fieldset><legend>Automation rules</legend>
      <p class="muted">${p === 'link' ? 'With WhatsApp links, these messages are prepared for you and wait in Messages → To send (and pop up right after you save a booking or payment).' : 'These messages are sent automatically while the app is open on any device.'}</p>
      ${RULES.map((r0) => {
        const r = rule(r0.id);
        return `<div class="rule-row"><label class="check" style="margin:0"><input type="checkbox" name="rule_${r.id}" ${r.on ? 'checked' : ''}> ${esc(r.label)}</label><span class="muted">${esc(TEMPLATE_INFO[r.kind]?.label || r.kind)}</span>
          ${r.at !== undefined ? `<div class="rule-opts">at <input type="time" name="at_${r.id}" value="${esc(r.at)}"> the day before (or the morning of the shoot if the app was closed)</div>` : ''}
          ${r.days !== undefined ? `<div class="rule-opts">after <input type="number" min="0" max="30" name="days_${r.id}" value="${esc(r.days)}" style="width:70px"> day(s)</div>` : ''}</div>`;
      }).join('')}
      <div class="grid-2"><label class="field"><span>Quiet hours from</span><input type="time" name="quietFrom" value="${esc(m.quietFrom)}"></label>
      <label class="field"><span>Quiet hours until</span><input type="time" name="quietTo" value="${esc(m.quietTo)}"></label></div>
      <p class="muted">Scheduled messages (reminders, thank-yous, offers) are held during quiet hours. Edit the wording in “WhatsApp message templates”.</p>
    </fieldset>

    <fieldset><legend>Test</legend>
      <div class="row-wrap"><input name="testPhone" type="tel" value="${esc(db.settings.ownerPhone || '')}" placeholder="WhatsApp number" style="max-width:220px"><button type="button" class="btn" data-test>Send test message</button></div>
      <p class="muted" data-testout>${p === 'cloud' ? 'The Cloud API test sends Meta’s “hello_world” template.' : ''}</p>
    </fieldset>
    <p class="muted">🔒 API keys and tokens stay on this device and are <b>not</b> included in backup files. Re-enter them after restoring on a new phone.</p>
    <div class="btn-row"><button class="btn btn-primary">Save messaging</button></div>
  </form>`;
}

export function wireMessaging(root) {
  const f = root.querySelector('[data-msg]');
  if (!f) return;
  const show = () => {
    const p = f.querySelector('[name=provider]:checked').value;
    f.querySelectorAll('[data-show]').forEach((el) => el.classList.toggle('hidden', !el.dataset.show.split(' ').includes(p)));
  };
  f.querySelectorAll('[name=provider]').forEach((r) => (r.onchange = show));
  f.preset.onchange = () => {
    const pr = WEBHOOK_PRESETS[f.preset.value];
    if (!pr) return;
    if (pr.url || !f.url.value) f.url.value = pr.url;
    f.headers.value = pr.headers;
    f.body.value = pr.body;
  };

  const collect = () => {
    const d = formData(f);
    const m = msgSettings();
    const next = structuredClone(m);
    next.provider = d.provider;
    next.cloud = { ...m.cloud, phoneNumberId: d.phoneNumberId.trim(), apiVersion: d.apiVersion.trim() || 'v23.0', lang: d.lang.trim() || 'en', templates: {} };
    for (const k of Object.keys(TEMPLATE_INFO)) {
      const name = (d[`tpl_${k}`] || '').trim(), params = (d[`par_${k}`] || '').trim();
      if (name || params) next.cloud.templates[k] = { name, params };
    }
    next.webhook = { url: d.url.trim(), method: d.method, headers: d.headers, body: d.body, simple: !!d.simple, preset: d.preset };
    next.rules = {};
    for (const r of RULES) {
      next.rules[r.id] = { on: !!d[`rule_${r.id}`] };
      if (r.at !== undefined) next.rules[r.id].at = d[`at_${r.id}`] || r.at;
      if (r.days !== undefined) next.rules[r.id].days = Number(d[`days_${r.id}`]) || 0;
    }
    next.quietFrom = d.quietFrom; next.quietTo = d.quietTo;
    return { next, d };
  };
  const validate = (next) => {
    if (next.provider === 'webhook') {
      if (!/^https:\/\//i.test(next.webhook.url)) throw new Error('Webhook URL must start with https://');
      try { JSON.parse(fillWebhook(next.webhook.headers || '{}', { api_key: 'x' })); } catch { throw new Error('Headers must be valid JSON'); }
    }
    if (next.provider === 'cloud' && !next.cloud.phoneNumberId) throw new Error('Enter the Phone number ID');
  };
  const apply = ({ next, d }) => {
    db.settings.messaging = next;
    const sec = secrets();
    if (d.cloudToken) sec.cloudToken = d.cloudToken.trim();
    if (d.webhookKey) sec.webhookKey = d.webhookKey.trim();
    save('settings');
  };

  f.onsubmit = (e) => {
    e.preventDefault();
    const c = collect();
    try { validate(c.next); } catch (err) { return toast(err.message, 'err'); }
    if (c.next.provider === 'cloud' && !secrets().cloudToken && !c.d.cloudToken) return toast('Enter the access token', 'err');
    const before = msgSettings().provider;
    apply(c);
    audit('settings.change', `Messaging: ${PROVIDERS[c.next.provider].label}${before !== c.next.provider ? ` (was ${PROVIDERS[before]?.label})` : ''}; rules on: ${RULES.filter((r) => c.next.rules[r.id].on).map((r) => r.id).join(', ')}`);
    toast('Messaging saved'); refresh({ keepScroll: true });
  };

  root.querySelector('[data-hookpreview]').onclick = () => {
    const { next } = collect();
    const out = root.querySelector('[data-hookout]');
    const sample = db.bookings.find((b) => b.status !== 'cancelled');
    if (!sample) { out.textContent = 'Add a booking first to preview.'; out.classList.remove('hidden'); return; }
    const saved = db.settings.messaging;
    db.settings.messaging = next; // preview with unsaved values
    try {
      const item = { id: 'preview', kind: 'confirm', to: 'customer', bookingId: sample.id, phone: sample && db.customers.find((c) => c.id === sample.customerId)?.phone, extra: null };
      const ctx = webhookContext(item, '…message text…');
      const body = fillWebhook(next.webhook.body, ctx);
      let pretty = body;
      try { pretty = JSON.stringify(JSON.parse(body), null, 2); } catch { pretty = `⚠️ Body is not valid JSON:\n${body}`; }
      out.textContent = `${next.webhook.method} ${next.webhook.url}\n${fillWebhook(next.webhook.headers, { ...ctx, api_key: '••••' })}\n\n${pretty}`;
    } finally { db.settings.messaging = saved; }
    out.classList.remove('hidden');
  };

  root.querySelector('[data-test]').onclick = async (e) => {
    const btn = e.currentTarget;
    const phone = f.testPhone.value;
    const out = root.querySelector('[data-testout]');
    if (String(phone).replace(/\D/g, '').length < 10) return toast('Enter a WhatsApp number', 'err');
    const c = collect();
    try { validate(c.next); } catch (err) { return toast(err.message, 'err'); }
    apply(c); // test what is on screen
    btn.disabled = true; out.textContent = 'Sending…';
    try {
      const r = await sendTest(phone);
      out.textContent = r === 'opened' ? 'WhatsApp opened with a test message.' : `✓ Accepted by the API${r && r !== 'sent' ? ` (id ${r})` : ''}. Check the phone.`;
    } catch (err) { out.textContent = `✗ ${err.message}`; }
    btn.disabled = false;
  };
}
