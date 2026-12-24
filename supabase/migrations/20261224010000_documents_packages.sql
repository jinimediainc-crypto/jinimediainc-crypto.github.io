-- Studio Desk – documents (estimate / invoice / cash memo), numbered receipts and prepaid packages.
-- Same rules as the app (studio/js/documents.js, plans.js), enforced by the database:
--  * every row is linked to records of the same studio (foreign keys + same-studio checks)
--  * document numbers PREFIX/FY/0001 per type and financial year, never reused (doc_counters)
--  * invoices and cash memos post their Sales voucher automatically at commit (deferred trigger),
--    so lines and document can be written in one transaction and the books always match
--  * a booking can redeem a prepaid package only for the same customer, inside its validity, while
--    sessions are left – checked with the package row locked, so two phones cannot use the last credit
--  * RLS mirrors the app permissions: amounts.view to read money documents, payments.receive to sell,
--    bookings.create to quote, payments.delete to cancel

-- ---------------------------------------------------------------- numbering
create table public.doc_counters (
  studio_id uuid not null references public.studios on delete cascade,
  type      text not null check (type in ('estimate','invoice','cashmemo','receipt')),
  fy        text not null,
  n         int  not null default 0,
  primary key (studio_id, type, fy)
);
alter table public.doc_counters enable row level security; -- no policies: only definer functions use it

create or replace function app.fy_of(p_date date) returns text
language sql immutable as $$
  select to_char(make_date(y, 4, 1), 'YY') || '-' || to_char(make_date(y + 1, 4, 1), 'YY')
  from (select case when extract(month from p_date) >= 4 then extract(year from p_date)::int else extract(year from p_date)::int - 1 end as y) s
$$;

create or replace function app.next_doc_no(p_studio uuid, p_type text, p_date date) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare v int; v_fy text := app.fy_of(coalesce(p_date, current_date)); prefix text;
begin
  insert into public.doc_counters as c (studio_id, type, fy, n) values (p_studio, p_type, v_fy, 1)
  on conflict on constraint doc_counters_pkey do update set n = c.n + 1
  returning c.n into v;
  select nullif(s.settings -> 'docPrefix' ->> p_type, '') into prefix from public.studios s where s.id = p_studio;
  prefix := coalesce(prefix, case p_type when 'estimate' then 'EST' when 'invoice' then 'INV' when 'cashmemo' then 'CM' else 'RCT' end);
  return prefix || '/' || v_fy || '/' || lpad(v::text, 4, '0');
end $$;

-- ---------------------------------------------------------------- tables
create table public.documents (
  id           uuid primary key default gen_random_uuid(),
  studio_id    uuid not null references public.studios on delete cascade,
  type         text not null check (type in ('estimate','invoice','cashmemo')),
  no           text,
  date         date not null default current_date,
  customer_id  uuid references public.customers on delete restrict,
  walkin_name  text not null default '',
  discount     numeric(12,2) not null default 0 check (discount >= 0),
  gst_rate     numeric(5,2) not null default 0 check (gst_rate between 0 and 28),
  notes        text not null default '',
  status       text not null default 'issued' check (status in ('draft','sent','accepted','declined','converted','issued','cancelled')),
  valid_till   date,
  mode         text check (mode in ('cash','upi','bank')),
  ref          text not null default '',
  booking_id   uuid references public.bookings on delete set null,   -- estimate converted into a booking
  from_doc_id  uuid references public.documents on delete set null,  -- invoice made from an estimate
  voucher_id   uuid references public.vouchers on delete set null,
  created_by   uuid references public.members,
  created_at   timestamptz not null default now(),
  unique (studio_id, no),
  check (type <> 'invoice' or customer_id is not null),
  check (type <> 'cashmemo' or mode is not null),
  check ((type = 'estimate') = (status in ('draft','sent','accepted','declined','converted')) or status = 'cancelled')
);
create index on public.documents (studio_id, date desc);
create index on public.documents (customer_id);

