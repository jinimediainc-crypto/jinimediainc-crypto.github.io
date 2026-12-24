import { esc } from '../core/dom.js';
import { fmtMoney } from '../core/format.js';
import { db } from '../core/store.js';
import { can } from '../domain/auth.js';
import { installHelpHtml } from '../services/pwa.js';

const g = (id, icon, title, body, open = false) => `<details class="guide" id="${id}" ${open ? 'open' : ''}><summary><span>${icon}</span>${esc(title)}</summary><div class="g-body">${body}</div></details>`;

export function helpView(ctx) {
  ctx.title('Guide & help');
  const s = db.settings;
  const anchor = location.hash.split('#')[2] || '';
  ctx.el.innerHTML = `<div class="stack" style="max-width:820px">
    <div class="banner"><span class="ico">📘</span><div class="spacer"><b>How to run your studio with Studio Desk</b><div class="muted">Read “Daily routine” first – it takes 2 minutes.</div></div></div>

    ${g('start', '🚀', 'First-time setup (10 minutes)', `<ol>
      <li><a href="#/settings?open=profile">Settings → Studio profile</a>: studio name, address, Google Maps link, <b>owner WhatsApp</b> and <b>shop WhatsApp</b>.</li>
      <li><a href="#/settings?open=hours">Working hours</a>: opening/closing per day, weekly off, lunch break and your <b>editing time</b> (e.g. 7:30 PM – midnight). These times can never be booked.</li>
      <li><a href="#/settings?open=pricing">Pricing</a>: base price per photo (now ${fmtMoney(s.perPhotoPrice)}), advance % to confirm, and your <b>UPI ID</b> for scan-to-pay QR.</li>
      <li><a href="#/packages">Packages</a>: edit the sample packages, add monthly plans and festival specials with start/end dates.</li>
      <li><a href="#/hr">HR</a>: add staff with monthly salary and paid leaves per month.</li>
      <li><a href="#/accounts/ledgers">Accounts → Ledgers</a>: enter opening cash, bank balance and owner capital (optional).</li>
      <li>Install the app on the shop phone and owner phone (see below) and set a <a href="#/settings?open=security">PIN</a> – or turn on <a href="#/settings?open=team">staff logins</a> so each person has their own PIN and role.</li>
      <li><a href="#/settings?open=messaging">Messaging & automation</a>: keep “WhatsApp link” (free) or connect the WhatsApp Business API, and choose which messages go out automatically.</li>
    </ol>`, true)}

    ${g('daily', '☀️', 'Daily routine', `<ol>
      <li><b>Morning:</b> open Home → check today's shoots and the editing queue. Tap <b>Send reminders</b> for tomorrow's customers.</li>
      <li><b>New enquiry:</b> tap <b>＋</b> → choose customer, package, date → tap a free slot (grey = busy) → enter advance if paid → Save. Then send the <b>confirmation</b> to the customer and alerts to owner & shop in one tap each.</li>
      <li><b>Customer arrives:</b> open the booking → <b>Mark shoot done</b>. For per-photo shoots, enter the number of photos selected – the bill updates automatically.</li>
      <li><b>Payment:</b> <b>Receive payment</b> → amount → Cash / UPI / Bank. A UPI QR for the exact amount is shown for the customer to scan. A receipt can be sent on WhatsApp.</li>
      <li><b>Evening (editing):</b> work through the <b>Editing queue</b> on Home (sorted by delivery date) → <b>Start editing</b> → <b>Mark delivered</b> → send the “Photos ready” message.</li>
      <li><b>Expenses:</b> Home → <b>Add expense</b> (props, rent, printing…).</li>
      <li><b>Weekly:</b> Settings → Backup now, and save the file in Google Drive.</li>
    </ol>`)}

    ${g('booking', '📅', 'Bookings & time blocking', `<ul>
      <li>Free slots are calculated from working hours, slot interval, <b>buffer between shoots</b>, lunch and editing blocks, other bookings and manual blocks.</li>
      <li><b>Block time</b> (Calendar → ⛔ Block or Home): holidays, outdoor shoots, personal time, maintenance. Can repeat daily/weekly.</li>
      <li>If you must double-book, the app warns you and lets you save anyway.</li>
      <li>Tap any empty time on the <b>Calendar timeline</b> to book exactly that time.</li>
      <li><b>Tentative</b> = slot held while waiting for advance. <b>Confirmed → Shoot done → Editing → Delivered</b> is the normal flow.</li>
      <li>Reschedule from the booking → Edit. You'll be prompted to inform the customer & team again.</li>
    </ul>`)}

    ${g('packages', '🎁', 'Packages: per photo, monthly & festival', `<ul>
      <li><b>Per photo</b>: customer pays ${fmtMoney(s.perPhotoPrice)} × number of edited photos selected after the shoot.</li>
      <li><b>Single session</b>: fixed price including N photos; extra photos are charged at the extra-photo price.</li>
      <li><b>Monthly plan</b>: e.g. 12 sessions for “Baby's first year”. When booking, tick <i>Auto-schedule all sessions</i> – all monthly sessions are created on the same date & time. The first session carries the full plan price; later sessions are prepaid (only extra photos are billed).</li>
      <li><b>Festival special</b>: set “valid from/till” dates – it only appears for bookings in that period and shows on Home as a live offer you can share on WhatsApp.</li>
      <li>Use <b>Hide</b> instead of delete for old packages – old bookings always keep the price they were booked at.</li>
    </ul>`)}

    ${g('prepaid', '🎟️', 'Create, sell & redeem a prepaid package', `<p><b>1 · Create the package</b> (owner/manager): <a href="#/packages">Packages</a> → ＋ Add → name, type <i>Monthly plan</i> (or Single session), price, edited photos per session, number of sessions and <i>Prepaid validity (days)</i> → Save.</p>
      <p><b>2 · Sell it</b>: on the package card tap <b>🎟️ Sell prepaid</b> (or Customer → 🎟️ Sell package) → pick the customer → start date, price, amount received now → <i>Sell & create invoice</i>. This creates the invoice (Sales → “Prepaid Package Sales”) and a numbered receipt for the money received; the balance shows as due on the invoice and in the customer’s account.</p>
      <p><b>3 · Redeem a session</b>: on the customer’s <i>Packages</i> tab tap <b>📅 Book next session</b> – or just start a normal booking: as soon as you pick that customer, the credit is offered (“12 of 12 left”). The session is ₹0; only extra photos and add-ons are billed.</p>
      <p><b>4 · Track</b>: the card shows sessions left, validity and every session used. Cancelling a booking gives the credit back; a no-show uses it (change in Settings → Invoices). <i>Extend</i> moves the validity date; <i>Packages → 🎟️ Sold</i> lists every package with sessions owed and ones expiring soon.</p>`)}

    ${g('docs', '🧾', 'Estimates, invoices, cash memos & receipts', `<ul>
      <li><b>Estimate / quotation</b> – for enquiries. No accounting entry. Share on WhatsApp (marked “Sent”), then <i>📅 Book it</i> (fills the booking) or <i>🧾 Make invoice</i>.</li>
      <li><b>Booking invoice</b> – every booking has one: Booking → 🧾 Invoice. It is generated from the booking and its Sales entry, so it always matches.</li>
      <li><b>Invoice</b> – bill something that is collected later (album order, package). Posts Sales: Dr customer, Cr sales.</li>
      <li><b>Cash memo</b> – counter sale paid on the spot (prints, frames, extra photos). Posts Sales: Dr Cash/UPI/Bank, Cr sales.</li>
      <li><b>Receipt</b> – every payment gets a numbered receipt automatically (RCT/26-27/0001) linked to its Receipt voucher.</li>
      <li>Numbers run per financial year (April–March) and are never reused. Invoices and cash memos are <i>cancelled</i>, not deleted, so the series stays complete. With a GSTIN + GST rate the invoice becomes a <i>Tax Invoice</i> with CGST/SGST.</li>
      <li>Print / Save as PDF from any document; the UPI QR for the amount due is printed automatically.</li>
    </ul>`)}

    ${g('crm', '👶', 'Customer 360°', `<p>Open any customer to see everything about the family in one place: lifetime value, amount due or advance held (from the books), next shoot, prepaid credit, baby’s next milestone, and a timeline of every shoot, payment, receipt, invoice, cash memo, package and WhatsApp message – each linked to the real record.</p>
      <p>Quick actions: Book · WhatsApp · Call · Estimate · Sell package · Cash memo · Invoice · Ledger. In the list, use the segments (Dues, Prepaid credit, Milestone in 30 days, Open estimate, No visit 6 months) to decide whom to message today. Record where each customer came from (Instagram, referral…) and add tags.</p>`)}

    ${g('health', '🩺', 'Data health check (are all records linked?)', `<p>Settings → <b>Data health check</b> verifies that every booking, payment, document and prepaid package points at records that exist, and that every amount matches its accounting entry (Sales, Receipt). It also checks that every voucher balances. Safe problems (missing or mismatched voucher, missing receipt number, removed staff on a booking, leftover entries) are fixed with one tap; the rest link to the record to fix by hand. Customers, packages and staff that have history cannot be deleted – hide them instead.</p>`)}

    ${g('look', '🎨', 'Colours, dark mode & high contrast', `<p>Settings → <b>Appearance</b>: choose the studio’s accent colour (it is adjusted automatically to keep text readable), and per device: Auto/Light/Dark theme and <b>High contrast</b> (darker text, thicker borders, stronger focus) – useful in bright light or for older eyes.</p>`)}

    ${g('notify', '💬', 'WhatsApp messages, automation, calendar & sync', `<ul>
      <li><b>WhatsApp link mode (default, free)</b>: every message opens WhatsApp with the text ready – you just tap <b>Send</b>.</li>
      <li><b>Automation rules</b> (<a href="#/settings?open=messaging">Settings → Messaging</a>): booking confirmation, owner/shop alert, payment receipt, “photos ready”, cancellation, day-before reminder (at a time you choose), balance reminder, thank-you + review and baby-milestone offers. In link mode they pop up right after you save, and scheduled ones collect in <a href="#/messages">Messages → To send</a> – tap <b>Send next</b> to go through them.</li>
      <li><b>Business API mode</b>: switch the provider to <i>WhatsApp Business Cloud API</i> (Meta) or <i>Other API / webhook</i> (Interakt, AiSensy, Gupshup, Make, n8n, your own server). The same rules then send by themselves while the app is open; failures are retried and listed in Messages. Business-initiated messages need <b>approved templates</b> – map each message to its template name and parameters.</li>
      <li><b>Quiet hours</b>: scheduled messages are held overnight (default 9:30 PM – 8:30 AM).</li>
      <li><b>Customer</b>: confirmation, payment request (with UPI), reminder, photos ready, thank-you + review link, cancellation.</li>
      <li><b>Owner</b> and <b>Shop</b>: new booking alert / studio prep with package and notes.</li>
      <li>Edit all texts in <a href="#/settings?open=templates">Settings → Message templates</a>. Words in {braces} are filled automatically.</li>
      <li><b>Customer calendar</b>: the confirmation includes an “Add to calendar” link; or tap <i>Share invite (.ics)</i> to send a calendar file that blocks the time in their phone.</li>
      <li><b>Your calendar</b>: tap <i>Google Calendar</i> on a booking, or Calendar → 📤 to export all upcoming bookings into your phone calendar.</li>
      <li><b>Online booking link</b>: <a href="#/settings?open=link">Settings → Customer booking link</a>. Customers send a request on WhatsApp; tap the link inside it (or <i>Paste request</i> in New booking) to import it.</li>
    </ul>`)}

    ${g('accounts', '📒', 'Accounts (Tally-style)', `<p>Everything is double-entry, just like Tally. Most entries are made automatically:</p>
      <ul>
        <li>Booking saved → <b>Sales</b> voucher on the shoot date: Customer (Dr) / Photography Sales (Cr). Discounts go to “Discount Allowed”, add-ons to “Albums, Frames & Prints Sales”, GST to “Output GST”.</li>
        <li>Payment received → <b>Receipt</b> voucher: Cash/UPI/Bank (Dr) / Customer (Cr).</li>
        <li>Salary paid → <b>Payment</b> voucher: Salaries & Wages (Dr) / Cash or Bank (Cr). Staff advances use a separate “Advance – name” ledger.</li>
        <li>Expenses → <b>Payment</b> voucher (Home → Add expense, or Accounts → Payment F5).</li>
        <li>Cash deposited in bank → <b>Contra</b> (F4). Corrections → <b>Journal</b> (F7).</li>
      </ul>
      <p>Reports: Day Book, Ledgers, Trial Balance, Profit & Loss, Balance Sheet, Outstanding. Day Book exports to CSV for your CA. Before shoot day, money paid shows as an <b>advance</b>; after the shoot, unpaid balance shows in <b>To collect</b>.</p>`, anchor === 'accounts')}

    ${g('team', '🔐', 'Staff logins, roles & permissions', `<ul>
      <li>Turn on in <a href="#/settings?open=team">Settings → Team & roles</a>. You create your <b>Owner</b> login first, then add each person with a role and a PIN.</li>
      <li>When the app opens it asks <b>“Who is using the app?”</b>; it signs out after 5 minutes in the background. Tap your name chip at the top to switch user.</li>
      <li>Built-in roles: <b>Owner</b> (everything), <b>Manager</b> (runs the studio, no team/backup/payroll admin), <b>Reception</b> (bookings, customers, payments – no accounts or salaries), <b>Photographer</b> (only shoots assigned to them, no prices or phone numbers), <b>Editor</b> (all shoots & editing queue, no prices or phone numbers), <b>Accountant</b> (books & reports, read-only bookings).</li>
      <li>Create your own roles by ticking permissions – e.g. a senior photographer who can also take payments.</li>
      <li>Everyone can request leave and see their own payslips. Managers approve leave; only roles with “Run payroll” see salaries.</li>
      <li>The <a href="#/activity">Activity log</a> records who created, edited, cancelled or deleted bookings, payments, vouchers, packages, staff and settings.</li>
    </ul>`)}

    ${g('hr', '👥', 'HR, leave & payroll', `<ul>
      <li>Add each staff member with monthly salary and paid leaves allowed per month.</li>
      <li>Record leave as Paid, Sick or Unpaid. Pending requests can be approved/rejected and the staff informed on WhatsApp.</li>
      <li>Staff on leave are flagged when you assign them to a shoot.</li>
      <li><b>Payroll</b>: pick the month → salary, LOP (unpaid days + leave above allowance), bonus and advance recovery are calculated → <b>Pay</b> → payslip to print or send on WhatsApp.</li>
    </ul>`)}

    ${g('install', '📲', 'Install on Android, iPhone & computer', installHelpHtml() + '<p class="muted">After installing, it opens full screen and works without internet. Data stays on that device – use Backup/Restore to move it to another phone.</p>')}

    ${g('faq', '❓', 'FAQ', `<p><b>Is my data online?</b> No. It is stored only on this device (private & offline). Back up weekly.</p>
      <p><b>Can owner and shop phones share the same data?</b> In this version each device has its own data – use one main device (e.g. the shop tablet) for bookings and send alerts to the owner on WhatsApp. Cloud sync across devices is the next upgrade.</p>
      <p><b>Will messages be sent automatically?</b> In the free WhatsApp-link mode you tap Send on each (the app prepares and queues them). Connect the WhatsApp Business Cloud API or another provider in Settings → Messaging to send automatically.</p>
      <p><b>Are permissions secure?</b> On this single-device version they control what each person can see and do in the app; someone with the unlocked phone and developer tools could still read the stored data. The cloud version enforces the same roles in the database (row-level security), so each phone only receives what that person is allowed to see.</p>
      <p><b>Can customers pay online?</b> Yes, by scanning your UPI QR or using the UPI ID in the message. Online payment links (Razorpay) are a planned upgrade.</p>
      <p><b>I changed a package price – will old bookings change?</b> No, each booking keeps the price it was booked at.</p>`)}
  </div>`;
  if (anchor) setTimeout(() => document.getElementById(anchor)?.scrollIntoView({ block: 'start' }), 50);
}

