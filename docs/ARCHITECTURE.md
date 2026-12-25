# Studio Desk – architecture and house rules

Studio Desk is an installable web app (PWA) with **no build step**: the files in `studio/` are exactly what
Vercel (MVP, https://miraclestudio.vercel.app) or Firebase Hosting serves at the site root. Plain ES modules, plain CSS, IndexedDB on the device.

This page says where code goes and which rules keep it small. `npm run check` enforces the rules on every
commit and in CI, so you find out in seconds, not in review.

## Folder map

```
studio/                     ← Firebase "public" folder (served at /)
  index.html, book.html     app shell, public booking page
  sw.js                     offline cache (precache list is generated – never edit it by hand)
  css/                      base → layout → components → forms → feature files → overlays → utilities
  js/
    app.js  routes.js       entry: boot + the route table
    book.js                 entry: public booking page
    core/                   no app knowledge: storage, events, router, DOM, dates, formatting, encoding
    domain/                 business rules: bookings, payments, accounts, documents, plans, HR, auth
    services/               the outside world: WhatsApp/messaging, notifications, theme, PWA, booking link
    ui/                     reusable HTML components (no business decisions)
    views/                  one folder per screen; files stay small
    vendor/                 third-party code, untouched (excluded from checks)
tools/                      check.js (guardrails), serve.js (local server = production headers), bump.js, hooks/
tests/e2e/                  end-to-end specs (Playwright), modules.json maps logical names → files
tests/visual/               screenshot every screen and compare two runs pixel by pixel
supabase/                   cloud schema, row-level security, WhatsApp relay function, SQL tests
```

## Layers – who may import whom

| Layer      | May import                         | Holds                                                    |
|------------|------------------------------------|----------------------------------------------------------|
| `core`     | core                               | generic helpers – knows nothing about studios            |
| `domain`   | core, domain                       | rules and calculations; reads/writes the store           |
| `services` | core, domain, services             | anything that talks to the outside (links, APIs, device) |
| `ui`       | core, domain, ui                   | HTML builders reused by several screens                  |
| `views`    | core, domain, services, ui, views  | screens: render + wire events, no business rules         |
| entries    | anything                           | `app.js`, `routes.js`, `book.js`                         |

The router lives in `core` and knows nothing about users: `app.js` plugs in the access rules with
`configureRouter({ allowed, denied, afterRoute })`. Cross-layer notifications go through `core/events.js`
(`on` / `emit`), never a home-made listener list.

## Where does my code go?

1. **A calculation or rule** (an amount, a status change, what a payment posts in the books) → `domain/`.
   If two screens need the same number, the formula belongs here, once.
2. **Talks to WhatsApp, an API, the calendar, the device** → `services/`.
3. **A piece of HTML used on 2+ screens** → `ui/`. Look in the catalogue below first.
4. **A screen** → `views/<feature>/`. Split a file before it reaches 450 lines.
5. **A style** → the CSS file of that feature. A one-off spacing/alignment → a utility class.

## Reuse catalogue (look here before writing a helper)

| Need                                   | Use                                                                         |
|----------------------------------------|-----------------------------------------------------------------------------|
| money / numbers                        | `core/format.js` – `fmtMoney`, `num`, `round2`, `sum(list, fn)`, `initials` |
| dates                                  | `core/dates.js` – `todayStr`, `addDays`, `fmtDate`, `fmtTime`, `WEEKDAYS` … |
| escape HTML, toast, sheet, confirm     | `core/dom.js` – `esc`, `toast`, `openSheet`, `confirmDialog`, `options`     |
| close a sheet from a button or link    | put `data-close` on it – `openSheet` handles every one                      |
| tell other parts something happened    | `core/events.js` – `emit('name', payload)` / `on('name', fn)`               |
| is a booking cancelled / no-show       | `domain/bookings.js` – `isDead(b)`, `isLive(b)`, `DEAD_STATUSES`            |
| take or delete a payment (any record)  | `domain/payments.js` – `receivePayment`, `removePayment`, `postReceipt`     |
| sales entry lines in the books         | `domain/accounts.js` – `salesLines`, `salesTotal`, `voucherTotal`           |
| total / paid / balance box             | `ui/money.js` – `summaryBox`, `moneyRows`, `taxRows`, `settlementRows`      |
| tabs, filters, pick-one buttons        | `ui/seg.js` – `seg(name, options, current)` + `onSeg(root, name, fn)`       |
| person badge, status, empty screen     | `ui/kit.js` – `avatar`, `statusBadge`, `payBadge`, `emptyState`             |
| find or add a customer                 | `ui/customerPicker.js`                                                      |
| calendar invite / Google Calendar      | `services/notify.js` – `shareInvite`, `addToGoogleCalendar`                 |

Add to the catalogue when you add a shared piece.

## CSS

Files load in this order (both `index.html` and `book.html`): `base` (tokens, themes, reset) → `layout` →
`components` → `forms` → `calendar` → `documents` → `crm` → `messaging` → `settings` → `overlays` → `utilities`.

- Colours, radii and shadows come from the tokens in `base.css` – dark mode and high contrast follow for free.
- **No inline `style=""`** except values computed at run time (a height, a colour from data). Use a utility:
  `mt-0…mt-5`, `mb-1…mb-3` (4 / 8 / 12 / 16 / 24 px), `m-0`, `text-center`, `text-right`, `wrap`, `fs-15/20/24`,
  `items-start`, `justify-end`, `w-auto`, `grid-fit`. Need another step? Add it to `utilities.css`.
- One selector = one rule. Two different components must not share a class name (a CRM `.timeline` once
  broke the calendar's hour labels – now `.history`).

## The guardrails

| Command                 | What it does                                                                                 |
|-------------------------|----------------------------------------------------------------------------------------------|
| `npm run check`         | layers, missing imports, names defined twice, unused exports/modules, copy-pasted code (≥ 50 tokens), file size, inline-style budget, duplicate CSS rules, unlinked CSS, service-worker list, version sync, CSP hashes |
| `npm run fix`           | regenerates derived data: `sw.js` precache list and the CSP hashes in `firebase.json`        |
| `npm run lint`          | ESLint: undefined/unused names, shadowed imports, `const`, `===`                             |
| `npm run test:e2e`      | 4 specs, ~135 checks, in a real browser against the production headers                       |
| `npm run test:hosting`  | `vercel.json` gives every file the same headers as `firebase.json` (CSP hashes in both are kept in sync by `npm run fix`) |
| `npm run test:visual`   | `npm run test:visual before` → change → `npm run test:visual after before`                   |
| `npm run bump`          | bumps `sw.js`, `APP_VERSION` and `package.json` together (`patch` / `minor` / `major` / `x.y.z`) |
| `npm run hooks`         | once per clone: the pre-commit hook runs `check --staged` + ESLint on staged files           |

The inline-style budget only goes down: when you remove some, the check tells you the new number to write in
`tools/check.config.json`. Exceptions to the duplicate rules go in `allowDuplicateNames` /
`allowDuplicateSelectors` there – with a reason in the commit message.

CI (`.github/workflows/studio.yml`) runs check, lint, relay tests, e2e and the SQL/RLS tests on every push and
pull request, deploys `main` to Firebase when its secret is set and posts preview links; Vercel deploys on its own from its Git integration.
Firebase's `predeploy` and Vercel's `buildCommand` both run `node tools/check.js`, so no deploy can ship a broken tree.

## Checklist for a change

1. Code in the right layer; reused the catalogue; no new inline styles.
2. `npm run fix && npm run check && npm run lint` – all green.
3. Screen or flow changed? Extend a spec in `tests/e2e/specs/`. Moved a file? Update `tests/e2e/modules.json`.
4. CSS refactor? `npm run test:visual` before and after.
5. App files changed? `npm run bump` – otherwise installed apps keep the old version (the hook enforces it).
