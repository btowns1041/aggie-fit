-- Staff dashboard: usage numbers and member lookup for Campus Rec staff.
--
--   scan_denials             every denied kiosk scan and its reason, written by
--                            the check-in Edge Function (service role). No
--                            member id: the dashboard only needs counts.
--   staff_overview()         raw aggregates as jsonb; src/lib/staff-stats.ts
--                            (summarizeStaffStats) derives what the screen shows.
--                            Definitions match aggregateCheckIns / aggregateClasses
--                            / aggregateDenials there; keep the two in step.
--   staff_member_search(q)   name or Banner ID prefix lookup, 20 rows at most.
--
-- Both functions are security definer and raise not_staff unless the caller
-- is an active staff or admin member (public.is_staff()). Students can still
-- read only their own check-ins and bookings.

-- ── Denied scans ─────────────────────────────────────────────────────────

create table public.scan_denials (
  id uuid primary key default gen_random_uuid(),
  occurred_at timestamptz not null default now(),
  -- src/lib/checkin.ts DenyReason
  reason text not null check (reason in
    ('not_found', 'suspended', 'expired', 'gym_closed', 'code_expired', 'code_used', 'invalid_code')),
  method public.checkin_method not null,
  scanned_by uuid references public.members (id) on delete set null
);
create index scan_denials_occurred_idx on public.scan_denials (occurred_at desc);

-- RLS on with no policies: clients read it only through staff_overview().
alter table public.scan_denials enable row level security;
revoke all on table public.scan_denials from public, anon, authenticated;
grant select, insert on table public.scan_denials to service_role;

-- ── Overview ─────────────────────────────────────────────────────────────
-- Dates are campus (America/New_York) dates.
--   daily            check-ins per day, the 28 days ending today
--   today_hours      today's arrivals per campus hour (hours with none left out)
--   unique_this_week distinct members checked in since Monday
--   classes          per class name, sessions that ran (not cancelled) in the
--                    28 days before today: capacity, booked spots (booked or
--                    attended) and attended spots. A booking counts as
--                    attended when marked so, or when the member checked in
--                    from 30 minutes before the start until the end.
--   denials          denied scans per reason, the 28 days ending today

create or replace function public.staff_overview()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_tz constant text := 'America/New_York';
  v_today date := (now() at time zone 'America/New_York')::date;
  v_first date := v_today - 27;
  v_week date := v_today - (extract(isodow from v_today)::int - 1);
  v_from timestamptz := v_first::timestamp at time zone 'America/New_York';
  v_today_start timestamptz := v_today::timestamp at time zone 'America/New_York';
  v_class_from timestamptz := (v_today - 28)::timestamp at time zone 'America/New_York';
  v_result jsonb;
