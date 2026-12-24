// Staff roles & permissions, WhatsApp providers (link / Cloud API / webhook), automation rules and outbox.
module.exports = {
  title: 'RBAC + messaging automation',
  ignoreConsole: ['status of 400'],
  async run(t) {
    const { page, ctx, BASE, step, assert, shot, closeSheets } = t;
  const opened = () => page.evaluate(() => window.__opened || []);
  const outbox = () => page.evaluate(async () => (await __m('store')).db.outbox.map((m) => ({ kind: m.kind, to: m.to, status: m.status, via: m.via, error: m.error, rule: m.rule })));
  // webhook + cloud API mocks
  const hooks = [];
  await ctx.route('https://hooks.example.test/**', async (route) => {
    const r = route.request();
    hooks.push({ url: r.url(), headers: r.headers(), body: r.postData() });
    await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ id: 'hook-' + hooks.length }) });
  });
  const graph = [];
  let graphFail = false;
  await ctx.route('https://graph.facebook.com/**', async (route) => {
    const r = route.request();
    if (r.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' } });
    graph.push({ url: r.url(), auth: r.headers().authorization, body: JSON.parse(r.postData() || '{}') });
    if (graphFail) return route.fulfill({ status: 400, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ error: { message: 'Re-engagement message', code: 131047 } }) });
    await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ messages: [{ id: 'wamid.TEST' + graph.length }] }) });
  });

  step('onboarding with sample data');
  await t.onboard({ shop: '9876500000' });
  await shot('01-home');

  // ---------- link mode: booking → send-now sheet ----------
  step('link mode: new booking queues confirmation + owner alert');
  const newBooking = async (name, phone, adv = '0') => {
    await page.goto(BASE + '#/bookings/new');
    await page.waitForSelector('[data-form]');
    await page.fill('[name=c_name]', name);
    await page.fill('[name=c_phone]', phone);
    const d = await page.evaluate(() => { const x = new Date(); x.setDate(x.getDate() + 6); return x.toISOString().slice(0, 10); });
    await page.fill('[name=date]', d);
    await page.dispatchEvent('[name=date]', 'change');
    const free = await page.$$('.slot:not(.busy)');
    await free[Math.min(free.length - 1, 2 + Math.floor(Math.random() * 4))].click();
    if (await page.$('[name=advance]')) await page.fill('[name=advance]', adv);
    await page.click('[data-form] button.btn-primary');
    await page.waitForSelector('.kv');
  };
  await newBooking('Link Mode Parent', '9123400001', '1000');
  await page.waitForSelector('.sheet-head h2', { timeout: 3000 });
  const t1 = await page.textContent('.sheet-head h2');
  const rows = await page.$$eval('.sheet .msg-item b', (b) => b.map((x) => x.textContent));
  console.log('  sheet:', t1, rows);
  assert(/send updates/i.test(t1), 'send-now sheet opened after booking');
  assert(rows.length === 3, 'confirm + owner alert + receipt queued (got ' + rows.length + ')');
  await shot('02-sendnow');
  await page.click('.sheet [data-link]');
  await page.waitForTimeout(200);
  assert((await page.$$('.sheet .msg-item .badge.st-delivered')).length === 1, 'sheet redraws with “Sent” badge');
  const op = await opened();
  assert(op.some((u) => u.startsWith('https://wa.me/91912340000') && decodeURIComponent(u).includes('Link Mode Parent')), 'wa.me link opened for customer');
  let ob = await outbox();
  assert(ob.filter((m) => m.status === 'sent').length === 1 && ob.filter((m) => m.status === 'pending' && ['owner', 'receipt'].includes(m.kind)).length === 2, 'one sent, owner+receipt still pending');
  await closeSheets();

  step('messages page lists pending');
  await page.goto(BASE + '#/messages');
  await page.waitForSelector('.msg-item');
  const pend = await page.$$eval('.msg-item', (x) => x.length);
  console.log('  pending rows:', pend);
  assert(pend >= 2, 'pending messages listed');
  await shot('03-messages');
  await page.click('[data-next]').catch(() => {});
  await page.waitForTimeout(200);

  step('home banner for waiting messages');
  await page.goto(BASE + '#/home');
  await page.waitForSelector('.kpis');
  assert(!!(await page.$('a[href="#/messages"].btn')), 'home banner links to messages');

  // ---------- webhook provider ----------
  step('switch to webhook provider and auto-send');
  await page.goto(BASE + '#/settings?open=messaging');
  await page.waitForSelector('[data-msg]');
  await page.check('[data-msg] [name=provider][value=webhook]');
  await page.fill('[data-msg] [name=url]', 'https://hooks.example.test/studio');
  await page.fill('[data-msg] [name=webhookKey]', 'sk_test_123');
  await page.fill('[data-msg] [name=headers]', '{"Content-Type":"application/json","X-Api-Key":"{{api_key}}"}');
  await page.click('[data-msg] [data-hookpreview]');
  const prev = await page.textContent('[data-hookout]');
  assert(prev.includes('"to": "91') && prev.includes('••••'), 'webhook preview renders JSON with masked key');
  await shot('04-msg-settings');
  await page.click('[data-msg] button.btn-primary');
  await page.waitForTimeout(300);
  const ms = await page.evaluate(async () => { const { db } = await __m('store'); return { p: db.settings.messaging.provider, key: db.settings.secrets.webhookKey }; });
  assert(ms.p === 'webhook' && ms.key === 'sk_test_123', 'webhook provider + secret saved');

  const before = hooks.length;
  await newBooking('Webhook Parent', '9123400002');
  await page.waitForTimeout(1500);
  const newHooks = hooks.slice(before);
  console.log('  webhook calls:', newHooks.length, newHooks[0] && newHooks[0].body.slice(0, 160));
  assert(newHooks.length >= 2, 'confirmation + owner alert POSTed to webhook (plus earlier waiting items)');
  const body0 = newHooks.map((h) => JSON.parse(h.body)).find((b) => b.kind === 'confirm' && b.customer === 'Webhook Parent') || {};
  assert(body0.to === '919123400002' && body0.message.includes('Webhook Parent') && Array.isArray(body0.params), 'webhook body: phone, message, params');
  assert(newHooks[0].headers['x-api-key'] === 'sk_test_123', 'api key placeholder filled in header');
  assert(!(await page.$('.sheet-wrap')), 'no send-now sheet in API mode');
  ob = await outbox();
  assert(ob.filter((m) => m.via === 'webhook' && m.status === 'sent').length >= 2, 'outbox shows sent via webhook');

  // ---------- cloud API ----------
  step('WhatsApp Cloud API with template mapping');
  await page.goto(BASE + '#/settings?open=messaging');
  await page.waitForSelector('[data-msg]');
  await page.check('[data-msg] [name=provider][value=cloud]');
  await page.fill('[data-msg] [name=phoneNumberId]', '1234567890');
  await page.fill('[data-msg] [name=cloudToken]', 'EAAG-test-token');
  await page.fill('[data-msg] [name=tpl_confirm]', 'booking_confirmation');
  await page.click('[data-msg] button.btn-primary');
  await page.waitForTimeout(300);
  const g0 = graph.length;
  await newBooking('Cloud Parent', '9123400003');
  await page.waitForTimeout(1500);
  const calls = graph.slice(g0);
  console.log('  graph calls:', calls.length, JSON.stringify(calls[0]?.body).slice(0, 220));
  const tpl = calls.find((c) => c.body.type === 'template' && c.body.to === '919123400003');
  assert(tpl && tpl.body.template.name === 'booking_confirmation' && tpl.body.template.components[0]?.parameters[0]?.text === 'Cloud Parent', 'confirmation sent as approved template with params');
  assert(tpl && tpl.auth === 'Bearer EAAG-test-token' && /\/v23\.0\/1234567890\/messages$/.test(tpl.url), 'Graph URL + bearer token');
  assert(calls.some((c) => c.body.type === 'text'), 'unmapped owner alert sent as free text');

  step('Cloud API failure → retry state, error shown');
  graphFail = true;
  const bid = await page.evaluate(() => location.hash.split('/')[2]);
  await page.click('[data-pay]');
  await page.waitForSelector('.sheet [name=amount]');
  await page.fill('.sheet [name=amount]', '500');
  await page.click('.sheet form button.btn-primary');
  await page.waitForTimeout(1500);
  ob = await outbox();
  const rec = ob.find((m) => m.kind === 'receipt' && m.status === 'pending' && /131047/.test(m.error || ''));
  assert(!!rec, 'failed receipt kept pending with error + 24h hint');
  graphFail = false;
  await page.goto(BASE + '#/messages');
  await page.waitForSelector('.msg-item');
  await shot('05-messages-api');
  const sendNow = await page.$('[data-api]');
  if (sendNow) { await sendNow.click(); await page.waitForTimeout(800); }
  ob = await outbox();
  assert(!ob.some((m) => m.kind === 'receipt' && m.status === 'pending' && m.error), '“Send now” delivers after fixing');

  step('backup excludes secrets');
  const exp = await page.evaluate(async () => JSON.parse((await __m('store')).exportJSON()));
  assert(!exp.settings.secrets && !JSON.stringify(exp).includes('EAAG-test-token') && !JSON.stringify(exp).includes('sk_test_123'), 'tokens not in backup file');

  // back to link mode for RBAC part
  await page.goto(BASE + '#/settings?open=messaging');
  await page.waitForSelector('[data-msg]');
  await page.check('[data-msg] [name=provider][value=link]');
  await page.click('[data-msg] button.btn-primary');
  await page.waitForTimeout(300);

  // ---------- scheduled rules ----------
  step('scheduled automation (reminders/thanks) queue idempotently');
  const sched = await page.evaluate(async () => {
    const m = await __m('messaging');
    const evening = new Date(); evening.setHours(19, 0, 0, 0);
    const a = m.runSchedules(evening).length;
    const b = m.runSchedules(evening).length;
    return { a, b };
  });
  console.log('  scheduled:', sched);
  assert(sched.b === 0, 'second run queues nothing new (dedupe)');

  // ---------- RBAC ----------
  step('turn on staff logins');
  await page.goto(BASE + '#/settings?open=team');
  await page.waitForSelector('[data-team]');
  await page.click('[data-rbac]');
  await page.waitForSelector('.sheet [name=p1]');
  await page.fill('.sheet [name=p1]', '1234');
  await page.fill('.sheet [name=p2]', '1234');
  await page.click('.sheet form button.btn-primary');
  await page.waitForTimeout(400);
  assert(await page.isVisible('.user-chip-top'), 'user chip shown after turning on');

  const setAccess = async (name, role, pin) => {
    await page.goto(BASE + '#/settings?open=team');
    await page.waitForSelector('[data-team]');
    const id = await page.evaluate(async (n) => (await __m('store')).db.staff.find((s) => s.name === n).id, name);
    await page.click(`[data-user="${id}"]`);
    await page.waitForSelector('.sheet [name=accessRole]');
    await page.selectOption('.sheet [name=accessRole]', role);
    await page.fill('.sheet [name=p1]', pin);
    await page.fill('.sheet [name=p2]', pin);
    await page.click('.sheet form button.btn-primary');
    await page.waitForTimeout(300);
  };
  await setAccess('Arjun Rao', 'photographer', '1111');
  await setAccess('Pooja Patel', 'reception', '2222');
  await setAccess('Imran Khan', 'editor', '3333');
  await shot('06-team');

  step('custom role editor');
  await page.click('[data-addrole]');
  await page.waitForSelector('.sheet [name=copy]');
  await page.selectOption('.sheet [name=copy]', 'photographer');
  await page.check('.sheet [name=perm][value="payments.receive"]');
  await page.check('.sheet [name=perm][value="amounts.view"]');
  await page.fill('.sheet [name=name]', 'Senior photographer');
  await page.click('.sheet form button.btn-primary');
  await page.waitForTimeout(300);
  const roles = await page.evaluate(async () => (await __m('store')).db.settings.roles.map((r) => r.name));
  assert(roles.includes('Senior photographer'), 'custom role created');

  const login = async (name, pin) => {
    await page.evaluate(() => { __m('lock').then((m) => m.switchUser()); });
    await page.waitForSelector('.user-tile');
    const tiles = await page.$$('.user-tile');
    for (const tile of tiles) if ((await tile.textContent()).includes(name)) { await tile.click(); break; }
    await page.waitForSelector('.overlay .pin-dots');
    for (const d of pin) await page.click(`.overlay [data-k="${d}"]`);
    await page.waitForTimeout(400);
  };

  step('photographer: only assigned shoots, no prices/phones/accounts');
  await login('Arjun', '9999'); // wrong
  assert(await page.isVisible('.overlay .pin-dots'), 'wrong PIN keeps login open');
  for (const d of '1111') await page.click(`.overlay [data-k="${d}"]`);
  await page.waitForTimeout(400);
  assert(!(await page.$('.overlay')), 'correct PIN signs in');
  await page.goto(BASE + '#/home');
  await page.waitForSelector('.kpis');
  const homeTxt = await page.textContent('#view');
  assert(!homeTxt.includes('Collected this month') && !homeTxt.includes('To collect'), 'no money KPIs for photographer');
  await shot('07-photographer-home');
  await page.goto(BASE + '#/bookings?f=all');
  await page.waitForSelector('.list');
  const info = await page.evaluate(async () => {
    const { db } = await __m('store');
    const me = db.staff.find((s) => s.name === 'Arjun Rao').id;
    const mine = db.bookings.filter((b) => (b.staffIds || []).includes(me)).length;
    const notMine = db.bookings.find((b) => !(b.staffIds || []).includes(me));
    return { mine, total: db.bookings.length, rows: document.querySelectorAll('.list a.item').length, title: document.getElementById('title').textContent, notMine: notMine.id, text: document.getElementById('view').textContent };
  });
  console.log('  photographer sees', info.rows, 'of', info.total, '(assigned', info.mine + ')');
  assert(info.rows === info.mine && info.rows < info.total, 'list = assigned shoots only');
  assert(info.title === 'My shoots', 'title “My shoots”');
  assert(!info.text.includes('₹') && !info.text.includes('Bal '), 'no amounts in list');
  await shot('08-photographer-bookings');
  await page.goto(BASE + '#/booking/' + info.notMine);
  await page.waitForSelector('.empty');
  assert((await page.textContent('#view')).includes('Not assigned to you'), 'unassigned booking blocked');
  const myOne = await page.evaluate(async () => { const { db } = await __m('store'); const me = db.staff.find((s) => s.name === 'Arjun Rao').id; return db.bookings.find((b) => (b.staffIds || []).includes(me) && b.status === 'confirmed').id; });
  await page.goto(BASE + '#/booking/' + myOne);
  await page.waitForSelector('.kv');
  const det = await page.textContent('#view');
  assert(!det.includes('₹') && !(await page.$('[data-pay]')) && !(await page.$('[data-delete]')) && !(await page.$('[data-notify]')), 'detail: no money, pay, delete or notify');
  assert(/••••••\d\d/.test(det), 'customer phone masked');
  assert(!!(await page.$('[data-next]')), 'can update shoot status');
  await shot('09-photographer-detail');
  await page.goto(BASE + '#/accounts');
  await page.waitForSelector('.empty');
  assert((await page.textContent('#view')).includes('don’t have access'), 'accounts route blocked');
  assert(await page.isHidden('.tab-fab'), 'new-booking FAB hidden');
  await page.goto(BASE + '#/calendar');
  await page.waitForSelector('.timeline, .cal-grid');
  await shot('10-photographer-calendar');

  step('photographer: leave request + own payslips only');
  await page.goto(BASE + '#/hr?tab=leaves');
  await page.waitForSelector('[data-add]');
  await page.click('[data-add]');
  await page.waitForSelector('.sheet [name=reason]');
  await page.fill('.sheet [name=reason]', 'Cousin wedding');
  await page.click('.sheet form button.btn-primary');
  await page.waitForTimeout(500);
  await closeSheets();
  const lv = await page.evaluate(async () => { const { db } = await __m('store'); return db.leaves.filter((l) => l.reason === 'Cousin wedding').map((l) => l.status); });
  assert(lv.length === 1 && lv[0] === 'pending', 'leave request created as pending');
  await page.goto(BASE + '#/hr?tab=staff');
  await page.waitForSelector('#view .card');
  const hrTxt = await page.textContent('#view');
  assert(!hrTxt.includes('Pooja') && !hrTxt.includes('Imran'), 'sees only own staff record');
  await page.goto(BASE + '#/hr?tab=payroll');
  await page.waitForSelector('#view .card');
  assert((await page.textContent('#view')).includes('No payslips yet') || (await page.textContent('#title')) === 'My HR', 'payroll tab = my payslips');

  step('reception: bookings & payments, no accounts or salaries');
  await login('Pooja', '2222');
  await page.goto(BASE + '#/bookings');
  await page.waitForSelector('.list');
  assert((await page.textContent('#title')) === 'Bookings', 'reception sees all bookings');
  assert(await page.isHidden('.sidebar a[href="#/accounts"]'), 'accounts nav hidden');
  await page.goto(BASE + '#/booking/' + info.notMine);
  await page.waitForSelector('.kv');
  assert(!!(await page.$('[data-pay]')) && !(await page.$('[data-delete]')) && !(await page.$('[data-delpay]')), 'reception: can pay, cannot delete booking/payment');
  await page.goto(BASE + '#/hr?tab=staff');
  await page.waitForSelector('#view .card');
  const rHr = await page.textContent('#view');
  assert(rHr.includes('Pooja') && !rHr.includes('Neha') && !rHr.includes('Arjun'), 'reception sees only own record (own salary only)');
  await page.goto(BASE + '#/settings');
  await page.waitForSelector('#view');
  const stTxt = await page.textContent('#view');
  assert(stTxt.includes('My account') && !stTxt.includes('Team & roles') && !stTxt.includes('Backup, restore'), 'settings: only My account + install');
  await shot('11-reception-settings');

  step('editor: all shoots, no prices, no phone');
  await login('Imran', '3333');
  await page.goto(BASE + '#/bookings?f=all');
  await page.waitForSelector('.list');
  const ed = await page.evaluate(() => ({ rows: document.querySelectorAll('.list a.item').length, text: document.getElementById('view').textContent }));
  assert(ed.rows > info.rows && !ed.text.includes('₹'), 'editor sees all shoots without amounts');

  step('owner: approve leave, activity log');
  await login('Rahul', '1234');
  await page.goto(BASE + '#/hr?tab=leaves');
  await page.waitForSelector('[data-approve]');
  const ap = await page.$$('[data-approve][data-to=approved]');
  await ap[ap.length - 1].click();
  await page.waitForTimeout(300);
  await closeSheets();
  await page.goto(BASE + '#/activity');
  await page.waitForSelector('.list');
  const act = await page.textContent('#view');
  assert(act.includes('Signed in') && act.includes('Leave requested') && act.includes('Leave approved') && act.includes('Role created') && act.includes('Payment received'), 'activity log has sign-ins, leave, roles, payments');
  assert(act.includes('Arjun Rao') && act.includes('Pooja Patel'), 'activity attributed to people');
  await shot('12-activity');

  step('guards: domain refuses forbidden action');
  await login('Arjun', '1111');
  const guard = await page.evaluate(async () => {
    const { db } = await __m('store');
    const { deleteBooking } = await __m('bookings');
    try { deleteBooking(db.bookings[0]); return 'deleted!'; } catch (e) { return e.message; }
  });
  assert(/permission/i.test(guard), 'deleteBooking() throws for photographer: ' + guard);

  step('persistence: reload asks who is using the app');
  await page.reload();
  await page.waitForSelector('.user-tile');
  assert((await page.$$('.user-tile')).length === 4, '4 people can sign in');
  await shot('13-login');

  },
};
