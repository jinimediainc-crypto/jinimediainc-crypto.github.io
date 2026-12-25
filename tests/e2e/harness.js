// Shared end-to-end harness: one static server, one browser, fresh context per spec.
// Specs never hard-code module paths: they call `__m('store')` inside the page (see MODULES).
const fs = require('fs');
const path = require('path');
const { createServer } = require('../../tools/serve');

const OUT = process.env.E2E_SHOTS || path.join(__dirname, '.out');
// Logical module names used by specs → file under the hosting root. The only place to update when files move.
const MODULES = require('./modules.json');

/** Same server as `npm run dev`: Firebase "public" folder at "/" with production headers (CSP etc.). */
const startServer = () => new Promise((resolve) => { const s = createServer(); s.listen(0, '127.0.0.1', () => resolve(s)); });

function makeT({ page, ctx, base, spec, results }) {
  const dir = path.join(OUT, spec);
  fs.mkdirSync(dir, { recursive: true });
  const t = {
    page, ctx, BASE: base,
    step: (s) => console.log('▶', s),
    assert(cond, msg) {
      if (cond) { results.passed++; console.log('  ✓', msg); } else { results.failures.push(`${spec}: ${msg}`); console.log('  ❌', msg); }
    },
    async shot(name, full = false) { await page.waitForTimeout(250); await page.screenshot({ path: path.join(dir, `${name}.png`), fullPage: full }); },
    /** Close open sheets. After saving a booking pass { expected: true }: the send sheet opens a moment AFTER the
     *  booking screen, so closing straight away can miss it and leave it covering the next click. */
    async closeSheets({ expected = false } = {}) {
      if (expected) await page.waitForSelector('.sheet-wrap.open');
      await page.evaluate(() => document.querySelectorAll('.sheet-wrap').forEach((w) => w._close && w._close()));
      await page.waitForFunction(() => !document.querySelector('.sheet-wrap'));
    },
    M: (fn, arg) => page.evaluate(fn, arg),
    async goto(hash) { await page.evaluate((h) => { location.hash = h; }, hash); await page.waitForTimeout(400); },
    async widthOk(name) { const w = await page.evaluate(() => document.documentElement.scrollWidth); t.assert(w <= page.viewportSize().width + 1, `${name}: no horizontal scroll (${w}px)`); },
    opened: () => page.evaluate(() => window.__opened || []),
    /** First-run wizard. sample: load demo data (default) or start fresh. */
    async onboard({ sample = true, studio = 'Little Moments Studio', owner = 'Rahul Shah', phone = '9876543210', shop = '', address = '', upi = 'littlemoments@okaxis', noWeeklyOff = false } = {}) {
      await page.goto(base);
      await page.waitForSelector('.overlay input[name=studioName]');
      await page.fill('[name=studioName]', studio);
      if (owner) await page.fill('[name=ownerName]', owner);
      if (phone) await page.fill('[name=ownerPhone]', phone);
      if (shop) await page.fill('[name=shopPhone]', shop);
      if (address) await page.fill('[name=address]', address);
      await page.click('.overlay .btn-primary');
      await page.waitForSelector('[name=edit_s]');
      if (noWeeklyOff) await page.selectOption('[name=off]', '-1');
      await page.click('.overlay .btn-primary');
      await page.waitForSelector('[name=perPhotoPrice]');
      if (upi) await page.fill('[name=upiId]', upi);
      await page.click('.overlay .btn-primary');
      await page.click(sample ? '[data-finish=sample]' : '[data-finish=fresh]');
      await page.waitForSelector('.kpis');
    },
    /** Date n days from today as YYYY-MM-DD (local). */
    day: (n) => page.evaluate((k) => { const x = new Date(); x.setDate(x.getDate() + k); return x.toISOString().slice(0, 10); }, n),
    /** Fill and save the booking form; returns after the booking detail renders. */
    async newBooking({ name, phone, date, slot = 2, advance, pkg, extra } = {}) {
      await page.goto(base + '#/bookings/new');
      await page.waitForSelector('[data-form]');
      if (name) await page.fill('[name=c_name]', name);
      if (phone) await page.fill('[name=c_phone]', phone);
      if (pkg) {
        const v = await page.$eval('[data-pkg]', (s, p) => [...s.options].find((o) => o.textContent.includes(p)).value, pkg);
        await page.selectOption('[data-pkg]', v);
      }
      if (extra) await extra(page);
      await page.fill('[name=date]', date || await t.day(6));
      await page.dispatchEvent('[name=date]', 'change');
      const free = await page.$$('.slot:not(.busy)');
      await free[Math.min(free.length - 1, slot)].click();
      if (advance !== undefined && await page.$('[name=advance]')) await page.fill('[name=advance]', String(advance));
      await page.click('[data-form] button.btn-primary');
      await page.waitForSelector('.kv');
    },
  };
  return t;
}

async function runSpec(browser, base, file, results) {
  const spec = require(file);
  const name = path.basename(file, '.spec.js');
  console.log(`\n━━ ${name}: ${spec.title || ''}`);
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, serviceWorkers: spec.serviceWorkers ? 'allow' : 'block' });
  const page = await ctx.newPage();
  // E2E_CPU_THROTTLE=4 slows the page like a busy CI runner – use it to shake out timing bugs
  const throttle = Number(process.env.E2E_CPU_THROTTLE || 0);
  if (throttle > 1) await (await ctx.newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: throttle });
  const errors = [];
  const ignore = spec.ignoreConsole || [];
  page.on('console', (m) => { if (m.type() === 'error' && !ignore.some((s) => m.text().includes(s))) errors.push('console: ' + m.text()); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  await ctx.addInitScript((mods) => {
    window.open = (u) => { (window.__opened ||= []).push(u); return {}; };
    window.__m = (n) => { if (!mods[n]) throw new Error('unknown module ' + n); return import(new URL(mods[n], location.href).href); };
  }, Object.fromEntries(Object.entries(MODULES).map(([k, v]) => [k, `/${v}`])));
  const t = makeT({ page, ctx, base, spec: name, results });
  const limit = (spec.timeoutSec || 180) * 1000;
  let timer;
  const timeout = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error(`timed out after ${limit / 1000}s`)), limit); });
  try { await Promise.race([spec.run(t), timeout]); } catch (e) {
    results.failures.push(`${name}: crashed: ${e.message.split('\n')[0]}`);
    console.log('  💥', e.message.split('\n').slice(0, 20).join('\n     ')); // Playwright's call log says why an action waited
    // what was on screen when it broke (CI uploads tests/e2e/.out as an artifact)
    await page.screenshot({ path: path.join(OUT, name, 'crash.png'), fullPage: true }).catch(() => {});
    console.log(`  📸 ${path.relative(process.cwd(), path.join(OUT, name, 'crash.png'))}`);
  } finally { clearTimeout(timer); } // or the process idles until the limit
  for (const e of errors) results.failures.push(`${name}: ${e}`);
  await ctx.close();
}

module.exports = { startServer, runSpec, MODULES };
