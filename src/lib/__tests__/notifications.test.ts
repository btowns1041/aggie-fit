import { reminderId, type RemindableClass, type ReminderSpec, type ScheduledReminder } from '../class-reminders';
import { syncReminders, type ReminderScheduler } from '../notifications';

const NOW = Date.UTC(2026, 11, 11, 15, 0, 0);
const HOUR = 60 * 60_000;

/** An in-memory stand-in for the OS notification scheduler. */
function fakeScheduler(initial: ScheduledReminder[] = []) {
  const scheduled = new Map(initial.map((s) => [s.identifier, s.fireAt]));
  const calls: string[] = [];
  const scheduler: ReminderScheduler = {
    getScheduled: async () => [...scheduled].map(([identifier, fireAt]) => ({ identifier, fireAt })),
    cancel: async (id) => {
      calls.push(`cancel ${id}`);
      scheduled.delete(id);
    },
    schedule: async (spec: ReminderSpec) => {
      calls.push(`schedule ${spec.identifier}`);
      scheduled.set(spec.identifier, spec.fireAt);
    },
  };
  return { scheduler, scheduled, calls };
}

const booked = (id: string, startsIn: number): RemindableClass => ({
  id,
  name: 'Zumba',
  room: 'Studio A',
  startsAt: NOW + startsIn,
  cancelled: false,
  mine: { status: 'booked' },
});

describe('syncReminders', () => {
  it('book → schedule, cancel → remove, rebook → schedule again', async () => {
    const { scheduler, scheduled } = fakeScheduler();
    await syncReminders(scheduler, [booked('a', 3 * HOUR)], { enabled: true, now: NOW });
    expect([...scheduled]).toEqual([[reminderId('a'), NOW + 2 * HOUR]]);

    await syncReminders(scheduler, [], { enabled: true, now: NOW });
    expect(scheduled.size).toBe(0);

    await syncReminders(scheduler, [booked('a', 3 * HOUR)], { enabled: true, now: NOW });
    expect(scheduled.size).toBe(1);
  });

  it('is idempotent: a second sync with the same classes changes nothing', async () => {
    const { scheduler, calls } = fakeScheduler();
    await syncReminders(scheduler, [booked('a', 3 * HOUR), booked('b', 30 * HOUR)], { enabled: true, now: NOW });
    calls.length = 0;
    await syncReminders(scheduler, [booked('a', 3 * HOUR), booked('b', 30 * HOUR)], { enabled: true, now: NOW });
    expect(calls).toEqual([]);
  });

  it('cancels a moved reminder before scheduling it again under the same id', async () => {
    const { scheduler, scheduled, calls } = fakeScheduler([{ identifier: reminderId('a'), fireAt: NOW + HOUR }]);
    await syncReminders(scheduler, [booked('a', 3 * HOUR)], { enabled: true, now: NOW });
    expect(calls).toEqual([`cancel ${reminderId('a')}`, `schedule ${reminderId('a')}`]);
    expect(scheduled.get(reminderId('a'))).toBe(NOW + 2 * HOUR);
  });

  it('switch off clears class reminders and keeps other notifications', async () => {
    const { scheduler, scheduled } = fakeScheduler([
      { identifier: reminderId('a'), fireAt: NOW + 2 * HOUR },
      { identifier: 'other', fireAt: NOW + HOUR },
    ]);
    await syncReminders(scheduler, [booked('a', 3 * HOUR)], { enabled: false, now: NOW });
    expect([...scheduled.keys()]).toEqual(['other']);
  });
});
