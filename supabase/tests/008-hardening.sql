-- Schema-wide guards (S-07, S-08, S-16): search paths, anon access, RLS,
-- the sign-up hook. These cover every function and table in public, so new
-- migrations are checked too.
set client_min_messages to warning;
begin;
select plan(14);

select is_empty(
  $$select p.oid::regprocedure::text from pg_proc p
     where p.pronamespace = 'public'::regnamespace and p.prosecdef
       and not coalesce('search_path=""' = any(p.proconfig), false)$$,
  'every security definer function in public pins an empty search_path');

select is_empty(
  $$select p.oid::regprocedure::text from pg_proc p
     where p.pronamespace = 'public'::regnamespace
       and has_function_privilege('anon', p.oid, 'execute')$$,
  'anon can execute no function in public');

select is_empty(
  $$select p.oid::regprocedure::text from pg_proc p
     where p.pronamespace = 'public'::regnamespace and p.prorettype = 'trigger'::regtype
       and has_function_privilege('authenticated', p.oid, 'execute')$$,
  'authenticated can execute no trigger function');

select is_empty(
  $$select c.relname from pg_class c
     where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and not c.relrowsecurity$$,
  'row-level security is on for every table in public');

select is_empty(
  $$select tablename || ': ' || policyname from pg_policies
     where schemaname = 'public' and (qual = 'true' or with_check = 'true')$$,
  'no policy in public is a blanket using (true)');

select ok(
  not has_table_privilege('authenticated', 'public.audit_log', 'insert')
  and not has_table_privilege('authenticated', 'public.audit_log', 'update')
  and not has_table_privilege('authenticated', 'public.audit_log', 'delete')
  and not has_table_privilege('service_role', 'public.audit_log', 'delete'),
  'audit_log is not writable by clients');

select has_trigger('public', 'members', 'members_audit', 'members changes are audited');
select has_trigger('public', 'facility_settings', 'facility_settings_audit', 'facility_settings changes are audited');
select has_trigger('public', 'members', 'members_guard', 'members column guard is installed');

-- Sign-up hook (S-08).
select is(public.hook_before_user_created('{"user": {"email": "new.student@aggies.ncat.edu"}}'),
  '{}'::jsonb, 'hook: @aggies.ncat.edu may sign up');
select is(public.hook_before_user_created('{"user": {"email": "Prof.X@NCAT.EDU"}}'),
  '{}'::jsonb, 'hook: @ncat.edu may sign up (any case)');
select is(public.hook_before_user_created('{"user": {"email": "someone@gmail.com"}}') -> 'error' ->> 'http_code',
  '403', 'hook: other domains are rejected with 403');
select is(public.hook_before_user_created('{"user": {"email": "x@ncat.edu.evil.com"}}') -> 'error' ->> 'http_code',
  '403', 'hook: look-alike domains are rejected');
select ok(
  has_function_privilege('supabase_auth_admin', 'public.hook_before_user_created(jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'public.hook_before_user_created(jsonb)', 'execute'),
  'hook: callable by Auth only');

select * from finish();
rollback;
