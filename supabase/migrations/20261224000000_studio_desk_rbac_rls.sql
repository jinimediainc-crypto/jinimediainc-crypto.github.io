-- Studio Desk – cloud schema with role-based access control enforced by Row Level Security.
-- Mirrors the in-app permission keys in studio/js/auth.js, so a staff device only ever receives
-- the rows (and money columns) its role allows.
--
-- Design
--  * Multi-tenant: every row belongs to a studio. One login (auth.users) can belong to many studios.
--  * members = staff/people of a studio; members.user_id links a login; role_id picks a role.
--  * roles.permissions = text[] of permission keys ('*' = owner, everything).
--  * Sensitive columns live in separate tables with stricter policies:
--      customer_contacts (phone/email)  -> customers.contact
--      booking_charges / payments        -> amounts.view
--      member_pay (salary) / payroll     -> payroll.run (or the person themself)
--      studio_secrets (API tokens)       -> nobody; only the service role (Edge Functions)
--  * Helpers are SECURITY DEFINER so policies can look up membership without recursion.
--  * Triggers enforce what RLS cannot express per column (status-only edits, owner safety,
--    automatic accounting entries for payments made by staff without accounts access).

create extension if not exists pgcrypto;
create schema if not exists app;

-- ---------------------------------------------------------------- tables
create table public.studios (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  settings    jsonb not null default '{}'::jsonb,   -- hours, pricing, templates, automation rules (no secrets)
  created_at  timestamptz not null default now()
);

create table public.studio_secrets (
  studio_id         uuid primary key references public.studios on delete cascade,
  whatsapp_token    text,
  whatsapp_phone_id text,
  webhook_key       text,
  updated_at        timestamptz not null default now()
);

create table public.roles (
  studio_id   uuid not null references public.studios on delete cascade,
  id          text not null,
  name        text not null,
  description text not null default '',
  permissions text[] not null default '{}',
  is_system   boolean not null default false,
  primary key (studio_id, id)
);

create table public.members (
  id          uuid primary key default gen_random_uuid(),
  studio_id   uuid not null references public.studios on delete cascade,
  user_id     uuid references auth.users on delete set null,
  name        text not null,
  phone       text not null default '',
  job_title   text not null default '',
  role_id     text,
  active      boolean not null default true,
  join_date   date,
  created_at  timestamptz not null default now(),
  unique (studio_id, user_id),
  foreign key (studio_id, role_id) references public.roles (studio_id, id)
);
create index on public.members (user_id);

create table public.member_pay (
  member_id    uuid primary key references public.members on delete cascade,
  studio_id    uuid not null references public.studios on delete cascade,
  salary       numeric(12,2) not null default 0,
  paid_leaves  numeric(4,1) not null default 1
);

create table public.customers (
  id          uuid primary key default gen_random_uuid(),
  studio_id   uuid not null references public.studios on delete cascade,
  name        text not null,
  baby_name   text not null default '',
  baby_dob    date,
  notes       text not null default '',
  created_at  timestamptz not null default now()
);
create index on public.customers (studio_id);

create table public.customer_contacts (
  customer_id uuid primary key references public.customers on delete cascade,
  studio_id   uuid not null references public.studios on delete cascade,
  phone       text not null default '',
  email       text not null default ''
);

create table public.packages (
  id                uuid primary key default gen_random_uuid(),
  studio_id         uuid not null references public.studios on delete cascade,
  name              text not null,
  type              text not null check (type in ('per_photo','session','monthly','festival')),
  price             numeric(12,2) not null default 0,
  photos            int not null default 0,
  extra_photo_price numeric(12,2),
  sessions          int not null default 1,
  duration_min      int not null default 60,
  valid_from        date,
  valid_to          date,
  active            boolean not null default true,
  description       text not null default ''
);

