# Kiosk deployment

The kiosk is a tablet at the front desk that scans OneCards and in-app QR codes.

> **Not ready for real use yet.** Today the kiosk runs in demo mode only: no sign-in, simulated data, demo scan buttons. Kiosk sign-in in live mode, staff-only Banner ID entry, the member photo, rate limits and single-use codes are **in progress**. Check each one on a real device before launch.

## Staffed desk

Run the kiosk only where a staff member can see the screen and the person scanning. A scan proves that a code or card was shown, not who is holding it.

- Position the tablet so the line can't easily read the screen.
- Lock it in a stand or enclosure and keep it on power.
- Remove or lock it away when the desk closes.
- Keep a paper fallback for outages.

## Prepare the tablet

Use a device owned by Campus Rec, not a personal one. Set a strong device passcode, turn on automatic OS updates and Find My iPad / Find My Device, and don't sign it into personal accounts. If NCAT IT offers device management (MDM), enrol it so it can be locked or wiped remotely.

### iPad: Guided Access

1. **Settings → Accessibility → Guided Access**: turn it on.
2. Under **Passcode Settings**, set a Guided Access passcode known only to staff.
3. Open Aggie Fit, open the kiosk screen, then triple-click the top button (or Home button) and tap **Start**.
4. To end it, triple-click again and enter the passcode.

For a permanent kiosk, MDM-managed **Single App Mode** is stronger.

### Android: screen pinning

1. In **Settings**, find **App pinning** (or **Screen pinning**; the location varies by maker) and turn it on.
2. Turn on **Ask for PIN before unpinning**.
3. Open Aggie Fit on the kiosk screen, open the recent-apps view, tap the app icon and choose **Pin**.

For a permanent kiosk, use MDM lock-task (dedicated device) mode.

**Limit:** both features stop people leaving the app, not moving around inside it. The kiosk screen currently has an **Exit** button that returns to the rest of the app. Staff should watch for this until Exit requires staff.

## Kiosk accounts

Use one account per tablet, so one can be revoked without stopping the others. Never use a staff member's own account on a shared kiosk.

There is no admin screen yet. A project owner creates each account in Supabase:

1. **Authentication → Users**: create a user with a long random password from a password manager. Use an address on an NCAT domain that Campus Rec controls.
2. Add the matching `members` row in the SQL editor:

   ```sql
   insert into public.members
     (auth_user_id, banner_id, first_name, last_name, email, role, status)
   values
     ('<auth user id>', '<reserved 9-digit placeholder>', 'Front Desk', 'Kiosk 1',
      '<kiosk address>@ncat.edu', 'kiosk', 'active');
   ```

   The table requires a 9-digit Banner ID and an NCAT email even for kiosks. Agree with NCAT on a placeholder range that can never belong to a student.
3. Record the tablet, account, date and who set it up.

How the tablet signs in depends on the live-mode sign-in work in progress; update this section when it lands.

## Session expiry and revocation

By default a Supabase session does not expire. Before launch, in **Authentication → Sessions**:

- Set a **time-box** (for example, one shift or one day) and an **inactivity timeout**. Supabase offers these on Pro plans and above.
- Keep the access token (JWT) lifetime short, for example 1 hour or less.
- Record the chosen values: time-box `[TO DECIDE]`, inactivity `[TO DECIDE]`.

To cut off a kiosk immediately, suspend its member row:

```sql
update public.members set status = 'suspended', updated_at = now() where email = '<kiosk address>@ncat.edu';
```

The `check-in` function checks this on every request, so it stops at once. Then end its sessions as described in [incident response](incident-response.md#lost-or-stolen-kiosk-or-staff-device).

## Manual Banner ID entry (staff only)

For a student with no card and no phone. **Staff-only entry is in progress**: today anyone at the kiosk can open **Enter Banner ID**. Until it lands, staff must do the typing and watch the screen.

- Ask for a photo ID before typing a Banner ID.
- Don't read the number aloud or write it down.
- Manual check-ins are recorded with method `manual`; Campus Rec should review them from time to time.

## Check the member's photo

**The member photo is in progress.** The goal:

1. On each successful scan the kiosk shows the member's photo with their first name.
2. Staff compare it with the person at the desk.
3. If it doesn't match, refuse entry, scan again to check out the wrong record, and follow the desk's escalation steps.

Until then, ask to see a photo ID when something looks off. Where photos come from is an open question for NCAT (see [data handling](data-handling.md#questions-for-ncat-ferpa-and-policy)).

## Daily checklist

- Opening: tablet charged, locked to the app, camera working, correct account.
- Closing: end the session if the tablet isn't left in a locked room, and store it.
- Report a missing tablet immediately: [incident response](incident-response.md).
