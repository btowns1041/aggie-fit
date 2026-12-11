-- Aggie Fit: kiosk scan-in hardening (security review 2026-12-10).
--   S-04  public.rate_limit_hit(): fixed-window rate limits, service_role only
--   S-05  member_qr_secrets.last_used_window + consume_qr_window(): single-use QR codes
--   S-06  members.photo_url: shown at the desk so staff can match faces
--   S-11  rotate_qr_secret(): a member resets their own code; staff reset anyone's
--
-- Every function here is security definer with an empty search_path, so every
-- name is schema-qualified. NOT YET RUN against Postgres (none was available
-- when this was written): run `supabase db reset` and the pgTAP tests first.

-- ── S-04: rate limits ────────────────────────────────────────────────────
-- One row per key (e.g. 'checkin:scan:<scanner member id>'). No RLS policies:
-- only rate_limit_hit() touches it.
create table public.rate_limits (
  key text primary key check (length(key) between 1 and 200),
  window_start timestamptz not null,
  hits int not null check (hits >= 0)
);
alter table public.rate_limits enable row level security;
revoke all on table public.rate_limits from public, anon, authenticated;

-- Counts one hit against p_key. Returns true while the key is within p_limit
-- hits in the current window of length p_window, false once it is over.
-- The insert … on conflict do update takes the row lock for p_key, so
-- concurrent calls for the same key are counted one after another (atomic
-- per key) and calls for different keys never wait on each other.
--
-- CONTRACT: db-hardening calls this from book_class / cancel_booking. Keep the
-- signature (text, int, interval) → boolean.
create or replace function public.rate_limit_hit(p_key text, p_limit int, p_window interval)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_hits int;
begin
  if p_key is null or length(p_key) not between 1 and 200 then
    raise exception 'rate_limit_hit: invalid key' using errcode = '22023';
  end if;
  if p_limit is null or p_limit < 1 then
    raise exception 'rate_limit_hit: limit must be positive' using errcode = '22023';
  end if;
  if p_window is null or p_window <= interval '0' then
    raise exception 'rate_limit_hit: window must be positive' using errcode = '22023';
  end if;

  insert into public.rate_limits as r (key, window_start, hits)
  values (p_key, v_now, 1)
  on conflict (key) do update
    set window_start = case when r.window_start <= v_now - p_window then v_now else r.window_start end,
        hits         = case when r.window_start <= v_now - p_window then 1 else r.hits + 1 end
  returning r.hits into v_hits;

  return v_hits <= p_limit;
end
$$;

-- Functions are executable by PUBLIC by default, and Supabase also grants new
-- public-schema functions to anon and authenticated: revoke all three.
revoke execute on function public.rate_limit_hit(text, int, interval) from public, anon, authenticated;
grant execute on function public.rate_limit_hit(text, int, interval) to service_role;

-- Old windows are dead weight; a scheduled job can call this (pg_cron).
create or replace function public.prune_rate_limits(p_older_than interval default interval '1 day')
returns int
language sql
security definer
set search_path = ''
as $$
  with gone as (
    delete from public.rate_limits where window_start < pg_catalog.now() - p_older_than returning 1
  )
  select count(*)::int from gone
$$;
revoke execute on function public.prune_rate_limits(interval) from public, anon, authenticated;
grant execute on function public.prune_rate_limits(interval) to service_role;

-- ── S-05: single-use QR codes ────────────────────────────────────────────
-- The last 30-second window whose code the kiosk accepted. A token whose
-- window is at or below it is rejected as code_used.
alter table public.member_qr_secrets add column last_used_window bigint;

-- Atomically spends p_window for p_member_id. Returns false when that window
-- or a later one was already accepted. The conditional update locks the row,
-- so two kiosks scanning the same code at once cannot both succeed.
create or replace function public.consume_qr_window(p_member_id uuid, p_window bigint)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  update public.member_qr_secrets
     set last_used_window = p_window
   where member_id = p_member_id
     and (last_used_window is null or last_used_window < p_window);
  return found;
end
$$;
revoke execute on function public.consume_qr_window(uuid, bigint) from public, anon, authenticated;
grant execute on function public.consume_qr_window(uuid, bigint) to service_role;

-- ── S-06: member photo for the desk ──────────────────────────────────────
-- A card barcode is a fixed ID and can be copied; the photo is the check.
-- Only the check-in Edge Function returns it, with the first name, on a
-- successful or duplicate scan. https only, so the kiosk never loads mixed content.
alter table public.members
  add column photo_url text check (photo_url is null or (photo_url ~ '^https://' and length(photo_url) <= 2048));

-- ── S-11: QR secret rotation ─────────────────────────────────────────────
-- p_member_id null = the caller's own secret. Staff may rotate anyone's.
-- Every code drawn with the old secret stops verifying immediately.
create or replace function public.rotate_qr_secret(p_member_id uuid default null)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_caller uuid := public.current_member_id();
  v_target uuid := coalesce(p_member_id, v_caller);
  -- Two v4 UUIDs: 244 random bits from the core gen_random_uuid(), so this
  -- does not depend on which schema pgcrypto is installed in.
  v_secret text := pg_catalog.replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  if v_caller is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if v_target <> v_caller and not public.is_staff() then
    raise exception 'only staff can reset another member''s code' using errcode = '42501';
  end if;
  if not exists (select 1 from public.members where id = v_target) then
    raise exception 'member not found' using errcode = 'P0002';
  end if;
  if not public.rate_limit_hit('qr:rotate:' || v_caller::text, 10, interval '1 hour') then
    raise exception 'too many code resets, try again later' using errcode = 'P0001', hint = 'rate_limited';
  end if;

  insert into public.member_qr_secrets as s (member_id, secret, rotated_at)
  values (v_target, v_secret, pg_catalog.now())
  on conflict (member_id) do update
    set secret = excluded.secret, rotated_at = excluded.rotated_at;
end
$$;
revoke execute on function public.rotate_qr_secret(uuid) from public, anon;
grant execute on function public.rotate_qr_secret(uuid) to authenticated;
