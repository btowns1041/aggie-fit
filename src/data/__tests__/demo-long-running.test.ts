import { addDays, toCampusTime } from '@/lib/hours';

import { DemoGymRepo, demoGymStatus } from '../demo-repo';
import { DEMO_SCHEDULE_DAYS } from '../demo-seed';
import { createRepo } from '../repo-context';

const HOUR = 3_600_000;
/** Christmas Day, 10 am: the university is closed. */
const CLOSED_DAY = Date.UTC(2026, 11, 25, 15);

function setup() {
  let now = CLOSED_DAY;
  const repo = new DemoGymRepo({ clock: () => now, gymOpen: () => true });
  return { repo, advance: (ms: number) => (now += ms), now: () => now };
}

afterEach(() => jest.restoreAllMocks());

describe('demo mode when the real gym is closed', () => {
  it('still checks students in', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(CLOSED_DAY);
    const repo = createRepo({ ok: true, mode: 'demo', warning: null });
    const [jordan] = await repo.listDemoStudents();
    expect(await repo.processScan({ type: 'barcode', data: jordan.cardBarcode, barcodeType: 'code128' })).toMatchObject({
      status: 'checked_in',
      occupancy: 43,
    });
  });

  it('says it is open, and keeps the real hours while the gym really is open', () => {
    expect(demoGymStatus(CLOSED_DAY)).toMatchObject({ open: true, text: 'Open for the demo' });
    expect(demoGymStatus(Date.UTC(2027, 0, 12, 15)).text).toBe('Open now · until 12 am');
  });
});

describe('demo mode left running', () => {
  it('keeps the crowd steady for hours and days', async () => {
    const { repo, advance } = setup();
    for (const hours of [0, 1, 2, 3, 12, 72]) {
      advance(hours * HOUR);
      expect((await repo.getOccupancy()).count).toBe(42);
    }
  });

  it('never has the same person inside twice, and leaves the personas out', async () => {
    const { repo, advance } = setup();
    advance(30 * HOUR);
    await repo.getOccupancy();
    const { visits } = repo as unknown as { visits: { memberId: string; checkedOutAt: number | null }[] };
    const inside = visits.filter((v) => v.checkedOutAt === null).map((v) => v.memberId);
    expect(new Set(inside).size).toBe(inside.length);
    for (const persona of await repo.listDemoStudents()) expect(await repo.getOpenVisit(persona.id)).toBeNull();
  });

  it('extends the timetable each day without touching existing bookings', async () => {
    const { repo, advance, now } = setup();
    const [jordan] = await repo.listDemoStudents();
    const monday = addDays(toCampusTime(now()).date, 3);
    const open = (await repo.getSchedule(monday, jordan.id)).find((c) => c.booked < c.capacity)!;
    await repo.bookClass(jordan.id, open.id);

    advance(24 * HOUR);
    const today = toCampusTime(now()).date;
    for (let i = 0; i < DEMO_SCHEDULE_DAYS; i++) {
      const classes = await repo.getSchedule(addDays(today, i), null);
      expect(classes.length).toBeGreaterThan(0);
      expect(new Set(classes.map((c) => c.id)).size).toBe(classes.length);
    }
    expect((await repo.getMyClasses(jordan.id)).map((c) => c.id)).toEqual([open.id]);

    advance(10 * 24 * HOUR); // e.g. the tablet slept over break
    expect((await repo.getSchedule(toCampusTime(now()).date, null)).length).toBeGreaterThan(0);
    expect((await repo.getStaffOverview()).classTotals.noShowRate).toBeLessThan(0.35);
  });
});
