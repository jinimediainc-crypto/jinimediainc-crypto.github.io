# Studio Desk: product and technical roadmap

*Audience: the studio owner (pilot customer) and the build team. Status: MVP built and ready for pilot.*

## TL;DR

- **The MVP is a local-first PWA** in `/studio/`. It's hosted on Vercel for the MVP (https://miraclestudio.vercel.app; Firebase Hosting is configured as the free-for-business alternative), installs on Android, iPhone and desktop, works offline, and needs no app-store approval. It covers bookings with time blocking, WhatsApp and calendar notifications, packages (per photo / monthly / festival), payments with UPI QR, Tally-style accounts, HR, leave and payroll, settings and an in-app guide.
- **Pilot it for 2 weeks** at the studio on one main device. Collect feedback on the booking flow and the messages.
- **Phase 2: cloud** (Supabase). Adds multi-device sync, staff logins, live availability on the booking page, automatic WhatsApp messages, Razorpay payment links and Google Calendar 2-way sync.
- **Phase 3: store apps.** Android via a Trusted Web Activity (same code, fastest route). iOS via Capacitor, with native features added so Apple accepts it.

## 1. How others solve this (patterns worth copying)

| Category | Typical products | What they do well | Gap for an Indian baby-photo studio |
|---|---|---|---|
| Photographer CRMs | HoneyBook, Dubsado, Studio Ninja, Sprout Studio, Pixieset Studio Manager | Packages → online scheduler → invoice with deposit → automated reminders → client gallery | Priced in USD, email-first (not WhatsApp), no UPI, no Indian-style books or payroll |
| Booking schedulers | Calendly, Setmore, Zoho Bookings | Availability rules, buffers, blocked time, calendar sync | No packages or per-photo billing, no accounting |
| Indian SMB books | Tally, Vyapar, Zoho Books | Vouchers, ledgers, GST, P&L, Balance Sheet | Know nothing about shoots, slots or editing |
| Payroll / HR | greytHR, Zoho Payroll, Keka | Leave, payroll, payslips | Overkill for a 2–6 person studio |

**Our wedge:** one simple app that joins the photographer workflow (slots, editing queue, milestones) with India-native habits (WhatsApp, UPI, Tally-style books, small-team payroll). Competitors make the studio use 3–4 tools.

Patterns we copied into the MVP: package-first booking, deposit/advance to confirm, buffers between sessions, protected editing time, a T-1 reminder, a review request after delivery, and milestone upsell (newborn → 3/6/9 months → cake smash), which is the core repeat-revenue engine for baby studios.

## 2. What's in the MVP (done)

See `studio/README.md` for the full feature table. Key decisions:

| Decision | Why | Trade-off |
|---|---|---|
| PWA, plain JS, no build step | Ships today, zero hosting cost, edit-and-refresh development, installable on every platform | No native push notifications yet |
| Local-first (IndexedDB) | Works offline in the studio, private, no backend cost or security exposure during the pilot | One device holds the data, so weekly backups are essential |
| WhatsApp click-to-chat links | No Meta approval, no per-message cost, works on day 1 | Needs one tap on **Send** per message |
| `.ics` + Google Calendar links | Blocks the slot in the customer's and the owner's phone calendar without OAuth | Not live 2-way sync |
| Customer booking page with the config in the URL | Online booking requests with zero backend | No live availability; the studio confirms on WhatsApp |
| Double-entry accounting with auto-posting | The owner never has to "do accounts"; the CA gets a Day Book CSV and standard reports | GST is basic (single rate on bookings) |
| Roles & permissions as data (permission keys) | The same keys drive the app UI and Postgres RLS, so moving to the cloud doesn't change behaviour | On one device a PIN is a convenience lock, not security |
| Messaging provider switch (link → Cloud API → webhook) | Start free today; flip to automatic sending later without changing templates or rules | API modes need Meta approval (Cloud API) or a BSP account |
| Documents as views over the books | Invoice, cash memo and receipt always equal their vouchers; nothing is entered twice | Credit notes not yet supported (cancel and re-issue instead) |
| Prepaid packages as credits | One invoice at sale, ₹0 redemptions, credit returns on cancel: simple for staff and correct in the books | Partial refunds of unused sessions are manual (Journal) |
| Integrity check + delete guards | "All data relatable": no orphan records, every amount matches its entry, safe auto-repair | Runs on demand (Settings → Data health), not continuously |

## 3. Phase 2: cloud and automation (≈ 3–5 weeks)

**Stack:** Supabase (Postgres, Auth, Row-Level Security, Edge Functions, Storage). The PWA frontend stays the same: we swap `store.js` for a sync layer.

