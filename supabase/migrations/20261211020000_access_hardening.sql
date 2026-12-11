-- Access hardening (security review 2026-12-10: S-07, S-08, S-09, S-10, S-16).
--
--   S-16  Security-definer helpers recreated with an empty search_path and
--         fully qualified names; execute revoked from anon where not needed.
--   S-07  Reference data (classes, schedule, settings, crowd meter, exercises,
--         achievements, announcements) readable by active members only, not
--         by every signed-in account. busy_times, class_session_counts and
--         book_class refuse non-members.
--   S-10  claim_member(): the only way an auth account gets linked to a
--         members row (verified NCAT email, first come only).
--   S-09  admin role: only admins create/delete members or change who a member
--         is (role, status, auth link, email, Banner ID). Staff keep read
--         access and front-desk edits. Every members / facility_settings
--         change lands in an append-only audit_log only admins can read.
--   S-08  hook_before_user_created(): the Auth hook (see config.toml) that
--         rejects sign-ups from non-NCAT email addresses.
--   Booking functions call public.rate_limit_hit() (created by
--   20261211000000_scan_hardening.sql) and raise 'rate_limited'.
--
-- Error messages are stable machine codes (P0001 unless noted), like the
-- booking functions: the app maps them to user-facing text.

-- ── Role helpers (S-16, S-07, S-09) ──────────────────────────────────────
-- security definer so RLS policies on members can call them without
-- recursing into members' own policies. search_path is empty: every name is
-- schema-qualified, so a caller can't shadow members or auth.uid().

create or replace function public.current_member_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select m.id from public.members m where m.auth_user_id = (select auth.uid())
$$;

create or replace function public.is_member() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.members m
    where m.auth_user_id = (select auth.uid()) and m.status = 'active'
  )
$$;

-- Admins are staff too: every staff permission applies to them.
create or replace function public.is_staff() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.members m
    where m.auth_user_id = (select auth.uid())
      and m.role in ('staff', 'admin')
      and m.status = 'active'
  )
$$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.members m
    where m.auth_user_id = (select auth.uid()) and m.role = 'admin' and m.status = 'active'
  )
$$;

-- Used only by RLS policies on the authenticated role.
revoke execute on function public.current_member_id() from public, anon;
revoke execute on function public.is_member() from public, anon;
revoke execute on function public.is_staff() from public, anon;
revoke execute on function public.is_admin() from public, anon;
grant execute on function public.current_member_id() to authenticated, service_role;
grant execute on function public.is_member() to authenticated, service_role;
grant execute on function public.is_staff() to authenticated, service_role;
grant execute on function public.is_admin() to authenticated, service_role;

-- ── Trigger and maintenance functions from init (S-16) ───────────────────

create or replace function public.create_qr_secret() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.member_qr_secrets (member_id) values (new.id) on conflict do nothing;
  return new;
end $$;

create or replace function public.refresh_occupancy() returns int
language plpgsql security definer set search_path = '' as $$
declare
  limit_minutes int;
  current_count int;
begin
  select fs.auto_checkout_minutes into limit_minutes from public.facility_settings fs;
  update public.check_ins c
     set checked_out_at = c.checked_in_at + make_interval(mins => limit_minutes)
   where c.checked_out_at is null
     and c.checked_in_at < now() - make_interval(mins => limit_minutes);
  select count(*) into current_count from public.check_ins c where c.checked_out_at is null;
  update public.facility_status set occupancy = current_count, updated_at = now() where id;
  return current_count;
end $$;

create or replace function public.check_ins_changed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.facility_status
     set occupancy = (select count(*) from public.check_ins c where c.checked_out_at is null),
         updated_at = now()
   where id;
  return null;
end $$;

-- Trigger functions run whatever the caller's privileges; nobody calls them directly.
revoke execute on function public.create_qr_secret() from public, anon, authenticated;
revoke execute on function public.check_ins_changed() from public, anon, authenticated;
-- pg_cron (as postgres) and the check-in Edge Function (service role) only.
revoke execute on function public.refresh_occupancy() from public, anon, authenticated;
grant execute on function public.refresh_occupancy() to service_role;

