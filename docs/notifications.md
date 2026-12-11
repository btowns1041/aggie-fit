# Class notifications

Aggie Fit has two kinds of class notifications:

| Kind | How it's delivered | Status |
| --- | --- | --- |
| **Class reminder**, 1 hour before each booked class | Local notification scheduled on the phone (`expo-notifications`) | Built |
| **Waitlist promotion**, when someone cancels and the student gets their spot | Demo: in-app banner. Supabase: queued in `notification_outbox` for a push | Banner and queue built. **Push sender not built** |

## Class reminders (local)

- Rules: `src/lib/class-reminders.ts` (pure, tested in `src/lib/__tests__/class-reminders.test.ts`).
- Native calls and preferences: `src/lib/notifications.ts`. Hook: `src/hooks/use-class-reminders.ts`.
- **Reconciled, not tracked:** whenever the student's classes refresh (they book, cancel, get
  promoted, or staff cancel a class), the app compares the reminders it wants with what the OS
  has scheduled and cancels or adds the difference. So a cancelled booking loses its reminder
  on the next sync. Each reminder's id is `class-reminder:<sessionId>`; other notifications are
  never touched.
- One reminder per **booked** class (not waitlisted, not cancelled), at `startsAt − 1 hour`. A
  class booked less than an hour before it starts gets none.
- The **Reminders** switch at the bottom of the Classes screen turns them all off (reminders
  already scheduled are cancelled) and back on. The setting is stored on the device
  (`expo-secure-store`). It isn't shown on web, which can't schedule notifications.
- Reminders are scheduled only while the app is running. Bookings made on another device
  get their reminders the next time this phone opens the app.

### Permission

- **Never at launch.** The app reads the permission state (which never prompts) and asks only
  after the student's first successful booking. It first shows an in-app card that says what the
  reminders are for ("Get a reminder before class?"), with **Turn on reminders** and **Not
  now**. Only **Turn on reminders** brings up the OS prompt.
- **Not now** is remembered: the card doesn't come back. The switch still works later.
- If the student denied permission, the switch opens Settings (iOS and Android only allow
  re-enabling there). The permission is re-read whenever the app returns to the foreground.
- Android 13+ only shows the prompt once a notification channel exists. The app creates the
  `class-reminders` channel before asking.

## Waitlist promotion

A waitlisted student is promoted inside **someone else's** cancel, so their app may be closed.

- **Demo mode:** `DemoGymRepo` records each promotion; `takePromotions(memberId)` hands each
  one out once, and the Classes screen shows a green banner ("A spot opened up. You're off the
  waitlist: …") while it's in front. To show this in a pitch, the demo simulates another
  student cancelling **8 seconds** after the student joins a waitlist
  (`simulateWaitlistMs` in `src/data/repo-context.tsx`).
- **Supabase mode:** `cancel_booking()` (migration `20261212000000_class_notifications.sql`)
  inserts a row into `public.notification_outbox` (`member_id`, `kind = 'waitlist_promoted'`,
  `session_id`, `created_at`, `sent_at = null`). The table is server-only: RLS on, no policies,
  no grants to `anon`/`authenticated`. pgTAP: `supabase/tests/009-notification-outbox.sql`.
  The app shows no banner in this mode (`takePromotions` returns `[]`). The promoted class
  shows as booked on the next refresh and gets its local reminder.

## What a real push needs (not built)

1. **Push tokens.** After permission is granted, the app calls
   `Notifications.getExpoPushTokenAsync({ projectId })`. The `projectId` is
   `Constants.expoConfig?.extra?.eas?.projectId`; run `npx eas-cli@latest init` to link an EAS
   project. The app then stores the token in a new `push_tokens` table (`member_id`, `token`,
   `platform`, `updated_at`; RLS: members insert, update and delete their own rows). The token
   must be refreshed on sign-in and removed on sign-out.
2. **Credentials on EAS.**
   - iOS: a paid Apple Developer account and an APNs key. `eas build` offers to create and upload
     the key the first time, or run `npx eas-cli@latest credentials`. Then set
     `"enableRemoteNotifications": true` in the `expo-notifications` plugin in `app.json` (it's
     `false` now, so builds don't need the push entitlement yet).
   - Android: a Firebase project, `google-services.json` (set `android.googleServicesFile`), and
     FCM V1 service-account credentials uploaded with `eas credentials`.
3. **A server-side sender.** For example, a Supabase Edge Function on a schedule (pg_cron every
   minute) or a database webhook on `notification_outbox` inserts. It runs with the service
   role, which:
   - reads pending rows (`sent_at is null`, oldest first),
   - joins `push_tokens` and `class_sessions`/`classes` to build "You're in: Zumba, Thu 6:00 PM",
   - `POST`s up to 100 messages at a time to `https://exp.host/--/api/v2/push/send` (add
     `Authorization: Bearer <EXPO_ACCESS_TOKEN>` if enhanced push security is on),
   - sets `sent_at`, deletes tokens that come back `DeviceNotRegistered` (from the receipts at
     `/--/api/v2/push/getReceipts`), and skips promotions for classes that have already started.
   The Expo access token lives in Edge Function secrets, never in the app.
4. **Handling taps.** `Notifications.addNotificationResponseReceivedListener` opens
   `/(student)/classes` when a reminder or promotion is tapped.

## Testing: what needs a real device

| What | Jest | Web / simulator | Expo Go (phone) | Development build (phone) |
| --- | --- | --- | --- | --- |
| Reminder rules (when, which, cancel on cancel, switch off) | ✅ | | | |
| Demo promotion recording and the 8-second simulation | ✅ | | | |
| Promotion banner on the Classes screen | | ✅ web (demo mode) | ✅ | ✅ |
| Explanation card → OS permission prompt | | iOS Simulator shows the prompt | ✅ | ✅ |
| Reminder actually appears 1 hour before class | | iOS Simulator delivers local notifications | ✅ local notifications work in Expo Go | ✅ |
| Android 13+ prompt and the `class-reminders` channel | | Android emulator (API 33+) | ✅ | ✅ |
| Remote push (promotion while the app is closed) | | ❌ | ❌ Expo Go on Android has no remote push (SDK 53+); not configured here anyway | Needs the sender, tokens and credentials above, plus a physical device (iOS Simulator push is limited) |

Quick manual check on a phone: book a class that starts in a little over an hour (or
temporarily set `REMINDER_LEAD_MS` lower), accept the prompt, background the app and wait.
Cancel the booking and confirm the reminder never arrives.
