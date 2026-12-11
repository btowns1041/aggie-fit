-- Staff dashboard: staff_overview(), staff_member_search() and scan_denials.
-- Staff and admins only; the numbers follow src/lib/staff-stats.ts
-- (aggregateCheckIns / aggregateClasses / aggregateDenials), and the same
-- cases are in src/lib/__tests__/staff-stats.test.ts.
set client_min_messages to warning;
begin;
select plan(31);
select tests.setup_fixtures();

-- Local (America/New_York) wall-clock times relative to today.
create function pg_temp.at_local(days_ago int, hm text) returns timestamptz language sql stable as $$
  select (date_trunc('day', now() at time zone 'America/New_York') - make_interval(days => days_ago) + hm::time)
         at time zone 'America/New_York'
$$;

-- Check-ins. Every visit is closed (one open visit per member is allowed).
insert into public.check_ins (member_id, checked_in_at, checked_out_at, method) values
  -- today: two arrivals in the same hour
  (tests.mid(1), now(), now(), 'app'),
  (tests.mid(2), now(), now(), 'card'),
  -- yesterday
  (tests.mid(1), pg_temp.at_local(1, '10:00'), pg_temp.at_local(1, '11:00'), 'card'),
  -- two days ago, 15 minutes before a class: attends it
  (tests.mid(1), pg_temp.at_local(2, '11:45'), pg_temp.at_local(2, '13:00'), 'app'),
  -- eight days ago: always before this Monday
  (tests.mid(3), pg_temp.at_local(8, '09:00'), pg_temp.at_local(8, '10:00'), 'card'),
  -- 30 days ago: outside the 28-day window
  (tests.mid(2), pg_temp.at_local(30, '09:00'), pg_temp.at_local(30, '10:00'), 'card');

-- Classes.
insert into public.class_sessions (id, class_id, instructor, room, starts_at, ends_at, capacity, cancelled) values
  (tests.sid(1), tests.cid(1), 'Coach', 'A', pg_temp.at_local(2, '12:00'), pg_temp.at_local(2, '12:45'), 10, false),
  (tests.sid(2), tests.cid(1), 'Coach', 'A', pg_temp.at_local(2, '18:00'), pg_temp.at_local(2, '19:00'), 10, true),   -- cancelled
  (tests.sid(3), tests.cid(1), 'Coach', 'A', pg_temp.at_local(0, '00:30'), pg_temp.at_local(0, '01:00'), 10, false),  -- today
  (tests.sid(4), tests.cid(1), 'Coach', 'A', pg_temp.at_local(40, '12:00'), pg_temp.at_local(40, '13:00'), 10, false); -- too old
insert into public.bookings (session_id, member_id, status) values
  (tests.sid(1), tests.mid(1), 'booked'),      -- checked in → attended
  (tests.sid(1), tests.mid(2), 'booked'),      -- no check-in → no-show
  (tests.sid(1), tests.mid(10), 'attended'),   -- marked attended
  (tests.sid(1), tests.mid(20), 'waitlisted'), -- not a spot
  (tests.sid(1), tests.mid(3), 'cancelled'),   -- not a spot
  (tests.sid(2), tests.mid(1), 'booked'),
  (tests.sid(3), tests.mid(1), 'booked'),
  (tests.sid(4), tests.mid(1), 'booked');

-- Denied scans.
insert into public.scan_denials (occurred_at, reason, method) values
  (now(), 'expired', 'card'),
  (now(), 'expired', 'app'),
  (pg_temp.at_local(3, '05:50'), 'gym_closed', 'card'),
  (pg_temp.at_local(40, '09:00'), 'suspended', 'card');

-- A suspended staff account, for the role check.
select tests.create_linked_member(11, 't-staff-suspended@ncat.edu', 'staff', 'suspended');

-- ── Who may call ─────────────────────────────────────────────────────────

select tests.authenticate_as(tests.uid(1));
select throws_ok($$select public.staff_overview()$$, 'P0001', 'not_staff', 'student: overview refused');
select throws_ok($$select * from public.staff_member_search('Test')$$, 'P0001', 'not_staff', 'student: lookup refused');
select throws_ok($$select * from public.scan_denials$$, '42501', null, 'student: scan_denials not readable');
select throws_ok($$insert into public.scan_denials (reason, method) values ('expired', 'card')$$, '42501', null,
  'student: scan_denials not writable');

reset role;
select tests.authenticate_as(tests.uid(99));
select throws_ok($$select public.staff_overview()$$, 'P0001', 'not_staff', 'account with no member: refused');

reset role;
select tests.authenticate_as(tests.uid(11));
select throws_ok($$select public.staff_overview()$$, 'P0001', 'not_staff', 'suspended staff: refused');