-- ── Members only (S-07) ──────────────────────────────────────────────────

drop policy "settings: read" on public.facility_settings;
create policy "settings: members read" on public.facility_settings
  for select to authenticated using ((select public.is_member()));

drop policy "status: read" on public.facility_status;
create policy "status: members read" on public.facility_status
  for select to authenticated using ((select public.is_member()));

drop policy "classes: read" on public.classes;
create policy "classes: members read" on public.classes
  for select to authenticated using ((select public.is_member()));

drop policy "sessions: read" on public.class_sessions;
create policy "sessions: members read" on public.class_sessions
  for select to authenticated using ((select public.is_member()));

drop policy "exercises: read" on public.exercises;
create policy "exercises: members read" on public.exercises
  for select to authenticated using ((select public.is_member()));

drop policy "achievements: read" on public.achievements;
create policy "achievements: members read" on public.achievements
  for select to authenticated using ((select public.is_member()));

drop policy "announcements: read live" on public.announcements;
create policy "announcements: members read live" on public.announcements
  for select to authenticated
  using (
    ((published_at <= now() and (expires_at is null or expires_at > now())) and (select public.is_member()))
    or (select public.is_staff())
  );

-- ── Members: admin-only identity changes (S-09) ──────────────────────────

-- Emails are matched case-insensitively by claim_member(); make sure two rows
-- can't differ only by case.
create unique index members_email_lower_key on public.members (lower(email));

drop policy "members: read self or staff" on public.members;
create policy "members: read self or staff" on public.members
  for select to authenticated
  using (auth_user_id = (select auth.uid()) or (select public.is_staff()));

drop policy "members: staff manage" on public.members;
create policy "members: admin insert" on public.members
  for insert to authenticated with check ((select public.is_admin()));
create policy "members: staff update" on public.members
  for update to authenticated
  using ((select public.is_staff()))
  with check ((select public.is_staff()));
create policy "members: admin delete" on public.members
  for delete to authenticated using ((select public.is_admin()));

-- Policies can't restrict columns, so this trigger does: through the API, only
-- an admin may change who a member is. Staff can fix names, card barcodes and
-- the photo. Trusted server code (service role, migrations, security definer
-- functions such as claim_member) runs as another database role and passes.
-- Not security definer on purpose: current_user must be the caller's role.
create or replace function public.members_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user in ('authenticated', 'anon') and not public.is_admin() then
    if new.id is distinct from old.id
      or new.auth_user_id is distinct from old.auth_user_id
      or new.role is distinct from old.role
      or new.status is distinct from old.status
      or new.email is distinct from old.email
      or new.banner_id is distinct from old.banner_id
      or new.created_at is distinct from old.created_at
    then
      raise exception 'admin_only' using errcode = '42501';
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;

revoke execute on function public.members_guard() from public, anon, authenticated;

create trigger members_guard
  before update on public.members
  for each row execute function public.members_guard();

-- ── Audit log (S-09) ─────────────────────────────────────────────────────

create table public.audit_log (
  id bigint generated always as identity primary key,
  occurred_at timestamptz not null default now(),
  -- Who: the auth user (null for server jobs), their member row, and the
  -- JWT role ('authenticated', 'service_role'), or the database session user
  -- (postgres) for SQL and cron.
  actor_auth_id uuid,
  actor_member_id uuid,
  actor_role text not null,
  action text not null check (action in ('INSERT', 'UPDATE', 'DELETE')),
  table_name text not null,
  row_id text,
  old_values jsonb,
  new_values jsonb
);
create index audit_log_occurred_idx on public.audit_log (occurred_at desc);
create index audit_log_row_idx on public.audit_log (table_name, row_id, occurred_at desc);

alter table public.audit_log enable row level security;
create policy "audit log: admins read" on public.audit_log
  for select to authenticated using ((select public.is_admin()));

-- Append-only, and only through the trigger below: no client (not even the
-- service role) can insert, edit or erase history.
revoke all on table public.audit_log from public, anon, authenticated, service_role;
grant select on table public.audit_log to authenticated, service_role;

