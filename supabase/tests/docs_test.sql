-- Documents, receipts and prepaid packages (migrations/*_documents_packages.sql).
-- Runs after rls_test.sql on the same scratch database (reuses its schema t and fixtures).
\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = warning;
\pset tuples_only on
\pset format unaligned

reset role;
select set_config('request.jwt.claims', '', false);
select id as s1 from studios where name = 'Little Moments' \gset
select id as s2 from studios where name = 'Other Studio' \gset
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000c3', 'shooter@studio.test');
insert into public.members (id, studio_id, user_id, name, role_id) values
  ('10000000-0000-0000-0000-000000000013', :'s1', '00000000-0000-0000-0000-0000000000c3', 'Neha', 'photographer');
insert into public.packages (id, studio_id, name, type, price, active) values
  ('30000000-0000-0000-0000-000000000003', :'s1', 'First Year Plan', 'monthly', 24000, true);
insert into public.documents (id, studio_id, type, customer_id, walkin_name, status, mode) values
  ('50000000-0000-0000-0000-0000000000f1', :'s2', 'cashmemo', null, 'Other walk-in', 'issued', 'cash');
insert into public.document_lines (document_id, studio_id, description, qty, rate) values ('50000000-0000-0000-0000-0000000000f1', :'s2', 'Print', 1, 100);

set role authenticated;

-- ---------------------------------------------------------------- reception: estimate, cash memo, invoice
select t.login('00000000-0000-0000-0000-0000000000a2');
begin;
insert into documents (id, studio_id, type, customer_id, status, discount) values
  ('50000000-0000-0000-0000-000000000001', :'s1', 'estimate', '20000000-0000-0000-0000-000000000001', 'draft', 500);
insert into document_lines (document_id, studio_id, description, qty, rate, kind) values
  ('50000000-0000-0000-0000-000000000001', :'s1', 'Cake smash session', 1, 5999, 'photo'),
  ('50000000-0000-0000-0000-000000000001', :'s1', 'Album', 1, 3500, 'product');
commit;
select t.ok((select no from documents where id = '50000000-0000-0000-0000-000000000001') = 'EST/' || app.fy_of(current_date) || '/0001', 'estimate numbered EST/FY/0001 by the database');
select t.ok((select voucher_id is null from documents where id = '50000000-0000-0000-0000-000000000001'), 'estimate posts no accounting entry');

begin;
insert into documents (id, studio_id, type, walkin_name, mode, ref) values ('50000000-0000-0000-0000-000000000002', :'s1', 'cashmemo', 'Walk-in', 'upi', 'UPI123');
insert into document_lines (document_id, studio_id, description, qty, rate, kind) values
  ('50000000-0000-0000-0000-000000000002', :'s1', 'Extra edited photo', 3, 800, 'photo'),
  ('50000000-0000-0000-0000-000000000002', :'s1', 'Frame', 1, 650, 'product');
commit;
select t.ok((select no from documents where id = '50000000-0000-0000-0000-000000000002') like 'CM/%/0001', 'cash memo has its own series CM/FY/0001');

begin;
insert into documents (id, studio_id, type, customer_id, gst_rate, from_doc_id) values
  ('50000000-0000-0000-0000-000000000003', :'s1', 'invoice', '20000000-0000-0000-0000-000000000001', 18, '50000000-0000-0000-0000-000000000001');
insert into document_lines (document_id, studio_id, description, qty, rate, kind) values
  ('50000000-0000-0000-0000-000000000003', :'s1', 'Album', 1, 4000, 'product');
commit;
select t.ok(t.affected($$insert into payments (studio_id, document_id, amount, mode) values ('$$ || :'s1' || $$', '50000000-0000-0000-0000-000000000003', 1500, 'cash')$$) = 1, 'reception records a payment against the invoice');
select t.ok((select receipt_no from payments where document_id = '50000000-0000-0000-0000-000000000003') ~ ('^RCT/' || app.fy_of(current_date) || '/\d{4}$'), 'payment gets a numbered receipt RCT/FY/####');
select t.ok((select count(distinct receipt_no) = count(*) from payments where studio_id = :'s1'), 'receipt numbers are unique');
select t.fails($$insert into payments (studio_id, document_id, amount, mode) values ('$$ || :'s1' || $$', '50000000-0000-0000-0000-000000000002', 10, 'cash')$$, 'no payments against a cash memo (already paid)');
select t.fails($$insert into payments (studio_id, booking_id, document_id, amount, mode) values ('$$ || :'s1' || $$', '40000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000003', 10, 'cash')$$, 'a payment belongs to one booking or one invoice');
select t.fails($$update documents set no = 'INV/26-27/0099' where id = '50000000-0000-0000-0000-000000000003'$$, 'document numbers cannot be changed');
select t.ok(t.affected($$delete from documents where id = '50000000-0000-0000-0000-000000000002'$$) = 0, 'cash memos are cancelled, never deleted');
select t.fails($$update documents set status = 'cancelled' where id = '50000000-0000-0000-0000-000000000002'$$, 'reception cannot cancel documents (needs payments.delete)');
select t.fails($$select app.next_doc_no('$$ || :'s1' || $$', 'invoice', current_date)$$, 'app users cannot burn document numbers directly');
select t.ok((select count(*) from documents) = 3, 'reception sees only own studio documents');
select t.fails($$insert into document_lines (document_id, studio_id, description, qty, rate) values ('50000000-0000-0000-0000-0000000000f1', '$$ || :'s1' || $$', 'x', 1, 1)$$, 'cannot add lines to another studio''s document');

-- ---------------------------------------------------------------- accountant: the books match the documents
select t.login('00000000-0000-0000-0000-0000000000a5');
select t.ok((select l.dr from documents d join voucher_lines l on l.voucher_id = d.voucher_id join ledgers g on g.id = l.ledger_id
  where d.id = '50000000-0000-0000-0000-000000000002' and g.key = 'upi') = 3050, 'cash memo posted Sales: Dr UPI ₹3,050');
select t.ok((select string_agg(g.key || ':' || l.cr, ',' order by g.key) from documents d join voucher_lines l on l.voucher_id = d.voucher_id join ledgers g on g.id = l.ledger_id
  where d.id = '50000000-0000-0000-0000-000000000002' and l.cr > 0) = 'addons:650.00,sales:2400.00', 'cash memo credits photo and product sales separately');
select t.ok((select l.dr from documents d join voucher_lines l on l.voucher_id = d.voucher_id join ledgers g on g.id = l.ledger_id
  where d.id = '50000000-0000-0000-0000-000000000003' and g.key like 'cust:%') = 4720, 'invoice posted Dr customer ₹4,720 incl. 18% GST');
select t.ok((select l.cr from documents d join voucher_lines l on l.voucher_id = d.voucher_id join ledgers g on g.id = l.ledger_id
  where d.id = '50000000-0000-0000-0000-000000000003' and g.key = 'gst') = 720, 'Output GST ₹720 credited');
select t.ok((select bool_and(d = c) from (select v.id, sum(l.dr) d, sum(l.cr) c from vouchers v join voucher_lines l on l.voucher_id = v.id group by v.id) x), 'every voucher balances (Dr = Cr)');
select t.fails($$insert into documents (studio_id, type, customer_id) values ('$$ || :'s1' || $$', 'invoice', '20000000-0000-0000-0000-000000000001')$$, 'accountant cannot raise invoices (no payments.receive)');

-- ---------------------------------------------------------------- editing a document reposts its voucher
select t.login('00000000-0000-0000-0000-0000000000a2');
update document_lines set qty = 4 where document_id = '50000000-0000-0000-0000-000000000002' and description = 'Extra edited photo';
select t.login('00000000-0000-0000-0000-0000000000a5');
select t.ok((select sum(l.dr) from documents d join voucher_lines l on l.voucher_id = d.voucher_id where d.id = '50000000-0000-0000-0000-000000000002') = 3850, 'editing a line reposts the Sales entry (₹3,850)');
select t.ok((select count(*) from vouchers where ref ->> 'docId' = '50000000-0000-0000-0000-000000000002') = 1, 'still exactly one Sales voucher for the cash memo');

-- ---------------------------------------------------------------- manager: cancel rules
select t.login('00000000-0000-0000-0000-0000000000a6');
select t.fails($$update documents set status = 'cancelled' where id = '50000000-0000-0000-0000-000000000003'$$, 'an invoice with payments cannot be cancelled');
update documents set status = 'cancelled' where id = '50000000-0000-0000-0000-000000000002';
select t.ok((select voucher_id is null from documents where id = '50000000-0000-0000-0000-000000000002')
  and not exists (select 1 from vouchers where ref ->> 'docId' = '50000000-0000-0000-0000-000000000002'), 'cancelling a cash memo reverses its Sales entry');
select t.fails($$update documents set status = 'issued' where id = '50000000-0000-0000-0000-000000000002'$$, 'a cancelled document stays cancelled');

-- ---------------------------------------------------------------- prepaid package: sell, redeem, limits
select t.login('00000000-0000-0000-0000-0000000000a2');
begin;
insert into documents (id, studio_id, type, customer_id) values ('50000000-0000-0000-0000-000000000004', :'s1', 'invoice', '20000000-0000-0000-0000-000000000002');
insert into document_lines (document_id, studio_id, description, qty, rate, kind, package_id) values
  ('50000000-0000-0000-0000-000000000004', :'s1', 'First Year Plan – 2 sessions', 1, 24000, 'package', '30000000-0000-0000-0000-000000000003');
insert into customer_packages (id, studio_id, customer_id, package_id, name, type, sessions, price, start, expiry, document_id) values
  ('60000000-0000-0000-0000-000000000001', :'s1', '20000000-0000-0000-0000-000000000002', '30000000-0000-0000-0000-000000000003', 'First Year Plan', 'monthly', 2, 24000, current_date, current_date + 365, '50000000-0000-0000-0000-000000000004');
commit;
select t.fails($$insert into customer_packages (studio_id, customer_id, name, type, sessions, price, start, expiry, document_id) values
  ('$$ || :'s1' || $$', '20000000-0000-0000-0000-000000000001', 'x', 'monthly', 1, 1, current_date, current_date + 1, '50000000-0000-0000-0000-000000000004')$$, 'a package must use that customer''s own invoice');
insert into bookings (studio_id, no, customer_id, pkg_name, date, start_time, end_time, plan_id) values
  (:'s1', 'BK-0101', '20000000-0000-0000-0000-000000000002', 'First Year Plan', current_date + 10, '10:00', '11:00', '60000000-0000-0000-0000-000000000001'),
  (:'s1', 'BK-0102', '20000000-0000-0000-0000-000000000002', 'First Year Plan', current_date + 40, '10:00', '11:00', '60000000-0000-0000-0000-000000000001');
select t.fails($$insert into bookings (studio_id, no, customer_id, pkg_name, date, start_time, end_time, plan_id) values
  ('$$ || :'s1' || $$', 'BK-0103', '20000000-0000-0000-0000-000000000002', 'x', current_date + 70, '10:00', '11:00', '60000000-0000-0000-0000-000000000001')$$, 'cannot redeem more sessions than were bought');
select t.fails($$insert into bookings (studio_id, no, customer_id, pkg_name, date, start_time, end_time, plan_id) values
  ('$$ || :'s1' || $$', 'BK-0104', '20000000-0000-0000-0000-000000000001', 'x', current_date + 5, '10:00', '11:00', '60000000-0000-0000-0000-000000000001')$$, 'cannot redeem another customer''s package');
select t.fails($$insert into bookings (studio_id, no, customer_id, pkg_name, date, start_time, end_time, plan_id) values
  ('$$ || :'s1' || $$', 'BK-0105', '20000000-0000-0000-0000-000000000002', 'x', current_date + 400, '10:00', '11:00', '60000000-0000-0000-0000-000000000001')$$, 'cannot redeem after the package expires');

select t.login('00000000-0000-0000-0000-0000000000a6');
update bookings set status = 'cancelled' where no = 'BK-0102';
select t.login('00000000-0000-0000-0000-0000000000a2');
select t.ok(t.affected($$insert into bookings (studio_id, no, customer_id, pkg_name, date, start_time, end_time, plan_id) values
  ('$$ || :'s1' || $$', 'BK-0106', '20000000-0000-0000-0000-000000000002', 'First Year Plan', current_date + 70, '10:00', '11:00', '60000000-0000-0000-0000-000000000001')$$) = 1, 'a cancelled session gives the credit back');
select t.login('00000000-0000-0000-0000-0000000000a6');
select t.fails($$update bookings set status = 'confirmed' where no = 'BK-0102'$$, 'restoring a cancelled session needs a free credit');
select t.fails($$delete from customers where id = '20000000-0000-0000-0000-000000000002'$$, 'customer with a package cannot be deleted');

-- ---------------------------------------------------------------- booking invoice number
select t.login('00000000-0000-0000-0000-0000000000a2');
select public.issue_booking_invoice('40000000-0000-0000-0000-000000000002') as inv1 \gset
select t.ok(:'inv1' ~ '^INV/', 'booking invoice number issued: ' || :'inv1');
select t.ok(public.issue_booking_invoice('40000000-0000-0000-0000-000000000002') = :'inv1', 'the same number on every reopen');
select t.fails($$update bookings set invoice_no = 'INV/00-00/0001' where no = 'BK-0002'$$, 'invoice numbers cannot be edited');

-- ---------------------------------------------------------------- photographer: package visible only through an assigned shoot, no money
select t.login('00000000-0000-0000-0000-0000000000a6');
insert into booking_staff (booking_id, member_id, studio_id) select id, '10000000-0000-0000-0000-000000000013', studio_id from bookings where no = 'BK-0101';
select t.login('00000000-0000-0000-0000-0000000000c3');
select t.ok((select count(*) from customer_packages) = 1, 'photographer sees the package of an assigned prepaid shoot');
select t.ok((select count(*) from documents) = 0 and (select count(*) from document_lines) = 0, 'photographer sees no invoices or prices');
select t.ok((select count(*) from payments) = 0, 'photographer sees no receipts');
select t.fails($$update bookings set plan_id = null where no = 'BK-0101'$$, 'photographer cannot change how a shoot is paid');

-- ---------------------------------------------------------------- accountant: package invoice in the books
select t.login('00000000-0000-0000-0000-0000000000a5');
select t.ok(exists (select 1 from vouchers v join voucher_lines l on l.voucher_id = v.id join ledgers g on g.id = l.ledger_id
  where v.ref ->> 'docId' = '50000000-0000-0000-0000-000000000004' and g.key = 'pkgsales' and l.cr = 24000), 'package sale credited to Prepaid Package Sales ₹24,000');

-- ---------------------------------------------------------------- tenant isolation
select t.login('00000000-0000-0000-0000-0000000000b1');
select t.ok((select count(*) from documents) = 1 and (select count(*) from customer_packages) = 0, 'other studio sees only its own documents');
select t.fails($$insert into documents (studio_id, type, customer_id) values ('$$ || :'s2' || $$', 'invoice', '20000000-0000-0000-0000-000000000001')$$, 'cannot bill another studio''s customer');
select t.fails($$insert into payments (studio_id, document_id, amount, mode) values ('$$ || :'s2' || $$', '50000000-0000-0000-0000-000000000003', 1, 'cash')$$, 'cannot pay against another studio''s invoice');

reset role;
select 'ALL DOCUMENT & PACKAGE TESTS PASSED';
