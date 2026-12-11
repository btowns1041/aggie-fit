-- Class notifications: queue a waitlist promotion for a push sender.
--
-- A waitlisted member is promoted inside someone else's cancel_booking()
-- call, so the promoted member's app may not be open. This records each
-- promotion in notification_outbox. A server-side sender (not built yet; see
-- docs/notifications.md) reads unsent rows with the service role, sends an
-- Expo push to the member's devices and sets sent_at.
--
-- Class reminders are local notifications scheduled by the app; they need
-- nothing from the database.

create table public.notification_outbox (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references public.members (id) on delete cascade,
  kind text not null check (kind in ('waitlist_promoted')),
  session_id uuid not null references public.class_sessions (id) on delete cascade,
  created_at timestamptz not null default now(),
  -- Set by the sender once delivered (or given up on); null means pending.
  sent_at timestamptz
);

-- The sender's query: oldest unsent first.
create index notification_outbox_pending_idx on public.notification_outbox (created_at) where sent_at is null;
create index notification_outbox_member_idx on public.notification_outbox (member_id);

-- Server-only: RLS on with no policies, and no grants to app roles. Rows are
-- written by cancel_booking() (security definer) and read by the service role.
alter table public.notification_outbox enable row level security;
revoke all on table public.notification_outbox from public, anon, authenticated;

-- Same as 20261211020000_access_hardening.sql, plus the outbox insert when a
-- freed spot promotes someone.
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
  v_promoted_member uuid;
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
      < v_session.capacity
    returning b.member_id into v_promoted_member;

    if v_promoted_member is not null then
      insert into public.notification_outbox (member_id, kind, session_id)
      values (v_promoted_member, 'waitlist_promoted', p_session_id);
    end if;
  end if;
end
$$;

revoke execute on function public.cancel_booking(uuid) from public, anon;
grant execute on function public.cancel_booking(uuid) to authenticated;
