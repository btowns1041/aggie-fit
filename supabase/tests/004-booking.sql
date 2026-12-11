-- book_class / cancel_booking: capacity, waitlist order, promotion, the
-- 7-day window, overlap, the 5-class limit and rebooking (T-03).
-- Same rules as src/lib/booking.ts.
set client_min_messages to warning;
begin;
select plan(32);
select tests.setup_fixtures();

select tests.create_linked_member(4, 't-student4@aggies.ncat.edu');
select tests.create_linked_member(5, 't-student5@aggies.ncat.edu');
select tests.create_linked_member(6, 't-student6@aggies.ncat.edu');

insert into public.class_sessions (id, class_id, instructor, room, starts_at, ends_at, capacity, cancelled) values
  -- 2 spots, tomorrow
  (tests.sid(1),  tests.cid(1), 'Coach', 'A', now() + interval '1 day',                now() + interval '1 day 1 hour', 2, false),
  -- overlaps sid(1)
  (tests.sid(2),  tests.cid(1), 'Coach', 'B', now() + interval '1 day 30 minutes',     now() + interval '1 day 90 minutes', 10, false),
  -- just outside / inside the 7-day window
  (tests.sid(3),  tests.cid(1), 'Coach', 'A', now() + interval '7 days 1 minute',      now() + interval '7 days 61 minutes', 10, false),
  (tests.sid(4),  tests.cid(1), 'Coach', 'A', now() + interval '7 days' - interval '1 minute', now() + interval '7 days 59 minutes', 10, false),
  -- started half an hour ago
  (tests.sid(5),  tests.cid(1), 'Coach', 'A', now() - interval '30 minutes',           now() + interval '30 minutes', 10, false),
  -- cancelled by staff
  (tests.sid(6),  tests.cid(1), 'Coach', 'A', now() + interval '2 days',               now() + interval '2 days 1 hour', 10, true),
  -- six non-overlapping classes for the 5-class limit
  (tests.sid(10), tests.cid(1), 'Coach', 'C', now() + interval '1 day 3 hours',        now() + interval '1 day 4 hours', 10, false),
  (tests.sid(11), tests.cid(1), 'Coach', 'C', now() + interval '2 days 3 hours',       now() + interval '2 days 4 hours', 10, false),
  (tests.sid(12), tests.cid(1), 'Coach', 'C', now() + interval '3 days 3 hours',       now() + interval '3 days 4 hours', 10, false),
  (tests.sid(13), tests.cid(1), 'Coach', 'C', now() + interval '4 days 3 hours',       now() + interval '4 days 4 hours', 10, false),
  (tests.sid(14), tests.cid(1), 'Coach', 'C', now() + interval '5 days 3 hours',       now() + interval '5 days 4 hours', 10, false),
  (tests.sid(15), tests.cid(1), 'Coach', 'C', now() + interval '6 days 3 hours',       now() + interval '6 days 4 hours', 10, false),
  -- 1 spot, for the waitlist cap
  (tests.sid(20), tests.cid(1), 'Coach', 'D', now() + interval '3 days 6 hours',       now() + interval '3 days 7 hours', 1, false);

-- sid(20): one booked, ten waiting (members without accounts).
insert into public.members (id, banner_id, first_name, last_name, email)
select tests.mid(100 + i), lpad((100 + i)::text, 9, '0'), 'Wait', 'List ' || i, 'wait' || i || '@aggies.ncat.edu'
from generate_series(0, 10) as i;
insert into public.bookings (session_id, member_id, status, created_at)
select tests.sid(20), tests.mid(100 + i), case when i = 0 then 'booked' else 'waitlisted' end::public.booking_status,
       now() - make_interval(mins => 20 - i)
from generate_series(0, 10) as i;

-- ── Capacity and waitlist order ──────────────────────────────────────────
select tests.authenticate_as(tests.uid(1));
select results_eq($$select * from public.book_class(tests.sid(1))$$,
  $$values ('booked'::public.booking_status, null::int)$$, 'first booking gets a spot');
reset role; select tests.authenticate_as(tests.uid(2));
select results_eq($$select * from public.book_class(tests.sid(1))$$,
  $$values ('booked'::public.booking_status, null::int)$$, 'second booking takes the last spot');
reset role; select tests.authenticate_as(tests.uid(4));
select results_eq($$select * from public.book_class(tests.sid(1))$$,
  $$values ('waitlisted'::public.booking_status, 1)$$, 'full class: waitlisted at position 1');
reset role; select tests.authenticate_as(tests.uid(5));
select results_eq($$select * from public.book_class(tests.sid(1))$$,
  $$values ('waitlisted'::public.booking_status, 2)$$, 'next one: waitlisted at position 2');

select results_eq(
  $$select booked, waiting from public.class_session_counts(now(), now() + interval '2 days') where session_id = tests.sid(1)$$,
  $$values (2, 2)$$, 'class_session_counts shows 2 booked, 2 waiting');

-- ── Denials ──────────────────────────────────────────────────────────────
reset role; select tests.authenticate_as(tests.uid(1));
select throws_ok($$select * from public.book_class(tests.sid(1))$$, 'P0001', 'already_booked', 'same class twice: already_booked');
select throws_ok($$select * from public.book_class(tests.sid(2))$$, 'P0001', 'overlap', 'overlapping class: overlap');