create table public.bookings (
  id            uuid primary key default gen_random_uuid(),
  studio_id     uuid not null references public.studios on delete cascade,
  no            text not null,
  customer_id   uuid not null references public.customers,
  package_id    uuid references public.packages on delete set null,
  pkg_name      text not null,                 -- snapshot, visible to everyone who sees the booking
  date          date not null,
  start_time    time not null,
  end_time      time not null,
  status        text not null default 'confirmed'
                check (status in ('tentative','confirmed','shot','editing','delivered','cancelled','noshow')),
  photos        int not null default 0,
  notes         text not null default '',
  editing_due   date,
  delivered_at  date,
  series_id     uuid,
  series_index  int,
  created_by    uuid references public.members,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (studio_id, no),
  check (end_time > start_time)
);
create index on public.bookings (studio_id, date);

create table public.booking_staff (
  booking_id  uuid not null references public.bookings on delete cascade,
  member_id   uuid not null references public.members on delete cascade,
  studio_id   uuid not null references public.studios on delete cascade,
  primary key (booking_id, member_id)
);
create index on public.booking_staff (member_id);

create table public.booking_charges (
  booking_id        uuid primary key references public.bookings on delete cascade,
  studio_id         uuid not null references public.studios on delete cascade,
  base_price        numeric(12,2) not null default 0,
  photos_included   int not null default 0,
  extra_photo_price numeric(12,2) not null default 0,
  addons            numeric(12,2) not null default 0,
  addons_note       text not null default '',
  discount          numeric(12,2) not null default 0,
  gst_rate          numeric(5,2) not null default 0
);

create table public.payments (
  id          uuid primary key default gen_random_uuid(),
  studio_id   uuid not null references public.studios on delete cascade,
  booking_id  uuid not null references public.bookings on delete cascade,
  amount      numeric(12,2) not null check (amount > 0),
  mode        text not null check (mode in ('cash','upi','bank')),
  date        date not null default current_date,
  ref         text not null default '',
  note        text not null default '',
  voucher_id  uuid,
  created_by  uuid references public.members,
  created_at  timestamptz not null default now()
);

create table public.blocks (
  id          uuid primary key default gen_random_uuid(),
  studio_id   uuid not null references public.studios on delete cascade,
  date        date not null,
  start_time  time not null,
  end_time    time not null,
  all_day     boolean not null default false,
  reason      text not null default '',
  note        text not null default ''
);

create table public.ledgers (
  id           uuid primary key default gen_random_uuid(),
  studio_id    uuid not null references public.studios on delete cascade,
  key          text,                 -- 'cash', 'upi', 'sales', 'cust:<uuid>' …
  name         text not null,
  grp          text not null,
  opening      numeric(14,2) not null default 0,
  unique (studio_id, key)
);

create table public.vouchers (
  id          uuid primary key default gen_random_uuid(),
  studio_id   uuid not null references public.studios on delete cascade,
  type        text not null check (type in ('Sales','Receipt','Payment','Contra','Journal')),
  no          int not null,
  date        date not null,
  narration   text not null default '',
  auto        boolean not null default false,
  ref         jsonb not null default '{}'::jsonb,
  created_by  uuid references public.members,
  created_at  timestamptz not null default now()
);

create table public.voucher_lines (
  id          bigint generated always as identity primary key,
  voucher_id  uuid not null references public.vouchers on delete cascade,
  studio_id   uuid not null references public.studios on delete cascade,
  ledger_id   uuid not null references public.ledgers,
  dr          numeric(14,2) not null default 0,
  cr          numeric(14,2) not null default 0,
  check (dr >= 0 and cr >= 0 and (dr = 0 or cr = 0))
);

create table public.leaves (
  id          uuid primary key default gen_random_uuid(),
  studio_id   uuid not null references public.studios on delete cascade,
  member_id   uuid not null references public.members on delete cascade,
  from_date   date not null,
  to_date     date not null,
  type        text not null check (type in ('paid','sick','unpaid')),
  half_day    boolean not null default false,
  reason      text not null default '',
  status      text not null default 'pending' check (status in ('pending','approved','rejected')),
  check (to_date >= from_date)
);

