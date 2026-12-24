# Studio Desk: PWA for baby & kids photo studios

A local-first Progressive Web App that runs a photo studio from one screen. It installs on Android, iPhone and desktop, and it works offline.

**Live URL (after merging to `main`):** `https://jinimediainc-crypto.github.io/studio/`
**Customer booking page:** `https://jinimediainc-crypto.github.io/studio/book.html` (the app generates the full link with the studio's details: Settings → Customer booking link)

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

There is **no build step and no `node_modules`**. You only need Git and any static web server.

```bat
D:
mkdir D:\projects
cd D:\projects
git clone -b claude/wizardly-franklin-ihf6v9 https://github.com/jinimediainc-crypto/jinimediainc-crypto.github.io.git studio-desk
cd studio-desk
python -m http.server 8080
```

Then open `http://localhost:8080/studio/`.

- No Python? Use VS Code's *Live Server* extension, or `npx serve .`. If you use `npx`/`npm`, first point its cache at D: so nothing lands on C:
  `npm config set cache D:\npm-cache --global`
- Service workers need `http://localhost` or HTTPS (opening `index.html` directly as `file://` won't install offline mode).

## Deploy

GitHub Pages serves this repo from `main`. Merge the branch and the app is live at `/studio/`. HTTPS is automatic, which is required for PWA install.

**When you change any file:** bump `VERSION` in `studio/sw.js`. Installed apps then show an "Update" toast and pick up the new version.

## Project structure

```
studio/
  index.html            app shell (sidebar on desktop, tab bar on mobile)
  book.html             public customer booking-request page
  manifest.webmanifest  PWA manifest (name, icons, shortcuts)
  sw.js                 offline cache + update flow
  css/app.css           design system (light/dark, mobile-first)
  icons/                app icons (192, 512, maskable, apple-touch)
  js/
    app.js              boot, routes (with permission per route)
    store.js            IndexedDB persistence, defaults, message templates, backup
    util.js             dates, money, sheets/toasts, encoding helpers
    nav.js              hash router
    schedule.js         availability, slots, conflicts, time blocks
    bookings.js         pricing snapshot, payments, status flow, auto Sales/Receipt vouchers
    documents.js        estimates, invoices, cash memos, receipts → vouchers; printable paper model
    docnum.js           PREFIX/FY/0001 numbering per financial year
    plans.js            prepaid packages: sell, credits left, redeem pricing, extend, cancel
    integrity.js        data health check + auto-fix (links, voucher amounts, balances)
    auth.js             staff logins, roles, permission keys, can()/need(), masking, activity log
    messaging.js        providers (link / Cloud API / webhook), outbox, automation rules
    events.js           app event bus that drives the automation rules
    theme.js            accent palette with contrast fitting, dark & high-contrast modes
    accounts.js         ledgers, groups, vouchers, Trial Balance / P&L / Balance Sheet
    hr.js               leave summary, payroll calculation, salary vouchers
    notify.js           WhatsApp / SMS links, .ics, Google Calendar, UPI links, QR
    bookingLink.js      encodes studio config into the customer booking URL
    book.js             logic for book.html
    lock.js, onboarding.js, pwa.js, sample.js
    views/              one file per screen
    vendor/qrcode.js    qrcode-generator 1.4.4 (MIT, Kazuhiko Arase)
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