reset role; select tests.authenticate_as(tests.uid(6));
select throws_ok($$select * from public.book_class(tests.sid(3))$$, 'P0001', 'not_open_yet', 'more than 7 days out: not_open_yet');
select results_eq($$select * from public.book_class(tests.sid(4))$$,
  $$values ('booked'::public.booking_status, null::int)$$, 'just inside 7 days: booked');
select throws_ok($$select * from public.book_class(tests.sid(5))$$, 'P0001', 'already_started', 'started class: already_started');
select throws_ok($$select * from public.book_class(tests.sid(6))$$, 'P0001', 'class_cancelled', 'cancelled class: class_cancelled');
select throws_ok($$select * from public.book_class(tests.sid(99))$$, 'P0001', 'not_found', 'unknown class: not_found');
select throws_ok($$select * from public.book_class(tests.sid(20))$$, 'P0001', 'waitlist_full', 'full class and waitlist: waitlist_full');
select throws_ok($$select public.cancel_booking(tests.sid(1))$$, 'P0001', 'not_booked', 'cancel without a booking: not_booked');

-- ── Cancel and promotion ─────────────────────────────────────────────────
reset role; select tests.authenticate_as(tests.uid(1));
select lives_ok($$select public.cancel_booking(tests.sid(1))$$, 'booked member cancels');
reset role;
select results_eq(
  $$select member_id, status from public.bookings where session_id = tests.sid(1) order by member_id$$,
  $$values (tests.mid(1), 'cancelled'::public.booking_status), (tests.mid(2), 'booked'),
           (tests.mid(4), 'booked'), (tests.mid(5), 'waitlisted')$$,
  'the first waitlisted member (4) is promoted; 5 keeps waiting');

-- ── Rebooking after a cancel goes to the back of the line ────────────────
select tests.authenticate_as(tests.uid(1));
select results_eq($$select * from public.book_class(tests.sid(1))$$,
  $$values ('waitlisted'::public.booking_status, 2)$$, 'rebooking after cancel: back of the waitlist');
select results_eq($$select * from public.book_class(tests.sid(10))$$,
  $$values ('booked'::public.booking_status, null::int)$$, 'a waitlist spot does not block a class at another time');

reset role; select tests.authenticate_as(tests.uid(2));
select lives_ok($$select public.cancel_booking(tests.sid(1))$$, 'another booked member cancels');
reset role;
select results_eq(
  $$select member_id, status from public.bookings where session_id = tests.sid(1) order by member_id$$,
  $$values (tests.mid(1), 'waitlisted'::public.booking_status), (tests.mid(2), 'cancelled'),
           (tests.mid(4), 'booked'), (tests.mid(5), 'booked')$$,
  'member 5 (earlier in line) is promoted ahead of member 1');

-- Cancelling a waitlisted booking frees no spot.
select tests.authenticate_as(tests.uid(1));
select lives_ok($$select public.cancel_booking(tests.sid(1))$$, 'waitlisted member cancels');
reset role;
select is((select count(*) from public.bookings where session_id = tests.sid(1) and status = 'booked'), 2::bigint,
  'cancelling from the waitlist leaves the booked count alone');
select is((select count(*) from public.bookings where session_id = tests.sid(1) and member_id = tests.mid(1)), 1::bigint,
  'one row per member and class, reused on rebook');

-- The overlap check ignores cancelled bookings: sid(2) is now free for member 1.
select tests.authenticate_as(tests.uid(1));
select results_eq($$select * from public.book_class(tests.sid(2))$$,
  $$values ('booked'::public.booking_status, null::int)$$, 'after cancelling, the overlapping class can be booked');

-- ── 5 upcoming classes at most ───────────────────────────────────────────
reset role; select tests.authenticate_as(tests.uid(5));
-- Member 5 already holds sid(1).
select results_eq($$select result_status from public.book_class(tests.sid(11))$$, $$values ('booked'::public.booking_status)$$, 'limit: 2nd class');
select results_eq($$select result_status from public.book_class(tests.sid(12))$$, $$values ('booked'::public.booking_status)$$, 'limit: 3rd class');
select results_eq($$select result_status from public.book_class(tests.sid(13))$$, $$values ('booked'::public.booking_status)$$, 'limit: 4th class');
select results_eq($$select result_status from public.book_class(tests.sid(14))$$, $$values ('booked'::public.booking_status)$$, 'limit: 5th class');
select throws_ok($$select * from public.book_class(tests.sid(15))$$, 'P0001', 'too_many', 'limit: 6th class is too_many');
select lives_ok($$select public.cancel_booking(tests.sid(14))$$, 'limit: cancel one');
select results_eq($$select result_status from public.book_class(tests.sid(15))$$, $$values ('booked'::public.booking_status)$$,
  'limit: a cancel frees room for another class');

-- ── Started classes can't be cancelled ───────────────────────────────────
reset role;
insert into public.bookings (session_id, member_id, status) values (tests.sid(5), tests.mid(6), 'booked');
select tests.authenticate_as(tests.uid(6));
select throws_ok($$select public.cancel_booking(tests.sid(5))$$, 'P0001', 'already_started', 'cancel after start: already_started');

reset role;
select * from finish();
rollback;
