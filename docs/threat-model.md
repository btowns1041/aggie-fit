# Threat model

Last reviewed: 2026-12-10. Review again before any real student data is loaded, and whenever sign-in, the kiosk or the database rules change.

**Status words:** *In place* means it is in the code on `main` (the database parts have never been run against a deployed project). *In progress* means it is being built and must be confirmed before launch.

## Assets

| Asset | Why it matters |
|---|---|
| Member records: name, Banner ID, NCAT email, card barcode, status | Student personal data; Banner ID and barcode can be used to impersonate someone |
| Visit history | Shows where a person was and when, and their routine |
| Bookings and workouts | Personal activity data |
| Per-member QR secrets | Let the holder generate that member's check-in codes |
| Supabase service role (secret) key | Full read and write access, bypassing row-level security |
| Staff, admin and kiosk accounts | Can read member data or record check-ins |
| Facility access and occupancy count | Only members should get in; the count should be right |

## Actors

| Actor | Trust |
|---|---|
| Student (member) | Own data only. May try to share access or jump a waitlist |
| Non-member (expired, suspended, or outside NCAT) | Wants to get in, or to read data |
| Front-desk staff | Can read member data; could misuse it |
| Admin (role in progress) | Manages roles and settings |
| Kiosk account (shared tablet) | Records check-ins. The device is physically exposed |
| Project owner / Supabase dashboard users | Can read and change everything |
| Internet attacker | Has the publishable key and the app code |
| Supply chain: npm packages, GitHub Actions, Expo/EAS, Supabase | Runs inside the build or hosts the data |

## Trust boundaries

```
 student phone ──(publishable key + user token)──▶ Supabase Auth / Data API ──RLS──▶ Postgres
 kiosk tablet  ──(kiosk or staff token)─────────▶ check-in Edge Function ──service role──▶ Postgres
 card / QR     ──(camera, untrusted input)──────▶ kiosk tablet
 GitHub        ──(CI, dependencies)─────────────▶ app builds
```

1. **Phone and tablet → Supabase.** Nothing the app says is trusted. Anyone can call the API with the publishable key, so row-level security and database functions are the real control.
2. **Edge Function → Postgres.** The function bypasses row-level security, so it must check the caller and the input itself. It checks that the caller is an active kiosk or staff account and bounds the input size.
3. **Physical world → kiosk.** Scanned codes and typed IDs are untrusted. The person holding a card may not be its owner.
4. **Kiosk tablet → bystanders.** The screen is visible to the line.
5. **Code and dependencies → builds.**

## Key risks and mitigations

| # | Risk | In place | In progress / still needed |
|---|---|---|---|
| 1 | Screenshot or relay of a QR code lets a friend in | 30-second window with ±1 window allowance; per-member HMAC | Single-use codes; member photo at the kiosk |
| 2 | Borrowed, lost or photographed OneCard | Suspended and expired members are refused | Member photo at the kiosk. Staff need a way to replace a barcode |
| 3 | Someone types another person's Banner ID | — | Staff-only manual entry; rate limits |
| 4 | Guessing barcodes or Banner IDs, or flooding the function | Kiosk or staff token required; input length limits | Rate limits; audit log with alerting |
| 5 | Stolen kiosk or staff tablet | Suspending the account blocks the function at once ([how](incident-response.md#lost-or-stolen-kiosk-or-staff-device)) | OS lockdown and device passcode ([kiosk deployment](kiosk-deployment.md)) |
| 6 | Student leaves the kiosk screen and uses the tablet | — | The kiosk screen has an **Exit** button. Guided Access stops leaving the app, not moving inside it. Exit should require staff |
| 7 | Student reads other students' data through the API | Row-level security on every table; aggregate-only functions for busy times and class counts | pgTAP tests proving each policy |
| 8 | Non-member signs up and reads schedule or crowd data | Email must be `ncat.edu` for a member row | Members-only policies; `claim_member()` linking a verified NCAT sign-in to a roster row |
| 9 | Someone claims another student's member record at first sign-in | — | `claim_member()` must match only a **verified** email from the sign-in provider. Test this |
| 10 | Staff misuse or over-broad staff rights. Staff can currently edit any member, including roles | Role checks require an active account | Admin role (only admins change roles); audit log; periodic staff review |
| 11 | Student's QR secret copied from their own device, or from a stolen signed-in phone | Secrets are in their own table, readable only by the owner | Secret rotation; session revocation procedure; store session tokens in secure storage |
| 12 | Service role key leaks | Used only inside the Edge Function; secret scanning in CI; `.env` files ignored | Move off the legacy `service_role` key (see [deploy runbook](deploy-runbook.md#keys)) |
| 13 | Occupancy or averages reveal one person's presence when few people are inside | Only counts and averages are shared | Decide whether to hide very small values |
| 14 | Vulnerable or malicious dependency or action | `npm ci` from the lockfile; audit gate; actions pinned to commit SHAs; Dependabot; SBOM | The gitleaks action downloads its scanner at run time (version pinned, not checksum pinned) |
| 15 | Demo mode used as if it were real | Demo data is fake | Production builds must run in live mode only (`EXPO_PUBLIC_DATA_MODE`, in progress) |

## Out of scope for now

Physical turnstiles or doors, payments, the NCAT card system (Transact/CBORD) integration, and the security of NCAT's identity provider.
