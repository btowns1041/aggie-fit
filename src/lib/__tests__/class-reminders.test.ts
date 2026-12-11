import {
  REMINDER_LEAD_MS,
  desiredReminders,
  leadLabel,
  planReminders,
  reminderId,
  shouldOfferReminders,
  type RemindableClass,
} from '../class-reminders';

const NOW = Date.UTC(2026, 11, 11, 15, 0, 0); // 10:00 AM in New York
const HOUR = 60 * 60_000;

function cls(id: string, startsIn: number, overrides: Partial<RemindableClass> = {}): RemindableClass {
  return {
    id,
    name: 'Cycle',
    room: 'Studio B',
    startsAt: NOW + startsIn,
    cancelled: false,
    mine: { status: 'booked' },
    ...overrides,
  };
}

describe('desiredReminders', () => {
  it('schedules one reminder an hour before each booked class', () => {
    const [spec] = desiredReminders([cls('s1', 5 * HOUR)], NOW);
    expect(spec.identifier).toBe('class-reminder:s1');
    expect(spec.fireAt).toBe(NOW + 4 * HOUR);
    expect(spec.content.title).toBe('Cycle starts in 1 hour');
    expect(spec.content.body).toMatch(/^3:00 PM · Studio B\./);
    expect(spec.content.data).toEqual({ sessionId: 's1', fireAt: NOW + 4 * HOUR, kind: 'class-reminder' });
  });

  it('skips waitlisted, cancelled and not-mine classes', () => {
    const classes = [
      cls('wait', 5 * HOUR, { mine: { status: 'waitlisted' } }),
      cls('gone', 5 * HOUR, { cancelled: true }),
      cls('other', 5 * HOUR, { mine: null }),
    ];
    expect(desiredReminders(classes, NOW)).toEqual([]);
  });

  it('skips classes whose reminder time has already passed', () => {
    // Starts in 45 minutes: the 1-hour reminder would fire 15 minutes ago.
    expect(desiredReminders([cls('soon', 45 * 60_000)], NOW)).toEqual([]);
    // Exactly at the lead time: firing now is no reminder either.
    expect(desiredReminders([cls('edge', REMINDER_LEAD_MS)], NOW)).toEqual([]);
    expect(desiredReminders([cls('ok', REMINDER_LEAD_MS + 1)], NOW)).toHaveLength(1);
  });

  it('uses a custom lead time', () => {
    const [spec] = desiredReminders([cls('s1', 2 * HOUR)], NOW, 30 * 60_000);
    expect(spec.fireAt).toBe(NOW + 90 * 60_000);
    expect(spec.content.title).toBe('Cycle starts in 30 minutes');
  });
});

describe('planReminders', () => {
  it('schedules reminders for new bookings', () => {
    const plan = planReminders({ classes: [cls('a', 3 * HOUR), cls('b', 26 * HOUR)], scheduled: [], enabled: true, now: NOW });
    expect(plan.toCancel).toEqual([]);
    expect(plan.toSchedule.map((s) => s.identifier)).toEqual([reminderId('a'), reminderId('b')]);
  });

  it('leaves reminders that are already scheduled at the right time', () => {
    const plan = planReminders({
      classes: [cls('a', 3 * HOUR)],
      scheduled: [{ identifier: reminderId('a'), fireAt: NOW + 2 * HOUR }],
      enabled: true,
      now: NOW,
    });
    expect(plan).toEqual({ toCancel: [], toSchedule: [] });
  });

  it('cancels the reminder when the booking is cancelled', () => {
    const plan = planReminders({
      classes: [cls('a', 3 * HOUR)],
      scheduled: [
        { identifier: reminderId('a'), fireAt: NOW + 2 * HOUR },
        { identifier: reminderId('cancelled'), fireAt: NOW + 5 * HOUR },
      ],
      enabled: true,
      now: NOW,
    });
    expect(plan).toEqual({ toCancel: [reminderId('cancelled')], toSchedule: [] });
  });

  it('cancels the reminder when staff cancel the class or the student drops to the waitlist', () => {
    const plan = planReminders({
      classes: [cls('a', 3 * HOUR, { cancelled: true }), cls('b', 3 * HOUR, { mine: { status: 'waitlisted' } })],
      scheduled: [
        { identifier: reminderId('a'), fireAt: NOW + 2 * HOUR },
        { identifier: reminderId('b'), fireAt: NOW + 2 * HOUR },
      ],
      enabled: true,
      now: NOW,
    });
    expect(plan.toCancel).toEqual([reminderId('a'), reminderId('b')]);
    expect(plan.toSchedule).toEqual([]);
  });

  it('adds a reminder when a waitlisted student is promoted', () => {
    const before = planReminders({
      classes: [cls('a', 3 * HOUR, { mine: { status: 'waitlisted' } })],
      scheduled: [],
      enabled: true,
      now: NOW,
    });
    expect(before.toSchedule).toEqual([]);
    const after = planReminders({ classes: [cls('a', 3 * HOUR)], scheduled: [], enabled: true, now: NOW });
    expect(after.toSchedule.map((s) => s.identifier)).toEqual([reminderId('a')]);
  });

  it('replaces a reminder whose class moved', () => {
    const plan = planReminders({
      classes: [cls('a', 4 * HOUR)],
      scheduled: [{ identifier: reminderId('a'), fireAt: NOW + 2 * HOUR }],
      enabled: true,
      now: NOW,
    });
    expect(plan.toCancel).toEqual([reminderId('a')]);
    expect(plan.toSchedule.map((s) => s.fireAt)).toEqual([NOW + 3 * HOUR]);
  });

  it('replaces a reminder the OS reports without a known time', () => {
    const plan = planReminders({
      classes: [cls('a', 3 * HOUR)],
      scheduled: [{ identifier: reminderId('a'), fireAt: null }],
      enabled: true,
      now: NOW,
    });
    expect(plan.toCancel).toEqual([reminderId('a')]);
    expect(plan.toSchedule).toHaveLength(1);
  });

  it('cancels every class reminder when the switch is off', () => {
    const plan = planReminders({
      classes: [cls('a', 3 * HOUR), cls('b', 5 * HOUR)],
      scheduled: [
        { identifier: reminderId('a'), fireAt: NOW + 2 * HOUR },
        { identifier: reminderId('b'), fireAt: NOW + 4 * HOUR },
      ],
      enabled: false,
      now: NOW,
    });
    expect(plan).toEqual({ toCancel: [reminderId('a'), reminderId('b')], toSchedule: [] });
  });

  it('never touches notifications the reminders did not create', () => {
    const plan = planReminders({
      classes: [],
      scheduled: [{ identifier: 'something-else', fireAt: NOW + HOUR }],
      enabled: false,
      now: NOW,
    });
    expect(plan).toEqual({ toCancel: [], toSchedule: [] });
  });
});

describe('leadLabel', () => {
  it.each([
    [60 * 60_000, '1 hour'],
    [2 * 60 * 60_000, '2 hours'],
    [30 * 60_000, '30 minutes'],
    [60_000, '1 minute'],
  ])('%d ms → %s', (ms, label) => expect(leadLabel(ms)).toBe(label));
});

describe('shouldOfferReminders', () => {
  it('offers only once, and only while the OS prompt can still appear', () => {
    expect(shouldOfferReminders('undetermined', false)).toBe(true);
    expect(shouldOfferReminders('undetermined', true)).toBe(false);
    expect(shouldOfferReminders('granted', false)).toBe(false);
    expect(shouldOfferReminders('denied', false)).toBe(false);
    expect(shouldOfferReminders('unavailable', false)).toBe(false);
  });
});
