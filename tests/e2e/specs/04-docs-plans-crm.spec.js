// Documents (estimate / invoice / cash memo / receipt), prepaid packages, customer 360, theme, data health.
module.exports = {
  title: 'Documents, prepaid packages, CRM 360, appearance, data health',
  async run(t) {
    const { page, step, assert, shot, closeSheets, M, widthOk, goto } = t;
  const health = () => M(async () => { const r = (await __m('integrity')).checkData(); return { errors: r.errors, n: r.issues.length, issues: r.issues.map((i) => i.level + ': ' + i.text) }; });
  const balanced = () => M(async () => { const { db } = await __m('store'); return db.vouchers.every((v) => Math.abs(v.lines.reduce((s, l) => s + (l.dr || 0) - (l.cr || 0), 0)) < 0.01); });

  step('onboarding + sample data');
  await t.onboard();

  step('data health after sample load');
  let h = await health();
  assert(h.errors === 0, `no broken links / voucher mismatches (${h.issues.join(' | ') || 'clean'})`);
  assert(await balanced(), 'every voucher balances');
  const rn = await M(async () => { const { db } = await __m('store'); const ps = [...db.bookings.flatMap((b) => b.payments || []), ...db.docs.flatMap((d) => d.payments || [])]; return { n: ps.length, numbered: ps.filter((p) => /^RCT\/\d\d-\d\d\/\d{4}$/.test(p.receiptNo)).length, unique: new Set(ps.map((p) => p.receiptNo)).size }; });
  assert(rn.n > 0 && rn.numbered === rn.n && rn.unique === rn.n, `all ${rn.n} payments have unique RCT/FY/#### receipt numbers`);

  // ---------- documents list ----------
  step('documents list');
  await goto('#/docs');
  await page.waitForSelector('.kpis');
  const docRows = await page.$$eval('#view .list .item b', (x) => x.map((e) => e.textContent));
  assert(docRows.some((r) => r.startsWith('EST/')) && docRows.some((r) => r.startsWith('CM/')) && docRows.some((r) => r.startsWith('INV/')) && docRows.some((r) => r.startsWith('RCT/')), 'list shows estimate, cash memo, package invoice and receipts');
  await shot('01-docs');
  await widthOk('documents');

  // ---------- cash memo ----------
  step('cash memo: quick item, qty, posts Dr Cash');
  await goto('#/doc/new?type=cashmemo');
  await page.waitForSelector('[data-lines]');
  await page.click('[data-quick]:has-text("Extra photo")');
  await page.fill('[data-lines] .doc-line [data-f=qty]', '3');
  const sumTxt = await page.textContent('[data-sum]');
  assert(/2,400/.test(sumTxt), 'total 3 × ₹800 = ₹2,400 (' + sumTxt.replace(/\s+/g, ' ') + ')');
  assert(/Two Thousand Four Hundred/.test(await page.textContent('[data-words]')), 'amount in words');
  await widthOk('cash memo editor');
  await shot('02-cashmemo-edit');
  await page.click('form button.btn-primary');
  await page.waitForSelector('.doc');
  const cm = await M(async () => { const { db } = await __m('store'); const d = db.docs.filter((x) => x.type === 'cashmemo').pop(); const v = db.vouchers.find((x) => x.id === d.voucherId); const led = db.ledgers.find((l) => l.key === d.mode).id; return { no: d.no, mode: d.mode, dr: v?.lines.find((l) => l.ledgerId === led)?.dr, type: v?.type }; });
  assert(cm.type === 'Sales' && cm.dr === 2400, `${cm.no}: Sales voucher Dr ${cm.mode} ₹2,400 (counter sale straight to money ledger)`);
  assert(await page.isVisible('.stamp.paid'), 'cash memo is stamped PAID');
  await shot('03-cashmemo-view', true);
  await widthOk('cash memo view');

  // ---------- estimate → booking ----------
  step('estimate → Book it');
  const estId = await M(async () => (await __m('store')).db.docs.find((d) => d.type === 'estimate').id);
  await goto(`#/doc/${estId}`);
  await page.waitForSelector('.doc');
  await shot('04-estimate', true);
  await page.click('a:has-text("Book it")');
  await page.waitForSelector('[data-form]');
  const pre = await M(() => ({ pkg: document.querySelector('[name=packageId]').selectedOptions[0]?.textContent, addons: document.querySelector('[name=addons]').value, discount: document.querySelector('[name=discount]').value, banner: document.querySelector('.alert-info')?.textContent || '' }));
  assert(/Cake Smash/.test(pre.pkg) && pre.addons === '3500' && pre.discount === '500' && /estimate/i.test(pre.banner), `form prefilled from estimate (${pre.pkg}, addons ${pre.addons}, discount ${pre.discount})`);
  const d6 = await M(() => { const x = new Date(); x.setDate(x.getDate() + 8); return x.toISOString().slice(0, 10); });
  await page.fill('[name=date]', d6); await page.dispatchEvent('[name=date]', 'change');
  await (await page.$$('.slot:not(.busy)'))[1].click();
  await page.click('[data-form] button.btn-primary');
  await page.waitForSelector('.kv');
  await closeSheets({ expected: true });
  const est = await M(async (id) => { const { db } = await __m('store'); const e = db.docs.find((d) => d.id === id); const b = db.bookings.find((x) => x.id === e.bookingId); return { status: e.status, bno: b?.no, addons: b?.addons }; }, estId);
  assert(est.status === 'converted' && est.bno && est.addons === 3500, `estimate converted and linked to ${est.bno}`);

  // ---------- invoice with part payment ----------
  step('invoice with part payment, then full');
  const priya = await M(async () => (await __m('store')).db.customers.find((c) => c.name === 'Priya Mehta').id);
  await goto(`#/doc/new?type=invoice&customer=${priya}`);
  await page.waitForSelector('[data-lines]');
  await page.click('[data-quick]:has-text("Album")');
  await page.fill('[data-lines] .doc-line [data-f=rate]', '4000');
  await page.fill('[name=paidNow]', '1500');
  await page.click('form button.btn-primary');
  await page.waitForSelector('.doc');
  const inv = await M(async () => { const { db } = await __m('store'); const { docAmounts } = await __m('documents'); const d = db.docs.filter((x) => x.type === 'invoice').pop(); return { id: d.id, no: d.no, bal: docAmounts(d).balance, pays: d.payments.length, rno: d.payments[0]?.receiptNo }; });
  assert(inv.bal === 2500 && inv.pays === 1 && /^RCT\//.test(inv.rno), `${inv.no}: ₹1,500 received (${inv.rno}), ₹2,500 due`);
  await page.click('[data-pay]');
  await page.waitForSelector('.sheet form');
  await page.click('.sheet button.btn-primary');
  await page.waitForTimeout(400);
  assert(await page.isVisible('.stamp.paid'), 'fully paid invoice shows PAID stamp');
  const rcptLink = await page.$('a[href^="#/receipt/"]');
  await rcptLink.click();
  await page.waitForFunction(() => location.hash.startsWith('#/receipt/'));
  await page.waitForTimeout(400);
  assert(/PAYMENT RECEIPT/.test(await page.textContent('.doc-title')), 'receipt opens from invoice');
  await shot('05-receipt', true);

  // ---------- prepaid package: sell + redeem ----------
  step('sell prepaid package from Packages');
  await goto('#/packages');
  await page.waitForSelector('[data-sell]');
  const firstYear = await M(async () => (await __m('store')).db.packages.find((p) => p.name.startsWith("Baby's First Year")).id);
  await page.click(`[data-sell="${firstYear}"]`);
  await page.waitForSelector('.sheet [data-cq]');
  await page.click('.sheet .btn-row [data-close]');
  await page.waitForTimeout(350);
  assert(!(await page.$('.sheet-wrap')), 'Cancel in the footer closes the sheet');
  await page.click(`[data-sell="${firstYear}"]`);
  await page.waitForSelector('.sheet [data-cq]');
  await page.fill('.sheet [data-cq]', 'Priya');
  await page.click('.sheet [data-pick]');
  await page.fill('.sheet [name=paidNow]', '10000');
  await shot('06-sell-sheet');
  await page.click('.sheet button.btn-primary');
  await page.waitForSelector('[data-plan]');
  assert(/12 of 12 left/.test(await page.textContent('[data-plan]')), 'customer 360 → Packages shows 12 of 12 left');
  const plan = await M(async () => { const { db } = await __m('store'); const p = db.plans.filter((x) => x.customerId === db.customers.find((c) => c.name === 'Priya Mehta').id).pop(); const d = db.docs.find((x) => x.id === p.docId); const v = db.vouchers.find((x) => x.id === d.voucherId); const pk = db.ledgers.find((l) => l.key === 'pkgsales').id; return { id: p.id, invoice: d.no, cr: v.lines.find((l) => l.ledgerId === pk)?.cr, paid: d.payments.reduce((s, x) => s + x.amount, 0) }; });
  assert(plan.cr === 24000 && plan.paid === 10000, `package invoice ${plan.invoice}: Cr Prepaid Package Sales ₹24,000, ₹10,000 received`);
  await shot('07-c360-packages', true);
  await widthOk('customer 360 packages');

  step('redeem: Book next session');
  await page.click('a:has-text("Book next session")');
  await page.waitForSelector('[data-form]');
  await page.waitForTimeout(300);
  const red = await M(() => ({ checked: document.querySelector('[name=planPick]:checked')?.value, disabled: document.querySelector('[name=packageId]').disabled, sum: document.querySelector('[data-summary]').textContent }));
  assert(red.checked === plan.id && red.disabled && /prepaid credit/.test(red.sum), 'credit pre-selected, package locked, summary shows prepaid credit');
  await shot('08-redeem-form', true);
  await page.fill('[name=date]', d6); await page.dispatchEvent('[name=date]', 'change');
  await page.waitForTimeout(200);
  await (await page.$$('.slot:not(.busy)'))[3].click();
  await page.click('[data-form] button.btn-primary');
  await page.waitForSelector('.kv');
  await closeSheets({ expected: true });
  const rb = await M(async (pid) => { const { db } = await __m('store'); const { computeAmounts } = await __m('bookings'); const b = db.bookings.filter((x) => x.planId === pid).pop(); return { id: b.id, total: computeAmounts(b).total, voucher: b.salesVoucherId || null, photos: b.photos, incl: b.photosIncluded, base: b.basePrice, addons: b.addons }; }, plan.id);
  assert(rb.total === 0 && !rb.voucher, `redeemed booking is ₹0 with no second Sales entry (${JSON.stringify(rb)})`);
  assert(await page.isVisible('a.badge:has-text("Prepaid 1/12")'), 'booking shows “Prepaid 1/12”');
  let left = await M(async (pid) => { const { db } = await __m('store'); const { planState } = await __m('plans'); return planState(db.plans.find((p) => p.id === pid)).left; }, plan.id);
  assert(left === 11, 'credits left 11 after booking');
  await M(async (id) => { const { db } = await __m('store'); const { setStatus } = await __m('bookings'); setStatus(db.bookings.find((b) => b.id === id), 'cancelled'); }, rb.id);
  left = await M(async (pid) => { const { db } = await __m('store'); const { planState } = await __m('plans'); return planState(db.plans.find((p) => p.id === pid)).left; }, plan.id);
  assert(left === 12, 'cancelling the booking gives the credit back (12)');

  step('new booking for the customer offers the credit automatically');
  await goto(`#/bookings/new?customer=${priya}`);
  await page.waitForSelector('[data-credit] .callout');
  assert(await page.isVisible('[data-credit] .callout'), 'credit offer shown when the customer is picked');

  // ---------- booking invoice ----------
  step('booking invoice page');
  const bk = await M(async () => (await __m('store')).db.bookings.find((b) => b.payments && b.payments.length && b.status === 'delivered').id);
  await goto(`#/invoice/${bk}`);
  await page.waitForSelector('.doc');
  const invNo = await page.textContent('.doc-meta b');
  assert(/^INV\/\d\d-\d\d\/\d{4}$/.test(invNo), `booking invoice numbered ${invNo}`);
  await goto(`#/invoice/${bk}`);
  await page.waitForSelector('.doc');
  assert((await page.textContent('.doc-meta b')) === invNo, 'invoice number is stable on reopen');
  await shot('09-booking-invoice', true);
  await widthOk('booking invoice');

  // ---------- CRM 360 ----------
  step('customer 360');
  await goto(`#/customer/${priya}`);
  await page.waitForSelector('.hero');
  const c360 = await M(() => ({ quick: document.querySelectorAll('.quick > *').length, stats: [...document.querySelectorAll('.stat-strip .kpi small')].map((x) => x.textContent), tl: [...document.querySelectorAll('.history .hist-ico')].map((x) => x.textContent).join('') }));
  assert(c360.quick === 8, `8 quick actions for owner (${c360.quick})`);
  assert(c360.stats.join() === 'Lifetime value,Account,Next shoot,Prepaid credit', 'stat strip: value, account, next shoot, credit');
  assert(['📸', '✅', '🧾', '💵', '🎟️'].every((i) => c360.tl.includes(i)), 'timeline links shoots, receipts, invoice, cash memo and package');
  await shot('10-c360', true);
  await widthOk('customer 360');
  for (const tab of ['shoots', 'money', 'profile']) { await page.click(`[data-seg=tab] [data-v=${tab}]`); await page.waitForTimeout(250); await widthOk('360 tab ' + tab); }
  await shot('11-c360-money', true);

  step('customers list segments');
  await goto('#/customers?seg=credits');
  await page.waitForSelector('.seg');
  const credRows = await page.$$eval('#view .list a.item b', (x) => x.map((e) => e.textContent));
  assert(credRows.includes('Priya Mehta') && credRows.includes('Anjali Verma'), 'Prepaid credit segment: ' + credRows.join(', '));
  await shot('12-customers');

  // ---------- delete guards ----------
  step('relationship guards');
  await goto(`#/customer/${priya}`);
  await page.click('[data-edit]');
  await page.click('.sheet [data-del]');
  await page.waitForTimeout(300);
  const toastTxt = await page.textContent('#toast-root');
  assert(/Linked records exist/.test(toastTxt), 'customer with history cannot be deleted');
  await closeSheets();

  // ---------- appearance ----------
  step('appearance: accent, dark, high contrast');
  await goto('#/settings?open=appearance');
  await page.waitForSelector('[data-appearance]');
  await page.click('[data-accent="#0f766e"]');
  await page.waitForTimeout(400);
  let th = await M(async () => { const { contrast } = await __m('theme'); const cs = getComputedStyle(document.documentElement); const p = cs.getPropertyValue('--primary').trim(); return { p, c: contrast(p, '#ffffff'), soft: contrast(p, cs.getPropertyValue('--primary-soft').trim()), theme: document.documentElement.dataset.theme }; });
  assert(th.c >= 4.5 && th.soft >= 4.5, `teal accent ${th.p}: ${th.c.toFixed(2)}:1 on white, ${th.soft.toFixed(2)}:1 on tint`);
  await page.click('[data-accent="#d9480f"]');
  await page.waitForTimeout(300);
  th = await M(async () => { const { contrast } = await __m('theme'); const p = getComputedStyle(document.documentElement).getPropertyValue('--primary').trim(); return { p, c: contrast(p, '#ffffff') }; });
  assert(th.c >= 4.5, `light coral accent auto-darkened to ${th.p} (${th.c.toFixed(2)}:1)`);
  await page.click('[data-seg=ap-mode] [data-v=dark]');
  await page.waitForTimeout(300);
  await page.click('[data-seg=ap-contrast] [data-v=more]');
  await page.waitForTimeout(300);
  th = await M(async () => { const { contrast } = await __m('theme'); const cs = getComputedStyle(document.documentElement); return { ls: localStorage.getItem('sd-theme').slice(0, 60), theme: document.documentElement.dataset.theme, hc: document.documentElement.dataset.contrast, c: contrast(cs.getPropertyValue('--primary').trim(), cs.getPropertyValue('--surface').trim()) }; });
  assert(th.theme === 'dark' && th.hc === 'more' && th.c >= 7, `dark + high contrast: primary ${th.c.toFixed(2)}:1 on surface (AAA) [${th.theme}/${th.hc}/${th.ls}]`);
  await shot('13-appearance-dark-hc', true);
  await goto(`#/customer/${priya}`);
  await page.waitForSelector('.hero');
  await shot('14-c360-dark-hc', true);
  await page.reload();
  await page.waitForSelector('.kpis, .hero');
  assert(await M(() => document.documentElement.dataset.theme === 'dark' && document.documentElement.dataset.contrast === 'more'), 'theme survives reload (applied before paint)');
  await goto('#/settings?open=appearance');
  await page.waitForSelector('[data-appearance]');
  await page.click('[data-seg=ap-mode] [data-v=light]');
  await page.waitForTimeout(250);
  await page.click('[data-seg=ap-contrast] [data-v=auto]');
  await page.waitForTimeout(250);
  await page.click('[data-accent="#8e3b6b"]');
  await page.waitForTimeout(250);
  const low = await M(async () => {
    const { contrast } = await __m('theme');
    const hex = (rgb) => '#' + rgb.match(/\d+/g).slice(0, 3).map((n) => Number(n).toString(16).padStart(2, '0')).join('');
    const root = document.documentElement.dataset; const was = { theme: root.theme, contrast: root.contrast };
    const box = document.createElement('div');
    box.innerHTML = '<b class="btn btn-primary">x</b><b class="btn btn-danger">x</b><b class="btn btn-wa">x</b><b class="toast">x</b><b class="toast toast-err">x</b><i class="nav-badge">1</i><div class="checklist"><a class="done"><i class="tick">x</i></a></div>';
    document.body.append(box);
    const els = [...box.querySelectorAll('.btn, .toast, .nav-badge, .tick')]; els.forEach((e) => { e.style.transition = 'none'; });
    const bad = [];
    for (const theme of ['light', 'dark']) for (const more of ['', 'more']) {
      root.theme = theme; root.contrast = more;
      for (const e of els) { const c = getComputedStyle(e); const r = contrast(hex(c.color), hex(c.backgroundColor)); if (r < 4.5) bad.push(`${theme}${more && '+hc'} .${e.className.split(' ').pop()} ${r.toFixed(1)}:1`); }
    }
    box.remove(); for (const k in was) { if (was[k] === undefined) delete root[k]; else root[k] = was[k]; }
    return bad;
  });
  assert(!low.length, `text on every solid colour ≥ 4.5:1 in all themes ${low.join(', ')}`);
  const tabBadge = await M(() => { const b = document.querySelector('.tabbar [data-msgcount]'); const before = [b.hidden, b.textContent]; b.hidden = false; b.textContent = '99'; const r = b.getBoundingClientRect(); [b.hidden, b.textContent] = before; return { right: r.right, w: innerWidth, grey: !!b.closest('span') }; });
  assert(tabBadge.right <= tabBadge.w && !tabBadge.grey, `message count badge fully on screen (${Math.round(tabBadge.right)} ≤ ${tabBadge.w}px)`);

  // ---------- data health: break links, auto-fix ----------
  step('data health: corrupt then fix');
  await M(async () => {
    const { db, remove, upsert } = await __m('store');
    const b = db.bookings.find((x) => (x.payments || []).length);
    remove('vouchers', b.payments[0].voucherId);                    // payment without Receipt entry
    const b2 = db.bookings.find((x) => x.salesVoucherId && x.id !== b.id);
    const v = db.vouchers.find((x) => x.id === b2.salesVoucherId);
    v.lines = v.lines.map((l) => ({ ...l, dr: l.dr ? l.dr + 100 : 0, cr: l.cr ? l.cr + 100 : 0 })); upsert('vouchers', v); // amount mismatch
    const b3 = db.bookings.find((x) => (x.staffIds || []).length);
    b3.staffIds = [...b3.staffIds, 'ghost-staff']; upsert('bookings', b3);  // removed staff
  });
  h = await health();
  assert(h.errors >= 2, `health check finds the broken entries (${h.issues.length} findings)`);
  await goto('#/settings?open=health');
  await page.waitForSelector('[data-health]');
  await shot('15-health-issues', true);
  await page.click('[data-health-fix]');
  await page.waitForTimeout(500);
  h = await health();
  assert(h.n === 0, `after auto-fix: clean (${h.issues.join(' | ') || 'no findings'})`);
  assert(await page.isVisible('.alert-ok'), 'health card shows all-good');
  assert(await balanced(), 'books still balance after repair');

  // ---------- mobile overflow sweep ----------
  step('mobile width sweep');
  for (const hsh of ['#/home', '#/packages', '#/packages?t=sold', '#/customers', '#/settings?open=docs', '#/more', '#/accounts']) { await goto(hsh); await widthOk(hsh); }
  await goto('#/more');
  assert(await page.isVisible('.tabbar a[data-nav=more].active'), 'More tab highlighted on non-tab screens');
  await goto('#/packages?t=sold');
  await shot('16-sold');

  // desktop sanity
  await page.setViewportSize({ width: 1280, height: 900 });
  await goto(`#/customer/${priya}`);
  await page.waitForSelector('.hero');
  await shot('17-desktop-c360');
  await goto('#/docs');
  await shot('18-desktop-docs');

  },
};
