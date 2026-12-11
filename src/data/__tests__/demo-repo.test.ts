import { createQrToken, QR_WINDOW_SECONDS } from '@/lib/qr-token';

import { DemoGymRepo } from '../demo-repo';

const START = Date.UTC(2026, 11, 8, 15, 0, 0);

function setup(open = true) {
  let now = START;
  const repo = new DemoGymRepo({ clock: () => now, gymOpen: () => open, initialCrowd: 10 });
  return { repo, advance: (ms: number) => (now += ms), now: () => now };
}

async function appCode(repo: DemoGymRepo, memberId: string, nowMs: number) {
  return createQrToken(memberId, await repo.getQrSecret(memberId), nowMs);
}

describe('DemoGymRepo scan-in', () => {
  it('checks a student in with the app QR, then out on a later scan', async () => {
    const { repo, advance, now } = setup();
    const [jordan] = await repo.listDemoStudents();
    const listener = jest.fn();
    repo.subscribe(listener);

    const first = await repo.processScan({ type: 'barcode', data: await appCode(repo, jordan.id, now()), barcodeType: 'qr' });
    expect(first).toMatchObject({ status: 'checked_in', title: 'Welcome, Jordan!', occupancy: 11 });
    expect(await repo.getOpenVisit(jordan.id)).toMatchObject({ method: 'app' });

    advance(45 * 60_000);
    const second = await repo.processScan({ type: 'barcode', data: await appCode(repo, jordan.id, now()), barcodeType: 'qr' });
    expect(second).toMatchObject({ status: 'checked_out', occupancy: 10 });
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('checks a student in with the physical card barcode', async () => {
    const { repo } = setup();
    const [, taylor] = await repo.listDemoStudents();
    const outcome = await repo.processScan({ type: 'barcode', data: `*${taylor.cardBarcode}*`, barcodeType: 'code39' });
    expect(outcome).toMatchObject({ status: 'checked_in', title: 'Welcome, Taylor!' });
  });

  it('flags an immediate rescan as a duplicate without changing the count', async () => {
    const { repo } = setup();
    const [jordan] = await repo.listDemoStudents();
    await repo.processScan({ type: 'manual', bannerId: jordan.bannerId });
    const again = await repo.processScan({ type: 'manual', bannerId: jordan.bannerId });
    expect(again).toMatchObject({ status: 'duplicate', occupancy: 11 });
  });

  it('rejects a screenshot of an old QR code', async () => {
    const { repo, advance } = setup();
    const [jordan] = await repo.listDemoStudents();
    const old = await appCode(repo, jordan.id, START);
    advance(3 * QR_WINDOW_SECONDS * 1000);
    const outcome = await repo.processScan({ type: 'barcode', data: old, barcodeType: 'qr' });
    expect(outcome).toMatchObject({ status: 'denied', message: expect.stringContaining('expired') });
  });

  it('denies an expired membership', async () => {
    const { repo } = setup();
    const [, , morgan] = await repo.listDemoStudents();
    const outcome = await repo.processScan({ type: 'manual', bannerId: morgan.bannerId });
    expect(outcome).toMatchObject({ status: 'denied', message: expect.stringContaining('expired') });
  });

  it('denies unknown cards and stray QR codes', async () => {
    const { repo } = setup();
    expect(await repo.processScan({ type: 'barcode', data: '999999999', barcodeType: 'code128' })).toMatchObject({ status: 'denied' });
    expect(await repo.processScan({ type: 'barcode', data: 'https://example.com', barcodeType: 'qr' })).toMatchObject({ status: 'denied' });
    expect(await repo.processScan({ type: 'manual', bannerId: '12' })).toMatchObject({ status: 'denied' });
  });

  it('denies check-in while the gym is closed', async () => {
    const { repo } = setup(false);
    const [jordan] = await repo.listDemoStudents();
    const outcome = await repo.processScan({ type: 'manual', bannerId: jordan.bannerId });
    expect(outcome).toMatchObject({ status: 'denied', message: 'The gym is closed right now.' });
  });
});

describe('DemoGymRepo busy times', () => {
  it('builds four weeks of history with an afternoon peak', async () => {
    const repo = new DemoGymRepo({ clock: () => START, gymOpen: () => true, initialCrowd: 0 });
    const started = Date.now();
    const tuesday = await repo.getBusyTimes(2);
    expect(Date.now() - started).toBeLessThan(1000);

    const at = (hour: number) => tuesday.find((h) => h.hour === hour)!.average;
    expect(tuesday[0].hour).toBe(6);
    expect(at(17)).toBeGreaterThan(at(7));
    expect(at(17)).toBeGreaterThan(at(23));
    expect(at(17)).toBeGreaterThan(40);
    expect(at(17)).toBeLessThan(120);
  });

  it('keeps history out of the live count', async () => {
    const repo = new DemoGymRepo({ clock: () => START, gymOpen: () => true, initialCrowd: 5 });
    expect((await repo.getOccupancy()).count).toBe(5);
  });
});

describe('DemoGymRepo classes', () => {
  const HOUR = 60 * 60_000;

  function classSetup() {
    let now = START; // Tue 10 am campus time
    const repo = new DemoGymRepo({ clock: () => now, gymOpen: () => true, initialCrowd: 0, withHistory: false });
    const tiny = {
      id: 'tiny',
      classId: 'tiny',
      name: 'Tiny Class',
      category: 'strength',
      instructor: 'Coach',
      room: 'Studio Z',
      startsAt: START + 3 * HOUR,
      endsAt: START + 4 * HOUR,
      capacity: 1,
      cancelled: false,
    };
    repo.addSession(tiny);
    return { repo, tiny, advance: (ms: number) => (now += ms) };
  }

  it('seeds a week of classes with other students already booked', async () => {
    const { repo } = classSetup();
    const today = await repo.getSchedule('2026-12-08', null);
    expect(today.length).toBeGreaterThan(3);
    expect(today.map((s) => s.name)).toContain('Zumba');
    expect(today.every((s) => s.booked <= s.capacity)).toBe(true);
    expect(today.some((s) => s.booked > 0)).toBe(true);
    // Sorted by start time.
    expect(today.map((s) => s.startsAt)).toEqual([...today.map((s) => s.startsAt)].sort((a, b) => a - b));
  });

  it('books, shows the booking, then cancels it', async () => {
    const { repo, tiny } = classSetup();
    const [jordan] = await repo.listDemoStudents();
    const listener = jest.fn();
    repo.subscribe(listener);

    expect(await repo.bookClass(jordan.id, tiny.id)).toMatchObject({ ok: true, status: 'booked' });
    expect(await repo.getMyClasses(jordan.id)).toMatchObject([{ id: 'tiny', mine: { status: 'booked' }, booked: 1 }]);
    expect(await repo.bookClass(jordan.id, tiny.id)).toMatchObject({ ok: false });

    expect(await repo.cancelBooking(jordan.id, tiny.id)).toMatchObject({ ok: true, status: 'cancelled' });
    expect(await repo.getMyClasses(jordan.id)).toEqual([]);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('waitlists when full and promotes the waitlist on cancel', async () => {
    const { repo, tiny } = classSetup();
    const [jordan, taylor] = await repo.listDemoStudents();
    await repo.bookClass(jordan.id, tiny.id);
    expect(await repo.bookClass(taylor.id, tiny.id)).toMatchObject({ ok: true, status: 'waitlisted', position: 1 });

    await repo.cancelBooking(jordan.id, tiny.id);
    const [view] = await repo.getMyClasses(taylor.id);
    expect(view.mine).toEqual({ status: 'booked', position: null });
  });

  it('lets a member rebook after cancelling', async () => {
    const { repo, tiny } = classSetup();
    const [jordan] = await repo.listDemoStudents();
    await repo.bookClass(jordan.id, tiny.id);
    await repo.cancelBooking(jordan.id, tiny.id);
    expect(await repo.bookClass(jordan.id, tiny.id)).toMatchObject({ ok: true, status: 'booked' });
  });

  it('refuses expired members, unknown classes, and cancelling after the start', async () => {
    const { repo, tiny, advance } = classSetup();
    const [jordan, , morgan] = await repo.listDemoStudents();
    expect(await repo.bookClass(morgan.id, tiny.id)).toMatchObject({ ok: false, message: expect.stringContaining('isn’t active') });
    expect(await repo.bookClass(jordan.id, 'nope')).toMatchObject({ ok: false });

    await repo.bookClass(jordan.id, tiny.id);
    advance(3 * HOUR);
    expect(await repo.cancelBooking(jordan.id, tiny.id)).toMatchObject({ ok: false });
  });
});
