-- Row-level security for students, suspended members, accounts with no
-- member row, and anonymous callers (S-07, T-02).
set client_min_messages to warning;
begin;
select plan(52);
select tests.setup_fixtures();

insert into public.check_ins (member_id, checked_in_at, checked_out_at, method) values
  (tests.mid(1), now() - interval '2 days', now() - interval '2 days' + interval '1 hour', 'card'),
  (tests.mid(2), now() - interval '1 day', now() - interval '1 day' + interval '1 hour', 'card'),
  (tests.mid(2), now() - interval '1 hour', null, 'card');
insert into public.class_sessions (id, class_id, instructor, room, starts_at, ends_at, capacity) values
  (tests.sid(1), tests.cid(1), 'Coach', 'Studio A', now() + interval '1 day', now() + interval '1 day 1 hour', 10);
insert into public.bookings (session_id, member_id) values
  (tests.sid(1), tests.mid(1)), (tests.sid(1), tests.mid(2));
insert into public.workouts (member_id) values (tests.mid(1)), (tests.mid(2));

-- ── Active student ───────────────────────────────────────────────────────
select tests.authenticate_as(tests.uid(1));

select is((select count(*) from public.members), 1::bigint, 'student: reads only own member row');
select is((select id from public.members), tests.mid(1), 'student: the row is their own');
select is((select count(*) from public.check_ins), 1::bigint, 'student: reads only own check-ins');
select is((select count(*) from public.check_ins where member_id <> tests.mid(1)), 0::bigint,
  'student: cannot see another member''s check-ins');
select is((select count(*) from public.bookings), 1::bigint, 'student: reads only own bookings');
select is((select count(*) from public.member_qr_secrets), 1::bigint, 'student: reads only own QR secret');
select is((select member_id from public.member_qr_secrets), tests.mid(1), 'student: the QR secret is their own');
select is((select count(*) from public.workouts), 1::bigint, 'student: reads only own workouts');
select is((select count(*) from public.audit_log), 0::bigint, 'student: cannot read the audit log');

select is((select count(*) from public.classes), 1::bigint, 'student: reads classes');
select is((select count(*) from public.class_sessions), 1::bigint, 'student: reads the schedule');
select is((select count(*) from public.facility_status), 1::bigint, 'student: reads the crowd meter');
select is((select count(*) from public.facility_settings), 1::bigint, 'student: reads facility settings');
select is((select count(*) from public.exercises), 1::bigint, 'student: reads exercises');
select is((select count(*) from public.achievements), 1::bigint, 'student: reads achievements');
select is((select count(*) from public.announcements), 1::bigint, 'student: reads live announcements only');

select throws_ok(
  $$insert into public.members (banner_id, first_name, last_name, email)
    values ('000000777', 'Mal', 'Lory', 'mal@aggies.ncat.edu')$$,
  '42501', null, 'student: cannot insert members');
select results_eq(
  $$with u as (update public.members set role = 'admin' where id = tests.mid(1) returning 1) select count(*) from u$$,
  $$values (0::bigint)$$, 'student: cannot update own role');
select results_eq(
  $$with u as (update public.members set first_name = 'Hacked' returning 1) select count(*) from u$$,
  $$values (0::bigint)$$, 'student: cannot update members');
select results_eq(
  $$with d as (delete from public.members returning 1) select count(*) from d$$,
  $$values (0::bigint)$$, 'student: cannot delete members');

select throws_ok(
  $$insert into public.check_ins (member_id, method) values (tests.mid(1), 'app')$$,
  '42501', null, 'student: cannot insert check-ins');
select results_eq(
  $$with u as (update public.check_ins set checked_out_at = now() returning 1) select count(*) from u$$,
  $$values (0::bigint)$$, 'student: cannot update check-ins');
select results_eq(
  $$with d as (delete from public.check_ins returning 1) select count(*) from d$$,
  $$values (0::bigint)$$, 'student: cannot delete check-ins');

