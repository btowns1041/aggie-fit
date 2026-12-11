# Aggie Fit backend (Supabase)

Postgres schema, row-level security and database functions for Aggie Fit,
plus the `check-in` Edge Function. Everything is in `migrations/`. Nothing is
changed by hand in the dashboard.

## Run it locally

You need Docker running. The CLI comes from npx.

```bash
cp supabase/.env.example supabase/.env   # test-only values; fill in Azure later
npx supabase start                       # first run pulls the images (several GB)
npx supabase db reset                    # re-applies migrations + seed.sql
npx supabase test db                     # runs supabase/tests/*.sql with pgTAP
```

`supabase start` and `db reset` read the `env(...)` values in `config.toml`
from the environment or `supabase/.env`. Never commit `supabase/.env`.

Seed accounts (local only; the password for all of them is `aggiefit-local-1`):

| Email | Role | Banner ID |
| --- | --- | --- |
| student1@aggies.ncat.edu | student | 000000001 |
| student2@aggies.ncat.edu | student | 000000002 |
| suspended@aggies.ncat.edu | student, suspended | 000000003 |
| staff1@ncat.edu | staff | 000000010 |
| admin1@ncat.edu | admin | 000000020 |
| kiosk1@ncat.edu | kiosk | 000000030 |
| unclaimed@aggies.ncat.edu | student, no account yet | 000000040 |

Sign-in needs a captcha token. Locally, `.env.example` uses Cloudflare
Turnstile's always-pass test secret.

## Tests

`supabase/tests/` runs in name order. `000-setup.sql` installs pgTAP and a
`tests` schema of helpers (`tests.authenticate_as(uid)`, fixed fixture ids,
`tests.setup_fixtures()`). Every other file runs in a transaction that rolls
back, and it builds its own data, so the seed doesn't affect results.

| File | Covers |
| --- | --- |
| 001-rls-students | What students, suspended members, accounts with no member row and anon can read and write |
| 002-staff-admin-audit | Staff vs admin rights on members, the column guard, audit log contents and that it is append-only |
| 003-claim-member | `claim_member()`: unverified, no match, non-NCAT, case-insensitive success, idempotent, already linked |
| 004-booking | Capacity, waitlist order, promotion on cancel, 7-day window, overlap, 5-class limit, rebooking, waitlist cap |
| 005-booking-rate-limit | `book_class` and `cancel_booking` call `rate_limit_hit('booking:<member>', 20, 1 minute)` and raise `rate_limited` |
| 006-class-session-counts | Counts, the 14-day cap, members only |
| 007-busy-times | A known dataset whose expected numbers come from `src/lib/busy-times.ts` |
| 008-hardening | Checks across the whole schema: empty `search_path` on every security definer function, no `anon` execute, RLS on every table, no `using (true)`, the sign-up hook |
| 009-member-gaps | Suspended and expired members get no QR secret and can't reset it; `my_waitlist_positions()` returns only the caller's own places |
| 010-notification-outbox | `cancel_booking` queues a `waitlist_promoted` row for the promoted member (and only then); app roles can't touch `notification_outbox` |
| 011-staff-dashboard | `staff_overview()` and `staff_member_search()`: only active staff and admins, the numbers, lookup edge cases; `scan_denials` is unreadable by app roles |

`000-setup.sql` creates an always-allow `public.rate_limit_hit` only if the
real one (from `20261211000000_scan_hardening.sql`) isn't there.

## Who can do what

All access is through the API as the `authenticated` role, decided by RLS
and by `security definer` functions. "Member" means a `members` row linked to
the signed-in account with `status = 'active'` (`public.is_member()`).

| | Anon | Signed in, not a member | Student (active) | Staff | Admin |
| --- | --- | --- | --- | --- | --- |
| Classes, schedule, crowd meter, settings, exercises, achievements | no | no | read | read | read |
| Announcements | no | no | live ones | all, manage | all, manage |
| `members` | no | no | own row | read all; edit names, card barcode, photo | everything, incl. insert/delete, role, status, email, Banner ID, account link |
| `check_ins` | no | no | own | read all | read all |
| `bookings` | no | no | own (changes only via functions) | read all | read all |
| `member_qr_secrets` | no | no | own (active only) | own (active only) | own (active only) |
| Workouts | no | no | own | own | own |
| Classes / sessions management | no | no | no | yes | yes |
| `facility_settings` update | no | no | no | yes (audited) | yes (audited) |
| `audit_log` | no | no | no | no | read only |
| `busy_times`, `class_session_counts`, `book_class`, `my_waitlist_positions` | no | refused (`not_member`) | yes | yes | yes |
| `claim_member()` | no | yes | yes (returns own id) | yes | yes |

Notes:

- Suspended or expired members are not members: they see their own row,
  check-ins and bookings, but none of the shared data. They can't read or
  reset their QR secret, so the app shows "see the front desk" instead of a
  check-in code (staff can still reset it for them).
- `my_waitlist_positions(session_ids uuid[])` returns `(session_id, position)`
  only for sessions where the caller is waitlisted, at most 100 ids per call.
  RLS hides other members' bookings, so the app can't count the line itself.
- Check-ins are written only by the `check-in` Edge Function, with the
  project's secret API key (`sb_secret_…`, which bypasses RLS like the legacy
  service role). See `functions/check-in/keys.ts`.
- Nobody can write `audit_log` directly, not even the service role. Triggers
  on `members` and `facility_settings` record who changed what (auth user,
  member, JWT role), the old and new values, and when.
- Kiosk accounts have no extra database rights. The kiosk works through the
  Edge Function.

## Linking an account to a member: `claim_member()`

Members are created by an admin (or imported) before the student signs up.
After signing in, the app calls `rpc('claim_member')`. It links the account to
the `members` row with the same email, ignoring case. It only does this when
the email is confirmed, the address is on `ncat.edu` or `aggies.ncat.edu`,
and the row isn't linked yet. It returns the member id, and calling it again
returns the same id. Errors: `not_authenticated`, `email_not_verified`,
`no_member`, `already_linked`.

## Auth settings (`config.toml`)

- Sign-up is open only to NCAT addresses. The `before_user_created` hook
  (`public.hook_before_user_created`) rejects other domains, for email and
  OAuth alike.
- Email confirmation is required. MFA (TOTP) is available.
- Turnstile captcha, explicit auth rate limits, 30-minute JWTs, and refresh
  token rotation with a 10 s reuse window.
- Microsoft Entra ID (Azure) provider stub, disabled until NCAT registers the
  app.

Hosted projects don't read `config.toml` automatically. Apply the same
settings in the dashboard, or with `supabase config push`, and enable the
`before_user_created` hook there.
