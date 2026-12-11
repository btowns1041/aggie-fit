-- Staff vs admin rights on members, and the audit log (S-09, T-02).
set client_min_messages to warning;
begin;
select plan(27);
select tests.setup_fixtures();

insert into public.check_ins (member_id, checked_in_at, checked_out_at, method) values
  (tests.mid(1), now() - interval '2 days', now() - interval '2 days' + interval '1 hour', 'card'),
  (tests.mid(2), now() - interval '1 day', now() - interval '1 day' + interval '1 hour', 'card');

-- ── Staff ────────────────────────────────────────────────────────────────
select tests.authenticate_as(tests.uid(10));

select is((select count(*) from public.members), 5::bigint, 'staff: reads every member');
select is((select count(*) from public.check_ins), 2::bigint, 'staff: reads every check-in');
select is((select count(*) from public.member_qr_secrets), 1::bigint, 'staff: still reads only their own QR secret');
select is((select count(*) from public.audit_log), 0::bigint, 'staff: cannot read the audit log');

select results_eq(
  $$with u as (update public.members set first_name = 'Avery', card_barcode = 'NEWCARD1'
               where id = tests.mid(1) returning 1) select count(*) from u$$,
  $$values (1::bigint)$$, 'staff: can fix a name and card barcode');
select throws_ok($$update public.members set role = 'staff' where id = tests.mid(1)$$,
  '42501', 'admin_only', 'staff: cannot change role');
select throws_ok($$update public.members set role = 'admin' where id = tests.mid(10)$$,
  '42501', 'admin_only', 'staff: cannot promote themselves');
select throws_ok($$update public.members set status = 'suspended' where id = tests.mid(1)$$,
  '42501', 'admin_only', 'staff: cannot change status');
select throws_ok($$update public.members set auth_user_id = tests.uid(99) where id = tests.mid(1)$$,
  '42501', 'admin_only', 'staff: cannot relink an account');
select throws_ok($$update public.members set email = 'evil@aggies.ncat.edu' where id = tests.mid(1)$$,
  '42501', 'admin_only', 'staff: cannot change email');
select throws_ok($$update public.members set banner_id = '000000999' where id = tests.mid(1)$$,
  '42501', 'admin_only', 'staff: cannot change Banner ID');
select throws_ok(
  $$insert into public.members (banner_id, first_name, last_name, email)
    values ('000000777', 'New', 'Person', 'new.person@aggies.ncat.edu')$$,
  '42501', null, 'staff: cannot insert members');
select results_eq(
  $$with d as (delete from public.members where id = tests.mid(2) returning 1) select count(*) from d$$,
  $$values (0::bigint)$$, 'staff: cannot delete members');
select results_eq(
  $$with u as (update public.facility_settings set capacity = 150 returning 1) select count(*) from u$$,
  $$values (1::bigint)$$, 'staff: can change facility settings');

-- ── Admin ────────────────────────────────────────────────────────────────
reset role;
select tests.authenticate_as(tests.uid(20));

select lives_ok(
  $$insert into public.members (id, banner_id, first_name, last_name, email)
    values (tests.mid(50), '000000050', 'New', 'Person', 'new.person@aggies.ncat.edu')$$,
  'admin: can insert members');
select lives_ok($$update public.members set role = 'staff' where id = tests.mid(2)$$, 'admin: can change role');
select lives_ok($$update public.members set status = 'suspended' where id = tests.mid(1)$$, 'admin: can change status');
select results_eq(
  $$with d as (delete from public.members where id = tests.mid(50) returning 1) select count(*) from d$$,
  $$values (1::bigint)$$, 'admin: can delete members');

-- Audit log contents.
select ok((select count(*) from public.audit_log) >= 6, 'admin: reads the audit log');
select results_eq(
  $$select actor_member_id, actor_role, action, old_values ->> 'role', new_values ->> 'role'
      from public.audit_log
     where table_name = 'members' and row_id = tests.mid(2)::text and action = 'UPDATE'$$,
  $$values (tests.mid(20), 'authenticated', 'UPDATE', 'student', 'staff')$$,
  'audit: role change recorded with actor and old/new values');
select results_eq(
  $$select actor_member_id, old_values ->> 'first_name', new_values ->> 'first_name'
      from public.audit_log
     where table_name = 'members' and row_id = tests.mid(1)::text and actor_member_id = tests.mid(10)$$,
  $$values (tests.mid(10), 'Test', 'Avery')$$,
  'audit: staff edit recorded with the staff member as actor');
select results_eq(
  $$select actor_member_id, (old_values ->> 'capacity')::int, (new_values ->> 'capacity')::int
      from public.audit_log where table_name = 'facility_settings'$$,
  $$values (tests.mid(10), 120, 150)$$,
  'audit: facility_settings change recorded');
select is(
  (select count(*) from public.audit_log where table_name = 'members' and row_id = tests.mid(50)::text),
  2::bigint, 'audit: insert and delete both recorded');
select ok(
  (select bool_and(occurred_at is not null) from public.audit_log), 'audit: every entry has a timestamp');

select throws_ok(
  $$insert into public.audit_log (actor_role, action, table_name) values ('x', 'INSERT', 'members')$$,
  '42501', null, 'admin: cannot write the audit log directly');
select throws_ok($$update public.audit_log set action = 'DELETE'$$, '42501', null, 'admin: cannot edit the audit log');
select throws_ok($$delete from public.audit_log$$, '42501', null, 'admin: cannot erase the audit log');

reset role;
select * from finish();
rollback;