create table public.document_lines (
  id           bigint generated always as identity primary key,
  document_id  uuid not null references public.documents on delete cascade,
  studio_id    uuid not null references public.studios on delete cascade,
  description  text not null check (length(description) between 1 and 300),
  qty          numeric(10,2) not null default 1 check (qty > 0),
  rate         numeric(12,2) not null default 0 check (rate >= 0),
  kind         text not null default 'photo' check (kind in ('photo','product','package','service')),
  package_id   uuid references public.packages on delete set null
);
create index on public.document_lines (document_id);

create table public.customer_packages (
  id                  uuid primary key default gen_random_uuid(),
  studio_id           uuid not null references public.studios on delete cascade,
  customer_id         uuid not null references public.customers on delete restrict,
  package_id          uuid references public.packages on delete set null,
  name                text not null,
  type                text not null,
  sessions            int  not null check (sessions between 1 and 60),
  photos_per_session  int  not null default 0,
  extra_photo_price   numeric(12,2) not null default 0,
  price               numeric(12,2) not null check (price >= 0),
  start               date not null default current_date,
  expiry              date not null,
  status              text not null default 'active' check (status in ('active','cancelled')),
  document_id         uuid references public.documents on delete set null,
  sold_by             uuid references public.members,
  sold_on             date not null default current_date,
  check (expiry >= start)
);
create index on public.customer_packages (customer_id);

alter table public.bookings
  add column plan_id uuid references public.customer_packages on delete restrict,
  add column invoice_no text;
create unique index bookings_invoice_no on public.bookings (studio_id, invoice_no) where invoice_no is not null;
create index on public.bookings (plan_id) where plan_id is not null;

alter table public.payments
  alter column booking_id drop not null,
  add column document_id uuid references public.documents on delete cascade,
  add column receipt_no text,
  add constraint payments_one_parent check (num_nonnulls(booking_id, document_id) = 1);
create unique index payments_receipt_no on public.payments (studio_id, receipt_no) where receipt_no is not null;

-- ---------------------------------------------------------------- same-studio links
create or replace function app.same_studio_docs() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_table_name = 'documents' then
    if new.customer_id is not null and not exists (select 1 from public.customers where id = new.customer_id and studio_id = new.studio_id) then raise exception 'Customer belongs to another studio'; end if;
    if new.booking_id is not null and not exists (select 1 from public.bookings where id = new.booking_id and studio_id = new.studio_id) then raise exception 'Booking belongs to another studio'; end if;
    if new.from_doc_id is not null and not exists (select 1 from public.documents where id = new.from_doc_id and studio_id = new.studio_id) then raise exception 'Document belongs to another studio'; end if;
  elsif tg_table_name = 'document_lines' then
    if not exists (select 1 from public.documents where id = new.document_id and studio_id = new.studio_id) then raise exception 'Document belongs to another studio'; end if;
    if new.package_id is not null and not exists (select 1 from public.packages where id = new.package_id and studio_id = new.studio_id) then raise exception 'Package belongs to another studio'; end if;
  elsif tg_table_name = 'customer_packages' then
    if not exists (select 1 from public.customers where id = new.customer_id and studio_id = new.studio_id) then raise exception 'Customer belongs to another studio'; end if;
    if new.package_id is not null and not exists (select 1 from public.packages where id = new.package_id and studio_id = new.studio_id) then raise exception 'Package belongs to another studio'; end if;
    if new.document_id is not null and not exists (select 1 from public.documents where id = new.document_id and studio_id = new.studio_id and customer_id = new.customer_id) then raise exception 'Invoice belongs to another customer or studio'; end if;
  end if;
  return new;
end $$;
create trigger documents_same before insert or update on public.documents for each row execute function app.same_studio_docs();
create trigger document_lines_same before insert or update on public.document_lines for each row execute function app.same_studio_docs();
create trigger customer_packages_same before insert or update on public.customer_packages for each row execute function app.same_studio_docs();

