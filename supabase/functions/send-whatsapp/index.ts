// Studio Desk – WhatsApp relay (Supabase Edge Function).
//
// The app's "Other API / webhook" provider has a "Studio Desk relay" preset that POSTs here.
// The WhatsApp Cloud API token stays on the server (function secrets), never on staff phones,
// and the browser avoids the CORS limits many provider APIs have.
//
//   supabase secrets set WHATSAPP_TOKEN=EAAG... WHATSAPP_PHONE_ID=1234567890 RELAY_KEY=$(openssl rand -hex 24)
//   supabase functions deploy send-whatsapp --no-verify-jwt
//
// Request (JSON, header x-relay-key: <RELAY_KEY>):
//   { "to": "919811111101", "text": "…", "template": "booking_confirm" | "", "lang": "en", "params": ["Priya", …] }
// With a template name it sends that approved template (body parameters = params);
// without one it sends free text, which WhatsApp only delivers inside the 24-hour service window.

export interface Env {
  WHATSAPP_TOKEN?: string;
  WHATSAPP_PHONE_ID?: string;
  RELAY_KEY?: string;
  GRAPH_VERSION?: string;
  ALLOWED_ORIGINS?: string; // comma separated, e.g. "https://miraclestudio.web.app"; empty = any
}

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

function cors(origin: string | null, env: Env): Record<string, string> {
  const allowed = (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  const allow = !allowed.length ? '*' : origin && allowed.includes(origin) ? origin : allowed[0];
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Headers': 'content-type, x-relay-key, authorization, apikey',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  };
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const clean = (s: unknown, max = 1024) =>
  String(s ?? '').replace(/[\r\n\t]+/g, ' ').replace(/ {4,}/g, '   ').trim().slice(0, max);

export async function handle(req: Request, env: Env, fetchImpl: Fetch = fetch): Promise<Response> {
  const h = cors(req.headers.get('origin'), env);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: h });
  if (req.method !== 'POST') return json(405, { error: 'POST only' }, h);
  if (!env.WHATSAPP_TOKEN || !env.WHATSAPP_PHONE_ID || !env.RELAY_KEY) {
    return json(500, { error: 'Relay not configured: set WHATSAPP_TOKEN, WHATSAPP_PHONE_ID and RELAY_KEY' }, h);
  }
  if (!safeEqual(req.headers.get('x-relay-key') || '', env.RELAY_KEY)) return json(401, { error: 'Bad relay key' }, h);

  let body: { to?: string; text?: string; template?: string; lang?: string; params?: unknown };
  try { body = await req.json(); } catch { return json(400, { error: 'Body must be JSON' }, h); }

  const to = String(body.to || '').replace(/\D/g, '');
  if (to.length < 10 || to.length > 15) return json(400, { error: 'Invalid "to" number (country code + number, digits only)' }, h);
  const template = clean(body.template, 512);
  const text = String(body.text || '').slice(0, 4096);
  const params = Array.isArray(body.params) ? body.params.map((p) => clean(p)) : [];
  if (!template && !text.trim()) return json(400, { error: 'Send "text" or a "template" name' }, h);

  const payload = template
    ? {
        messaging_product: 'whatsapp', to, type: 'template',
        template: {
          name: template, language: { code: clean(body.lang, 15) || 'en' },
          ...(params.length ? { components: [{ type: 'body', parameters: params.map((p) => ({ type: 'text', text: p || '-' })) }] } : {}),
        },
      }
    : { messaging_product: 'whatsapp', to, type: 'text', text: { preview_url: true, body: text } };

  const url = `https://graph.facebook.com/${env.GRAPH_VERSION || 'v23.0'}/${env.WHATSAPP_PHONE_ID}/messages`;
  let res: Response;
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.WHATSAPP_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch (e) {
    return json(502, { error: 'Could not reach WhatsApp: ' + (e as Error).message }, h);
  }
  const data = await res.json().catch(() => ({})) as { messages?: { id: string }[]; error?: { message?: string; code?: number } };
  if (!res.ok) {
    const code = data.error?.code;
    const hint = code === 131047 ? ' (outside the 24-hour window: use an approved template)' : '';
    return json(res.status, { error: (data.error?.message || `WhatsApp error ${res.status}`) + hint, code }, h);
  }
  return json(200, { ok: true, id: data.messages?.[0]?.id || null }, h);
}

// Deno / Supabase runtime entry point (skipped when imported by tests under Node).
declare const Deno: { serve: (h: (r: Request) => Promise<Response>) => void; env: { toObject: () => Record<string, string> } } | undefined;
if (typeof Deno !== 'undefined') Deno.serve((req) => handle(req, Deno!.env.toObject() as Env));
