-- busy_times(): average people inside per campus hour (T-03).
-- The visits below were also run through src/lib/busy-times.ts
-- (busyTimes(visits, weekday, today)), which gives the same numbers:
--   10 → 1.0, 11 → 0.8, 18 → 0.5, 19 → 0.5, 20 → 0.5
set client_min_messages to warning;
begin;
select plan(4);
select tests.setup_fixtures();

-- Local (America/New_York) wall-clock times relative to today.
create function pg_temp.at_local(days_ago int, hm text) returns timestamptz language sql stable as $$
  select (date_trunc('day', now() at time zone 'America/New_York') - make_interval(days => days_ago) + hm::time)
         at time zone 'America/New_York'
$$;

insert into public.check_ins (member_id, checked_in_at, checked_out_at, method) values
  -- A week ago (same weekday as today): two overlapping visits.
  -- 10:00 → 1 + 0.5 = 1.5 people, 11:00 → 0.5 + 1 = 1.5 people.
  (tests.mid(1), pg_temp.at_local(7, '10:00'), pg_temp.at_local(7, '11:30'), 'card'),
  (tests.mid(2), pg_temp.at_local(7, '10:30'), pg_temp.at_local(7, '12:00'), 'card'),
  -- A week ago, never scanned out: counts for the 180-minute auto check-out
  -- (18:00, 19:00, 20:00 → 1 person each).
  (tests.mid(10), pg_temp.at_local(7, '18:00'), null, 'card'),
  -- Two weeks ago: half an hour at 10:00 → 0.5 people.
  (tests.mid(1), pg_temp.at_local(14, '10:15'), pg_temp.at_local(14, '10:45'), 'card'),
  -- Other weekday: ignored.
  (tests.mid(2), pg_temp.at_local(8, '10:00'), pg_temp.at_local(8, '11:00'), 'card'),
  -- Five weeks ago: outside the 28-day window.
  (tests.mid(1), pg_temp.at_local(35, '10:00'), pg_temp.at_local(35, '11:00'), 'card'),
  -- Started yesterday, ran past midnight into today: today's slice is ignored.
  (tests.mid(20), pg_temp.at_local(1, '23:00'), pg_temp.at_local(0, '01:00'), 'card');

select tests.authenticate_as(tests.uid(1));
select results_eq(
  $$select hour, avg_people from public.busy_times(date_part('dow', now() at time zone 'America/New_York')::int)$$,
  $$values (10, 1.0::numeric), (11, 0.8), (18, 0.5), (19, 0.5), (20, 0.5)$$,
  'averages over the two dates with visits, matching src/lib/busy-times.ts');
select is_empty(
  $$select * from public.busy_times((date_part('dow', now() at time zone 'America/New_York')::int + 3) % 7)$$,
  'a weekday with no visits returns no rows');
select is(
  (select count(*) from public.check_ins where member_id <> tests.mid(1)), 0::bigint,
  'busy_times exposes aggregates only: the student still reads just their own check-ins');

reset role;
select tests.authenticate_as(tests.uid(99));
select throws_ok($$select * from public.busy_times(1)$$, 'P0001', 'not_member', 'non-member: refused');

reset role;
select * from finish();
rollback;
