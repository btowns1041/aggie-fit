-- notification_outbox: cancel_booking() queues a row for the promoted
-- member, and only then; app roles can't read or write the table.
set client_min_messages to warning;
begin;
select plan(10);
select tests.setup_fixtures();

select tests.create_linked_member(4, 't-student4@aggies.ncat.edu');
select tests.create_linked_member(5, 't-student5@aggies.ncat.edu');

insert into public.class_sessions (id, class_id, instructor, room, starts_at, ends_at, capacity, cancelled) values
  (tests.sid(1), tests.cid(1), 'Coach', 'A', now() + interval '1 day', now() + interval '1 day 1 hour', 1, false);

-- Member 4 books the only spot; member 5 waits.
select tests.authenticate_as(tests.uid(4));
select lives_ok($$select * from public.book_class(tests.sid(1))$$, 'member 4 books the only spot');
reset role; select tests.authenticate_as(tests.uid(5));
select lives_ok($$select * from public.book_class(tests.sid(1))$$, 'member 5 joins the waitlist');

-- Leaving the waitlist promotes nobody: nothing queued.
select lives_ok($$select public.cancel_booking(tests.sid(1))$$, 'waitlisted member leaves');
reset role;
select is((select count(*)::int from public.notification_outbox), 0, 'leaving the waitlist queues nothing');

-- Rejoin the waitlist, then the booked member cancels.
select tests.authenticate_as(tests.uid(5));
select lives_ok($$select * from public.book_class(tests.sid(1))$$, 'member 5 rejoins the waitlist');
reset role; select tests.authenticate_as(tests.uid(4));
select lives_ok($$select public.cancel_booking(tests.sid(1))$$, 'booked member cancels');
reset role;

select results_eq(
  $$select member_id, kind, session_id, sent_at is null from public.notification_outbox$$,
  $$values (tests.mid(5), 'waitlist_promoted'::text, tests.sid(1), true)$$,
  'the promoted member gets one pending waitlist_promoted row');

-- Cancelling with nobody waiting queues nothing more.
select tests.authenticate_as(tests.uid(5));
select lives_ok($$select public.cancel_booking(tests.sid(1))$$, 'promoted member cancels, nobody waiting');
reset role;
select is((select count(*)::int from public.notification_outbox), 1, 'no promotion, no new row');

select ok(
  not has_table_privilege('authenticated', 'public.notification_outbox', 'select')
  and not has_table_privilege('authenticated', 'public.notification_outbox', 'insert')
  and not has_table_privilege('anon', 'public.notification_outbox', 'select'),
  'app roles have no access to the outbox');

select * from finish();
rollback;