1. **Multi-device sync and roles:** the schema and RLS are written and tested (`supabase/migrations`, 113 SQL checks): tenants, roles, bookings, payments, documents, receipts, prepaid packages, ledgers and vouchers. Remaining: Supabase Auth (phone OTP), a sync layer replacing `store.js`, and a one-time import of the device data.
2. **Live availability on the booking page.** The customer sees real free slots, pays the advance online, and the booking is confirmed automatically.
3. **WhatsApp Business Cloud API** for automatic confirmation, T-1 reminder, payment-due nudges and "photos ready". Needs Meta Business verification and pre-approved message templates. Meta charges per message (check the current rate card).
4. **Razorpay payment links and webhooks.** The advance link goes inside the WhatsApp message, and the booking is marked paid automatically (a Receipt voucher is posted).
5. **Google Calendar 2-way sync** (OAuth) for owner and staff calendars.
6. **Photo selection gallery.** Upload proofs, the customer selects favourites, and that selection sets the photo count for per-photo billing (₹800 × selected). This closes the loop on the biggest manual step.
7. **Tally XML export** so the CA can import vouchers directly, plus GST invoice numbering.
8. **Server-side scheduled jobs:** daily reminder batch, birthday/milestone campaigns, overdue-payment reminders.

## 4. Phase 3: Play Store and App Store

| Platform | Route | Effort | Notes |
|---|---|---|---|
| Android | Trusted Web Activity via Bubblewrap or PWABuilder | 1–2 days | Same code. Needs `/.well-known/assetlinks.json` on the domain root (this repo is the root site, so we can host it). Google Play developer account: one-time US$25 |
| iOS | Capacitor wrapper | 1–2 weeks | Needs a Mac/Xcode (or a cloud Mac CI) and the Apple Developer Program (US$99/year). Apple rejects thin web wrappers, so add native value: push notifications, camera capture, Face ID lock |
| Desktop | Installed PWA (Chrome/Edge) | done | Works today for the shop counter PC |

Until Phase 3, **"Add to Home Screen" gives an app icon on every phone today.**

### Flutter option

Flutter is a good fit for a **native** Android/iOS staff app later, not for replacing this PWA now:

- **Keep the PWA for the MVP and the customer-facing pages.** It already installs everywhere, loads fast and is a single codebase with no build step. Flutter web pages load a big runtime first (CanvasKit, several MB), which is too heavy for a booking link opened from WhatsApp.
- **Flutter mobile app in Phase 3** on the same Supabase backend (`supabase_flutter`): RLS, numbering and voucher triggers already live in the database, so a Flutter client gets identical rules for free. Gains: real push notifications, background sync, camera/gallery upload, biometric lock, store presence.
- **If a Flutter web build is ever needed:** `flutter build web --wasm` for speed. Flutter's own service worker is deprecated, so add offline support yourself (e.g. Workbox), and add the manifest/icons as for any PWA.
- **Effort:** about 6–10 weeks to reach parity with this MVP. That is why it belongs after the pilot proves the workflow.

## 5. If we turn this into a product for other studios (SaaS)

- Multi-tenant (one Supabase project, studio_id + RLS), self-serve onboarding (the setup wizard already exists), subscription billing.
- Start with baby, newborn and maternity studios in India. Next: wedding and pre-wedding studios (longer projects, team scheduling).
- Possible tiers: *Solo* (bookings + WhatsApp + payments), *Studio* (+ accounts + payroll + staff logins), *Pro* (+ automation + galleries).
- Go-to-market: photographer Instagram communities, photography equipment dealers, and referral credits.

## 6. Timeline

| Week | Milestone |
|---|---|
| 0 | MVP live on Vercel (miraclestudio.vercel.app); owner installs it on the shop phone and own phone; sample data explored, real packages entered |
| 1–2 | Pilot: real bookings, weekly backup habit, collect feedback |
| 3–4 | Fix pilot feedback; start Phase 2 (Supabase schema, auth, sync) |
| 5–7 | WhatsApp API + Razorpay + live-availability booking page |
| 8 | Android TWA on the Play Store |
| 9–10 | Photo-selection gallery, Tally export |
| 11–12 | iOS Capacitor build |

## 7. Risks and open decisions

- **Data loss on a single device:** mitigated by backup reminders on Home. Removed in Phase 2 by cloud sync.
- **WhatsApp API approval time and cost:** keep click-to-chat as a fallback forever.
- **Pricing and GST:** confirm with the studio's CA whether GST registration applies and how to bill packages.
- **Domain:** a custom domain (e.g. `book.<studioname>.in`) looks more trustworthy on the customer booking link. Vercel and Firebase Hosting both add custom domains with free HTTPS – set it up before real use so the address never changes.

## 8. Pilot checklist for the studio owner

1. Open the app link on the shop phone → finish the 1-minute setup → **Install**.
2. Settings: WhatsApp numbers, hours, editing time, UPI ID, PIN.
3. Packages: set real prices and add this season's festival offers.
4. HR: add staff and salaries.
5. Enter all upcoming bookings from the diary.
6. Share the **customer booking link** on Instagram and WhatsApp status.
7. Every Sunday: Settings → **Backup now** → save to Google Drive.
