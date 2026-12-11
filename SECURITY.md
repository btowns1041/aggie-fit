# Security policy

Aggie Fit is a **prototype** for the N.C. A&T Campus Recreation Center. It is not affiliated with or endorsed by N.C. A&T, its Supabase backend has never been deployed, and it holds only fake data.

## Reporting a vulnerability

Please report privately. Do not open a public issue or pull request.

- **Contact:** `[SECURITY CONTACT EMAIL — owner to fill in]`
- If the repository has GitHub private vulnerability reporting turned on, you can also use **Security → Report a vulnerability**.

Include what you found, how to reproduce it, and what it lets someone do. Don't include real student data, and don't test against a live system or other people's accounts without written permission.

You can expect an acknowledgement within `[N business days — owner to fill in]`.

## Supported versions

| Version | Supported |
|---|---|
| Latest commit on `main` | Yes |
| Anything older | No |

There are no released builds yet.

## Security model in brief

**Roles.** A member is a `student`, `staff` or `kiosk`. An `admin` role is in progress.

**Database.** Every table has Postgres row-level security. Students read their own records; staff read members, check-ins and bookings. Students cannot write check-ins or bookings directly: check-ins are written by the `check-in` Edge Function, and bookings go through database functions.

**Keys.** The app is to ship only the Supabase publishable key, which is limited by row-level security. The service role (secret) key lives only in Edge Function secrets and bypasses row-level security.

**Check-in.** The in-app QR code is an HMAC over the member's internal ID and a 30-second window, signed with a per-member secret. It never contains the Banner ID. The function returns a first name, a result and the crowd count to the kiosk.

**Known limits today**

- Demo mode is not secure by design. Anyone can pick a demo student or open the kiosk, and demo QR secrets can be derived from the source code. Never use it to control access.
- A QR code can be reused for up to about 90 seconds (single-use codes are in progress).
- The printed card barcode never changes and can be copied (a photo check at the kiosk is in progress).
- Manual Banner ID entry is open to whoever is at the kiosk (staff-only entry is in progress).
- There are no rate limits and no audit log yet (both in progress).
- Any signed-in account can read the class schedule and crowd data, member or not (members-only access is in progress).

## Documentation

- [Threat model](docs/threat-model.md)
- [Data handling](docs/data-handling.md)
- [Kiosk deployment](docs/kiosk-deployment.md)
- [Deploy runbook](docs/deploy-runbook.md)
- [Incident response](docs/incident-response.md)

## Automated checks

CI runs typecheck, lint, tests, `npm audit` (fails on high or critical), a gitleaks secret scan and produces an SBOM. Dependabot proposes weekly updates. Never run `npm audit fix --force`: it would downgrade Expo to SDK 52.
