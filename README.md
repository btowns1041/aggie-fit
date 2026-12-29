# Aggie Fit

A gym app prototype for the N.C. A&T Campus Recreation Center. Students check in with their **Aggie OneCard**: either the physical card's barcode or a rotating QR code in the app. A front-desk kiosk scans both.

> Prototype for a pitch to Campus Rec. All student data is fake. Not affiliated with or endorsed by N.C. A&T.

## Run it

```bash
npm install
cp .env.example .env.local   # EXPO_PUBLIC_DATA_MODE=demo for the sample data
npx expo start               # press w for web, i for iOS simulator, a for Android
```

- **Phone:** scan the QR code in the terminal with Expo Go.
- **Kiosk:** open the app on an iPad or tablet → **Open Kiosk Scanner** (demo mode only).
- Simulators have no camera, so the kiosk shows **Demo · simulate a scan** buttons.

**Data modes.** `EXPO_PUBLIC_DATA_MODE` decides where data comes from. It is read in one place, [`src/data/data-mode.ts`](src/data/data-mode.ts):

| Value | What you get |
|---|---|
| `demo` | In-memory sample students and the demo kiosk. No sign-in. For pitches only. |
| `supabase` | Real sign-in (NCAT Microsoft and/or an emailed code) against your Supabase project. No demo screens. |
| not set | Development builds fall back to demo and show a warning. **Production builds show a configuration error and stop.** |

Demo Banner IDs and card numbers start with `000`, so they can never match a real NCAT ID (those start with `950`).

## Demo script (2 minutes)

1. **Welcome:** pick **Jordan Smith**. The home screen shows today's real Campus Rec hours (or "Open for the demo" outside them: the demo gym never closes, so scanning always works), the live crowd meter, and **Usual busy times**: average crowd by hour from 4 weeks of (simulated) check-ins, with today's live count compared to normal. Tap a bar, switch days, or show it as a list.
2. **Classes:** pick a day and tap **Book**. The class shows up under *Your classes* and as *Up next* on Today. Tap **Waitlist** on a full class (Lunch Spin is usually full) to get a place in line; cancelling a booked spot moves the next person in. The demo timetable is made up and follows the regular semester hours, even during finals and breaks. After your first booking the app offers a reminder 1 hour before each class (a switch at the bottom of Classes turns them off). In the demo, about 8 seconds after you join a waitlist another student "cancels" and a banner says you got the spot. See [docs/notifications.md](docs/notifications.md).
3. **My Card:** the QR code changes every 30 s. A screenshot stops working, so members can't share it.
4. **Kiosk:** hold Jordan's code up to the camera, or tap **Jordan's phone**. The kiosk shows green "Welcome, Jordan!" and the count goes up by one.
5. Tap **Taylor's card**: the physical-card path.
6. Tap **Morgan (expired)**: red, "Membership expired".
7. Scan Jordan again after a minute: checked out.
8. **Staff dashboard:** back on Welcome, pick **Campus Rec staff → Staff Dashboard**. Today's check-ins and peak hour, unique students this week, class fill rate and no-shows, check-ins per day for 4 weeks, denied scans by reason, and a member lookup by name or Banner ID. Every chart has **Show as table**. Scans you make on the kiosk in the same browser tab show up here.

In demo mode, the phone and the kiosk each keep their own in-memory data. Codes from one device still verify on another, because demo secrets are derived the same way everywhere. Shared live counts need the Supabase backend.

## How scan-in works

| Path | What's scanned | How it's verified |
|---|---|---|
| App | QR `AGF1.<memberId>.<window>.<hmac>` | HMAC-SHA256 with a per-member secret; valid for the current 30 s window ±1 |
| Physical card | Code 39 / 128 / Codabar / PDF417 barcode | Matched to `members.card_barcode` |
| Manual | Banner ID typed by staff | Matched to `members.banner_id` |

The rules live in [`src/lib`](src/lib) and are covered by tests:

- [`qr-token.ts`](src/lib/qr-token.ts): creates and verifies the rotating QR code
- [`scan.ts`](src/lib/scan.ts): decides whether a scan is an app code or a card
- [`checkin.ts`](src/lib/checkin.ts): check in, check out, duplicate scan, deny; auto check-out after 3 h
- [`hours.ts`](src/lib/hours.ts): the official NCAT hours, including finals and winter break, always in campus time
- [`process-scan.ts`](src/lib/process-scan.ts): the full pipeline, shared by the demo backend and the Supabase Edge Function

The kiosk only ever receives a member's **first name**. The QR code carries an internal UUID, never the Banner ID.

## Design

Follows Apple's fluid-interface and typography guidance (the `apple-design` skill in `.claude/skills`):

- **System neutrals:** iOS grouped lists, Aggie Blue as the tint, gold as the accent. Colors adapt to light and dark mode.
- **Type:** Apple's text styles with size-specific tracking (large titles tightened, small labels opened up). See `Type` in [`theme.ts`](src/constants/theme.ts).
- **Motion:** critically damped springs (`Springs` in [`motion.tsx`](src/components/motion.tsx)). Buttons respond on touch-down. The crowd bar glides to new values. Kiosk results scale in and leave the same way.
- **Materials:** the translucent tab bar and kiosk controls turn solid when Reduce Transparency is on. Reduce Motion swaps scaling for fades.

