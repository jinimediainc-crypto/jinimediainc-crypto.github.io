// Monthly plan series pricing, PIN lock and offline mode (service worker enabled).
module.exports = {
  title: 'Monthly series, PIN lock, offline',
  serviceWorkers: true,
  async run(t) {
    const { page, ctx, BASE, step, assert, closeSheets, M } = t;
    await t.onboard({ sample: false, studio: 'Test Studio', owner: '', phone: '', upi: '', noWeeklyOff: true });

    step('monthly plan auto-schedules all sessions');
    await page.goto(BASE + '#/bookings/new');
    await page.waitForSelector('[data-form]');
    await page.fill('[name=c_name]', 'Plan Parent');
    await page.fill('[name=c_phone]', '9000000099');
    const v = await page.$eval('[data-pkg]', (s) => [...s.options].find((o) => o.textContent.includes('First Year')).value);
    await page.selectOption('[data-pkg]', v);
    await page.waitForSelector('[name=series]');
    await page.locator('.slot:not(.busy)').nth(2).click();
    await page.click('[data-form] button.btn-primary');
    await page.waitForSelector('.kv');
    await closeSheets({ expected: true });
    const stats = await M(async () => {
      const { db } = await __m('store'); const { computeAmounts } = await __m('bookings');
      return { n: db.bookings.length, first: computeAmounts(db.bookings[0]).total, rest: db.bookings.slice(1).every((b) => computeAmounts(b).total === 0), sales: db.vouchers.filter((x) => x.type === 'Sales').length };
    });
    assert(stats.n === 12 && stats.first > 0 && stats.rest, `12 sessions, full price on the first only (${stats.first})`);

    step('cancelling the first session moves the plan price to the next');
    const firstId = await M(async () => (await __m('store')).db.bookings[0].id);
    await page.goto(BASE + '#/booking/' + firstId);
    await page.waitForSelector('[data-cancel]');
    await page.click('[data-cancel]');
    await page.click('[data-yes]');
    await page.waitForTimeout(300);
    const moved = await M(async () => (await __m('store')).db.bookings.slice(0, 2).map((b) => [b.status, b.basePrice]));
    assert(moved[0][0] === 'cancelled' && moved[1][1] > 0, 'price moved to session 2: ' + JSON.stringify(moved));
    await closeSheets();
    await page.goto(BASE + '#/home');

    step('PIN lock');
    await M(async () => {
      const { saveSettings, flushNow } = await __m('store'); const { sha256 } = await __m('encode');
      saveSettings({ pinHash: await sha256('studio-desk:1234'), pinLength: 4 }); await flushNow();
    });
    await page.reload();
    await page.waitForSelector('.keypad');
    for (const k of ['1', '2', '3', '9']) await page.click(`[data-k="${k}"]`);
    await page.waitForTimeout(500);
    assert(!!(await page.$('.keypad')), 'wrong PIN stays locked');
    for (const k of ['1', '2', '3', '4']) await page.click(`[data-k="${k}"]`);
    await page.waitForSelector('#view .card');
    assert(true, 'right PIN unlocks');
    await M(async () => { const { saveSettings, flushNow } = await __m('store'); saveSettings({ pinHash: '' }); await flushNow(); });

    step('offline after first load');
    await page.reload();
    await page.waitForSelector('.kpis');
    assert(await page.evaluate(async () => !!(await navigator.serviceWorker.ready).active), 'service worker active');
    await page.waitForTimeout(1000);
    await ctx.setOffline(true);
    await page.reload();
    await page.waitForSelector('.kpis', { timeout: 10000 });
    await page.goto(BASE + '#/accounts');
    await page.waitForSelector('.menu-grid');
    assert(true, 'app reloads and navigates offline');
    await ctx.setOffline(false);
  },
};
