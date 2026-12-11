# Incident response

An incident is anything that may have exposed member data, let someone act as another person, or put a key or account in the wrong hands. If unsure, treat it as one.

## Contacts

| Role | Name and contact |
|---|---|
| Incident lead (project owner) | `[FILL IN]` |
| Backup lead | `[FILL IN]` |
| Campus Rec manager | `[FILL IN]` |
| NCAT IT security | `[FILL IN]` |
| NCAT legal / registrar (FERPA) | `[FILL IN]` |
| Supabase support | Dashboard → Support |

## Steps

1. **Record.** Note the time, who noticed, and what was seen. Keep a running log. Don't paste secrets or student data into it or into chat.
2. **Contain.** Use the matching playbook below. Prefer suspending over deleting, so evidence survives.
3. **Preserve evidence.** Export Supabase Auth, API and function logs soon: they are kept only for a limited time that depends on the plan. Once the audit log (in progress) exists, export it too.
4. **Assess.** What data, how many people, over what period, and is it still happening?
5. **Notify.** Tell NCAT IT security early. NCAT decides whether and when students or others must be notified; don't send notices on your own.
6. **Recover.** Fix the cause, rotate what was exposed, restore access, and watch for repeats.
7. **Review** within `[N]` days: what happened, why, and what changes. Update the [threat model](threat-model.md).

## Severity

| Level | Examples | Respond |
|---|---|---|
| High | Secret key or database leaked; member data exposed; admin account taken over | Immediately |
| Medium | Kiosk or staff device lost; staff account misuse | Same day |
| Low | One student's code or card shared | Next business day |

## Playbooks

### Lost or stolen kiosk or staff device

1. **Suspend the account.** This blocks `check-in` at once and removes staff access in the database rules.

   ```sql
   update public.members set status = 'suspended', updated_at = now() where email = '<account email>';
   ```

2. **End its sessions.** Reset the account's password and ban the user (`auth.admin.updateUserById(<user id>, { ban_duration: '876000h' })`, from a trusted machine with the secret key, never from the app). To drop sessions directly, a project owner can run:

   ```sql
   delete from auth.sessions where user_id = '<auth user id>';
   ```

   Rehearse this on a test project; Supabase doesn't document the direct delete as an admin procedure.
3. An access token already issued stays valid until it expires. That is why the token lifetime should be short and step 1 comes first.
4. Lock or wipe the device with MDM or Find My.
5. Create a new account for the replacement; don't reuse the old one.
6. Review check-ins recorded by that account since it went missing:

   ```sql
   select c.checked_in_at, c.method, c.member_id
     from public.check_ins c
     join public.members m on m.id = c.scanned_by
    where m.email = '<account email>' and c.checked_in_at >= '<time lost>'
    order by c.checked_in_at;
   ```

   This lists check-ins only; check-outs don't record who scanned.

### Lost or stolen student phone

1. End the student's sessions (step 2 above, without the ban if they need to sign in again).
2. Have them change their NCAT password if the phone was unlocked or the password may be known.
3. [Rotate their QR secret](deploy-runbook.md#rotating-qr-secrets), after the sessions are ended.

### Lost, stolen or copied OneCard

Report it to the NCAT card office, and clear or replace the barcode:

```sql
update public.members set card_barcode = null, updated_at = now() where id = '<member id>';
```

If the barcode is the Banner ID (the demo's unconfirmed assumption), a replacement card would carry the same value. Confirm the real card format before launch.

### Secret key or database password leaked

1. In the dashboard, create a new secret key and disable the leaked one. The function still uses the legacy `service_role` key, which is revoked differently (disable legacy API keys or rotate the JWT signing secret) and will break the function until it is updated. Read the current [API keys guide](https://supabase.com/docs/guides/api/api-keys) first.
2. Reset the database password if it may be exposed.
3. Assume the database was read: rotate all QR secrets and review accounts for unexpected `staff`, `kiosk` or `admin` roles.
4. If it was committed to git, rotate first. Removing it from history does not make it safe.

### Member data visible to the wrong people

1. Close the path: disable the function, revoke the grant, or add a restrictive policy in a new migration.
2. Work out from the logs what was read and by whom.
3. Add a pgTAP test that fails without the fix.

### Staff misuse

Suspend the account, preserve logs and the audit log, and hand it to the Campus Rec manager and NCAT.

### Vulnerable or malicious dependency

Check whether the app or a build used it (the SBOM from CI lists production dependencies). Update or pin to a safe version, rebuild, and rotate any secret the build could read. Never use `npm audit fix --force`.
