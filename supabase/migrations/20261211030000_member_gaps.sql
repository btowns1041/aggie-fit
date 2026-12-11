-- Closes two gaps left open by the 2026-12-11 hardening work.
--
-- G-02  A suspended (or expired) member can no longer read their QR secret,
--       so the app can't draw a check-in code for them, and can't reset it.
--       They still read their own members row, which is how the app knows to
--       show "see the front desk" instead of a code.
-- G-04  my_waitlist_positions(): the caller's own place on each waitlist.
--       RLS hides other members' bookings, so the app couldn't compute it.
--       Returns nothing about anyone else: only (session, position) pairs
--       for sessions where the caller is waitlisted.

-- ── G-02: QR secret only for active members ──────────────────────────────

drop policy "qr secret: owner only" on public.member_qr_secrets;
create policy "qr secret: active owner only" on public.member_qr_secrets
  for select to authenticated
  using (member_id = (select public.current_member_id()) and (select public.is_member()));

-- Same as 20261211000000_scan_hardening.sql, plus: a member who isn't active
-- can't reset their own code ('not_active'). Staff and admins must be active
-- to reset anyone's (is_staff() already requires it).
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
  if v_target = v_caller and not public.is_member() then
    raise exception 'not_active' using errcode = 'P0001';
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

-- ── G-04: the caller's own waitlist positions ────────────────────────────
-- Position = 1 + the number of waitlisted bookings for the same session made
-- before the caller's (created_at, then id to break ties), the same order
-- book_class() and cancel_booking() promote in. At most 100 sessions per call.

create or replace function public.my_waitlist_positions(p_session_ids uuid[])
returns table (session_id uuid, "position" int)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_member_id uuid;
begin
  if not public.is_member() then
    raise exception 'not_member' using errcode = 'P0001';
  end if;
  if p_session_ids is null or pg_catalog.cardinality(p_session_ids) > 100 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_member_id := public.current_member_id();

  return query
  select
    mine.session_id,
    (
      select count(*)::int + 1
      from public.bookings other
      where other.session_id = mine.session_id
        and other.status = 'waitlisted'
        and (other.created_at, other.id) < (mine.created_at, mine.id)
    )
  from public.bookings mine
  where mine.member_id = v_member_id
    and mine.status = 'waitlisted'
    and mine.session_id = any (p_session_ids);
end
$$;

revoke execute on function public.my_waitlist_positions(uuid[]) from public, anon;
grant execute on function public.my_waitlist_positions(uuid[]) to authenticated;
