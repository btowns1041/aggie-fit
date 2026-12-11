-- 20261211030000_member_gaps.sql:
--   G-02  suspended / expired members get no QR secret and can't reset it;
--   G-04  my_waitlist_positions() returns only the caller's own places.
set client_min_messages to warning;
begin;
select plan(19);
select tests.setup_fixtures();

select tests.create_linked_member(4, 't-expired@aggies.ncat.edu', 'student', 'expired');
select tests.create_linked_member(5, 't-student5@aggies.ncat.edu');

-- ── G-02: QR secrets ─────────────────────────────────────────────────────

select tests.authenticate_as(tests.uid(3));
select is((select count(*) from public.member_qr_secrets), 0::bigint, 'suspended: cannot read own QR secret');
select is((select count(*) from public.members where id = tests.mid(3)), 1::bigint,
  'suspended: still reads own member row (the app shows "see the front desk")');
select throws_ok($$select public.rotate_qr_secret()$$, 'P0001', 'not_active', 'suspended: cannot reset own code');
select throws_ok($$select public.rotate_qr_secret(tests.mid(1))$$, '42501', null, 'suspended: cannot reset another member''s code');

reset role; select tests.authenticate_as(tests.uid(4));
select is((select count(*) from public.member_qr_secrets), 0::bigint, 'expired: cannot read own QR secret');
select throws_ok($$select public.rotate_qr_secret()$$, 'P0001', 'not_active', 'expired: cannot reset own code');

reset role; select tests.authenticate_as(tests.uid(1));
select is((select count(*) from public.member_qr_secrets), 1::bigint, 'active student: still reads own QR secret');
select lives_ok($$select public.rotate_qr_secret()$$, 'active student: can still reset own code');

-- Suspending a member hides the secret immediately, without a new session.
reset role; select tests.clear_authentication();
update public.members set status = 'suspended' where id = tests.mid(1);
select tests.authenticate_as(tests.uid(1));
select is((select count(*) from public.member_qr_secrets), 0::bigint, 'newly suspended: secret hidden at once');
reset role; select tests.clear_authentication();
update public.members set status = 'active' where id = tests.mid(1);

-- Staff can still reset a suspended member's code at the desk.
select tests.authenticate_as(tests.uid(10));
select lives_ok($$select public.rotate_qr_secret(tests.mid(3))$$, 'staff: can reset a suspended member''s code');

-- ── G-04: waitlist positions ─────────────────────────────────────────────
reset role; select tests.clear_authentication();
insert into public.class_sessions (id, class_id, instructor, room, starts_at, ends_at, capacity, cancelled) values
  (tests.sid(1), tests.cid(1), 'Coach', 'A', now() + interval '1 day', now() + interval '1 day 1 hour', 1, false),
  (tests.sid(2), tests.cid(1), 'Coach', 'A', now() + interval '2 days', now() + interval '2 days 1 hour', 1, false);
-- sid(1): 10 booked; 2, 1, 5 waiting in that order. sid(2): 1 booked only.
insert into public.bookings (session_id, member_id, status, created_at) values
  (tests.sid(1), tests.mid(10), 'booked',     now() - interval '40 minutes'),
  (tests.sid(1), tests.mid(2),  'waitlisted', now() - interval '30 minutes'),
  (tests.sid(1), tests.mid(1),  'waitlisted', now() - interval '20 minutes'),
  (tests.sid(1), tests.mid(5),  'waitlisted', now() - interval '10 minutes'),
  (tests.sid(2), tests.mid(1),  'booked',     now() - interval '10 minutes');

select tests.authenticate_as(tests.uid(1));
select results_eq(
  $$select session_id, "position" from public.my_waitlist_positions(array[tests.sid(1), tests.sid(2)])$$,
  $$values (tests.sid(1), 2)$$,
  'student: own place on the waitlist, nothing for a class they are booked into');
select is(
  (select count(*) from public.bookings where session_id = tests.sid(1)), 1::bigint,
  'student: RLS still hides the other bookings');

reset role; select tests.authenticate_as(tests.uid(5));
select results_eq(
  $$select "position" from public.my_waitlist_positions(array[tests.sid(1)])$$,
  $$values (3)$$, 'third in line: position 3');

-- Leaving the waitlist moves everyone behind up.
reset role; select tests.authenticate_as(tests.uid(2));
select lives_ok($$select public.cancel_booking(tests.sid(1))$$, 'first in line leaves');
reset role; select tests.authenticate_as(tests.uid(5));
select results_eq(
  $$select "position" from public.my_waitlist_positions(array[tests.sid(1)])$$,
  $$values (2)$$, 'position updates after someone ahead leaves');

-- Not waitlisted anywhere: no rows.
reset role; select tests.authenticate_as(tests.uid(10));
select is((select count(*) from public.my_waitlist_positions(array[tests.sid(1)])), 0::bigint,
  'booked staff member: no waitlist rows');

reset role; select tests.authenticate_as(tests.uid(3));
select throws_ok($$select * from public.my_waitlist_positions(array[tests.sid(1)])$$, 'P0001', 'not_member',
  'suspended: refused');

reset role; select tests.authenticate_as(tests.uid(1));
select throws_ok(
  $$select * from public.my_waitlist_positions(array(select gen_random_uuid() from generate_series(1, 101)))$$,
  'P0001', 'invalid_input', 'more than 100 sessions: refused');

reset role; select tests.authenticate_as_anon();
select throws_ok($$select * from public.my_waitlist_positions(array[tests.sid(1)])$$, '42501', null, 'anon: no execute');

reset role;
select * from finish();
rollback;