-- payments may now belong to a booking or to an invoice
create or replace function app.same_studio() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare parent uuid;
begin
  if tg_table_name = 'payments' then
    if new.booking_id is not null then select studio_id into parent from public.bookings where id = new.booking_id;
    else select studio_id into parent from public.documents where id = new.document_id and type = 'invoice'; end if;
  elsif tg_table_name in ('booking_staff','booking_charges') then
    select studio_id into parent from public.bookings where id = new.booking_id;
  elsif tg_table_name = 'customer_contacts' then
    select studio_id into parent from public.customers where id = new.customer_id;
  elsif tg_table_name in ('member_pay','leaves','payroll') then
    select studio_id into parent from public.members where id = new.member_id;
  end if;
  if parent is distinct from new.studio_id then raise exception 'Row belongs to another studio'; end if;
  if tg_table_name = 'booking_staff' then
    if not exists (select 1 from public.members where id = new.member_id and studio_id = new.studio_id) then
      raise exception 'Staff member belongs to another studio'; end if;
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------- documents: numbering, guards, posting
create or replace function app.documents_guard() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_op = 'INSERT' then
    new.no := app.next_doc_no(new.studio_id, new.type, new.date);
    new.created_by := app.my_member_id(new.studio_id);
    return new;
  end if;
  if tg_op = 'DELETE' then
    if old.type <> 'estimate' then raise exception 'Invoices and cash memos are cancelled, not deleted (keeps the numbering complete)'; end if;
    return old;
  end if;
  if new.no is distinct from old.no or new.type is distinct from old.type or new.studio_id is distinct from old.studio_id then
    raise exception 'Document number and type cannot change'; end if;
  if old.status = 'cancelled' and new.status <> 'cancelled' then raise exception 'A cancelled document stays cancelled – create a new one'; end if;
  if new.status = 'cancelled' and old.status <> 'cancelled' then
    if auth.uid() is not null and not app.has_perm(old.studio_id, 'payments.delete') then raise exception 'You do not have permission to cancel documents'; end if;
    if exists (select 1 from public.payments where document_id = old.id) then raise exception 'This invoice has payments. Delete them first, then cancel.'; end if;
    if exists (select 1 from public.customer_packages where document_id = old.id and status = 'active') then raise exception 'Cancel the prepaid package first'; end if;
  end if;
  return new;
end $$;
create trigger documents_guard before insert or update or delete on public.documents for each row execute function app.documents_guard();

