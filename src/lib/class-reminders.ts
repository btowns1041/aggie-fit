/**
 * Local class reminders: which reminders should exist, and what to change to
 * get there. Pure functions so the rules are tested in Jest; the native calls
 * live in src/lib/notifications.ts.
 *
 * Reminders are reconciled, not tracked one by one: every time the member's
 * classes change (book, cancel, waitlist promotion, staff cancelling a class)
 * the app compares the reminders it wants with the ones the OS has scheduled
 * and cancels or adds the difference. A cancelled booking simply stops being
 * wanted, so its reminder is cancelled on the next sync.
 */

/** Default lead time: one hour before class. */
export const REMINDER_LEAD_MS = 60 * 60_000;

/** Every reminder this app schedules has an identifier with this prefix. */
export const REMINDER_ID_PREFIX = 'class-reminder:';

export const reminderId = (sessionId: string) => `${REMINDER_ID_PREFIX}${sessionId}`;

/** The fields of a class the reminder rules look at (ScheduledClass fits). */
export type RemindableClass = {
  id: string;
  name: string;
  room: string;
  startsAt: number;
  cancelled: boolean;
  mine: { status: 'booked' | 'waitlisted' } | null;
};

export type ReminderContent = {
  title: string;
  body: string;
  data: { sessionId: string; fireAt: number; kind: 'class-reminder' };
};

export type ReminderSpec = { identifier: string; fireAt: number; content: ReminderContent };

/** What the OS reports back for one scheduled notification. */
export type ScheduledReminder = { identifier: string; fireAt: number | null };

export type ReminderPlan = { toCancel: string[]; toSchedule: ReminderSpec[] };

const timeFormat = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' });

/** "1 hour", "30 minutes", "2 hours". */
export function leadLabel(leadMs: number): string {
  const minutes = Math.round(leadMs / 60_000);
  if (minutes % 60 === 0) {
    const hours = minutes / 60;
    return `${hours} ${hours === 1 ? 'hour' : 'hours'}`;
  }
  return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`;
}

export function reminderContent(c: RemindableClass, fireAt: number, leadMs: number): ReminderContent {
  return {
    title: `${c.name} starts in ${leadLabel(leadMs)}`,
    body: `${timeFormat.format(c.startsAt)} · ${c.room}. Can’t make it? Cancel in Aggie Fit so someone on the waitlist gets your spot.`,
    data: { sessionId: c.id, fireAt, kind: 'class-reminder' },
  };
}

/**
 * The reminders that should exist right now: one per booked (not waitlisted),
 * not-cancelled class whose reminder time is still in the future. A class
 * booked less than `leadMs` before it starts gets no reminder: the student
 * just booked it, and a notification firing immediately would be noise.
 */
export function desiredReminders(classes: RemindableClass[], now: number, leadMs = REMINDER_LEAD_MS): ReminderSpec[] {
  const specs: ReminderSpec[] = [];
  for (const c of classes) {
    if (c.cancelled || c.mine?.status !== 'booked') continue;
    const fireAt = c.startsAt - leadMs;
    if (fireAt <= now) continue;
    specs.push({ identifier: reminderId(c.id), fireAt, content: reminderContent(c, fireAt, leadMs) });
  }
  return specs;
}

type PlanInput = {
  classes: RemindableClass[];
  scheduled: ScheduledReminder[];
  /** The student's switch on the Classes screen. Off cancels every class reminder. */
  enabled: boolean;
  now: number;
  leadMs?: number;
};

/**
 * The changes that turn `scheduled` into the desired set. Notifications this
 * app didn't create (no prefix) are left alone. A reminder whose time moved
 * (staff rescheduled the class, or the lead time changed) is replaced.
 */
export function planReminders({ classes, scheduled, enabled, now, leadMs = REMINDER_LEAD_MS }: PlanInput): ReminderPlan {
  const desired = enabled ? desiredReminders(classes, now, leadMs) : [];
  const wanted = new Map(desired.map((spec) => [spec.identifier, spec]));
  const ours = scheduled.filter((s) => s.identifier.startsWith(REMINDER_ID_PREFIX));

  const toCancel: string[] = [];
  const kept = new Set<string>();
  for (const s of ours) {
    const spec = wanted.get(s.identifier);
    // Scheduling reuses the identifier, so the OS holds at most one per id.
    if (spec && s.fireAt === spec.fireAt) kept.add(s.identifier);
    else toCancel.push(s.identifier);
  }
  // A replaced reminder is cancelled first, then scheduled again under the same id.
  const toSchedule = desired.filter((spec) => !kept.has(spec.identifier));
  return { toCancel: [...new Set(toCancel)], toSchedule };
}

// ── Permission ──────────────────────────────────────────────────────────

export type PermissionState = 'granted' | 'undetermined' | 'denied' | 'unavailable';

/**
 * Whether to show the "remind me before class?" explanation after a booking.
 * Only once (asked is remembered), only while the OS would still show its
 * prompt, and never at launch: the Classes screen calls this after a
 * successful booking, never on mount.
 */
export function shouldOfferReminders(permission: PermissionState, alreadyAsked: boolean): boolean {
  return permission === 'undetermined' && !alreadyAsked;
}