create or replace function public.audit_row_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_old jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end;
  v_new jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end;
  v_uid uuid := auth.uid();
begin
  if tg_op = 'UPDATE' and v_old = v_new then
    return null; -- no-op update
  end if;
  insert into public.audit_log
    (actor_auth_id, actor_member_id, actor_role, action, table_name, row_id, old_values, new_values)
  values (
    v_uid,
    (select m.id from public.members m where v_uid is not null and m.auth_user_id = v_uid),
    coalesce(auth.jwt() ->> 'role', session_user::text),
    tg_op,
    tg_table_name,
    coalesce(v_new, v_old) ->> 'id',
    v_old,
    v_new
  );
  return null;
end $$;

revoke execute on function public.audit_row_change() from public, anon, authenticated;

create trigger members_audit
  after insert or update or delete on public.members
  for each row execute function public.audit_row_change();

create trigger facility_settings_audit
  after insert or update or delete on public.facility_settings
  for each row execute function public.audit_row_change();

-- ── Account linking (S-10) ───────────────────────────────────────────────
-- Contract with the app (auth-live-mode): no arguments, returns the caller's
-- member id. Links auth.uid() to the members row with the same email
-- (case-insensitive) when the email is verified, on an NCAT domain, and the
-- row isn't linked yet. Calling it again once linked returns the same id.
-- Errors: not_authenticated, email_not_verified, no_member, already_linked.

create or replace function public.claim_member() returns uuid
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
  v_confirmed_at timestamptz;
  v_member_id uuid;
  v_linked_to uuid;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;

  -- Already linked: idempotent.
  select m.id into v_member_id from public.members m where m.auth_user_id = v_uid;
  if v_member_id is not null then
    return v_member_id;
  end if;

  select u.email, u.email_confirmed_at into v_email, v_confirmed_at
  from auth.users u where u.id = v_uid;

  if v_confirmed_at is null then
    raise exception 'email_not_verified' using errcode = 'P0001';
  end if;
  if v_email is null or lower(v_email) !~ '^[^@[:space:]]+@(aggies\.)?ncat\.edu$' then
    raise exception 'no_member' using errcode = 'P0001';
  end if;

  -- Row lock: two accounts racing for one member can't both win.
  select m.id, m.auth_user_id into v_member_id, v_linked_to
  from public.members m
  where lower(m.email) = lower(v_email)
  for update;

  if v_member_id is null then
    raise exception 'no_member' using errcode = 'P0001';
  end if;
  if v_linked_to is not null then
    raise exception 'already_linked' using errcode = 'P0001';
  end if;

  update public.members m set auth_user_id = v_uid where m.id = v_member_id;
  return v_member_id;
end $$;

revoke execute on function public.claim_member() from public, anon;
grant execute on function public.claim_member() to authenticated;

-- ── NCAT-only sign-up (S-08) ─────────────────────────────────────────────
-- Auth "before user created" hook, enabled in config.toml (and in the
-- dashboard for hosted projects). Runs for email and OAuth (Azure) sign-ups.
-- Not security definer, per the Auth hooks docs; it reads no tables.

create or replace function public.hook_before_user_created(event jsonb) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  v_email text := lower(coalesce(event -> 'user' ->> 'email', ''));
begin
  if v_email ~ '^[^@[:space:]]+@(aggies\.)?ncat\.edu$' then
    return '{}'::jsonb;
  end if;
  return jsonb_build_object('error', jsonb_build_object(
    'http_code', 403,
    'message', 'Sign up with your NCAT email (@ncat.edu or @aggies.ncat.edu).'
  ));
end $$;

grant usage on schema public to supabase_auth_admin;
grant execute on function public.hook_before_user_created(jsonb) to supabase_auth_admin;
revoke execute on function public.hook_before_user_created(jsonb) from public, anon, authenticated;

-- ── Busy times: members only (S-07) ──────────────────────────────────────
-- Same calculation as 20261208010000_busy_times.sql, now plpgsql so it can
-- refuse non-members, plus two fixes that keep it in line with
-- src/lib/busy-times.ts:
--   * hours are truncated in UTC explicitly, not in the session time zone;
--   * slices that fall on today (a visit that started yesterday and ran past
--     midnight) are left out, like the client's excludeDate.

