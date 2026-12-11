-- Phase 4: class booking and waitlists.
--
-- Clients can read their own bookings (RLS) but never write the table
-- directly: there are no insert/update/delete policies for students. All
-- changes go through these functions, which apply the same rules as
-- src/lib/booking.ts and take locks so two people can't grab the last spot.
--
-- Errors are raised with a stable machine code as the message (for example
-- 'already_started'); the app maps them to BOOKING_DENY_MESSAGES.

create or replace function public.book_class(p_session_id uuid)
returns table (result_status public.booking_status, result_position int)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member_id uuid;
  v_member_status public.member_status;
  v_session public.class_sessions;
  v_booked int;
  v_waiting int;
  v_active int;
  v_status public.booking_status;
begin
  select m.id, m.status into v_member_id, v_member_status
  from public.members m
  where m.auth_user_id = auth.uid();
  if v_member_id is null then raise exception 'not_member' using errcode = 'P0001'; end if;
  if v_member_status <> 'active' then raise exception 'not_active' using errcode = 'P0001'; end if;

  -- Row lock: bookings for one class are decided one at a time.
  select * into v_session from public.class_sessions s where s.id = p_session_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if v_session.cancelled then raise exception 'class_cancelled' using errcode = 'P0001'; end if;
  if v_session.starts_at <= now() then raise exception 'already_started' using errcode = 'P0001'; end if;
  if v_session.starts_at > now() + interval '7 days' then raise exception 'not_open_yet' using errcode = 'P0001'; end if;

  -- Member lock: the overlap and limit checks span sessions, so serialize per member too.
  perform pg_advisory_xact_lock(hashtextextended('booking:' || v_member_id::text, 0));

  if exists (
    select 1 from public.bookings b
    where b.session_id = p_session_id and b.member_id = v_member_id and b.status in ('booked', 'waitlisted')
  ) then
    raise exception 'already_booked' using errcode = 'P0001';
  end if;

  if exists (
    select 1
    from public.bookings b
    join public.class_sessions s on s.id = b.session_id
    where b.member_id = v_member_id
      and b.status in ('booked', 'waitlisted')
      and not s.cancelled
      and s.starts_at > now()
      and s.starts_at < v_session.ends_at
      and v_session.starts_at < s.ends_at
  ) then
    raise exception 'overlap' using errcode = 'P0001';
  end if;

  select count(*) into v_active
  from public.bookings b
  join public.class_sessions s on s.id = b.session_id
  where b.member_id = v_member_id and b.status in ('booked', 'waitlisted') and not s.cancelled and s.starts_at > now();
  if v_active >= 5 then raise exception 'too_many' using errcode = 'P0001'; end if;

  select
    count(*) filter (where b.status = 'booked'),
    count(*) filter (where b.status = 'waitlisted')
  into v_booked, v_waiting
  from public.bookings b
  where b.session_id = p_session_id;

  if v_booked < v_session.capacity then
    v_status := 'booked';
  elsif v_waiting >= 10 then
    raise exception 'waitlist_full' using errcode = 'P0001';
  else
    v_status := 'waitlisted';
  end if;

  -- One row per member and class: rebooking after a cancel reuses it and
  -- goes to the back of the line.
  insert into public.bookings as b (session_id, member_id, status, created_at)
  values (p_session_id, v_member_id, v_status, now())
  on conflict (session_id, member_id) do update set status = excluded.status, created_at = excluded.created_at;

  return query select v_status, case when v_status = 'waitlisted' then v_waiting + 1 end;
end
$$;

create or replace function public.cancel_booking(p_session_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member_id uuid;
  v_session public.class_sessions;
  v_booking_id uuid;
  v_was_booked boolean;
begin
  select m.id into v_member_id from public.members m where m.auth_user_id = auth.uid();
  if v_member_id is null then raise exception 'not_member' using errcode = 'P0001'; end if;

  select * into v_session from public.class_sessions s where s.id = p_session_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;

  select b.id, b.status = 'booked' into v_booking_id, v_was_booked
  from public.bookings b
  where b.session_id = p_session_id and b.member_id = v_member_id and b.status in ('booked', 'waitlisted');
  if v_booking_id is null then raise exception 'not_booked' using errcode = 'P0001'; end if;
  if v_session.starts_at <= now() then raise exception 'already_started' using errcode = 'P0001'; end if;

  update public.bookings b set status = 'cancelled' where b.id = v_booking_id;

  -- A freed spot goes to the earliest waitlisted member.
  if v_was_booked then
    update public.bookings b set status = 'booked'
    where b.id = (
      select w.id from public.bookings w
      where w.session_id = p_session_id and w.status = 'waitlisted'
      order by w.created_at, w.id
      limit 1
    )
    and (select count(*) from public.bookings c where c.session_id = p_session_id and c.status = 'booked')
      < v_session.capacity;
  end if;
end
$$;

revoke execute on function public.book_class(uuid) from public, anon;
revoke execute on function public.cancel_booking(uuid) from public, anon;
grant execute on function public.book_class(uuid) to authenticated;
grant execute on function public.cancel_booking(uuid) to authenticated;

-- Spot counts for the schedule without exposing who booked: students can only
-- read their own booking rows, so counts come from this aggregate. Capped at
-- a 14-day range so it can't be used to scan the whole table.
create or replace function public.class_session_counts(p_from timestamptz, p_to timestamptz)
returns table (session_id uuid, booked int, waiting int)
language sql
stable
security definer
set search_path = ''
as $$
  select
    s.id,
    (count(*) filter (where b.status = 'booked'))::int,
    (count(*) filter (where b.status = 'waitlisted'))::int
  from public.class_sessions s
  left join public.bookings b on b.session_id = s.id
  where s.starts_at >= p_from and s.starts_at < p_to
    and p_to - p_from <= interval '14 days'
  group by s.id;
$$;

revoke execute on function public.class_session_counts(timestamptz, timestamptz) from public, anon;
grant execute on function public.class_session_counts(timestamptz, timestamptz) to authenticated;
