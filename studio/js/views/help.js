import { db } from '../store.js';
import { esc, fmtMoney } from '../util.js';
import { installHelpHtml } from '../pwa.js';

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
      <li>Install the app on the shop phone and owner phone (see below) and set a <a href="#/settings?open=security">PIN</a>.</li>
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

    ${g('notify', '💬', 'WhatsApp messages, calendar & sync', `<ul>
      <li>Every message opens WhatsApp with the text ready – you just tap <b>Send</b>. No WhatsApp Business API or monthly fee needed.</li>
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

    ${g('hr', '👥', 'HR, leave & payroll', `<ul>
      <li>Add each staff member with monthly salary and paid leaves allowed per month.</li>
      <li>Record leave as Paid, Sick or Unpaid. Pending requests can be approved/rejected and the staff informed on WhatsApp.</li>
      <li>Staff on leave are flagged when you assign them to a shoot.</li>
      <li><b>Payroll</b>: pick the month → salary, LOP (unpaid days + leave above allowance), bonus and advance recovery are calculated → <b>Pay</b> → payslip to print or send on WhatsApp.</li>
    </ul>`)}

    ${g('install', '📲', 'Install on Android, iPhone & computer', installHelpHtml() + '<p class="muted">After installing, it opens full screen and works without internet. Data stays on that device – use Backup/Restore to move it to another phone.</p>')}

    ${g('faq', '❓', 'FAQ', `<p><b>Is my data online?</b> No. It is stored only on this device (private & offline). Back up weekly.</p>
      <p><b>Can owner and shop phones share the same data?</b> In this version each device has its own data – use one main device (e.g. the shop tablet) for bookings and send alerts to the owner on WhatsApp. Cloud sync across devices is the next upgrade.</p>
      <p><b>Will messages be sent automatically?</b> WhatsApp opens with the message ready and you tap Send. Fully automatic messages need the WhatsApp Business API (planned upgrade).</p>
      <p><b>Can customers pay online?</b> Yes, by scanning your UPI QR or using the UPI ID in the message. Online payment links (Razorpay) are a planned upgrade.</p>
      <p><b>I changed a package price – will old bookings change?</b> No, each booking keeps the price it was booked at.</p>`)}
  </div>`;
  if (anchor) setTimeout(() => document.getElementById(anchor)?.scrollIntoView({ block: 'start' }), 50);
}

export function moreView(ctx) {
  ctx.title('More');
  const items = [
    ['customers', '👶', 'Customers', 'Parents, babies & history'],
    ['packages', '🎁', 'Packages & pricing', 'Per photo, monthly, festival'],
    ['accounts', '📒', 'Accounts', 'Tally-style books & reports'],
    ['hr', '👥', 'HR & Payroll', 'Staff, leave, salary'],
    ['settings', '⚙️', 'Settings', 'Studio, hours, messages, backup'],
    ['settings?open=link', '🔗', 'Customer booking link', 'Let customers request slots'],
    ['help', '📘', 'Guide & help', 'How to use the app'],
  ];
  ctx.el.innerHTML = `<div class="card card-flush"><div class="list">${items.map(([h, i, t, d]) => `<a class="item" href="#/${h}"><span style="font-size:24px">${i}</span><div class="item-main"><b>${t}</b><div class="item-sub">${d}</div></div><span class="muted">›</span></a>`).join('')}</div></div>`;
}