create or replace function public.busy_times(p_weekday int)
returns table (hour int, avg_people numeric)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not public.is_member() then
    raise exception 'not_member' using errcode = 'P0001';
  end if;

  return query
  with params as (
    select
      'America/New_York'::text as tz,
      date_trunc('day', now() at time zone 'America/New_York') as today_local,
      coalesce((select fs.auto_checkout_minutes from public.facility_settings fs limit 1), 180) as auto_minutes
  ),
  visits as (
    select
      c.checked_in_at as in_at,
      -- Unclosed visits count until the auto check-out would have closed them.
      coalesce(c.checked_out_at, c.checked_in_at + make_interval(mins => p.auto_minutes)) as out_at,
      p.tz,
      p.today_local
    from public.check_ins c, params p
    where c.checked_in_at >= (p.today_local - interval '28 days') at time zone p.tz
      and c.checked_in_at < p.today_local at time zone p.tz
  ),
  slices as (
    -- One row per (visit, UTC hour it touched). Campus hours are whole-hour
    -- offsets from UTC, so a UTC hour is exactly one local hour.
    select
      (b at time zone v.tz) as local_start,
      v.today_local,
      extract(epoch from least(v.out_at, b + interval '1 hour') - greatest(v.in_at, b)) / 3600.0 as person_hours
    from visits v,
      generate_series(date_trunc('hour', v.in_at, 'UTC'), v.out_at, interval '1 hour') as b
    where b < v.out_at
  ),
  per_date as (
    select
      s.local_start::date as local_date,
      date_part('hour', s.local_start)::int as local_hour,
      sum(s.person_hours) as people
    from slices s
    where s.person_hours > 0
      and s.local_start < s.today_local
      and date_part('dow', s.local_start)::int = p_weekday
    group by 1, 2
  ),
  dates as (
    select count(distinct pd.local_date) as n from per_date pd
  )
  select d.local_hour, round(sum(d.people) / nullif(max(dates.n), 0), 1)
  from per_date d, dates
  group by d.local_hour
  order by d.local_hour;
end
$$;

revoke execute on function public.busy_times(int) from public, anon;
grant execute on function public.busy_times(int) to authenticated;

-- ── Class spot counts: members only (S-07) ───────────────────────────────
-- Unchanged otherwise: ranges longer than 14 days return no rows.

create or replace function public.class_session_counts(p_from timestamptz, p_to timestamptz)
returns table (session_id uuid, booked int, waiting int)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not public.is_member() then
    raise exception 'not_member' using errcode = 'P0001';
  end if;

  return query
  select
    s.id,
    (count(*) filter (where b.status = 'booked'))::int,
    (count(*) filter (where b.status = 'waitlisted'))::int
  from public.class_sessions s
  left join public.bookings b on b.session_id = s.id
  where s.starts_at >= p_from and s.starts_at < p_to
    and p_to - p_from <= interval '14 days'
  group by s.id;
end
$$;

revoke execute on function public.class_session_counts(timestamptz, timestamptz) from public, anon;
grant execute on function public.class_session_counts(timestamptz, timestamptz) to authenticated;

-- ── Booking: rate limit + stable waitlist order ──────────────────────────
-- Same rules as 20261210000000_class_booking.sql, plus:
--   * 'rate_limited' after 20 booking calls per member per minute, through
--     public.rate_limit_hit() from 20261211000000_scan_hardening.sql;
--   * created_at uses clock_timestamp(), so several bookings made in one
--     transaction still queue in the order they were made.
-- Note: a call that raises rolls back its own rate-limit hit, so only calls
-- that get as far as a booking decision count toward the limit.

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

  if not public.rate_limit_hit('booking:' || v_member_id::text, 20, interval '1 minute') then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;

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
  values (p_session_id, v_member_id, v_status, clock_timestamp())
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

  if not public.rate_limit_hit('booking:' || v_member_id::text, 20, interval '1 minute') then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;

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
