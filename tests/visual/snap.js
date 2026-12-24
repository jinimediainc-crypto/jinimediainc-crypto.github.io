// Visual regression: screenshot every screen, then compare two runs pixel for pixel.
//   node tests/visual/snap.js before        → tests/visual/.out/before/*.png
//   (change CSS / markup)
//   node tests/visual/snap.js after before  → screenshots again and lists screens that changed
// The clock is frozen and sample data is loaded, so two runs of the same code give identical images.
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { startServer, MODULES } = require('../e2e/harness');

const [name = 'current', against] = process.argv.slice(2);
const OUT = path.join(__dirname, '.out');
const dir = path.join(OUT, name);
const FROZEN = new Date('2026-03-10T10:30:00+05:30');

// Static routes, plus the first record of each kind for the detail screens.
const ROUTES = ['home', 'calendar', 'bookings', 'bookings/new', 'customers', 'packages', 'accounts', 'accounts/daybook',
  'accounts/ledgers', 'accounts/tb', 'accounts/pl', 'accounts/bs', 'accounts/outstanding', 'hr', 'settings', 'help', 'more',
  'messages', 'activity', 'docs', 'doc/new'];
const FIRST = { booking: 'bookings', customer: 'customers', doc: 'docs' };
const SIZES = { mobile: { width: 390, height: 844 }, desktop: { width: 1280, height: 860 } };

async function onboard(page, base) {
  await page.goto(base);
  await page.waitForSelector('.overlay input[name=studioName]');
  await page.fill('[name=studioName]', 'Little Moments Studio');
  await page.fill('[name=ownerName]', 'Rahul Shah');
  await page.fill('[name=ownerPhone]', '9876543210');
  for (const next of ['[name=edit_s]', '[name=perPhotoPrice]']) { await page.click('.overlay .btn-primary'); await page.waitForSelector(next); }
  await page.click('.overlay .btn-primary');
  await page.click('[data-finish=sample]');
  await page.waitForSelector('.kpis');
}

(async () => {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const server = await startServer();
  const base = `http://127.0.0.1:${server.address().port}/`;
  const browser = await chromium.launch();
  for (const [size, viewport] of Object.entries(SIZES)) {
    for (const scheme of ['light', 'dark']) {
      const ctx = await browser.newContext({ viewport, colorScheme: scheme, reducedMotion: 'reduce', serviceWorkers: 'block' });
      await ctx.clock.setFixedTime(FROZEN);
      // sample data uses random ids; make them repeatable too
      await ctx.addInitScript(() => { let s = 42; Math.random = () => ((s = (s * 16807) % 2147483647) / 2147483647); });
      const page = await ctx.newPage();
      await onboard(page, base);
      // transitions would be caught mid-way; screenshots must show the settled state
      await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; animation: none !important; caret-color: transparent !important; }' });
      const hashes = [...ROUTES];
      for (const [kind, list] of Object.entries(FIRST)) {
        await page.evaluate((h) => { location.hash = h; }, `#/${list}`);
        await page.waitForTimeout(300);
        const href = await page.$eval(`a[href^="#/${kind}/"]`, (a) => a.getAttribute('href')).catch(() => null);
        if (href) hashes.push(href.slice(2));
      }
      for (const h of hashes) {
        await page.evaluate((x) => { location.hash = x; }, `#/${h}`);
        await page.waitForTimeout(350);
        const file = `${size}-${scheme}-${h.replace(/[/:]/g, '_').replace(/_[a-z0-9]{6,}$/i, '_first')}.png`;
        await page.screenshot({ path: path.join(dir, file), fullPage: true });
      }
      // the public booking page that customers open from the studio's link
      const link = await page.evaluate(async (m) => (await import(`/${m}`)).bookingLinkUrl(), MODULES.bookingLink);
      await page.goto(link);
      await page.waitForSelector('form');
      await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; animation: none !important; }' });
      await page.waitForTimeout(300);
      await page.screenshot({ path: path.join(dir, `${size}-${scheme}-book.png`), fullPage: true });
      await ctx.close();
    }
  }
  const shots = fs.readdirSync(dir);
  console.log(`${shots.length} screenshots → ${path.relative(process.cwd(), dir)}`);
  if (against) {
    const ref = path.join(OUT, against);
    const page = await (await browser.newContext()).newPage();
    const changed = [];
    for (const f of shots) {
      if (!fs.existsSync(path.join(ref, f))) { changed.push(`${f} (new)`); continue; }
      const n = await changedPixels(page, path.join(ref, f), path.join(dir, f));
      if (n > NOISE) changed.push(`${f} (${n < 0 ? 'size changed' : `${n} px`})`);
    }
    if (changed.length) { console.log(`❌ ${changed.length} screen(s) differ from "${against}":\n  ${changed.join('\n  ')}`); process.exitCode = 1; }
    else console.log(`✅ all ${shots.length} screens match "${against}"`);
  }
  await browser.close();
  server.close();
})().catch((e) => { console.error(e); process.exit(1); });

// Chromium anti-aliases the corners of blurred, fixed bars slightly differently run to run (a few dozen pixels).
// Any real CSS change moves or recolours far more than this.
const NOISE = 100;
/** Number of pixels that differ between two PNGs (decoded by the browser, no extra packages); -1 if sizes differ. */
function changedPixels(page, a, b) {
  return page.evaluate(async ([A, B]) => {
    const load = (s) => new Promise((ok) => { const i = new Image(); i.onload = () => ok(i); i.src = `data:image/png;base64,${s}`; });
    const [ia, ib] = await Promise.all([load(A), load(B)]);
    if (ia.width !== ib.width || ia.height !== ib.height) return -1;
    const px = (i) => { const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; const x = c.getContext('2d'); x.drawImage(i, 0, 0); return x.getImageData(0, 0, i.width, i.height).data; };
    const da = px(ia), db = px(ib);
    let n = 0;
    for (let i = 0; i < da.length; i += 4) if (da[i] !== db[i] || da[i + 1] !== db[i + 1] || da[i + 2] !== db[i + 2]) n++;
    return n;
  }, [fs.readFileSync(a).toString('base64'), fs.readFileSync(b).toString('base64')]);
}