## Project layout

```
src/app/            screens (Expo Router)
  index.tsx           welcome / demo sign-in
  (student)/          Today (status, up next, crowd, busy times), Classes (book/waitlist), My Card (rotating QR)
  kiosk.tsx           front-desk scanner
  staff.tsx           Campus Rec staff dashboard (staff and admin roles only)
src/data/           GymRepo interface, in-memory demo backend, React context
src/lib/            check-in and booking rules (shared with the backend), hours, busy-times and staff-stats math
supabase/
  migrations/         Postgres schema + row-level security
  functions/check-in/ Edge Function the kiosk calls in production
```

## Checks

```bash
npm test             # 79 unit tests
npm run typecheck
npm run lint
```

## Connecting Supabase

The app side is written ([`supabase-repo.ts`](src/data/supabase-repo.ts), [`supabase.ts`](src/lib/supabase.ts), [`sign-in.tsx`](src/app/sign-in.tsx)) and unit-tested against a mocked client. **It has not yet run against a real project.**

**1. Database and function**

```bash
npx supabase init
npx supabase start                     # needs Docker running
npx supabase db reset                  # applies supabase/migrations
npx supabase functions serve check-in
```

The migrations add `busy_times(weekday)` (only averages leave the database), a `pg_cron` auto check-out every 5 minutes, `book_class` / `cancel_booking` / `class_session_counts` (students can't write bookings directly; the class row is locked so two people can't take the last spot), and `claim_member()`.

**2. App settings** in `.env.local` (see [`.env.example`](.env.example)):

```bash
EXPO_PUBLIC_DATA_MODE=supabase
EXPO_PUBLIC_SUPABASE_URL=https://<project-ref>.supabase.co
EXPO_PUBLIC_SUPABASE_ANON_KEY=<anon or sb_publishable_ key>
EXPO_PUBLIC_AUTH_OAUTH_PROVIDER=azure    # once step 3 is done; empty hides the button
EXPO_PUBLIC_AUTH_EMAIL_OTP=true
```

Use only the **anon / publishable** key. The app refuses to start with a `service_role` or `sb_secret_` key. That key belongs only to the Edge Function, which Supabase gives it automatically.

**3. Sign-in** (Supabase dashboard → Authentication)

- **URL Configuration → Redirect URLs:** add `aggiefit://sign-in` (builds), `exp://**` (Expo Go while developing) and `http://localhost:8081/sign-in` (web dev), plus your web origin's `/sign-in`.
- **NCAT Microsoft:** under Providers → Azure, enter the client ID and secret value from an Entra ID app registration, and set the tenant URL to `https://login.microsoftonline.com/<NCAT tenant id>` so only NCAT accounts can sign in. In Entra, set the redirect URI to `https://<project-ref>.supabase.co/auth/v1/callback` and add the optional `xms_edov` and `email` claims so Supabase can tell the email is verified. This needs NCAT IT.
- **Email code:** the Magic Link email template must include `{{ .Token }}` so students get a 6-digit code. The app only sends codes to `@ncat.edu` and `@aggies.ncat.edu`.
- Sessions are stored in the iOS Keychain / Android Keystore (`expo-secure-store`), split into chunks under SecureStore's ~2 KB limit. On web they're kept in `localStorage`. Signing out deletes them.

**4. Members.** Load the roster into `public.members` (email must be an NCAT address). On first sign-in the app calls `claim_member()`, which links the account to the member with the same verified email. A student with no row sees "No membership found". Linked accounts land on the student tabs.

**5. Kiosk.** Create a member with `role = 'kiosk'` and an NCAT email for the front-desk iPad, then sign in with it on the iPad. Kiosk accounts open straight to the scanner, and each scan is sent to the `check-in` Edge Function with the kiosk's session. Staff accounts may also open `/kiosk`. Students can't.

## Open questions for Campus Rec

- **Card barcode:** what exactly is printed on an Aggie OneCard, and in what format? The app assumes an alphanumeric ID (see [`scan.ts`](src/lib/scan.ts)).
- **Card system:** is a member roster available from the card system (Transact/CBORD), e.g. a nightly CSV?
- **Capacity:** what's the real facility capacity? The demo uses 120.
- **Hours:** the website lists finals week ending "December 11, 2027", which is probably a typo for 2026.
- **Branding:** use of N.C. A&T marks needs University Marketing approval.

## Roadmap

| Phase | Status |
|---|---|
| 0. Setup, theme | ✅ |
| 1. Schema, row-level security | ✅ written, not deployed |
| 2. Scan-in (QR, card, manual, kiosk) | ✅ demo mode; Supabase repo pending |
| 3. Crowd meter + busy-hours chart | ✅ demo mode; SQL written, not run |
| 4. Classes & booking | ✅ demo mode; SQL written, not run |
| 5. Workout tracker | ⏳ |
| 6. Staff dashboard (web) | ⏳ |
| 7. Pitch polish, EAS builds | ⏳ |
