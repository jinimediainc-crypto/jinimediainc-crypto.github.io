# Studio Desk: PWA for baby & kids photo studios

A local-first Progressive Web App that runs a photo studio from one screen. It installs on Android, iPhone and desktop, and it works offline.

**Live URL (after merging to `main`):** `https://jinimediainc-crypto.github.io/studio/`
**Customer booking page:** `https://jinimediainc-crypto.github.io/studio/book.html` (the app generates the full link with the studio's details: Settings → Customer booking link)

## What it does (MVP)

| Area | Features |
|---|---|
| **Bookings & time blocking** | Working hours per weekday, weekly off, slot interval, buffer between shoots, daily lunch block, **evening editing block** (never bookable). Manual blocks (holiday / outdoor / personal), optionally repeating. Free-slot picker, conflict warnings, double-booking override, reschedule, cancel, no-show |
| **Workflow** | Tentative → Confirmed → Shoot done → Editing → Delivered. Editing queue with delivery due dates on Home |
| **Notifications** | One-tap WhatsApp to **customer**, **owner** and **shop**: confirmation, payment request, receipt, reminder, photos ready, thank-you + review, cancellation, milestone offer. SMS fallback. Editable templates with `{placeholders}` |
| **Calendar sync** | `.ics` invite shared to the customer (blocks the time in their phone calendar), "Add to Google Calendar" for the owner, and bulk export of all upcoming bookings to the phone calendar |
| **Pricing & packages** | ₹800/photo base rate (configurable). Package types: *Per photo*, *Single session* (N photos included + extra photo price), *Monthly plan* (auto-schedules N monthly sessions), *Festival special* (valid-from/till dates, shown as a live offer). Create, edit, copy, hide or delete. Old bookings keep the price they were booked at |
| **Payments** | Advance % or fixed amount, payments in Cash / UPI / Bank, **UPI QR for the exact amount**, invoice/receipt (print or PDF, share on WhatsApp), add-ons, discount, optional GST |
| **Accounts (Tally-style)** | Double-entry ledgers and groups. Vouchers: Receipt (F6), Payment (F5), Sales (F8), Contra (F4), Journal (F7). **Auto-posting** from bookings, payments and payroll. Day Book (CSV export), Ledger statement, Trial Balance, Profit & Loss, Balance Sheet, Outstanding (to collect / advances held) |
| **HR & payroll** | Staff, roles, salary, paid-leave allowance, leave requests (paid / sick / unpaid, approve or reject + WhatsApp the staff member), staff-on-leave warnings when assigning shoots, payroll with LOP, bonus and advance recovery, payslips, salary advances |
| **Customers** | Parent + baby name + date of birth, baby's age on the shoot day, booking history, ledger balance, **milestone reminders** (babies turning N months this week) |
| **Online booking** | Public `book.html`: customers pick package, date and time and send a request on WhatsApp. The message contains a one-tap import link back into the app |
| **Settings & guide** | First-run setup wizard, getting-started checklist, in-app guide, PIN lock (auto-locks after 5 min in background), backup/restore (JSON), CSV exports, sample data, install instructions |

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
    app.js              boot, routes
    store.js            IndexedDB persistence, defaults, message templates, backup
    util.js             dates, money, sheets/toasts, encoding helpers
    nav.js              hash router
    schedule.js         availability, slots, conflicts, time blocks
    bookings.js         pricing snapshot, payments, status flow, auto Sales/Receipt vouchers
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

`settings`, `customers`, `packages`, `bookings` (with pricing snapshot, `payments[]`, `notifications[]`, `statusLog[]`, `seriesId` for monthly plans), `blocks`, `ledgers`, `vouchers` (`lines: [{ledgerId, dr, cr}]`, `ref` → booking/payment/payroll, `auto` flag), `staff`, `leaves`, `payroll`.

Accounting rules:
- Booking → **Sales** on the shoot date: Customer Dr / Photography Sales Cr (+ Add-ons Sales, Discount Allowed Dr, Output GST Cr).
- Payment → **Receipt**: Cash/UPI/Bank Dr / Customer Cr.
- Salary → **Payment**: Salaries & Wages Dr / Cash or Bank Cr (+ Staff Advance Cr when an advance is recovered).
- A monthly plan's full price sits on its first live session. If that session is cancelled, the price moves to the next one.

## Known limits of the MVP (by design, see the roadmap)

- Data lives on one device. Use one main device (e.g. the shop tablet or phone) and take a weekly backup. Multi-device cloud sync is Phase 2.
- WhatsApp messages open pre-filled and need one tap on **Send**. Fully automatic messages need the WhatsApp Business API (Phase 2).
- The customer booking page can't see live availability. The studio confirms each request on WhatsApp.

See [`docs/studio-desk-roadmap.md`](../docs/studio-desk-roadmap.md) for the full plan to Android, iOS and cloud.
