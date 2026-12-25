# Studio Desk: PWA for baby & kids photo studios

A local-first Progressive Web App that runs a photo studio from one screen. It installs on Android, iPhone and desktop, and it works offline.

**Live URL (MVP on Vercel):** `https://miraclestudio.vercel.app/` (the production domain Vercel gives the project)
**Customer booking page:** `https://miraclestudio.vercel.app/book.html` (the app generates the full link with the studio's details: Settings → Customer booking link)

Developers: read [`docs/ARCHITECTURE.md`](../docs/ARCHITECTURE.md) first – where code goes, the reuse catalogue and the checks that keep it tidy.

## What it does (MVP)

| Area | Features |
|---|---|
| **Bookings & time blocking** | Working hours per weekday, weekly off, slot interval, buffer between shoots, daily lunch block, **evening editing block** (never bookable). Manual blocks (holiday / outdoor / personal), optionally repeating. Free-slot picker, conflict warnings, double-booking override, reschedule, cancel, no-show |
| **Workflow** | Tentative → Confirmed → Shoot done → Editing → Delivered. Editing queue with delivery due dates on Home |
| **WhatsApp & automation** | Messages to **customer**, **owner** and **shop**: confirmation, payment request, receipt, reminder, photos ready, thank-you + review, cancellation, milestone offer. Editable templates with `{placeholders}`. **Provider switch in Settings:** *WhatsApp link* (free, one tap on Send), *WhatsApp Business Cloud API* (fully automatic, approved templates) or *custom webhook / any API* (Interakt, AiSensy, Gupshup, Twilio, Zapier/Make, own server). **Automation rules** per event (booking confirmed, payment received, status change, cancellation, day-before reminder, milestone) with an outbox: queued, sent, failed, retry. A Supabase Edge Function relay keeps API keys off the phone |
| **Calendar sync** | `.ics` invite shared to the customer (blocks the time in their phone calendar), "Add to Google Calendar" for the owner, and bulk export of all upcoming bookings to the phone calendar |
| **Pricing & packages** | ₹800/photo base rate (configurable). Package types: *Per photo*, *Single session* (N photos included + extra photo price), *Monthly plan* (auto-schedules N monthly sessions), *Festival special* (valid-from/till dates, shown as a live offer). Create, edit, copy, hide or delete. Old bookings keep the price they were booked at |
| **Payments** | Advance % or fixed amount, payments in Cash / UPI / Bank, **UPI QR for the exact amount**, add-ons, discount, optional GST. Every payment gets a **numbered receipt** |
| **Documents (Tally-style)** | **Estimate / quotation** (no accounting entry; Sent → Accepted → *Book it* or *Make invoice*), **booking invoice**, **invoice** (Sales: Dr customer), **cash memo** for counter sales (Sales: Dr Cash/UPI/Bank), **receipt** (Receipt voucher). Numbering `INV/26-27/0001` per type and Indian financial year, never reused; amount in words (Lakh/Crore); Tax Invoice with CGST/SGST when a GSTIN is set; UPI QR for the balance; print/PDF/WhatsApp. Invoices and cash memos are cancelled, never deleted |
| **Prepaid packages** | Sell a monthly/festival plan to a customer → package invoice (Cr *Prepaid Package Sales*) + receipt. Redeem a session from any booking (₹0, only extras billed). Credits left, validity, extend, cancel; cancelled shoots return the credit; no-show rule configurable. *Packages → Sold* shows sessions owed and plans expiring |
| **Accounts (Tally-style)** | Double-entry ledgers and groups. Vouchers: Receipt (F6), Payment (F5), Sales (F8), Contra (F4), Journal (F7). **Auto-posting** from bookings, payments and payroll. Day Book (CSV export), Ledger statement, Trial Balance, Profit & Loss, Balance Sheet, Outstanding (to collect / advances held) |
| **HR & payroll** | Staff, roles, salary, paid-leave allowance, leave requests (paid / sick / unpaid, approve or reject + WhatsApp the staff member), staff-on-leave warnings when assigning shoots, payroll with LOP, bonus and advance recovery, payslips, salary advances |
| **Customer 360°** | Hero card, 8 quick actions (Book, WhatsApp, Call, Estimate, Sell package, Cash memo, Invoice, Ledger), lifetime value, account balance from the books, next shoot, prepaid credit, baby's next milestone, and a timeline of every shoot, payment, receipt, document, package and message, each linked to its record. Segments: dues, prepaid credit, milestone in 30 days, open estimate, inactive. Source (Instagram, referral…) and tags |
| **Staff roles & permissions (RBAC)** | Per-person PIN login, roles Owner / Manager / Reception / Photographer / Editor / Accountant + custom roles built from 30+ permission keys. Row rules: photographers see only their shoots, no prices; phone numbers masked without permission; salaries private. Activity log. Matching **Postgres Row-Level Security** in `supabase/` for the cloud phase |
| **Data health (all records linked)** | Every booking, payment, document, package, voucher, leave and payslip is checked against the records it points at, and every amount against its accounting entry. One tap fixes the safe problems. Customers, packages and staff with history cannot be deleted |
| **Look & feel** | Mobile-first layout, studio accent colour (auto-adjusted to WCAG contrast), Auto/Light/Dark and **high contrast** per device, clear type hierarchy |
| **Online booking** | Public `book.html`: customers pick package, date and time and send a request on WhatsApp. The message contains a one-tap import link back into the app |
| **Settings & guide** | First-run setup wizard, getting-started checklist, in-app guide (incl. *create, sell & redeem a prepaid package*), PIN lock (auto-locks after 5 min in background), backup/restore (JSON), CSV exports, sample data, install instructions |

## Run it locally on Windows (keeps C: free)

The app itself has **no build step**. Node.js 24 LTS is only needed for the dev server, checks and tests (Vercel and CI use the same version).

```bat
D:
mkdir D:\projects
cd D:\projects
npm config set cache D:\npm-cache --global
git clone -b claude/wizardly-franklin-ihf6v9 https://github.com/jinimediainc-crypto/jinimediainc-crypto.github.io.git studio-desk
cd studio-desk
npm install
npm run hooks
npm run dev
```

Then open `http://localhost:8080/`. `npm run dev` serves `studio/` with the same headers as Firebase (Content-Security-Policy, caching), so what works locally works live.

- No Node? `cd studio` then `python -m http.server 8080` also works (without the production headers).
- Service workers need `http://localhost` or HTTPS (opening `index.html` as `file://` won't install offline mode).

| Command | Does |
|---|---|
| `npm run dev` | local server at http://localhost:8080 |
| `npm run check` / `npm run fix` | structure guardrails / regenerate `sw.js` list and CSP hashes |
| `npm run lint` | ESLint |
| `npm test` | check + lint + relay tests + end-to-end tests |
| `npm run test:visual` | screenshot every screen; compare two runs |
| `npm run bump` | new version in `sw.js`, the app and `package.json` (installed apps then update) |
| `npm run deploy:vercel` / `npm run deploy` | deploy by hand to Vercel / Firebase Hosting |

## Deploy – Vercel (MVP)

`vercel.json` serves `studio/` at the site root: no install, no build step, the same `node tools/check.js` gate before every deploy, and the same security and cache headers as `firebase.json` (`npm run test:hosting` proves it for every file). Checked with Vercel's own CLI (`vercel build`): the output is exactly the app's files, and all end-to-end tests pass against it.

**One-time setup (5 minutes)**
1. [vercel.com](https://vercel.com) → sign in with GitHub → **Add New → Project** → import `jinimediainc-crypto.github.io`.
2. Project name `miraclestudio` (gives `miraclestudio.vercel.app` if free). Framework Preset: *Other*. Leave Root Directory, Build and Output settings empty – `vercel.json` sets them. **Deploy**.
3. From then on: push to `main` → production; any other branch or pull request → a preview link.

**Know before go-live**
- **One address only.** Open and install the app only from the production domain. Preview links and the auto-generated `…-xyz.vercel.app` URLs need a Vercel login (Vercel's default *Standard Protection*), so a booking link made from one would not open for customers. The app's data stays in the browser per address, so changing address later means Backup → Restore on every device. Best long-term: a custom domain (e.g. `app.<studio>.in`, Vercel → Project → Domains); then you can change host without touching data.
- **Plan.** Vercel's free *Hobby* plan is for personal, non-commercial use. Fine for building and trying the MVP; move to **Pro** (or to Firebase, free for business use – below) before the studio runs on it.
- **WhatsApp relay:** set its `ALLOWED_ORIGINS` to the production address.
- GitHub Pages for this repo keeps publishing only `app-ads.txt` (`_config.yml`), so the app has no second public address there.

## Deploy – Firebase Hosting (alternative, free for business use)

`firebase.json` serves the same folder with the same headers and runs the same check before every deploy.

1. In the [Firebase console](https://console.firebase.google.com) create (or open) the project and its Hosting site `miraclestudio`. If the project ID is not `miraclestudio`, change it in `.firebaserc` and in `.github/workflows/studio.yml`.
2. Deploy by hand: `npx firebase-tools login`, then `npm run deploy` → `https://miraclestudio.web.app`.
3. Or let GitHub deploy: run `npx firebase-tools init hosting:github` and name the secret `FIREBASE_SERVICE_ACCOUNT_MIRACLESTUDIO`. Every push to `main` that passes the tests then goes live, and pull requests get 7-day preview links. Without the secret the workflow skips this step.

**When you change app files:** run `npm run bump` (the pre-commit hook insists). Installed apps then show an "Update" toast.

## Project structure

```
studio/                 served at the site root (Vercel or Firebase; no build step)
  index.html            app shell (sidebar on desktop, tab bar on mobile)
  book.html             public customer booking-request page
  manifest.webmanifest  PWA manifest (name, icons, shortcuts)
  sw.js                 offline cache + update flow (file list generated by `npm run fix`)
  css/                  base (tokens, themes) → layout → components → forms → feature files → overlays → utilities
  icons/                app icons (192, 512, maskable, apple-touch)
  js/
    app.js, routes.js   boot + route table (permission per route)
    book.js             logic for book.html
    core/               store (IndexedDB), events, router, dom (sheets, toasts), dates, format (money, sum), encode
    domain/             bookings, payments, accounts (Tally-style), documents, docnum, plans, schedule,
                        customers, hr, auth (roles, can/need), integrity (data health)
    services/           messaging (providers, outbox, automation), notify (WhatsApp/SMS/.ics/UPI), theme,
                        pwa, bookingLink, sample data
    ui/                 kit (avatar, badges, empty state), money (summary boxes), seg (tabs/filters), customerPicker
    views/              one folder per screen: bookings/, calendar/, customers/, docs/, packages/, accounts/,
                        hr/, settings/ … (each file well under 450 lines)
    vendor/qrcode.js    qrcode-generator 1.4.4 (MIT, Kazuhiko Arase)
tools/                  check.js (guardrails), serve.js (dev server), bump.js, hooks/pre-commit
tests/e2e/              Playwright specs (~135 checks), tests/visual/ screenshot comparison
```

## Data model (all stored on the device in IndexedDB)

`settings`, `customers`, `packages`, `bookings` (with pricing snapshot, `payments[]` with `receiptNo`, `notifications[]`, `statusLog[]`, `seriesId` for monthly plans, `planId` when redeemed from a prepaid package, `invoiceNo`), `docs` (estimate / invoice / cash memo: `items[]`, `payments[]`, `voucherId`, links `bookingId`, `fromDocId`, `planId`), `plans` (prepaid packages sold: customer, sessions, validity, invoice), `blocks`, `ledgers`, `vouchers` (`lines: [{ledgerId, dr, cr}]`, `ref` → booking/payment/doc/payroll, `auto` flag), `staff`, `roles`, `leaves`, `payroll`, `outbox`, `audit`.

Accounting rules:
- Booking → **Sales** on the shoot date: Customer Dr / Photography Sales Cr (+ Add-ons Sales, Discount Allowed Dr, Output GST Cr).
- Payment → **Receipt**: Cash/UPI/Bank Dr / Customer Cr.
- Salary → **Payment**: Salaries & Wages Dr / Cash or Bank Cr (+ Staff Advance Cr when an advance is recovered).
- A monthly plan's full price sits on its first live session. If that session is cancelled, the price moves to the next one.
- Invoice → **Sales**: Customer Dr / Sales by item kind Cr (photos → Photography Sales, products → Albums/Frames/Prints, package → Prepaid Package Sales). Cash memo → **Sales** with Cash/UPI/Bank Dr. Estimate → nothing.
- Prepaid package: invoiced once at sale; redeemed sessions are ₹0 bookings with no second Sales entry.

## Cloud schema (Supabase, Phase 2)

`supabase/migrations/` holds the multi-tenant Postgres schema with Row-Level Security that mirrors the app's permission keys, plus triggers that keep the books right on the server (auto Receipt and Sales vouchers, receipt and document numbering per financial year, prepaid-credit limits, same-studio links, invoices cancelled not deleted). `supabase/tests/run.sh` runs 113 SQL checks on a throw-away database. `supabase/functions/send-whatsapp` is the WhatsApp relay (13 tests: `node --experimental-strip-types supabase/functions/send-whatsapp/index.test.ts`).

## Known limits of the MVP (by design, see the roadmap)

- Data lives on one device. Use one main device (e.g. the shop tablet or phone) and take a weekly backup. Multi-device cloud sync is Phase 2.
- In *WhatsApp link* mode messages open pre-filled and need one tap on **Send**. Business API/webhook modes send automatically, but only while the app is open until the cloud scheduler (Phase 2) runs them server-side. Browsers block direct calls to most APIs (CORS), so use the included relay.
- Staff logins and permissions on one device are a convenience lock (4-digit PIN), not a security boundary. Real enforcement is the Postgres RLS in `supabase/` once data is in the cloud.
- The customer booking page can't see live availability. The studio confirms each request on WhatsApp.

See [`docs/studio-desk-roadmap.md`](../docs/studio-desk-roadmap.md) for the full plan to Android, iOS and cloud.