export function moreView(ctx) {
  ctx.title('More');
  const items = [
    ['customers', '👶', 'Customers', 'Parents, babies & history', 'customers.contact customers.edit'],
    ['packages', '🎁', 'Packages & pricing', 'Per photo, monthly, festival, prepaid'],
    ['docs', '🧾', 'Documents', 'Estimates, invoices, cash memos, receipts', 'amounts.view'],
    ['accounts', '📒', 'Accounts', 'Tally-style books & reports', 'accounts.view'],
    ['hr', '👥', 'HR & Payroll', 'Staff, leave, salary'],
    ['settings', '⚙️', 'Settings', 'Studio, hours, messages, backup'],
    ['messages', '💬', 'Messages', 'To send, sent & failed', 'customers.contact'],
    ['settings?open=link', '🔗', 'Customer booking link', 'Let customers request slots', 'settings.manage'],
    ['activity', '🕵️', 'Activity log', 'Who did what', 'audit.view'],
    ['help', '📘', 'Guide & help', 'How to use the app'],
  ];
  ctx.el.innerHTML = `<div class="card card-flush"><div class="list">${items.filter((x) => !x[4] || x[4].split(' ').some(can)).map(([h, i, t, d]) => `<a class="item" href="#/${h}"><span class="fs-24">${i}</span><div class="item-main"><b>${t}</b><div class="item-sub">${d}</div></div><span class="muted">›</span></a>`).join('')}</div></div>`;
}
