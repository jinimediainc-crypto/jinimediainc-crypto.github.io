// Every main screen and the daily flows: booking → payment → status → invoice, accounts, HR, packages,
// customers, settings, blocks, the public booking page, desktop layout, backup and persistence.
module.exports = {
  title: 'Core flows on every screen',
  async run(t) {
    const { page, ctx, BASE, step, assert, shot, closeSheets, M, widthOk } = t;

    step('onboarding');
    await t.onboard({ shop: '9876500000', address: 'Shop 4, Sunrise Complex, MG Road, Ahmedabad' });
    await shot('01-home');
    await widthOk('home');

    step('calendar + bookings list');
    await page.goto(BASE + '#/calendar');
    await page.waitForSelector('.timeline');
    assert(await page.$eval('.timeline', (e) => getComputedStyle(e).marginLeft) === '52px', 'day timeline keeps its hour-label gutter (no CSS name clash)');
    await widthOk('calendar');
    await page.goto(BASE + '#/bookings');
    await page.waitForSelector('.list');
    assert((await page.$$('#view .list .item')).length >= 5, 'sample bookings listed');

    step('new booking with package, advance and photos');
    await t.newBooking({
      name: 'Test Parent', phone: '9123456789', pkg: 'Baby Milestone Session', slot: 1, advance: 1000,
      extra: async (p) => { await p.fill('[name=c_baby]', 'Baby Tia'); await p.fill('[name=c_dob]', '2026-06-10'); await p.fill('[name=photos]', '8'); await p.dispatchEvent('[name=photos]', 'input'); },
    });
    await page.waitForSelector('.sheet-head h2');
    assert(/send updates/i.test(await page.textContent('.sheet-head h2')), 'send-now sheet after saving');
    await page.click('.sheet [data-link]');
    assert((await t.opened()).some((u) => u.startsWith('https://wa.me/91912345678')), 'WhatsApp opens for the customer');
    await closeSheets();
    const detail = await page.textContent('#view');
    assert(/Balance/.test(detail) && /₹/.test(detail), 'booking detail shows amounts and balance');
    await shot('02-detail');

    step('receive payment');
    await page.click('[data-pay]');
    await page.waitForSelector('.sheet [name=amount]');
    const bal = await M(async () => { const { db } = await __m('store'); const { computeAmounts } = await __m('bookings'); return computeAmounts(db.bookings.at(-1)).balance; });
    await page.fill('.sheet [name=amount]', String(bal));
    await page.click('.sheet form button.btn-primary');
    await page.waitForTimeout(300);
    await closeSheets();
    const pay = await M(async () => { const { db } = await __m('store'); const { computeAmounts } = await __m('bookings'); const b = db.bookings.at(-1); return { bal: computeAmounts(b).balance, n: b.payments.length }; });
    assert(pay.bal === 0 && pay.n === 2 && await page.isVisible('#view .badge.pay-paid'), 'full balance received → Paid badge');

    step('status flow + invoice');
    const before = await page.textContent('#view .badge');
    await page.click('[data-next]');
    await page.waitForTimeout(200);
    assert((await page.textContent('#view .badge')) !== before, 'status moves forward');
    await page.click('[data-invoice]');
    await page.waitForSelector('.doc');
    assert(/INV\//.test(await page.textContent('.doc')), 'booking invoice is numbered');
    await shot('03-invoice', true);

    step('accounts reports');
    await page.goto(BASE + '#/accounts');
    await page.waitForSelector('.menu-grid');
    await page.goto(BASE + '#/accounts/tb');
    await page.waitForSelector('table');
    assert(/balanced|match/i.test(await page.textContent('.alert')), 'trial balance tallies');
    for (const r of ['pl', 'bs', 'ledgers']) { await page.goto(BASE + '#/accounts/' + r); await page.waitForSelector('table'); await widthOk('accounts ' + r); }
    await page.click('[data-lid]');
    await page.waitForSelector('table');
    await page.goto(BASE + '#/accounts/daybook');
    await page.waitForSelector('#view .stack');
    await page.goto(BASE + '#/accounts/outstanding');
    await page.waitForSelector('.kpis');

    step('voucher entry');
    await page.goto(BASE + '#/accounts');
    await page.waitForSelector('[data-v=Payment]');
    const nV = await M(async () => (await __m('store')).db.vouchers.length);
    await page.click('[data-v=Payment]');
    await page.fill('.sheet [name=amount]', '750');
    await page.fill('.sheet [name=narration]', 'Tea & snacks');
    await page.click('.sheet form button.btn-primary');
    await page.waitForTimeout(300);
    assert((await M(async () => (await __m('store')).db.vouchers.length)) === nV + 1, 'expense voucher saved');
    await page.click('[data-v=Journal]');
    await page.waitForSelector('.sheet [data-lines]');
    await closeSheets();

    step('HR: staff, leaves, payroll');
    await page.goto(BASE + '#/hr');
    await page.waitForSelector('.seg');
    await page.goto(BASE + '#/hr?tab=leaves');
    await page.waitForSelector('.seg');
    await page.goto(BASE + '#/hr?tab=payroll');
    await page.waitForSelector('[data-pay]');
    await page.click('[data-pay]');
    await page.waitForSelector('.sheet [data-calc]');
    await page.fill('.sheet [name=bonus]', '500');
    await page.dispatchEvent('.sheet [name=bonus]', 'input');
    await page.click('.sheet form button.btn-primary');
    await page.waitForSelector('.doc');
    assert(/Net pay|NET PAY|Net/i.test(await page.textContent('.doc')), 'payslip generated');
    await closeSheets();

    step('packages edit sheet');
    await page.goto(BASE + '#/packages');
    await page.waitForSelector('.card');
    await page.click('[data-edit]');
    await page.waitForSelector('.sheet [name=type]');
    await page.selectOption('.sheet [name=type]', 'festival');
    assert(await page.isVisible('.sheet [name=validFrom]'), 'festival dates appear for festival type');
    await closeSheets();

    step('customers, settings, help, more');
    await page.goto(BASE + '#/customers');
    await page.waitForSelector('.list');
    await page.click('.list a.item');
    await page.waitForSelector('.hero');
    await page.goto(BASE + '#/settings');
    await page.waitForSelector('#s-profile');
    await page.goto(BASE + '#/settings?open=templates');
    await page.waitForSelector('[data-preview]');
    await page.goto(BASE + '#/help');
    await page.waitForSelector('details.guide');
    assert((await page.$$('details.guide')).length >= 12, 'guide has all sections');
    await page.goto(BASE + '#/more');
    await page.waitForSelector('.list');

    step('block time');
    await page.goto(BASE + '#/calendar');
    await page.waitForSelector('#top-actions [data-block]');
    const nB = await M(async () => (await __m('store')).db.blocks.length);
    await page.click('#top-actions [data-block]');
    await page.waitForSelector('.sheet [name=reason]');
    await page.click('.sheet form button.btn-primary');
    await page.waitForTimeout(300);
    assert((await M(async () => (await __m('store')).db.blocks.length)) === nB + 1, 'time block saved');

    step('public booking page → request → import');
    const link = await M(async () => (await __m('bookingLink')).bookingLinkUrl());
    const p2 = await ctx.newPage();
    await p2.goto(link);
    await p2.waitForSelector('[data-pk] .pk');
    await p2.locator('.slot').first().click();
    await p2.fill('[name=n]', 'Online Mom');
    await p2.fill('[name=p]', '9000011111');
    await p2.fill('[name=b]', 'Zoya');
    await p2.click('button.btn-wa');
    const waUrl = (await p2.evaluate(() => window.__opened))[0];
    const msg = decodeURIComponent(waUrl.split('text=')[1]);
    assert(/Online Mom/.test(msg), 'request message carries the customer details');
    const req = msg.match(/#\/bookings\/new\?req=[A-Za-z0-9_-]+/)[0];
    await p2.close();
    await page.goto(BASE + req);
    await page.waitForSelector('.alert-info');
    assert((await page.inputValue('[name=c_name]')) === 'Online Mom', 'request imports into the booking form');

    step('desktop layout');
    await page.setViewportSize({ width: 1366, height: 860 });
    for (const h of ['#/home', '#/calendar', '#/accounts/pl']) { await page.goto(BASE + h); await page.waitForTimeout(300); await widthOk('desktop ' + h); }
    await shot('04-desktop');
    await page.setViewportSize({ width: 390, height: 844 });

    step('backup + persistence');
    const counts = await M(async () => { const j = JSON.parse((await __m('store')).exportJSON()); return ['customers', 'bookings', 'vouchers', 'staff', 'packages'].map((k) => j[k].length); });
    assert(counts.every((n) => n > 0), 'backup contains all collections: ' + counts.join('/'));
    const nBk = await M(async () => (await __m('store')).db.bookings.length);
    await page.reload();
    await page.waitForSelector('.kpis');
    assert((await M(async () => (await __m('store')).db.bookings.length)) === nBk, 'data survives reload');
  },
};
