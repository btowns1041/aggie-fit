-- book_class / cancel_booking ask public.rate_limit_hit() for permission and
-- refuse with 'rate_limited' when it says no. The limiter is swapped out
-- inside this transaction (rolled back at the end), so the test doesn't
-- depend on how the real one counts.
set client_min_messages to warning;
begin;
select plan(4);
select tests.setup_fixtures();

insert into public.class_sessions (id, class_id, instructor, room, starts_at, ends_at, capacity) values
  (tests.sid(1), tests.cid(1), 'Coach', 'A', now() + interval '1 day', now() + interval '1 day 1 hour', 10);
insert into public.bookings (session_id, member_id) values (tests.sid(1), tests.mid(2));

alter function public.rate_limit_hit(text, integer, interval) rename to rate_limit_hit_saved;

-- 1. A limiter that reports the arguments it was called with.
create function public.rate_limit_hit(p_key text, p_limit int, p_window interval)
returns boolean language plpgsql volatile set search_path = '' as $$
begin
  raise exception 'rl:%|%|%', p_key, p_limit, p_window;
end $$;

select tests.authenticate_as(tests.uid(1));
select throws_ok($$select * from public.book_class(tests.sid(1))$$, 'P0001',
  'rl:booking:' || tests.mid(1) || '|20|00:01:00', 'book_class: limits on booking:<member id>, 20 per minute');
reset role;
select tests.authenticate_as(tests.uid(2));
select throws_ok($$select public.cancel_booking(tests.sid(1))$$, 'P0001',
  'rl:booking:' || tests.mid(2) || '|20|00:01:00', 'cancel_booking: same key and limit');
reset role;

-- 2. A limiter that says no.
create or replace function public.rate_limit_hit(p_key text, p_limit int, p_window interval)
returns boolean language sql volatile set search_path = '' as 'select false';

select tests.authenticate_as(tests.uid(1));
select throws_ok($$select * from public.book_class(tests.sid(1))$$, 'P0001', 'rate_limited', 'book_class: rate_limited');
reset role;
select tests.authenticate_as(tests.uid(2));
select throws_ok($$select public.cancel_booking(tests.sid(1))$$, 'P0001', 'rate_limited', 'cancel_booking: rate_limited');

reset role;
select * from finish();
rollback;
