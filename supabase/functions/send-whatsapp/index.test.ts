// Run with:  node --experimental-strip-types supabase/functions/send-whatsapp/index.test.ts
// (or: deno test supabase/functions/send-whatsapp/)
import { handle } from './index.ts';

const env = { WHATSAPP_TOKEN: 'tok', WHATSAPP_PHONE_ID: '555', RELAY_KEY: 'k3y' };
let pass = 0;
const ok = (c: unknown, m: string) => { if (!c) throw new Error('FAIL: ' + m); pass++; console.log('ok ', m); };

const calls: { url: string; init: RequestInit }[] = [];
const fakeFetch = (reply: unknown, status = 200) => async (url: string, init: RequestInit = {}) => {
  calls.push({ url, init });
  return new Response(JSON.stringify(reply), { status });
};
const req = (body: unknown, key = 'k3y', method = 'POST') =>
  new Request('https://x.supabase.co/functions/v1/send-whatsapp', {
    method, headers: { 'content-type': 'application/json', 'x-relay-key': key, origin: 'https://app.test' },
    body: method === 'POST' ? JSON.stringify(body) : undefined,
  });

let r = await handle(req({}, 'k3y', 'OPTIONS'), env);
ok(r.status === 204 && r.headers.get('access-control-allow-origin') === '*', 'CORS preflight');

r = await handle(req({ to: '919811111101', text: 'hi' }, 'wrong'), env, fakeFetch({}));
ok(r.status === 401 && calls.length === 0, 'wrong relay key is rejected before calling WhatsApp');

r = await handle(req({ to: '919811111101', text: 'hi' }), { ...env, RELAY_KEY: '' }, fakeFetch({}));
ok(r.status === 500, 'missing secrets reported');

r = await handle(req({ to: '12', text: 'hi' }), env, fakeFetch({}));
ok(r.status === 400, 'bad number rejected');

r = await handle(req({ to: '+91 98111 11101', text: 'Hello Priya' }), env, fakeFetch({ messages: [{ id: 'wamid.1' }] }));
let body = JSON.parse(String(calls.at(-1)!.init.body));
ok(r.status === 200 && (await r.json()).id === 'wamid.1', 'free text sent, message id returned');
ok(calls.at(-1)!.url === 'https://graph.facebook.com/v23.0/555/messages', 'Graph URL uses phone number id');
ok((calls.at(-1)!.init.headers as Record<string, string>).Authorization === 'Bearer tok', 'token added server-side');
ok(body.to === '919811111101' && body.type === 'text' && body.text.body === 'Hello Priya', 'text payload');

r = await handle(req({ to: '919811111101', template: 'booking_confirm', lang: 'en', params: ['Priya', 'Line\nbreak', ''] }), env, fakeFetch({ messages: [{ id: 'w2' }] }));
body = JSON.parse(String(calls.at(-1)!.init.body));
ok(body.type === 'template' && body.template.name === 'booking_confirm', 'template payload');
ok(body.template.components[0].parameters[1].text === 'Line break' && body.template.components[0].parameters[2].text === '-', 'params cleaned (no newlines, no empty values)');

r = await handle(req({ to: '919811111101', template: 'hello_world', lang: 'en_US' }), env, fakeFetch({ messages: [{ id: 'w3' }] }));
body = JSON.parse(String(calls.at(-1)!.init.body));
ok(!('components' in body.template), 'template without params sends no components');

r = await handle(req({ to: '919811111101', text: 'late' }), env, fakeFetch({ error: { message: 'Re-engagement message', code: 131047 } }, 400));
const err = await r.json();
ok(r.status === 400 && /24-hour/.test(err.error) && err.code === 131047, 'outside-24h error explained');

r = await handle(req({ to: '919811111101', text: 'x' }), { ...env, ALLOWED_ORIGINS: 'https://studio.example' }, fakeFetch({ messages: [{ id: 'w4' }] }));
ok(r.headers.get('access-control-allow-origin') === 'https://studio.example', 'origin allow-list');

console.log(`\n${pass} relay tests passed`);