reset role;
select tests.authenticate_as_anon();
select throws_ok($$select public.staff_overview()$$, '42501', null, 'anon: cannot execute staff_overview');
select throws_ok($$select * from public.staff_member_search('Test')$$, '42501', null, 'anon: cannot execute staff_member_search');

reset role;
select tests.authenticate_as(tests.uid(20));
select lives_ok($$select public.staff_overview()$$, 'admin: allowed');

-- ── Overview numbers (as staff) ──────────────────────────────────────────

reset role;
select tests.authenticate_as(tests.uid(10));
create temp table o as select public.staff_overview() as j;

select is((select j ->> 'today' from o), to_char((now() at time zone 'America/New_York')::date, 'YYYY-MM-DD'),
  'today is the campus date');
select is((select extract(isodow from (j ->> 'week_start')::date)::int from o), 1, 'week starts on a Monday');
select ok((select (j ->> 'week_start')::date between (j ->> 'today')::date - 6 and (j ->> 'today')::date from o),
  'week start is within the last 7 days');
select is((select jsonb_array_length(j -> 'daily') from o), 28, 'daily: 28 days');
select is((select j -> 'daily' -> 0 ->> 'date' from o), to_char((now() at time zone 'America/New_York')::date - 27, 'YYYY-MM-DD'),
  'daily: starts 27 days ago');
select is((select j -> 'daily' -> 27 from o),
  jsonb_build_object('date', (select j ->> 'today' from o), 'check_ins', 2), 'daily: ends today with today''s count');
select is((select sum((d ->> 'check_ins')::int)::int from o, jsonb_array_elements(j -> 'daily') d), 5,
  'daily: everything in the window, nothing older');
select is((select j -> 'today_hours' from o),
  jsonb_build_array(jsonb_build_object('hour', extract(hour from now() at time zone 'America/New_York')::int, 'check_ins', 2)),
  'today_hours: both arrivals in the current campus hour');
select is((select (j ->> 'unique_this_week')::int from o), 2, 'unique_this_week: members 1 and 2, not last week''s 3');
select is((select j -> 'classes' from o),
  '[{"name": "Test Class", "sessions": 1, "capacity": 10, "booked": 3, "attended": 2}]'::jsonb,
  'classes: one finished session; waitlisted, cancelled, today''s and old sessions left out');
select is((select j -> 'denials' from o),
  '[{"reason": "expired", "count": 2}, {"reason": "gym_closed", "count": 1}]'::jsonb,
  'denials: per reason, 28 days');

-- No data at all still gives a full shape.
reset role;
truncate public.check_ins, public.scan_denials;
delete from public.class_sessions;
select tests.authenticate_as(tests.uid(10));
select is((select public.staff_overview() -> 'classes'), '[]'::jsonb, 'empty: classes is []');
select is((select (public.staff_overview() ->> 'unique_this_week')::int), 0, 'empty: no unique members');

-- ── Member lookup (as staff) ─────────────────────────────────────────────

reset role;
insert into public.check_ins (member_id, checked_in_at, checked_out_at, method) values
  (tests.mid(1), now() - interval '20 minutes', null, 'app'),                         -- inside now
  (tests.mid(2), now() - interval '5 hours', null, 'card'),                           -- past auto check-out
  (tests.mid(2), pg_temp.at_local(3, '09:00'), pg_temp.at_local(3, '10:00'), 'card');
insert into public.members (id, banner_id, first_name, last_name, email) values
  (tests.mid(50), '950123456', 'Under_score', 'Percent', 't-wild@aggies.ncat.edu');
select tests.authenticate_as(tests.uid(10));

select results_eq(
  $$select id, status::text, checked_in from public.staff_member_search('member 1')$$,
  $$values (tests.mid(1), 'active', true), (tests.mid(10), 'active', false), (tests.mid(11), 'suspended', false)$$,
  'by name: case-insensitive substring of "first last", sorted, with checked-in state');
select is((select checked_in from public.staff_member_search('000000002')), false,
  'an open visit past the auto check-out time is not "inside"');
select is((select last_visit_at from public.staff_member_search('000000002')), now() - interval '5 hours',
  'last visit is the latest check-in');
select results_eq(
  $$select id, status::text from public.staff_member_search('000000003')$$,
  $$values (tests.mid(3), 'suspended')$$,
  'by Banner ID: full ID shows the status');
select is((select count(*)::int from public.staff_member_search('000')), 6, 'by Banner ID: prefix');
select is_empty($$select * from public.staff_member_search('95')$$, 'too short a Banner ID prefix: no rows');
select is_empty($$select * from public.staff_member_search('%%')$$, 'LIKE wildcards are literal');
select is_empty($$select * from public.staff_member_search('r_1')$$,
  'an underscore is literal (as a wildcard it would match "Member 1")');
select results_eq($$select id from public.staff_member_search('UNDER_S')$$, $$values (tests.mid(50))$$,
  'an underscore matches an underscore');

reset role;
select * from finish();
rollback;
