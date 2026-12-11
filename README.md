# Aggie Fit

A gym app prototype for the N.C. A&T Campus Recreation Center. Students check in with their **Aggie OneCard**: either the physical card's barcode or a rotating QR code in the app. A front-desk kiosk scans both.

> Prototype for a pitch to Campus Rec. All student data is fake. Not affiliated with or endorsed by N.C. A&T.

## Run it

```bash
npm install
npx expo start            # press w for web, i for iOS simulator, a for Android
```

- **Phone:** scan the QR code in the terminal with Expo Go.
- **Kiosk:** open the app on an iPad or tablet → **Open kiosk scanner**.
- Simulators have no camera, so the kiosk shows **Demo · simulate a scan** buttons.

## Demo script (2 minutes)

1. **Welcome:** pick **Jordan Smith**. The home screen shows today's real Campus Rec hours, the live crowd meter, and **Usual busy times**: average crowd by hour from 4 weeks of (simulated) check-ins, with today's live count compared to normal. Tap a bar, switch days, or show it as a list.
2. **Classes:** pick a day and tap **Book**. The class shows up under *Your classes* and as *Up next* on Today. Tap **Waitlist** on a full class (Lunch Spin is usually full) to get a place in line; cancelling a booked spot moves the next person in. The demo timetable is made up and follows the regular semester hours, even during finals and breaks.
3. **My Card:** the QR code changes every 30 s. A screenshot stops working, so members can't share it.
4. **Kiosk:** hold Jordan's code up to the camera, or tap **Jordan's phone**. The kiosk shows green "Welcome, Jordan!" and the count goes up by one.
5. Tap **Taylor's card**: the physical-card path.
6. Tap **Morgan (expired)**: red, "Membership expired".
7. Scan Jordan again after a minute: checked out.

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
src/data/           GymRepo interface, in-memory demo backend, React context
src/lib/            check-in and booking rules (shared with the backend), hours, busy-times math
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

## Connecting Supabase (not done yet)

The schema and the `check-in` function are written but **not yet deployed or run**. Steps:

```bash
npx supabase init
npx supabase start                     # needs Docker running
npx supabase db reset                  # applies supabase/migrations
npx supabase functions serve check-in
```

The second migration adds `busy_times(weekday)` (averages only; no individual check-ins leave the database) and a `pg_cron` job that runs the auto check-out every 5 minutes. The third adds `book_class`, `cancel_booking` and `class_session_counts`: students can't write bookings directly, and these functions lock the class row so two people can't take the last spot.

Still to build: the `SupabaseGymRepo`, real sign-in (NCAT email or Microsoft SSO), and a seed script.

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