-- (Re)write the Sales voucher of an invoice / cash memo from its lines. Idempotent.
create or replace function app.repost_document(p_doc uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare d record; sub numeric; disc numeric; tax numeric; total numeric; v uuid; n int; party uuid; k record;
begin
  select doc.*, c.name as cust_name into d from public.documents doc left join public.customers c on c.id = doc.customer_id where doc.id = p_doc;
  if not found or d.type = 'estimate' then return; end if;
  select coalesce(sum(round(qty * rate, 2)), 0) into sub from public.document_lines where document_id = p_doc;
  disc := least(d.discount, sub);
  tax := round((sub - disc) * d.gst_rate / 100, 2);
  total := sub - disc + tax;
  if d.voucher_id is not null then delete from public.vouchers where id = d.voucher_id; end if;
  if d.status = 'cancelled' or total <= 0 then
    update public.documents set voucher_id = null where id = p_doc;
    return;
  end if;
  party := case when d.type = 'cashmemo'
    then app.ensure_ledger(d.studio_id, d.mode, initcap(d.mode), case d.mode when 'cash' then 'Cash-in-Hand' else 'Bank Accounts' end)
    else app.ensure_ledger(d.studio_id, 'cust:' || d.customer_id, d.cust_name, 'Sundry Debtors') end;
  select coalesce(max(no), 0) + 1 into n from public.vouchers where studio_id = d.studio_id and type = 'Sales';
  insert into public.vouchers (studio_id, type, no, date, narration, auto, ref, created_by)
  values (d.studio_id, 'Sales', n, d.date, d.no || ' · ' || coalesce(d.cust_name, nullif(d.walkin_name, ''), 'Walk-in'), true, jsonb_build_object('docId', d.id), app.my_member_id(d.studio_id))
  returning id into v;
  insert into public.voucher_lines (voucher_id, studio_id, ledger_id, dr, cr) values (v, d.studio_id, party, total, 0);
  for k in select kind, sum(round(qty * rate, 2)) amt from public.document_lines where document_id = p_doc group by kind loop
    insert into public.voucher_lines (voucher_id, studio_id, ledger_id, dr, cr) values (v, d.studio_id,
      case k.kind when 'product' then app.ensure_ledger(d.studio_id, 'addons', 'Albums, Frames & Prints Sales', 'Sales Accounts')
                  when 'package' then app.ensure_ledger(d.studio_id, 'pkgsales', 'Prepaid Package Sales', 'Sales Accounts')
                  else app.ensure_ledger(d.studio_id, 'sales', 'Photography Sales', 'Sales Accounts') end, 0, k.amt);
  end loop;
  if disc > 0 then insert into public.voucher_lines (voucher_id, studio_id, ledger_id, dr, cr) values (v, d.studio_id, app.ensure_ledger(d.studio_id, 'discount', 'Discount Allowed', 'Indirect Expenses'), disc, 0); end if;
  if tax > 0 then insert into public.voucher_lines (voucher_id, studio_id, ledger_id, dr, cr) values (v, d.studio_id, app.ensure_ledger(d.studio_id, 'gst', 'Output GST', 'Duties & Taxes'), 0, tax); end if;
  update public.documents set voucher_id = v where id = p_doc;
end $$;

create or replace function app.repost_document_trg() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare r record;
begin
  if tg_op = 'DELETE' then r := old; else r := new; end if;
  if tg_table_name = 'documents' then perform app.repost_document(r.id);
  else perform app.repost_document(r.document_id); end if;
  return null;
end $$;
-- deferred to commit: the app writes the document and its lines in one transaction
create constraint trigger documents_post after insert or update of status, discount, gst_rate, customer_id, mode, date
  on public.documents deferrable initially deferred for each row execute function app.repost_document_trg();
create constraint trigger document_lines_post after insert or update or delete
  on public.document_lines deferrable initially deferred for each row execute function app.repost_document_trg();

-- Payments: booking or invoice; numbered receipt; Receipt voucher
create or replace function app.payment_post() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare r record; v uuid; n int;
begin
  if tg_op = 'DELETE' then   -- parent may already be gone (cascade): never block the delete
    delete from public.vouchers where id = old.voucher_id;
    select coalesce(bk.no, doc.no) as no into r from (select 1) x
      left join public.bookings bk on bk.id = old.booking_id left join public.documents doc on doc.id = old.document_id;
    perform app.audit(old.studio_id, 'payment.delete', coalesce(r.no, '?') || ' · ₹' || old.amount || coalesce(' · ' || old.receipt_no, ''), coalesce(old.booking_id, old.document_id));
    return old;
  end if;
  if new.booking_id is not null then
    select bk.studio_id, bk.no, bk.customer_id, c.name into r from public.bookings bk join public.customers c on c.id = bk.customer_id where bk.id = new.booking_id;
  else
    select doc.studio_id, doc.no, doc.customer_id, c.name into r from public.documents doc join public.customers c on c.id = doc.customer_id
     where doc.id = new.document_id and doc.type = 'invoice' and doc.status <> 'cancelled';
    if not found then raise exception 'Payments are recorded against open invoices'; end if;
  end if;
  if r.studio_id is distinct from new.studio_id then raise exception 'Payment belongs to another studio'; end if;
  new.receipt_no := app.next_doc_no(new.studio_id, 'receipt', new.date);
  select coalesce(max(no), 0) + 1 into n from public.vouchers where studio_id = new.studio_id and type = 'Receipt';
  insert into public.vouchers (studio_id, type, no, date, narration, auto, ref, created_by)
  values (new.studio_id, 'Receipt', n, new.date, new.receipt_no || ' · ' || r.no || ' payment' || case when new.ref <> '' then ' · Ref ' || new.ref else '' end,
          true, jsonb_strip_nulls(jsonb_build_object('bookingId', new.booking_id, 'docId', new.document_id, 'paymentId', new.id)), app.my_member_id(new.studio_id))
  returning id into v;
  insert into public.voucher_lines (voucher_id, studio_id, ledger_id, dr, cr) values
    (v, new.studio_id, app.ensure_ledger(new.studio_id, new.mode, initcap(new.mode), case new.mode when 'cash' then 'Cash-in-Hand' else 'Bank Accounts' end), new.amount, 0),
    (v, new.studio_id, app.ensure_ledger(new.studio_id, 'cust:' || r.customer_id, r.name, 'Sundry Debtors'), 0, new.amount);
  new.voucher_id := v;
  new.created_by := app.my_member_id(new.studio_id);
  perform app.audit(new.studio_id, 'payment.add', r.no || ' · ₹' || new.amount || ' ' || new.mode || ' · ' || new.receipt_no, coalesce(new.booking_id, new.document_id));
  return new;
end $$;

-- Booking invoice number, issued once on request (Booking → Invoice)
create or replace function public.issue_booking_invoice(p_booking uuid) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare b record;
begin
  select * into b from public.bookings where id = p_booking for update;
  if not found or not app.can_see_booking(p_booking) or not app.has_perm(b.studio_id, 'amounts.view') then raise exception 'Booking not found'; end if;
  if b.invoice_no is null then
    perform set_config('app.issuing_invoice', 'on', true);
    update public.bookings set invoice_no = app.next_doc_no(b.studio_id, 'invoice', b.date) where id = p_booking returning invoice_no into b.invoice_no;
  end if;
  perform set_config('app.issuing_invoice', 'off', true);
  return b.invoice_no;
end $$;
revoke all on function public.issue_booking_invoice(uuid) from public, anon;

create or replace function app.bookings_guard() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  free_cols text[] := array['status','photos','editing_due','delivered_at','updated_at','invoice_no'];
begin
  new.updated_at := now();
  if new.invoice_no is distinct from old.invoice_no
     and (old.invoice_no is not null or coalesce(current_setting('app.issuing_invoice', true), '') <> 'on') then
    raise exception 'Invoice numbers are issued by the system and never change';
  end if;
  if auth.uid() is null then return new; end if;
  if not app.has_perm(old.studio_id, 'bookings.edit')
     and (to_jsonb(new) - free_cols) is distinct from (to_jsonb(old) - free_cols) then
    raise exception 'You can only update the status and photo count of this booking';
  end if;
  if new.status is distinct from old.status
     and (new.status in ('cancelled','noshow') or old.status in ('cancelled','noshow'))
     and not app.has_perm(old.studio_id, 'bookings.delete') then
    raise exception 'You do not have permission to cancel or restore bookings';
  end if;
  if new.status is distinct from old.status then
    perform app.audit(old.studio_id, 'booking.status', old.no || ': ' || old.status || ' → ' || new.status, old.id);
  end if;
  return new;
end $$;
grant execute on function public.issue_booking_invoice(uuid) to authenticated;

-- ---------------------------------------------------------------- prepaid redemption guard
create or replace function app.redeem_guard() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare pl record; used int;
begin
  if new.plan_id is null then return new; end if;
  if tg_op = 'UPDATE' and new.plan_id is not distinct from old.plan_id and new.date is not distinct from old.date
     and not (old.status = 'cancelled' and new.status <> 'cancelled') then return new; end if;
  if new.status = 'cancelled' then return new; end if;
  select * into pl from public.customer_packages where id = new.plan_id for update;   -- serialise redemptions
  if pl.studio_id <> new.studio_id or pl.customer_id <> new.customer_id then raise exception 'This prepaid package belongs to another customer'; end if;
  if pl.status <> 'active' then raise exception 'This prepaid package is cancelled'; end if;
  if new.date < pl.start or new.date > pl.expiry then raise exception 'The shoot date is outside the package validity (% to %)', pl.start, pl.expiry; end if;
  select count(*) into used from public.bookings where plan_id = pl.id and status <> 'cancelled' and id <> new.id;
  if used >= pl.sessions then raise exception 'No sessions left on this prepaid package (% of % used)', used, pl.sessions; end if;
  return new;
end $$;
create trigger bookings_redeem before insert or update on public.bookings for each row execute function app.redeem_guard();

-- ---------------------------------------------------------------- RLS
alter table public.documents         enable row level security;
alter table public.document_lines    enable row level security;
alter table public.customer_packages enable row level security;

create policy documents_read on public.documents for select to authenticated using (app.has_perm(studio_id, 'amounts.view'));
create policy documents_insert on public.documents for insert to authenticated
  with check (app.has_perm(studio_id, case when type = 'estimate' then 'bookings.create' else 'payments.receive' end));
create policy documents_update on public.documents for update to authenticated
  using (app.has_perm(studio_id, case when type = 'estimate' then 'bookings.create' else 'payments.receive' end) or app.has_perm(studio_id, 'payments.delete'))
  with check (app.has_perm(studio_id, case when type = 'estimate' then 'bookings.create' else 'payments.receive' end) or app.has_perm(studio_id, 'payments.delete'));
create policy documents_delete on public.documents for delete to authenticated using (type = 'estimate' and app.has_perm(studio_id, 'bookings.create'));

create policy lines_doc_read on public.document_lines for select to authenticated using (app.has_perm(studio_id, 'amounts.view'));
create policy lines_doc_write on public.document_lines for all to authenticated
  using (exists (select 1 from public.documents d where d.id = document_id and d.status <> 'cancelled'
                 and app.has_perm(d.studio_id, case when d.type = 'estimate' then 'bookings.create' else 'payments.receive' end)))
  with check (exists (select 1 from public.documents d where d.id = document_id and d.studio_id = document_lines.studio_id and d.status <> 'cancelled'
                 and app.has_perm(d.studio_id, case when d.type = 'estimate' then 'bookings.create' else 'payments.receive' end)));

-- staff assigned to a redeemed shoot may see that package (name, sessions) even without prices
create policy plans_read on public.customer_packages for select to authenticated using (
  app.has_perm(studio_id, 'bookings.create') or app.has_perm(studio_id, 'amounts.view')
  or exists (select 1 from public.bookings b where b.plan_id = customer_packages.id and app.can_see_booking(b.id)));
create policy plans_insert on public.customer_packages for insert to authenticated
  with check (app.has_perm(studio_id, 'bookings.create') and app.has_perm(studio_id, 'payments.receive'));
create policy plans_update on public.customer_packages for update to authenticated
  using (app.has_perm(studio_id, 'bookings.edit') or app.has_perm(studio_id, 'payments.delete'))
  with check (app.has_perm(studio_id, 'bookings.edit') or app.has_perm(studio_id, 'payments.delete'));

-- payments: booking payments as before; invoice payments need amounts.view / payments.receive
drop policy payments_read on public.payments;
drop policy payments_insert on public.payments;
create policy payments_read on public.payments for select to authenticated using (
  app.has_perm(studio_id, 'amounts.view') and (document_id is not null or app.can_see_booking(booking_id)));
create policy payments_insert on public.payments for insert to authenticated with check (
  app.has_perm(studio_id, 'payments.receive') and (document_id is not null or app.can_see_booking(booking_id)));

grant select, insert, update, delete on public.documents, public.document_lines, public.customer_packages to authenticated;
revoke all on public.doc_counters from anon, authenticated;
grant usage on all sequences in schema public to authenticated;
-- internal helpers: only triggers / definer functions may use them (no burning numbers, no cross-studio reposts)
revoke all on function app.next_doc_no(uuid, text, date), app.repost_document(uuid), app.ensure_ledger(uuid, text, text, text),
  app.repost_document_trg(), app.documents_guard(), app.same_studio_docs(), app.redeem_guard(), app.payment_post()
  from public, anon, authenticated;
