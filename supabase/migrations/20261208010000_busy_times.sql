-- Phase 3: "Usual busy times" and scheduled auto check-out.
--
-- busy_times(weekday) returns the average number of people inside for each
-- campus-local hour of that weekday, over the last 28 days (today excluded).
-- It mirrors src/lib/busy-times.ts: every visit contributes the fraction of
-- each hour it overlapped, summed per date, averaged over the dates that had
-- visits. Only aggregates leave the function; individual check-ins stay behind
-- RLS. The client trims the result to the day's open hours.

-- Range scans by time (the partial open-visit index doesn't cover closed visits).
create index if not exists check_ins_checked_in_at_idx on public.check_ins (checked_in_at);

create or replace function public.busy_times(p_weekday int)
returns table (hour int, avg_people numeric)
language sql
stable
security definer
set search_path = ''
as $$
  with params as (
    select
      'America/New_York'::text as tz,
      date_trunc('day', now() at time zone 'America/New_York') as today_local,
      coalesce((select auto_checkout_minutes from public.facility_settings limit 1), 180) as auto_minutes
  ),
  visits as (
    select
      c.checked_in_at as in_at,
      -- Unclosed visits count until the auto check-out would have closed them.
      coalesce(c.checked_out_at, c.checked_in_at + make_interval(mins => p.auto_minutes)) as out_at,
      p.tz
    from public.check_ins c, params p
    where c.checked_in_at >= (p.today_local - interval '28 days') at time zone p.tz
      and c.checked_in_at < p.today_local at time zone p.tz
  ),
  slices as (
    -- One row per (visit, UTC hour it touched). Campus hours are whole-hour
    -- offsets from UTC, so a UTC hour is exactly one local hour.
    select
      (b at time zone v.tz) as local_start,
      extract(epoch from least(v.out_at, b + interval '1 hour') - greatest(v.in_at, b)) / 3600.0 as person_hours
    from visits v,
      generate_series(date_trunc('hour', v.in_at), v.out_at, interval '1 hour') as b
    where b < v.out_at
  ),
  per_date as (
    select
      local_start::date as local_date,
      extract(hour from local_start)::int as local_hour,
      sum(person_hours) as people
    from slices
    where person_hours > 0
      and extract(dow from local_start)::int = p_weekday
    group by 1, 2
  ),
  dates as (
    select count(distinct local_date) as n from per_date
  )
  select d.local_hour as hour, round(sum(d.people) / nullif(max(dates.n), 0), 1) as avg_people
  from per_date d, dates
  group by d.local_hour
  order by d.local_hour;
$$;

revoke execute on function public.busy_times(int) from public, anon;
grant execute on function public.busy_times(int) to authenticated;

-- Auto check-out + occupancy refresh every 5 minutes, so the live count drops
-- people who never scanned out even when nobody is scanning.
create extension if not exists pg_cron;

select cron.schedule(
  'refresh-occupancy',
  '*/5 * * * *',
  $cron$ select public.refresh_occupancy(); $cron$
);
