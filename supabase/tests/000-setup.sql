-- Shared test helpers. Runs first (files run in name order) and is committed,
-- so every later file can use the `tests` schema. Each test file then runs
-- in its own transaction and rolls back.

create extension if not exists pgtap with schema extensions;

create schema if not exists tests;
grant usage on schema tests to anon, authenticated;
alter default privileges in schema tests grant execute on functions to anon, authenticated;

-- Fixed ids: auth user n = tests.uid(n), member n = tests.mid(n), and so on.
create or replace function tests.uid(n int) returns uuid language sql immutable as
  $$ select ('11111111-1111-4111-8111-' || lpad(n::text, 12, '0'))::uuid $$;
create or replace function tests.mid(n int) returns uuid language sql immutable as
  $$ select ('22222222-2222-4222-8222-' || lpad(n::text, 12, '0'))::uuid $$;
create or replace function tests.cid(n int) returns uuid language sql immutable as
  $$ select ('33333333-3333-4333-8333-' || lpad(n::text, 12, '0'))::uuid $$;
create or replace function tests.sid(n int) returns uuid language sql immutable as
  $$ select ('44444444-4444-4444-8444-' || lpad(n::text, 12, '0'))::uuid $$;

-- An auth.users row, as GoTrue would create it.
create or replace function tests.create_user(p_id uuid, p_email text, p_confirmed boolean default true)
returns uuid language sql as $$
  insert into auth.users (instance_id, id, aud, role, email, email_confirmed_at,
                          raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values ('00000000-0000-0000-0000-000000000000', p_id, 'authenticated', 'authenticated', p_email,
          case when p_confirmed then now() end,
          '{"provider":"email","providers":["email"]}', '{}', now(), now())
  returning id
$$;

-- Member n with a confirmed, linked account (auth user tests.uid(n)).
create or replace function tests.create_linked_member(
  n int, p_email text,
  p_role public.member_role default 'student',
  p_status public.member_status default 'active'
) returns uuid language plpgsql as $$
begin
  perform tests.create_user(tests.uid(n), p_email);
  insert into public.members (id, auth_user_id, banner_id, first_name, last_name, email, role, status)
  values (tests.mid(n), tests.uid(n), lpad(n::text, 9, '0'), 'Test', 'Member ' || n, p_email, p_role, p_status);
  return tests.mid(n);
end $$;

-- Clean slate plus the standard cast. Call as postgres at the top of a file.
--   1 student, 2 student, 3 suspended student, 10 staff, 20 admin,
--   99 signed-in account with no member row; class tests.cid(1).
create or replace function tests.setup_fixtures() returns void language plpgsql as $$
begin
  truncate public.members, public.classes, public.exercises, public.achievements,
           public.announcements, public.audit_log cascade;
  perform tests.create_linked_member(1, 't-student1@aggies.ncat.edu');
  perform tests.create_linked_member(2, 't-student2@aggies.ncat.edu');
  perform tests.create_linked_member(3, 't-suspended@aggies.ncat.edu', 'student', 'suspended');
  perform tests.create_linked_member(10, 't-staff@ncat.edu', 'staff');
  perform tests.create_linked_member(20, 't-admin@ncat.edu', 'admin');
  perform tests.create_user(tests.uid(99), 't-outsider@aggies.ncat.edu');
  insert into public.classes (id, name) values (tests.cid(1), 'Test Class');
  insert into public.exercises (name, muscle_group) values ('Test Squat', 'legs');
  insert into public.achievements (code, title, description) values ('test', 'Test', 'Test');
  insert into public.announcements (title, body, published_at, expires_at) values
    ('Live', 'Live announcement', now() - interval '1 hour', null),
    ('Expired', 'Old announcement', now() - interval '2 days', now() - interval '1 day');
  truncate public.audit_log;
end $$;

-- Act as a signed-in user. Call while the session role is postgres
-- (run `reset role;` first when switching users).
create or replace function tests.authenticate_as(p_uid uuid) returns void language plpgsql as $$
declare
  v_email text;
begin
  select u.email into v_email from auth.users u where u.id = p_uid;
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated', 'aud', 'authenticated', 'email', v_email)::text, true);
  perform set_config('request.jwt.claim.sub', p_uid::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

create or replace function tests.authenticate_as_anon() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('role', 'anon', true);
end $$;

-- Back to postgres with no JWT (call after `reset role;`).
create or replace function tests.clear_authentication() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
end $$;

grant execute on all functions in schema tests to anon, authenticated;

-- book_class / cancel_booking call public.rate_limit_hit(), which
-- 20261211000000_scan_hardening.sql (kiosk-hardening branch) creates. Until
-- that branch is merged, install an always-allow stand-in so the booking
-- tests can run. The real function is used whenever it exists.
do $$
begin
  if to_regprocedure('public.rate_limit_hit(text, integer, interval)') is null then
    create function public.rate_limit_hit(p_key text, p_limit int, p_window interval)
    returns boolean language sql volatile set search_path = '' as 'select true';
    revoke execute on function public.rate_limit_hit(text, integer, interval) from public, anon, authenticated;
    comment on function public.rate_limit_hit(text, integer, interval) is
      'TEST STUB from supabase/tests/000-setup.sql; the real one is in 20261211000000_scan_hardening.sql';
  end if;
end $$;

select plan(1);
select has_schema('tests', 'test helpers installed');
select * from finish();