create table public.payroll (
  id          uuid primary key default gen_random_uuid(),
  studio_id   uuid not null references public.studios on delete cascade,
  member_id   uuid not null references public.members on delete cascade,
  month       text not null check (month ~ '^\d{4}-\d{2}$'),
  base        numeric(12,2) not null,
  lop_days    numeric(4,1) not null default 0,
  deduction   numeric(12,2) not null default 0,
  bonus       numeric(12,2) not null default 0,
  advance_deduction numeric(12,2) not null default 0,
  net         numeric(12,2) not null,
  mode        text not null,
  paid_on     date not null,
  unique (member_id, month)
);

create table public.outbox (
  id           uuid primary key default gen_random_uuid(),
  studio_id    uuid not null references public.studios on delete cascade,
  booking_id   uuid references public.bookings on delete cascade,
  customer_id  uuid references public.customers on delete cascade,
  rule         text,
  kind         text not null,
  audience     text not null check (audience in ('customer','owner','shop','staff')),
  status       text not null default 'pending' check (status in ('pending','sent','failed','skipped')),
  dedupe_key   text,
  due_at       timestamptz not null default now(),
  attempts     int not null default 0,
  error        text not null default '',
  via          text,
  provider_id  text,
  sent_at      timestamptz,
  created_at   timestamptz not null default now(),
  unique (studio_id, dedupe_key)
);

create table public.audit_log (
  id          bigint generated always as identity primary key,
  studio_id   uuid not null references public.studios on delete cascade,
  at          timestamptz not null default now(),
  member_id   uuid references public.members on delete set null,
  action      text not null,
  detail      text not null default '',
  ref         uuid
);
create index on public.audit_log (studio_id, at desc);

