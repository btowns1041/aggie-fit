# Deploy runbook

**Nothing here has been run against a real project.** Treat the first deployment as a rehearsal on an empty project with fake data.

## Before you load real data

- [ ] Sign-in, `claim_member()`, members-only access, admin role, audit log and pgTAP tests are merged and passing (in progress).
- [ ] Staff-only Banner ID entry, rate limits, single-use QR codes, kiosk photo and secret rotation are merged (in progress).
- [ ] NCAT has answered the questions in [data handling](data-handling.md#questions-for-ncat-ferpa-and-policy).
- [ ] The placeholders in `SECURITY.md` and these docs are filled in.
- [ ] Multi-factor authentication is on for every Supabase, GitHub and Expo account with access.
- [ ] Separate Supabase projects for testing and production.

## Keys

| Value | Where it goes | Secret? |
|---|---|---|
| `EXPO_PUBLIC_DATA_MODE` | App environment (in progress; see `.env.example` once merged) | No |
| `EXPO_PUBLIC_SUPABASE_URL` | App environment | No |
| `EXPO_PUBLIC_SUPABASE_ANON_KEY` | App environment. Put the **publishable** key (`sb_publishable_…`) here | No |
| Service role / secret key | **Only** Edge Function secrets | **Yes** |
| Database password | A password manager | **Yes** |

- Anything named `EXPO_PUBLIC_*` is built into the app and readable by anyone who has it. Never give a secret that prefix.
- For local development use `.env.local` (ignored by git). For builds use EAS environment variables.
- The `check-in` function reads `SUPABASE_URL` and the project's **secret API key** (`sb_secret_…`) from `SUPABASE_SECRET_KEYS` (its `default` entry), which Supabase provides to hosted Edge Functions by default. You don't copy the key anywhere. Create a secret key under **Project Settings → API Keys** if the project has none.
- It does not use the legacy `service_role` key, which Supabase is deprecating in early 2027 ([API keys guide](https://supabase.com/docs/guides/api/api-keys)). Lookup order, in `supabase/functions/check-in/keys.ts`: `SUPABASE_SECRET_KEYS` → `SUPABASE_SECRET_KEY` (single key, e.g. the local CLI) → `SUPABASE_SERVICE_ROLE_KEY` **only** if `CHECKIN_ALLOW_LEGACY_SERVICE_ROLE=true` is also set. Leave that flag unset in production. With no usable key the function refuses to boot.
- Once the function is deployed and scanning works, disable the legacy keys in the dashboard.

## First deployment

1. Create the Supabase project. Choose the region NCAT approves.
2. **Enable pg_cron:** Dashboard → **Integrations → Cron** → enable. The second migration also runs `create extension if not exists pg_cron` and schedules the auto check-out.
3. Link the repository. If `supabase/config.toml` doesn't exist yet, run `npx supabase init` first.

   ```bash
   npx supabase login
   npx supabase link --project-ref <project-ref>
   ```

4. Test locally (needs Docker):

   ```bash
   npx supabase start
   npx supabase db reset
   ```

5. Review, then apply the migrations:

   ```bash
   npx supabase db push --dry-run
   ```

   ```bash
   npx supabase db push
   ```

6. Deploy the function. Keep JWT verification on (the default).

   ```bash
   npx supabase functions deploy check-in
   ```

   The function imports shared code from `src/lib/`. This has not been tried with a real deploy; confirm that it bundles.

7. In **Authentication**, restrict sign-up to the approved NCAT sign-in method, and set session limits ([kiosk deployment](kiosk-deployment.md#session-expiry-and-revocation)).
8. Create staff and kiosk accounts.

## Verify

```sql
-- The scheduled job exists and is running
select jobname, schedule, active from cron.job;
select status, start_time from cron.job_run_details order by start_time desc limit 5;

-- Row-level security is on for every table (expect no rows)
select tablename from pg_tables where schemaname = 'public' and not rowsecurity;
```

Then, with fake accounts: a student can't read another student's rows; a call to `check-in` without a token gets 401; a student token gets 403; a kiosk token succeeds. Run the **Security Advisor** in the dashboard.

## Later deployments

Merge only with CI green. Run `db push --dry-run` first and read it. Never edit an applied migration or change the schema in the dashboard; add a new migration. Back up before a destructive change.

## Rotating QR secrets

A built-in rotation feature is **in progress**. Until then, a project owner can run this in the SQL editor.

One member:

```sql
update public.member_qr_secrets
   set secret = encode(extensions.gen_random_bytes(32), 'hex'), rotated_at = now()
 where member_id = '<member id>';
```

Everyone (after a database leak):

```sql
update public.member_qr_secrets
   set secret = encode(extensions.gen_random_bytes(32), 'hex'), rotated_at = now();
```

Old codes stop working at once. Open apps must fetch the new secret (close and reopen the card screen). If a device was lost, **revoke its sessions first**, or it can simply fetch the new secret.

## Revoking sessions after a lost device

Follow [incident response](incident-response.md#lost-or-stolen-kiosk-or-staff-device) for a kiosk or staff tablet, and [lost student phone](incident-response.md#lost-or-stolen-student-phone) for a student.
