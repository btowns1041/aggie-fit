-- claim_member(): linking a signed-in account to its members row (S-10).
set client_min_messages to warning;
begin;
select plan(20);
select tests.setup_fixtures();

-- Member 50 has no account yet. Accounts 51 and 52 use the same address in
-- different case; 53 hasn't confirmed; 54 has no member row; 55 isn't NCAT.
insert into public.members (id, banner_id, first_name, last_name, email) values
  (tests.mid(50), '000000050', 'Claim', 'Me', 'claim.me@aggies.ncat.edu'),
  (tests.mid(53), '000000053', 'Not', 'Verified', 'unverified@aggies.ncat.edu');
select tests.create_user(tests.uid(51), 'Claim.Me@Aggies.NCAT.edu');
select tests.create_user(tests.uid(52), 'CLAIM.ME@aggies.ncat.edu');
select tests.create_user(tests.uid(53), 'unverified@aggies.ncat.edu', false);
select tests.create_user(tests.uid(54), 'nobody@aggies.ncat.edu');
select tests.create_user(tests.uid(55), 'someone@gmail.com');

-- Contract with the app: no arguments, security definer, empty search_path,
-- authenticated only.
select ok((select prosecdef from pg_proc where oid = 'public.claim_member()'::regprocedure),
  'claim_member is security definer');
select ok((select 'search_path=""' = any(proconfig) from pg_proc where oid = 'public.claim_member()'::regprocedure),
  'claim_member pins an empty search_path');
select ok(has_function_privilege('authenticated', 'public.claim_member()', 'execute'), 'authenticated may call claim_member');
select ok(not has_function_privilege('anon', 'public.claim_member()', 'execute'), 'anon may not call claim_member');

-- Not signed in at all (postgres, no JWT).
select tests.clear_authentication();
select throws_ok($$select public.claim_member()$$, 'P0001', 'not_authenticated', 'no JWT: not_authenticated');

-- Unverified email.
select tests.authenticate_as(tests.uid(53));
select throws_ok($$select public.claim_member()$$, 'P0001', 'email_not_verified', 'unconfirmed email: email_not_verified');
reset role;
select is((select auth_user_id from public.members where id = tests.mid(53)), null::uuid, 'unconfirmed email: row stays unlinked');

-- No matching member.
select tests.authenticate_as(tests.uid(54));
select throws_ok($$select public.claim_member()$$, 'P0001', 'no_member', 'no matching member: no_member');

-- Non-NCAT address.
reset role;
select tests.authenticate_as(tests.uid(55));
select throws_ok($$select public.claim_member()$$, 'P0001', 'no_member', 'non-NCAT email: no_member');

-- Success, matching email case-insensitively.
reset role;
select tests.authenticate_as(tests.uid(51));
select is(public.claim_member(), tests.mid(50), 'verified NCAT email: returns the member id');
select is(public.claim_member(), tests.mid(50), 'calling again is idempotent');
select ok(public.is_member(), 'linked account is now a member');
select is((select count(*) from public.classes), 1::bigint, 'linked account can read classes');
reset role;
select is((select auth_user_id from public.members where id = tests.mid(50)), tests.uid(51), 'members row now points at the account');
select results_eq(
  $$select actor_auth_id, action, old_values ->> 'auth_user_id', new_values ->> 'auth_user_id'
      from public.audit_log where row_id = tests.mid(50)::text and action = 'UPDATE'$$,
  $$values (tests.uid(51), 'UPDATE', null::text, tests.uid(51)::text)$$,
  'the link is in the audit log');

-- A second account with the same address can't take it over.
select tests.authenticate_as(tests.uid(52));
select throws_ok($$select public.claim_member()$$, 'P0001', 'already_linked', 'second account: already_linked');
reset role;
select is((select auth_user_id from public.members where id = tests.mid(50)), tests.uid(51), 'link unchanged after the attempt');

-- An already-linked seed member gets their own id back.
select tests.authenticate_as(tests.uid(1));
select is(public.claim_member(), tests.mid(1), 'already-linked member gets their id');

-- A student can't use the members table to link themselves instead.
reset role;
select tests.authenticate_as(tests.uid(54));
select results_eq(
  $$with u as (update public.members set auth_user_id = tests.uid(54) where id = tests.mid(53) returning 1) select count(*) from u$$,
  $$values (0::bigint)$$, 'linking through a direct update is not possible');
reset role;
select is((select auth_user_id from public.members where id = tests.mid(53)), null::uuid, 'row still unlinked');

select * from finish();
rollback;