-- Requests from the public booking page (anonymous visitors).
create table public.booking_requests (
  id          uuid primary key default gen_random_uuid(),
  studio_id   uuid not null references public.studios on delete cascade,
  name        text not null check (length(name) between 1 and 80),
  phone       text not null check (phone ~ '^[0-9+ ()-]{8,20}$'),
  baby_name   text not null default '' check (length(baby_name) <= 60),
  package_id  uuid references public.packages on delete set null,
  date        date not null,
  start_time  time not null,
  message     text not null default '' check (length(message) <= 500),
  created_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------- helpers
create or replace function app.my_member_id(p_studio uuid) returns uuid
language sql stable security definer set search_path = public, pg_temp as $$
  select m.id from public.members m
  where m.studio_id = p_studio and m.user_id = (select auth.uid()) and m.active
  limit 1
$$;

create or replace function app.is_member(p_studio uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.members m
                 where m.studio_id = p_studio and m.user_id = (select auth.uid()) and m.active)
$$;

create or replace function app.has_perm(p_studio uuid, p_perm text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.members m
    join public.roles r on r.studio_id = m.studio_id and r.id = m.role_id
    where m.studio_id = p_studio and m.user_id = (select auth.uid()) and m.active
      and ('*' = any (r.permissions) or p_perm = any (r.permissions))
  )
$$;

create or replace function app.is_owner(p_studio uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select app.has_perm(p_studio, '*') or exists (
    select 1 from public.members m join public.roles r on r.studio_id = m.studio_id and r.id = m.role_id
    where m.studio_id = p_studio and m.user_id = (select auth.uid()) and m.active and '*' = any (r.permissions))
$$;

-- Can the signed-in user see this booking? (all bookings, or only the ones they are assigned to)
create or replace function app.can_see_booking(p_booking uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.bookings b
    where b.id = p_booking
      and (app.has_perm(b.studio_id, 'bookings.view_all')
           or exists (select 1 from public.booking_staff s
                      where s.booking_id = b.id and s.member_id = app.my_member_id(b.studio_id)))
  )
$$;

create or replace function app.audit(p_studio uuid, p_action text, p_detail text, p_ref uuid default null) returns void
language sql security definer set search_path = public, pg_temp as $$
  insert into public.audit_log (studio_id, member_id, action, detail, ref)
  values (p_studio, app.my_member_id(p_studio), p_action, left(coalesce(p_detail, ''), 300), p_ref)
$$;

revoke all on all functions in schema app from public;
grant usage on schema app to authenticated, anon;
grant execute on all functions in schema app to authenticated;

-- ---------------------------------------------------------------- default roles for a new studio
create or replace function app.seed_roles() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into public.roles (studio_id, id, name, description, permissions, is_system) values
  (new.id, 'owner', 'Owner', 'Full access to everything.', '{*}', true),
  (new.id, 'manager', 'Manager', 'Runs the studio day to day. No team, data or payroll admin.',
   '{bookings.view_all,bookings.create,bookings.edit,bookings.status,bookings.delete,calendar.block,customers.contact,customers.edit,amounts.view,payments.receive,payments.delete,expenses.add,accounts.view,hr.view_all,hr.manage,packages.manage,audit.view}', true),
  (new.id, 'reception', 'Reception', 'Takes bookings and payments, messages customers.',
   '{bookings.view_all,bookings.create,bookings.edit,bookings.status,calendar.block,customers.contact,customers.edit,amounts.view,payments.receive,expenses.add}', true),
  (new.id, 'photographer', 'Photographer', 'Sees only shoots assigned to them, without prices.', '{bookings.status}', true),
  (new.id, 'editor', 'Editor', 'Sees all shoots and the editing queue, without prices or phone numbers.', '{bookings.view_all,bookings.status}', true),
  (new.id, 'accountant', 'Accountant', 'Books and reports. Read-only on bookings.',
   '{bookings.view_all,amounts.view,expenses.add,accounts.view,accounts.edit}', true);
  insert into public.ledgers (studio_id, key, name, grp) values
  (new.id, 'cash', 'Cash', 'Cash-in-Hand'), (new.id, 'upi', 'UPI Collections', 'Bank Accounts'),
  (new.id, 'bank', 'Bank Account', 'Bank Accounts'), (new.id, 'sales', 'Photography Sales', 'Sales Accounts');
  return new;
end $$;
create trigger studios_seed after insert on public.studios for each row execute function app.seed_roles();

-- Create a studio and make the caller its Owner (call from the app after sign-up).
create or replace function public.create_studio(p_name text, p_owner_name text) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare s uuid;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  insert into public.studios (name) values (p_name) returning id into s;
  insert into public.members (studio_id, user_id, name, job_title, role_id) values (s, auth.uid(), p_owner_name, 'Owner', 'owner');
  return s;
end $$;
revoke all on function public.create_studio(text, text) from public, anon;
grant execute on function public.create_studio(text, text) to authenticated;

-- ---------------------------------------------------------------- guard triggers
-- Owner role is immutable; built-in roles cannot be deleted.
create or replace function app.roles_guard() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  if tg_op in ('UPDATE','DELETE') and old.id = 'owner' then raise exception 'The Owner role cannot be changed'; end if;
  if tg_op = 'DELETE' and old.is_system then raise exception 'Built-in roles cannot be deleted'; end if;
  if tg_op = 'INSERT' and '*' = any (new.permissions) and new.id <> 'owner' then raise exception 'Only the Owner role has full access'; end if;
  if tg_op = 'UPDATE' and '*' = any (new.permissions) then raise exception 'Only the Owner role has full access'; end if;
  return coalesce(new, old);
end $$;
create trigger roles_guard before insert or update or delete on public.roles for each row execute function app.roles_guard();

-- Only owners grant/revoke Owner; the last active Owner cannot be removed or demoted;
-- changing someone's role or login needs team.manage (hr.manage may edit names/phones only).
create or replace function app.members_guard() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare remaining int;
begin
  if auth.uid() is null then return coalesce(new, old); end if;  -- service role / migrations
  if tg_op = 'INSERT' then
    -- bootstrap: the very first member of a new studio is its creator, as Owner (create_studio)
    if new.user_id = auth.uid() and new.role_id = 'owner'
       and not exists (select 1 from public.members where studio_id = new.studio_id) then return new; end if;
    if new.role_id = 'owner' and not app.is_owner(new.studio_id) then raise exception 'Only an Owner can give Owner access'; end if;
    if (new.role_id is not null or new.user_id is not null) and not app.has_perm(new.studio_id, 'team.manage') then
      raise exception 'You need Team & roles permission to give app access'; end if;
    return new;
  end if;
  if tg_op = 'UPDATE' and (new.role_id is distinct from old.role_id or new.user_id is distinct from old.user_id or new.active is distinct from old.active) then
    if not app.has_perm(old.studio_id, 'team.manage') and not (new.active is distinct from old.active and app.has_perm(old.studio_id, 'hr.manage') and new.role_id is not distinct from old.role_id and new.user_id is not distinct from old.user_id) then
      raise exception 'You need Team & roles permission to change access'; end if;
    if (new.role_id = 'owner') is distinct from (old.role_id = 'owner') and not app.is_owner(old.studio_id) then
      raise exception 'Only an Owner can give or remove Owner access'; end if;
  end if;
  if old.role_id = 'owner' and old.active and (tg_op = 'DELETE' or new.role_id is distinct from 'owner' or not new.active or new.user_id is null) then
    select count(*) into remaining from public.members
      where studio_id = old.studio_id and role_id = 'owner' and active and user_id is not null and id <> old.id;
    if remaining = 0 then raise exception 'Add another Owner before removing the last one'; end if;
  end if;
  return coalesce(new, old);
end $$;
create trigger members_guard before insert or update or delete on public.members for each row execute function app.members_guard();

-- Without bookings.edit, a booking can only have its status / photo count changed;
-- cancelling, no-show and restoring need bookings.delete.
create or replace function app.bookings_guard() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  free_cols text[] := array['status','photos','editing_due','delivered_at','updated_at'];
begin
  new.updated_at := now();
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
create trigger bookings_guard before update on public.bookings for each row execute function app.bookings_guard();

-- A payment always posts its Receipt voucher, even when the person taking it has no
-- accounts permission (reception). Runs as definer, so the voucher bypasses their RLS.
create or replace function app.ensure_ledger(p_studio uuid, p_key text, p_name text, p_grp text) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare l uuid;
begin
  select id into l from public.ledgers where studio_id = p_studio and key = p_key;
  if l is null then
    insert into public.ledgers (studio_id, key, name, grp) values (p_studio, p_key, p_name, p_grp)
    on conflict (studio_id, key) do update set name = excluded.name returning id into l;
  end if;
  return l;
end $$;

create or replace function app.payment_post() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare b record; v uuid; n int; cust_ledger uuid;
begin
  select bk.*, c.name as cust_name into b from public.bookings bk join public.customers c on c.id = bk.customer_id where bk.id = new.booking_id;
  if b.studio_id <> new.studio_id then raise exception 'Booking belongs to another studio'; end if;
  if tg_op = 'DELETE' then
    delete from public.vouchers where id = old.voucher_id;
    perform app.audit(old.studio_id, 'payment.delete', b.no || ' · ₹' || old.amount, old.booking_id);
    return old;
  end if;
  cust_ledger := app.ensure_ledger(new.studio_id, 'cust:' || b.customer_id, b.cust_name, 'Sundry Debtors');
  select coalesce(max(no), 0) + 1 into n from public.vouchers where studio_id = new.studio_id and type = 'Receipt';
  insert into public.vouchers (studio_id, type, no, date, narration, auto, ref, created_by)
  values (new.studio_id, 'Receipt', n, new.date, b.no || ' payment' || case when new.ref <> '' then ' · Ref ' || new.ref else '' end,
          true, jsonb_build_object('bookingId', new.booking_id, 'paymentId', new.id), app.my_member_id(new.studio_id))
  returning id into v;
  insert into public.voucher_lines (voucher_id, studio_id, ledger_id, dr, cr) values
    (v, new.studio_id, app.ensure_ledger(new.studio_id, new.mode, initcap(new.mode), case new.mode when 'cash' then 'Cash-in-Hand' else 'Bank Accounts' end), new.amount, 0),
    (v, new.studio_id, cust_ledger, 0, new.amount);
  new.voucher_id := v;
  new.created_by := app.my_member_id(new.studio_id);
  perform app.audit(new.studio_id, 'payment.add', b.no || ' · ₹' || new.amount || ' ' || new.mode, new.booking_id);
  return new;
end $$;
create trigger payments_post before insert on public.payments for each row execute function app.payment_post();
create trigger payments_unpost after delete on public.payments for each row execute function app.payment_post();

-- Child rows must belong to the same studio as their parent (prevents cross-tenant references).
create or replace function app.same_studio() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare parent uuid;
begin
  if tg_table_name in ('booking_staff','booking_charges','payments') then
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
create trigger booking_staff_same before insert or update on public.booking_staff for each row execute function app.same_studio();
create trigger booking_charges_same before insert or update on public.booking_charges for each row execute function app.same_studio();
create trigger payments_same before insert or update on public.payments for each row execute function app.same_studio();
create trigger customer_contacts_same before insert or update on public.customer_contacts for each row execute function app.same_studio();
create trigger member_pay_same before insert or update on public.member_pay for each row execute function app.same_studio();
create trigger leaves_same before insert or update on public.leaves for each row execute function app.same_studio();
create trigger payroll_same before insert or update on public.payroll for each row execute function app.same_studio();

-- ---------------------------------------------------------------- RLS
alter table public.studios           enable row level security;
alter table public.studio_secrets    enable row level security;
alter table public.roles             enable row level security;
alter table public.members           enable row level security;
alter table public.member_pay        enable row level security;
alter table public.customers         enable row level security;
alter table public.customer_contacts enable row level security;
alter table public.packages          enable row level security;
alter table public.bookings          enable row level security;
alter table public.booking_staff     enable row level security;
alter table public.booking_charges   enable row level security;
alter table public.payments          enable row level security;
alter table public.blocks            enable row level security;
alter table public.ledgers           enable row level security;
alter table public.vouchers          enable row level security;
alter table public.voucher_lines     enable row level security;
alter table public.leaves            enable row level security;
alter table public.payroll           enable row level security;
alter table public.outbox            enable row level security;
alter table public.audit_log         enable row level security;
alter table public.booking_requests  enable row level security;

-- studios
create policy studios_read   on public.studios for select to authenticated using (app.is_member(id));
create policy studios_update on public.studios for update to authenticated using (app.has_perm(id, 'settings.manage')) with check (app.has_perm(id, 'settings.manage'));
-- studio_secrets: no policies at all → invisible to every app user; Edge Functions use the service role.

-- roles & members
create policy roles_read  on public.roles for select to authenticated using (app.is_member(studio_id));
create policy roles_write on public.roles for all    to authenticated using (app.has_perm(studio_id, 'team.manage')) with check (app.has_perm(studio_id, 'team.manage'));

create policy members_read  on public.members for select to authenticated using (app.is_member(studio_id));
create policy members_write on public.members for insert to authenticated with check (app.has_perm(studio_id, 'team.manage') or app.has_perm(studio_id, 'hr.manage'));
create policy members_edit  on public.members for update to authenticated
  using (app.has_perm(studio_id, 'team.manage') or app.has_perm(studio_id, 'hr.manage'))
  with check (app.has_perm(studio_id, 'team.manage') or app.has_perm(studio_id, 'hr.manage'));
create policy members_del   on public.members for delete to authenticated using (app.has_perm(studio_id, 'team.manage'));

create policy member_pay_read  on public.member_pay for select to authenticated
  using (app.has_perm(studio_id, 'payroll.run') or member_id = app.my_member_id(studio_id));
create policy member_pay_write on public.member_pay for all to authenticated
  using (app.has_perm(studio_id, 'payroll.run')) with check (app.has_perm(studio_id, 'payroll.run'));

-- customers: anyone who works with the customer's shoots sees name/baby; contact details are separate
create policy customers_read on public.customers for select to authenticated using (
  app.has_perm(studio_id, 'customers.contact') or app.has_perm(studio_id, 'customers.edit') or app.has_perm(studio_id, 'bookings.view_all')
  or exists (select 1 from public.bookings b join public.booking_staff s on s.booking_id = b.id
             where b.customer_id = customers.id and s.member_id = app.my_member_id(customers.studio_id)));
create policy customers_insert on public.customers for insert to authenticated
  with check (app.has_perm(studio_id, 'customers.edit') or app.has_perm(studio_id, 'bookings.create'));
create policy customers_update on public.customers for update to authenticated
  using (app.has_perm(studio_id, 'customers.edit')) with check (app.has_perm(studio_id, 'customers.edit'));
create policy customers_delete on public.customers for delete to authenticated using (app.has_perm(studio_id, 'customers.edit'));

create policy contacts_read  on public.customer_contacts for select to authenticated using (app.has_perm(studio_id, 'customers.contact'));
create policy contacts_write on public.customer_contacts for all to authenticated
  using (app.has_perm(studio_id, 'customers.edit') or app.has_perm(studio_id, 'bookings.create'))
  with check (app.has_perm(studio_id, 'customers.edit') or app.has_perm(studio_id, 'bookings.create'));

-- packages: price list for people who sell or price; bookings keep a name snapshot for everyone else
create policy packages_read  on public.packages for select to authenticated using (
  app.has_perm(studio_id, 'packages.manage') or app.has_perm(studio_id, 'bookings.create') or app.has_perm(studio_id, 'amounts.view'));
create policy packages_write on public.packages for all to authenticated
  using (app.has_perm(studio_id, 'packages.manage')) with check (app.has_perm(studio_id, 'packages.manage'));
create policy packages_public on public.packages for select to anon using (active);  -- public booking page

-- bookings
create policy bookings_read on public.bookings for select to authenticated using (app.can_see_booking(id));
create policy bookings_insert on public.bookings for insert to authenticated with check (app.has_perm(studio_id, 'bookings.create'));
create policy bookings_update on public.bookings for update to authenticated
  using (app.has_perm(studio_id, 'bookings.edit') or (app.has_perm(studio_id, 'bookings.status') and app.can_see_booking(id)))
  with check (app.has_perm(studio_id, 'bookings.edit') or (app.has_perm(studio_id, 'bookings.status') and app.can_see_booking(id)));
create policy bookings_delete on public.bookings for delete to authenticated using (app.has_perm(studio_id, 'bookings.delete'));

create policy booking_staff_read  on public.booking_staff for select to authenticated using (app.can_see_booking(booking_id));
create policy booking_staff_write on public.booking_staff for all to authenticated
  using (app.has_perm(studio_id, 'bookings.edit') or app.has_perm(studio_id, 'bookings.create'))
  with check (app.has_perm(studio_id, 'bookings.edit') or app.has_perm(studio_id, 'bookings.create'));

create policy charges_read  on public.booking_charges for select to authenticated using (app.has_perm(studio_id, 'amounts.view') and app.can_see_booking(booking_id));
create policy charges_write on public.booking_charges for all to authenticated
  using (app.has_perm(studio_id, 'bookings.edit') or app.has_perm(studio_id, 'bookings.create'))
  with check (app.has_perm(studio_id, 'bookings.edit') or app.has_perm(studio_id, 'bookings.create'));

create policy payments_read   on public.payments for select to authenticated using (app.has_perm(studio_id, 'amounts.view') and app.can_see_booking(booking_id));
create policy payments_insert on public.payments for insert to authenticated with check (app.has_perm(studio_id, 'payments.receive') and app.can_see_booking(booking_id));
create policy payments_delete on public.payments for delete to authenticated using (app.has_perm(studio_id, 'payments.delete'));
-- no update policy: payments are corrected by delete + re-enter (keeps the audit trail honest)

-- calendar blocks: everyone sees busy times; only some may change them
create policy blocks_read  on public.blocks for select to authenticated using (app.is_member(studio_id));
create policy blocks_write on public.blocks for all to authenticated
  using (app.has_perm(studio_id, 'calendar.block')) with check (app.has_perm(studio_id, 'calendar.block'));

-- accounts
create policy ledgers_read  on public.ledgers for select to authenticated using (app.has_perm(studio_id, 'accounts.view'));
create policy ledgers_write on public.ledgers for all to authenticated
  using (app.has_perm(studio_id, 'accounts.edit')) with check (app.has_perm(studio_id, 'accounts.edit'));
create policy vouchers_read on public.vouchers for select to authenticated using (app.has_perm(studio_id, 'accounts.view'));
create policy vouchers_insert on public.vouchers for insert to authenticated
  with check (app.has_perm(studio_id, 'accounts.edit') or (type = 'Payment' and not auto and app.has_perm(studio_id, 'expenses.add')));
create policy vouchers_change on public.vouchers for update to authenticated
  using (app.has_perm(studio_id, 'accounts.edit') and not auto) with check (app.has_perm(studio_id, 'accounts.edit') and not auto);
create policy vouchers_delete on public.vouchers for delete to authenticated using (app.has_perm(studio_id, 'accounts.edit') and not auto);
create policy lines_read on public.voucher_lines for select to authenticated using (app.has_perm(studio_id, 'accounts.view'));
create policy lines_write on public.voucher_lines for insert to authenticated with check (
  exists (select 1 from public.vouchers v where v.id = voucher_id and v.studio_id = voucher_lines.studio_id
          and not v.auto and (app.has_perm(v.studio_id, 'accounts.edit') or (v.type = 'Payment' and app.has_perm(v.studio_id, 'expenses.add')))));
create policy lines_delete on public.voucher_lines for delete to authenticated using (
  exists (select 1 from public.vouchers v where v.id = voucher_id and not v.auto and app.has_perm(v.studio_id, 'accounts.edit')));

-- HR: everyone sees and requests their own leave; managers see and decide all
create policy leaves_read on public.leaves for select to authenticated
  using (app.has_perm(studio_id, 'hr.view_all') or member_id = app.my_member_id(studio_id));
create policy leaves_insert on public.leaves for insert to authenticated
  with check (app.has_perm(studio_id, 'hr.manage') or (member_id = app.my_member_id(studio_id) and status = 'pending'));
create policy leaves_update on public.leaves for update to authenticated
  using (app.has_perm(studio_id, 'hr.manage') or (member_id = app.my_member_id(studio_id) and status = 'pending'))
  with check (app.has_perm(studio_id, 'hr.manage') or (member_id = app.my_member_id(studio_id) and status = 'pending'));
create policy leaves_delete on public.leaves for delete to authenticated
  using (app.has_perm(studio_id, 'hr.manage') or (member_id = app.my_member_id(studio_id) and status = 'pending'));

create policy payroll_read on public.payroll for select to authenticated
  using (app.has_perm(studio_id, 'payroll.run') or member_id = app.my_member_id(studio_id));
create policy payroll_write on public.payroll for all to authenticated
  using (app.has_perm(studio_id, 'payroll.run')) with check (app.has_perm(studio_id, 'payroll.run'));

-- messaging outbox: automation may queue; people who contact customers see and send
create policy outbox_read   on public.outbox for select to authenticated using (app.has_perm(studio_id, 'customers.contact'));
create policy outbox_insert on public.outbox for insert to authenticated with check (app.is_member(studio_id));
create policy outbox_update on public.outbox for update to authenticated
  using (app.has_perm(studio_id, 'customers.contact')) with check (app.has_perm(studio_id, 'customers.contact'));

-- activity log: append-only; written through app.audit() and triggers; read with audit.view
create policy audit_read on public.audit_log for select to authenticated using (app.has_perm(studio_id, 'audit.view'));

-- public booking page: anyone may submit a request, nobody anonymous may read requests
create policy requests_submit on public.booking_requests for insert to anon, authenticated
  with check (date >= current_date);  -- the foreign key already guarantees the studio exists
create policy requests_read on public.booking_requests for select to authenticated using (app.has_perm(studio_id, 'bookings.create'));
create policy requests_delete on public.booking_requests for delete to authenticated using (app.has_perm(studio_id, 'bookings.create'));

-- ---------------------------------------------------------------- grants
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
revoke all on public.studio_secrets from anon, authenticated;
revoke update, delete on public.audit_log from authenticated;
revoke insert on public.audit_log from authenticated;
grant insert on public.booking_requests to anon;
grant select on public.packages to anon;
grant usage on all sequences in schema public to authenticated;
