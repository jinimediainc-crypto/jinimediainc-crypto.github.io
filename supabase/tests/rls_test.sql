-- RLS / RBAC tests for supabase/migrations/*_studio_desk_rbac_rls.sql
-- Run on a scratch database:  ./supabase/tests/run.sh
\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = warning;

create schema t;
create function t.ok(cond boolean, msg text) returns text language plpgsql as $$
begin
  if cond is not true then raise exception 'FAIL: %', msg; end if;
  return 'ok  ' || msg;
end $$;
-- expect the statement to fail (policy violation, permission denied or trigger exception)
create function t.fails(stmt text, msg text) returns text language plpgsql as $$
begin
  begin execute stmt; exception when others then return 'ok  ' || msg || '  [' || left(sqlerrm, 70) || ']'; end;
  raise exception 'FAIL (statement succeeded): %', msg;
end $$;
-- number of rows a statement affects (RLS makes invisible rows silently unaffected)
create function t.affected(stmt text) returns int language plpgsql as $$
declare n int; begin execute stmt; get diagnostics n = row_count; return n; end $$;
grant usage on schema t to anon, authenticated;
grant execute on all functions in schema t to anon, authenticated;

create function t.login(u uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, false);
$$;
grant execute on function t.login(uuid) to anon, authenticated;

-- ---------------------------------------------------------------- fixtures (as superuser)
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'owner@studio.test'),
  ('00000000-0000-0000-0000-0000000000a2', 'reception@studio.test'),
  ('00000000-0000-0000-0000-0000000000a3', 'photographer@studio.test'),
  ('00000000-0000-0000-0000-0000000000a4', 'editor@studio.test'),
  ('00000000-0000-0000-0000-0000000000a5', 'accountant@studio.test'),
  ('00000000-0000-0000-0000-0000000000a6', 'manager@studio.test'),
  ('00000000-0000-0000-0000-0000000000b1', 'other-owner@other.test');

select t.login('00000000-0000-0000-0000-0000000000a1');
select public.create_studio('Little Moments', 'Rahul') as s1 \gset
insert into public.members (id, studio_id, user_id, name, job_title, role_id) values
  ('10000000-0000-0000-0000-000000000002', :'s1', '00000000-0000-0000-0000-0000000000a2', 'Pooja', 'Reception', 'reception'),
  ('10000000-0000-0000-0000-000000000003', :'s1', '00000000-0000-0000-0000-0000000000a3', 'Arjun', 'Photographer', 'photographer'),
  ('10000000-0000-0000-0000-000000000004', :'s1', '00000000-0000-0000-0000-0000000000a4', 'Imran', 'Editor', 'editor'),
  ('10000000-0000-0000-0000-000000000005', :'s1', '00000000-0000-0000-0000-0000000000a5', 'CA Shah', 'Accountant', 'accountant'),
  ('10000000-0000-0000-0000-000000000006', :'s1', '00000000-0000-0000-0000-0000000000a6', 'Meena', 'Manager', 'manager');
select id as owner_member from public.members where user_id = '00000000-0000-0000-0000-0000000000a1' \gset
insert into public.member_pay (member_id, studio_id, salary) values
  ('10000000-0000-0000-0000-000000000002', :'s1', 12000), ('10000000-0000-0000-0000-000000000003', :'s1', 22000);
insert into public.payroll (studio_id, member_id, month, base, net, mode, paid_on) values
  (:'s1', '10000000-0000-0000-0000-000000000002', '2026-11', 12000, 12000, 'bank', '2026-11-30'),
  (:'s1', '10000000-0000-0000-0000-000000000003', '2026-11', 22000, 21000, 'bank', '2026-11-30');

insert into public.customers (id, studio_id, name, baby_name) values
  ('20000000-0000-0000-0000-000000000001', :'s1', 'Priya Mehta', 'Aarav'),
  ('20000000-0000-0000-0000-000000000002', :'s1', 'Karan Desai', 'Vihaan');
insert into public.customer_contacts (customer_id, studio_id, phone) values
  ('20000000-0000-0000-0000-000000000001', :'s1', '9811111101'), ('20000000-0000-0000-0000-000000000002', :'s1', '9811111103');
insert into public.packages (id, studio_id, name, type, price, active) values
  ('30000000-0000-0000-0000-000000000001', :'s1', 'Newborn Session', 'session', 4999, true),
  ('30000000-0000-0000-0000-000000000002', :'s1', 'Old Diwali offer', 'festival', 2999, false);
insert into public.bookings (id, studio_id, no, customer_id, package_id, pkg_name, date, start_time, end_time) values
  ('40000000-0000-0000-0000-000000000001', :'s1', 'BK-0001', '20000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'Newborn Session', current_date + 2, '10:00', '11:00'),
  ('40000000-0000-0000-0000-000000000002', :'s1', 'BK-0002', '20000000-0000-0000-0000-000000000002', '30000000-0000-0000-0000-000000000001', 'Newborn Session', current_date + 3, '12:00', '13:00');
insert into public.booking_staff (booking_id, member_id, studio_id) values
  ('40000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000003', :'s1');
insert into public.booking_charges (booking_id, studio_id, base_price) values
  ('40000000-0000-0000-0000-000000000001', :'s1', 4999), ('40000000-0000-0000-0000-000000000002', :'s1', 4999);
insert into public.payments (studio_id, booking_id, amount, mode) values (:'s1', '40000000-0000-0000-0000-000000000001', 1500, 'upi');
insert into public.leaves (studio_id, member_id, from_date, to_date, type, status) values
  (:'s1', '10000000-0000-0000-0000-000000000002', current_date + 5, current_date + 5, 'sick', 'approved');
insert into public.studio_secrets (studio_id, whatsapp_token) values (:'s1', 'EAAG-secret');

select t.login('00000000-0000-0000-0000-0000000000b1');
select public.create_studio('Other Studio', 'Vikram') as s2 \gset
insert into public.customers (id, studio_id, name) values ('20000000-0000-0000-0000-0000000000f1', :'s2', 'Other customer');
insert into public.bookings (id, studio_id, no, customer_id, pkg_name, date, start_time, end_time) values
  ('40000000-0000-0000-0000-0000000000f1', :'s2', 'BK-0001', '20000000-0000-0000-0000-0000000000f1', 'X', current_date + 1, '10:00', '11:00');

\pset tuples_only on
\pset format unaligned

-- ---------------------------------------------------------------- photographer (Arjun)
set role authenticated;
select t.login('00000000-0000-0000-0000-0000000000a3');
select t.ok((select count(*) from bookings) = 1, 'photographer sees only the shoot assigned to them');
select t.ok((select count(*) from customers) = 1, 'photographer sees only that shoot''s customer');
select t.ok((select count(*) from customer_contacts) = 0, 'photographer cannot read phone numbers');
select t.ok((select count(*) from booking_charges) = 0 and (select count(*) from payments) = 0, 'photographer cannot read prices or payments');
select t.ok((select count(*) from vouchers) = 0 and (select count(*) from ledgers) = 0, 'photographer cannot read accounts');
select t.ok((select count(*) from packages) = 0, 'photographer cannot read the price list');
select t.ok((select count(*) from member_pay) = 1 and (select salary from member_pay) = 22000, 'photographer sees only own salary');
select t.ok((select count(*) from payroll) = 1, 'photographer sees only own payslip');
select t.ok((select count(*) from leaves) = 0, 'photographer does not see others'' leave');
select t.ok((select count(*) from members) = 6, 'photographer sees team names (for assignment)');
select t.ok((select count(*) from blocks) = 0 and (select count(*) from studios) = 1, 'photographer sees own studio only');
select t.ok(t.affected($$update bookings set status = 'shot' where no = 'BK-0001'$$) = 1, 'photographer can mark own shoot done');
select t.fails($$update bookings set notes = 'changed' where no = 'BK-0001'$$, 'photographer cannot edit booking details');
select t.fails($$update bookings set status = 'cancelled' where no = 'BK-0001'$$, 'photographer cannot cancel');
select t.ok(t.affected($$update bookings set status = 'shot' where no = 'BK-0002'$$) = 0, 'photographer cannot touch unassigned shoot');
select t.fails($$insert into bookings (studio_id, no, customer_id, pkg_name, date, start_time, end_time)
  values ('$$ || :'s1' || $$', 'BK-9', '20000000-0000-0000-0000-000000000001', 'x', current_date, '09:00', '10:00')$$, 'photographer cannot create bookings');
select t.ok(t.affected($$insert into leaves (studio_id, member_id, from_date, to_date, type)
  values ('$$ || :'s1' || $$', '10000000-0000-0000-0000-000000000003', current_date + 9, current_date + 9, 'paid')$$) = 1, 'photographer can request own leave (pending)');
select t.fails($$insert into leaves (studio_id, member_id, from_date, to_date, type, status)
  values ('$$ || :'s1' || $$', '10000000-0000-0000-0000-000000000003', current_date + 9, current_date + 9, 'paid', 'approved')$$, 'photographer cannot self-approve leave');
select t.fails($$update leaves set status = 'approved' where member_id = '10000000-0000-0000-0000-000000000003'$$, 'photographer cannot approve own pending leave');
select t.fails($$insert into leaves (studio_id, member_id, from_date, to_date, type)
  values ('$$ || :'s1' || $$', '10000000-0000-0000-0000-000000000002', current_date, current_date, 'paid')$$, 'photographer cannot file leave for someone else');
select t.fails($$select * from studio_secrets$$, 'API tokens are not readable by app users');
select t.fails($$delete from audit_log$$, 'activity log cannot be deleted');

-- ---------------------------------------------------------------- reception (Pooja)
select t.login('00000000-0000-0000-0000-0000000000a2');
select t.ok((select count(*) from bookings) = 2, 'reception sees all bookings of the studio');
select t.ok((select count(*) from customer_contacts) = 2, 'reception sees phone numbers');
select t.ok((select count(*) from booking_charges) = 2 and (select count(*) from payments) = 1, 'reception sees prices and payments');
select t.ok((select count(*) from vouchers) = 0, 'reception cannot read accounts');
select t.ok((select count(*) from member_pay) = 1, 'reception sees only own salary');
select t.ok(t.affected($$insert into payments (studio_id, booking_id, amount, mode)
  values ('$$ || :'s1' || $$', '40000000-0000-0000-0000-000000000002', 1000, 'cash')$$) = 1, 'reception receives a payment');
select t.ok(t.affected($$delete from payments$$) = 0, 'reception cannot delete payments');
select t.fails($$insert into vouchers (studio_id, type, no, date) values ('$$ || :'s1' || $$', 'Journal', 1, current_date)$$, 'reception cannot post journal vouchers');
select t.ok(t.affected($$insert into vouchers (studio_id, type, no, date, narration) values ('$$ || :'s1' || $$', 'Payment', 90, current_date, 'Props')$$) = 1, 'reception can record an expense voucher');
select t.ok(t.affected($$update roles set permissions = '{bookings.view_all}' where id = 'editor'$$) = 0, 'reception cannot change roles');
select t.ok(t.affected($$update members set role_id = 'manager' where name = 'Arjun'$$) = 0, 'reception cannot change anyone''s access');
select t.ok((select count(*) from audit_log) = 0, 'reception cannot read the activity log');

-- ---------------------------------------------------------------- editor (Imran)
select t.login('00000000-0000-0000-0000-0000000000a4');
select t.ok((select count(*) from bookings) = 2, 'editor sees all shoots');
select t.ok((select count(*) from customer_contacts) = 0 and (select count(*) from booking_charges) = 0, 'editor sees no phones or prices');
select t.ok(t.affected($$update bookings set status = 'editing' where no = 'BK-0001'$$) = 1, 'editor moves a shoot to editing');

-- ---------------------------------------------------------------- accountant
select t.login('00000000-0000-0000-0000-0000000000a5');
select t.ok((select count(*) from vouchers where type = 'Receipt' and auto) = 2, 'payments posted Receipt vouchers automatically (incl. reception''s)');
select t.ok((select bool_and(d = c) from (select v.id, sum(l.dr) d, sum(l.cr) c from vouchers v join voucher_lines l on l.voucher_id = v.id where v.auto group by v.id) x), 'auto vouchers balance (Dr = Cr)');
select t.ok((select count(*) from customer_contacts) = 0, 'accountant sees no phone numbers');
select t.ok(t.affected($$delete from vouchers where auto$$) = 0 and (select count(*) from vouchers where auto) = 2, 'auto vouchers are protected (change the payment instead)');
select t.fails($$insert into bookings (studio_id, no, customer_id, pkg_name, date, start_time, end_time)
  values ('$$ || :'s1' || $$', 'BK-8', '20000000-0000-0000-0000-000000000001', 'x', current_date, '09:00', '10:00')$$, 'accountant cannot create bookings');

-- ---------------------------------------------------------------- manager (Meena)
select t.login('00000000-0000-0000-0000-0000000000a6');
select t.ok((select count(*) from leaves) = 2, 'manager sees everyone''s leave');
select t.ok(t.affected($$update leaves set status = 'approved' where member_id = '10000000-0000-0000-0000-000000000003'$$) = 1, 'manager approves leave');
select t.ok((select count(*) from member_pay) = 0, 'manager (no payroll permission) cannot see salaries');
select t.fails($$update members set role_id = 'owner' where name = 'Arjun'$$, 'manager cannot hand out Owner');
select t.fails($$update members set role_id = 'reception' where name = 'Arjun'$$, 'manager cannot change roles (no Team & roles permission)');
select t.ok(t.affected($$update members set phone = '9800000014' where name = 'Arjun'$$) = 1, 'manager (HR) can edit staff details');
select t.ok((select count(*) from audit_log where action = 'payment.add') = 2, 'manager reads the activity log');

-- ---------------------------------------------------------------- owner
select t.login('00000000-0000-0000-0000-0000000000a1');
select t.fails($$update members set role_id = 'manager' where id = '$$ || :'owner_member' || $$'$$, 'the last Owner cannot be demoted');
select t.fails($$update roles set permissions = '{bookings.view_all}' where id = 'owner'$$, 'the Owner role is immutable');
select t.fails($$insert into roles (studio_id, id, name, permissions) values ('$$ || :'s1' || $$', 'god', 'God', '{*}')$$, 'no other role can get full access');
select t.ok(t.affected($$insert into roles (studio_id, id, name, permissions) values ('$$ || :'s1' || $$', 'senior', 'Senior photographer', '{bookings.status,payments.receive,amounts.view}')$$) = 1, 'owner creates a custom role');
select t.ok(t.affected($$update members set role_id = 'senior' where name = 'Arjun'$$) = 1, 'owner assigns the custom role');
select t.fails($$delete from roles where id = 'reception'$$, 'built-in roles cannot be deleted');
select t.fails($$select whatsapp_token from studio_secrets$$, 'even the owner''s device cannot read API tokens');
select t.fails($$update audit_log set detail = 'x'$$, 'activity log cannot be edited');

-- custom role takes effect immediately
select t.login('00000000-0000-0000-0000-0000000000a3');
select t.ok((select count(*) from booking_charges) = 1, 'senior photographer now sees prices of own shoot only');
select t.ok(t.affected($$insert into payments (studio_id, booking_id, amount, mode) values ('$$ || :'s1' || $$', '40000000-0000-0000-0000-000000000001', 500, 'cash')$$) = 1, 'senior photographer can take payment on own shoot');
select t.fails($$insert into payments (studio_id, booking_id, amount, mode) values ('$$ || :'s1' || $$', '40000000-0000-0000-0000-000000000002', 500, 'cash')$$, '…but not on someone else''s shoot');

-- ---------------------------------------------------------------- other studio (tenant isolation)
select t.login('00000000-0000-0000-0000-0000000000b1');
select t.ok((select count(*) from bookings) = 1 and (select count(*) from customers) = 1, 'other studio sees only its own data');
select t.ok((select count(*) from members) = 1 and (select count(*) from payments) = 0, 'other studio sees none of Little Moments'' people or money');
select t.fails($$insert into bookings (studio_id, no, customer_id, pkg_name, date, start_time, end_time)
  values ('$$ || :'s1' || $$', 'HACK', '20000000-0000-0000-0000-000000000001', 'x', current_date, '09:00', '10:00')$$, 'cannot write into another studio');
select t.fails($$insert into booking_staff (booking_id, member_id, studio_id)
  values ('40000000-0000-0000-0000-0000000000f1', '10000000-0000-0000-0000-000000000003', '$$ || :'s2' || $$')$$, 'cannot assign another studio''s staff');
select t.fails($$insert into payments (studio_id, booking_id, amount, mode) values ('$$ || :'s2' || $$', '40000000-0000-0000-0000-000000000001', 1, 'cash')$$, 'cannot pay against another studio''s booking');

-- ---------------------------------------------------------------- anonymous (public booking page)
reset role;
set role anon;
select set_config('request.jwt.claims', '', false);
select t.ok((select count(*) from packages) = 1, 'public page sees only active packages');
select t.ok(t.affected($$insert into booking_requests (studio_id, name, phone, date, start_time) values ('$$ || :'s1' || $$', 'New Parent', '9876512345', current_date + 4, '11:00')$$) = 1, 'visitor can submit a booking request');
select t.fails($$select * from booking_requests$$, 'visitor cannot read booking requests');
select t.fails($$select * from bookings$$, 'visitor cannot read bookings');
select t.fails($$insert into booking_requests (studio_id, name, phone, date, start_time) values ('$$ || :'s1' || $$', 'x', 'not-a-phone', current_date + 4, '11:00')$$, 'request validation rejects junk');

reset role;
select 'ALL RLS TESTS PASSED';