select throws_ok(
  $$insert into public.bookings (session_id, member_id) values (tests.sid(1), tests.mid(1))$$,
  '42501', null, 'student: cannot insert bookings directly');
select results_eq(
  $$with u as (update public.bookings set status = 'booked' returning 1) select count(*) from u$$,
  $$values (0::bigint)$$, 'student: cannot update bookings directly');
select results_eq(
  $$with d as (delete from public.bookings returning 1) select count(*) from d$$,
  $$values (0::bigint)$$, 'student: cannot delete bookings directly');

select results_eq(
  $$with u as (update public.member_qr_secrets set secret = 'x' returning 1) select count(*) from u$$,
  $$values (0::bigint)$$, 'student: cannot change QR secrets');
select results_eq(
  $$with u as (update public.facility_settings set capacity = 1 returning 1) select count(*) from u$$,
  $$values (0::bigint)$$, 'student: cannot change facility settings');
select throws_ok(
  $$insert into public.audit_log (actor_role, action, table_name) values ('x', 'INSERT', 'members')$$,
  '42501', null, 'student: cannot write the audit log');

-- ── Suspended member ─────────────────────────────────────────────────────
reset role;
select tests.authenticate_as(tests.uid(3));

select is((select count(*) from public.classes), 0::bigint, 'suspended: no classes');
select is((select count(*) from public.facility_status), 0::bigint, 'suspended: no crowd meter');
select throws_ok($$select * from public.busy_times(1)$$, 'P0001', 'not_member', 'suspended: busy_times refused');
select throws_ok($$select * from public.book_class(tests.sid(1))$$, 'P0001', 'not_active', 'suspended: book_class refused');

-- ── Signed in, but no member row ─────────────────────────────────────────
reset role;
select tests.authenticate_as(tests.uid(99));

select is((select count(*) from public.members), 0::bigint, 'non-member: no members');
select is((select count(*) from public.check_ins), 0::bigint, 'non-member: no check-ins');
select is((select count(*) from public.bookings), 0::bigint, 'non-member: no bookings');
select is((select count(*) from public.member_qr_secrets), 0::bigint, 'non-member: no QR secrets');
select is((select count(*) from public.classes), 0::bigint, 'non-member: no classes');
select is((select count(*) from public.class_sessions), 0::bigint, 'non-member: no schedule');
select is((select count(*) from public.facility_status), 0::bigint, 'non-member: no crowd meter');
select is((select count(*) from public.facility_settings), 0::bigint, 'non-member: no settings');
select is((select count(*) from public.exercises), 0::bigint, 'non-member: no exercises');
select is((select count(*) from public.achievements), 0::bigint, 'non-member: no achievements');
select is((select count(*) from public.announcements), 0::bigint, 'non-member: no announcements');
select throws_ok($$select * from public.busy_times(1)$$, 'P0001', 'not_member', 'non-member: busy_times refused');
select throws_ok($$select * from public.class_session_counts(now(), now() + interval '7 days')$$,
  'P0001', 'not_member', 'non-member: class_session_counts refused');
select throws_ok($$select * from public.book_class(tests.sid(1))$$, 'P0001', 'not_member', 'non-member: book_class refused');
select throws_ok($$select public.cancel_booking(tests.sid(1))$$, 'P0001', 'not_member', 'non-member: cancel_booking refused');

-- ── Anonymous (no sign-in) ───────────────────────────────────────────────
reset role;
select tests.authenticate_as_anon();

select is((select count(*) from public.classes), 0::bigint, 'anon: no classes');
select is((select count(*) from public.members), 0::bigint, 'anon: no members');
select throws_ok($$select * from public.busy_times(1)$$, '42501', null, 'anon: cannot call busy_times');
select throws_ok($$select public.claim_member()$$, '42501', null, 'anon: cannot call claim_member');

reset role;
select * from finish();
rollback;
