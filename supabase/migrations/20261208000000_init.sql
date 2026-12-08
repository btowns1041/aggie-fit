-- Aggie Fit: initial schema (Phase 1)
-- Members, check-ins, live occupancy, classes/bookings, workouts, announcements.
-- Row-level security: students see only their own rows; staff see everything;
-- check-ins are written only by the `check-in` Edge Function (service role).

create extension if not exists pgcrypto;

create type public.member_role as enum ('student', 'staff', 'kiosk');
create type public.member_status as enum ('active', 'suspended', 'expired');
create type public.checkin_method as enum ('card', 'app', 'manual');
create type public.booking_status as enum ('booked', 'waitlisted', 'cancelled', 'attended');

-- ── Members ──────────────────────────────────────────────────────────────
create table public.members (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid unique references auth.users (id) on delete set null,
  banner_id text not null unique check (banner_id ~ '^[0-9]{9}$'),
  card_barcode text unique check (card_barcode ~ '^[A-Z0-9]{4,32}$'),
  first_name text not null check (length(first_name) between 1 and 80),
  last_name text not null check (length(last_name) between 1 and 80),
  email text not null unique check (email ~* '@(aggies\.)?ncat\.edu$'),
  role public.member_role not null default 'student',
  status public.member_status not null default 'active',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Kept apart from members so the secret can never leak through a members query.
create table public.member_qr_secrets (
  member_id uuid primary key references public.members (id) on delete cascade,
  secret text not null default encode(gen_random_bytes(32), 'hex'),
  rotated_at timestamptz not null default now()
);

create or replace function public.create_qr_secret() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.member_qr_secrets (member_id) values (new.id) on conflict do nothing;
  return new;
end $$;

create trigger members_create_qr_secret
  after insert on public.members
  for each row execute function public.create_qr_secret();

-- Helpers used by RLS policies. security definer avoids recursive RLS on members.
create or replace function public.current_member_id() returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.members where auth_user_id = auth.uid()
$$;

create or replace function public.is_staff() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.members where auth_user_id = auth.uid() and role = 'staff' and status = 'active')
$$;

-- ── Facility settings & live status ──────────────────────────────────────
create table public.facility_settings (
  id boolean primary key default true check (id), -- single row
  capacity int not null default 120 check (capacity > 0),
  auto_checkout_minutes int not null default 180 check (auto_checkout_minutes between 30 and 720)
);
insert into public.facility_settings default values;

-- One row the app subscribes to with Realtime, so students see the crowd meter
-- move without being able to read anyone's check-ins.
create table public.facility_status (
  id boolean primary key default true check (id),
  occupancy int not null default 0 check (occupancy >= 0),
  updated_at timestamptz not null default now()
);
insert into public.facility_status default values;

-- ── Check-ins ────────────────────────────────────────────────────────────
create table public.check_ins (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references public.members (id) on delete cascade,
  checked_in_at timestamptz not null default now(),
  checked_out_at timestamptz,
  method public.checkin_method not null,
  scanned_by uuid references public.members (id) on delete set null,
  check (checked_out_at is null or checked_out_at >= checked_in_at)
);
create index check_ins_member_idx on public.check_ins (member_id, checked_in_at desc);
create index check_ins_open_idx on public.check_ins (checked_in_at) where checked_out_at is null;
-- At most one open visit per member; makes double scans race-safe.
create unique index check_ins_one_open_visit on public.check_ins (member_id) where checked_out_at is null;

-- Closes visits past the auto check-out time and refreshes facility_status.
-- Run from the Edge Function and on a schedule (pg_cron, Phase 3).
create or replace function public.refresh_occupancy() returns int
language plpgsql security definer set search_path = public as $$
declare
  limit_minutes int;
  current_count int;
begin
  select auto_checkout_minutes into limit_minutes from public.facility_settings;
  update public.check_ins
     set checked_out_at = checked_in_at + make_interval(mins => limit_minutes)
   where checked_out_at is null
     and checked_in_at < now() - make_interval(mins => limit_minutes);
  select count(*) into current_count from public.check_ins where checked_out_at is null;
  update public.facility_status set occupancy = current_count, updated_at = now();
  return current_count;
end $$;
revoke execute on function public.refresh_occupancy() from public, anon, authenticated;

create or replace function public.check_ins_changed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.facility_status
     set occupancy = (select count(*) from public.check_ins where checked_out_at is null),
         updated_at = now();
  return null;
end $$;

create trigger check_ins_update_occupancy
  after insert or update or delete on public.check_ins
  for each statement execute function public.check_ins_changed();

-- ── Announcements ────────────────────────────────────────────────────────
create table public.announcements (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(title) between 1 and 120),
  body text not null check (length(body) <= 2000),
  published_at timestamptz not null default now(),
  expires_at timestamptz,
  created_by uuid references public.members (id) on delete set null
);

