-- class_session_counts(): spot counts without exposing who booked, capped at
-- a 14-day range (T-03, S-07).
set client_min_messages to warning;
begin;
select plan(7);
select tests.setup_fixtures();

insert into public.class_sessions (id, class_id, instructor, room, starts_at, ends_at, capacity) values
  (tests.sid(1), tests.cid(1), 'Coach', 'A', now() + interval '1 day',   now() + interval '1 day 1 hour', 10),
  (tests.sid(2), tests.cid(1), 'Coach', 'A', now() + interval '10 days', now() + interval '10 days 1 hour', 10),
  (tests.sid(3), tests.cid(1), 'Coach', 'A', now() + interval '20 days', now() + interval '20 days 1 hour', 10);
insert into public.bookings (session_id, member_id, status) values
  (tests.sid(1), tests.mid(1), 'booked'),
  (tests.sid(1), tests.mid(2), 'waitlisted'),
  (tests.sid(1), tests.mid(10), 'cancelled');

select tests.authenticate_as(tests.uid(1));
select results_eq(
  $$select session_id, booked, waiting from public.class_session_counts(now(), now() + interval '14 days') order by 1$$,
  $$values (tests.sid(1), 1, 1), (tests.sid(2), 0, 0)$$,
  'a 14-day range returns counts; cancelled bookings are not counted');
select is_empty(
  $$select * from public.class_session_counts(now(), now() + interval '14 days 1 second')$$,
  'a range just over 14 days returns nothing');
select is_empty(
  $$select * from public.class_session_counts(now(), now() + interval '365 days')$$,
  'a year-long range returns nothing');
select is(
  (select count(*) from public.class_session_counts(now() + interval '9 days', now() + interval '23 days')),
  2::bigint, 'any 14-day window works, not only from today');
select is(
  (select count(*) from public.bookings), 1::bigint,
  'the student still reads only their own booking row');

reset role;
select tests.authenticate_as(tests.uid(99));
select throws_ok($$select * from public.class_session_counts(now(), now() + interval '1 day')$$,
  'P0001', 'not_member', 'non-member: refused');

reset role;
select ok(not has_function_privilege('anon', 'public.class_session_counts(timestamptz, timestamptz)', 'execute'),
  'anon may not call class_session_counts');

select * from finish();
rollback;
