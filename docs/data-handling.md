# Data handling

The backend has never been deployed. Today the app holds only fake demo data in memory. This page describes what the database schema in `supabase/migrations` **would** store once deployed.

## Personal data stored

| Data | Table | Notes |
|---|---|---|
| First and last name | `members` | |
| Banner ID (9 digits) | `members.banner_id` | Never put in the QR code. The student's card screen shows the last four digits |
| NCAT email | `members.email`, Supabase `auth.users` | Must end in `ncat.edu` or `aggies.ncat.edu` |
| Card barcode | `members.card_barcode` | Format not yet confirmed; the demo assumes it equals the Banner ID |
| Role and membership status | `members` | |
| QR signing secret | `member_qr_secrets` | A credential, not a profile field |
| Visits: check-in and check-out time, method, who scanned | `check_ins` | |
| Denied scans: time, reason, method, which kiosk account | `scan_denials` | No member id. Read only as counts, by staff, through `staff_overview()` |
| Class bookings and waitlist places | `bookings` | |
| Workouts, sets, notes, achievements | `workouts`, `workout_sets`, `member_achievements` | Schema only; no screens yet. Free-text notes could contain health details |
| Instructor names | `class_sessions.instructor` | |
| Announcement author | `announcements.created_by` | |
| Member photo | not in the schema yet | In progress, for the kiosk check. Source and consent are open questions |

Supabase also keeps its own logs (sign-ins, API requests, function logs), which can include IP addresses and email addresses.

Deleting a `members` row also deletes that person's visits, bookings, workouts, achievements and QR secret. It does **not** delete their `auth.users` account, logs or backups.

## Who can see what

As written in the current row-level security policies:

| Data | Student | Staff | Kiosk account | Project owner / service role |
|---|---|---|---|---|
| Own member record | Read | Read | Own row only | All |
| Other members' records | No | Read and edit | No (the function returns a first name) | All |
| QR secret | Own only | Own only | Own only | All |
| Visits | Own | All (read) | Only own | All |
| Bookings | Own (changes through functions) | All (read) | Only own | All |
| Workouts and sets | Own | Own only | Own only | All |
| Achievements earned | Own | All (read) | Only own | All |
| Class schedule, crowd count, busy-time averages | Read | Read; staff manage classes | Read | All |
| Announcements | Live ones | All, manage | Live ones | All |
| Facility settings | Read | Read and edit | Read | All |

Notes:

- "Read" for signed-in users currently includes **any** signed-in account, member or not. Members-only access is in progress.
- An `admin` role and an audit log are in progress. Update this table when they land, including who can read the audit log.
- The kiosk screen shows the person's first name and the result to anyone nearby. A photo, once added, will be visible too.

## Retention

**Campus Rec to decide.** Nothing is deleted automatically today.

| Data | Keep for | Then |
|---|---|---|
| Visit history | `[TO DECIDE]` | Delete or reduce to anonymous hourly counts. The busy-times chart needs only the last 28 days of visits |
| Bookings | `[TO DECIDE]` | Delete |
| Workouts | `[TO DECIDE — or until the student deletes them]` | Delete |
| Member records after leaving NCAT | `[TO DECIDE]` | Delete |
| Audit log | `[TO DECIDE]` | Delete |
| Backups and Supabase logs | Depends on the Supabase plan: `[CONFIRM]` | |

Once decided, enforce it with a scheduled database job and note it here.

## Questions for NCAT (FERPA and policy)

These are questions, not conclusions. NCAT's registrar, legal counsel and IT security should answer them before real student data is used.

1. Are recreation-center visit records, class bookings or workout logs "education records" under FERPA?
2. Are name, NCAT email or photo designated as directory information, and how are students' opt-outs honoured?
3. May Banner ID be stored by this system at all, or should a different identifier be used?
4. Does a hosted provider (Supabase) need a data-protection or "school official" agreement, a security review, or a specific region?
5. What notice or consent must students see, and can they decline the app and still use the gym with their card?
6. May ID photos from the card system be shown on a kiosk? Who supplies them and how are they removed?
7. How can a student see, correct or delete their data, and who handles the request?
8. Who may export reports about individual students, and for what purposes?
9. What are NCAT's retention rules and breach-notification requirements?
10. Do any users fall under 18, and does that change anything?

## Rules for development

- Never use real student data or real secrets in code, tests, screenshots, issues or commits.
- Never copy production data to a laptop or a test project.