-- ── Classes & bookings (Phase 4) ─────────────────────────────────────────
create table public.classes (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  description text,
  category text not null default 'general',
  default_capacity int not null default 20 check (default_capacity > 0)
);

create table public.class_sessions (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.classes (id) on delete cascade,
  instructor text not null,
  room text not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null check (ends_at > starts_at),
  capacity int not null check (capacity > 0),
  cancelled boolean not null default false
);
create index class_sessions_starts_idx on public.class_sessions (starts_at);

create table public.bookings (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.class_sessions (id) on delete cascade,
  member_id uuid not null references public.members (id) on delete cascade,
  status public.booking_status not null default 'booked',
  created_at timestamptz not null default now(),
  unique (session_id, member_id)
);
create index bookings_session_idx on public.bookings (session_id, status, created_at);

-- ── Workouts (Phase 5) ───────────────────────────────────────────────────
create table public.exercises (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  muscle_group text not null
);

create table public.workouts (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references public.members (id) on delete cascade,
  started_at timestamptz not null default now(),
  notes text check (length(notes) <= 2000)
);
create index workouts_member_idx on public.workouts (member_id, started_at desc);

create table public.workout_sets (
  id uuid primary key default gen_random_uuid(),
  workout_id uuid not null references public.workouts (id) on delete cascade,
  exercise_id uuid not null references public.exercises (id),
  set_number int not null check (set_number > 0),
  reps int check (reps >= 0),
  weight_lbs numeric(6, 1) check (weight_lbs >= 0)
);
create index workout_sets_workout_idx on public.workout_sets (workout_id);

create table public.achievements (
  code text primary key,
  title text not null,
  description text not null
);

create table public.member_achievements (
  member_id uuid not null references public.members (id) on delete cascade,
  achievement_code text not null references public.achievements (code),
  earned_at timestamptz not null default now(),
  primary key (member_id, achievement_code)
);

-- ── Row-level security ───────────────────────────────────────────────────
alter table public.members enable row level security;
alter table public.member_qr_secrets enable row level security;
alter table public.facility_settings enable row level security;
alter table public.facility_status enable row level security;
alter table public.check_ins enable row level security;
alter table public.announcements enable row level security;
alter table public.classes enable row level security;
alter table public.class_sessions enable row level security;
alter table public.bookings enable row level security;
alter table public.exercises enable row level security;
alter table public.workouts enable row level security;
alter table public.workout_sets enable row level security;
alter table public.achievements enable row level security;
alter table public.member_achievements enable row level security;

create policy "members: read self or staff" on public.members
  for select to authenticated using (auth_user_id = auth.uid() or public.is_staff());
create policy "members: staff manage" on public.members
  for all to authenticated using (public.is_staff()) with check (public.is_staff());

create policy "qr secret: owner only" on public.member_qr_secrets
  for select to authenticated using (member_id = public.current_member_id());

create policy "settings: read" on public.facility_settings for select to authenticated using (true);
create policy "settings: staff update" on public.facility_settings
  for update to authenticated using (public.is_staff()) with check (public.is_staff());
create policy "status: read" on public.facility_status for select to authenticated using (true);

-- No insert/update policy: only the Edge Function (service role) writes check-ins.
create policy "check_ins: read own or staff" on public.check_ins
  for select to authenticated using (member_id = public.current_member_id() or public.is_staff());

create policy "announcements: read live" on public.announcements
  for select to authenticated
  using ((published_at <= now() and (expires_at is null or expires_at > now())) or public.is_staff());
create policy "announcements: staff manage" on public.announcements
  for all to authenticated using (public.is_staff()) with check (public.is_staff());

create policy "classes: read" on public.classes for select to authenticated using (true);
create policy "classes: staff manage" on public.classes
  for all to authenticated using (public.is_staff()) with check (public.is_staff());
create policy "sessions: read" on public.class_sessions for select to authenticated using (true);
create policy "sessions: staff manage" on public.class_sessions
  for all to authenticated using (public.is_staff()) with check (public.is_staff());

-- Booking and waitlist changes go through a function in Phase 4; students read their own.
create policy "bookings: read own or staff" on public.bookings
  for select to authenticated using (member_id = public.current_member_id() or public.is_staff());

create policy "exercises: read" on public.exercises for select to authenticated using (true);
create policy "achievements: read" on public.achievements for select to authenticated using (true);
create policy "member achievements: read own" on public.member_achievements
  for select to authenticated using (member_id = public.current_member_id() or public.is_staff());

create policy "workouts: own" on public.workouts
  for all to authenticated
  using (member_id = public.current_member_id())
  with check (member_id = public.current_member_id());
create policy "workout sets: own" on public.workout_sets
  for all to authenticated
  using (exists (select 1 from public.workouts w where w.id = workout_id and w.member_id = public.current_member_id()))
  with check (exists (select 1 from public.workouts w where w.id = workout_id and w.member_id = public.current_member_id()));

-- Live crowd meter
alter publication supabase_realtime add table public.facility_status;