begin
  if not public.is_staff() then
    raise exception 'not_staff' using errcode = 'P0001';
  end if;

  with arrivals as (
    select c.member_id, (c.checked_in_at at time zone v_tz) as local_at
    from public.check_ins c
    where c.checked_in_at >= v_from and c.checked_in_at <= now()
  ),
  per_day as (
    select a.local_at::date as day, count(*)::int as n from arrivals a group by 1
  ),
  today_hours as (
    select extract(hour from a.local_at)::int as hour, count(*)::int as n
    from arrivals a
    where a.local_at::date = v_today
    group by 1
  ),
  class_rows as (
    select
      cl.name,
      count(*)::int as sessions,
      sum(s.capacity)::int as capacity,
      sum(b.booked)::int as booked,
      sum(b.attended)::int as attended
    from public.class_sessions s
    join public.classes cl on cl.id = s.class_id
    cross join lateral (
      select
        count(*) as booked,
        count(*) filter (where bk.status = 'attended' or exists (
          select 1 from public.check_ins c
          where c.member_id = bk.member_id
            and c.checked_in_at >= s.starts_at - interval '30 minutes'
            and c.checked_in_at <= s.ends_at
        )) as attended
      from public.bookings bk
      where bk.session_id = s.id and bk.status in ('booked', 'attended')
    ) b
    where not s.cancelled
      and s.starts_at >= v_class_from
      and s.ends_at <= v_today_start
    group by cl.name
  ),
  denial_rows as (
    select d.reason, count(*)::int as n
    from public.scan_denials d
    where d.occurred_at >= v_from and d.occurred_at <= now()
    group by d.reason
  )
  select jsonb_build_object(
    'today', to_char(v_today, 'YYYY-MM-DD'),
    'week_start', to_char(v_week, 'YYYY-MM-DD'),
    'daily', (
      select jsonb_agg(jsonb_build_object('date', to_char(g.day, 'YYYY-MM-DD'), 'check_ins', coalesce(p.n, 0)) order by g.day)
      from generate_series(v_first, v_today, interval '1 day') as g(day)
      left join per_day p on p.day = g.day::date
    ),
    'today_hours', coalesce(
      (select jsonb_agg(jsonb_build_object('hour', h.hour, 'check_ins', h.n) order by h.hour) from today_hours h),
      '[]'::jsonb),
    'unique_this_week', (select count(distinct a.member_id) from arrivals a where a.local_at::date >= v_week),
    'classes', coalesce(
      (select jsonb_agg(jsonb_build_object(
          'name', r.name, 'sessions', r.sessions, 'capacity', r.capacity, 'booked', r.booked, 'attended', r.attended)
        order by r.name) from class_rows r),
      '[]'::jsonb),
    'denials', coalesce(
      (select jsonb_agg(jsonb_build_object('reason', d.reason, 'count', d.n) order by d.reason) from denial_rows d),
      '[]'::jsonb)
  ) into v_result;

  return v_result;
end
$$;

revoke execute on function public.staff_overview() from public, anon;
grant execute on function public.staff_overview() to authenticated;

-- ── Member lookup ────────────────────────────────────────────────────────
-- Same rules as parseMemberQuery() in src/lib/staff-stats.ts: 3–9 digits
-- search Banner IDs by prefix; 2–80 other characters search "first last"
-- (case-insensitive, LIKE wildcards in the query are matched literally).
-- Anything else returns no rows.

create or replace function public.staff_member_search(p_query text)
returns table (
  id uuid,
  first_name text,
  last_name text,
  banner_id text,
  role public.member_role,
  status public.member_status,
  last_visit_at timestamptz,
  checked_in boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_q text := regexp_replace(btrim(coalesce(p_query, '')), '\s+', ' ', 'g');
  v_banner boolean;
  v_pattern text;
  v_auto_minutes int;
begin
  if not public.is_staff() then
    raise exception 'not_staff' using errcode = 'P0001';
  end if;

  v_banner := v_q ~ '^[0-9]+$';
  if v_banner then
    if length(v_q) < 3 or length(v_q) > 9 then return; end if;
    v_pattern := v_q || '%';
  else
    if length(v_q) < 2 or length(v_q) > 80 then return; end if;
    v_pattern := '%' || replace(replace(replace(lower(v_q), '\', '\\'), '%', '\%'), '_', '\_') || '%';
  end if;
  v_auto_minutes := coalesce((select fs.auto_checkout_minutes from public.facility_settings fs limit 1), 180);

  return query
  select
    m.id, m.first_name, m.last_name, m.banner_id, m.role, m.status,
    v.last_visit_at,
    coalesce(v.open_since > now() - make_interval(mins => v_auto_minutes), false)
  from public.members m
  left join lateral (
    select
      max(c.checked_in_at) as last_visit_at,
      max(c.checked_in_at) filter (where c.checked_out_at is null) as open_since
    from public.check_ins c
    where c.member_id = m.id and c.checked_in_at <= now()
  ) v on true
  where case
    when v_banner then m.banner_id like v_pattern
    else lower(m.first_name || ' ' || m.last_name) like v_pattern
  end
  order by m.last_name, m.first_name, m.banner_id
  limit 20;
end
$$;

revoke execute on function public.staff_member_search(text) from public, anon;
grant execute on function public.staff_member_search(text) to authenticated;
