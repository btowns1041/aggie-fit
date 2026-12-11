import { MembershipInactiveError } from '@/lib/membership';
import { createQrToken, QR_WINDOW_SECONDS } from '@/lib/qr-token';

import { DEMO_STAFF_PIN, DemoGymRepo } from '../demo-repo';

const STAFF = { staffPin: DEMO_STAFF_PIN };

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
    await repo.processScan({ type: 'manual', bannerId: jordan.bannerId }, STAFF);
    const again = await repo.processScan({ type: 'manual', bannerId: jordan.bannerId }, STAFF);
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
    const outcome = await repo.processScan({ type: 'manual', bannerId: morgan.bannerId }, STAFF);
    expect(outcome).toMatchObject({ status: 'denied', message: expect.stringContaining('expired') });
  });

  it('denies unknown cards and stray QR codes', async () => {
    const { repo } = setup();
    expect(await repo.processScan({ type: 'barcode', data: '999999999', barcodeType: 'code128' })).toMatchObject({ status: 'denied' });
    expect(await repo.processScan({ type: 'barcode', data: 'https://example.com', barcodeType: 'qr' })).toMatchObject({ status: 'denied' });
    expect(await repo.processScan({ type: 'manual', bannerId: '12' }, STAFF)).toMatchObject({ status: 'denied' });
  });

  it('denies check-in while the gym is closed', async () => {
    const { repo } = setup(false);
    const [jordan] = await repo.listDemoStudents();
    const outcome = await repo.processScan({ type: 'manual', bannerId: jordan.bannerId }, STAFF);
    expect(outcome).toMatchObject({ status: 'denied', message: 'The gym is closed right now.' });
  });
});

describe('DemoGymRepo scan hardening', () => {
  const qr = async (repo: DemoGymRepo, memberId: string, nowMs: number) => ({
    type: 'barcode' as const,
    data: await appCode(repo, memberId, nowMs),
    barcodeType: 'qr',
  });

  it('accepts an app code once and rejects the same code again as code_used (S-05)', async () => {
    const { repo, advance, now } = setup();
    const [jordan] = await repo.listDemoStudents();
    const scan = await qr(repo, jordan.id, now());
    expect(await repo.processScan(scan)).toMatchObject({ status: 'checked_in' });

    advance(10_000); // same 30 s window, e.g. someone who photographed the screen
    const replay = await repo.processScan(scan);
    expect(replay).toMatchObject({ status: 'denied', member: null, message: expect.stringContaining('already scanned') });
  });

  it('rejects an older window once a newer one was accepted', async () => {
    const { repo, now } = setup();
    const [jordan] = await repo.listDemoStudents();
    const older = await qr(repo, jordan.id, now());
    const newer = await qr(repo, jordan.id, now() + QR_WINDOW_SECONDS * 1000); // within skew
    expect(await repo.processScan(newer)).toMatchObject({ status: 'checked_in' });
    expect(await repo.processScan(older)).toMatchObject({ status: 'denied', message: expect.stringContaining('already scanned') });
  });

  it('lets the next window through after a code was used', async () => {
    const { repo, advance, now } = setup();
    const [jordan] = await repo.listDemoStudents();
    await repo.processScan(await qr(repo, jordan.id, now()));
    advance(45 * 60_000);
    expect(await repo.processScan(await qr(repo, jordan.id, now()))).toMatchObject({ status: 'checked_out' });
  });

  it('refuses Banner ID entry without the staff PIN (S-03)', async () => {
    const { repo } = setup();
    const [jordan] = await repo.listDemoStudents();
    const noPin = await repo.processScan({ type: 'manual', bannerId: jordan.bannerId });
    expect(noPin).toMatchObject({ status: 'denied', title: 'Staff only', member: null });
    const wrongPin = await repo.processScan({ type: 'manual', bannerId: jordan.bannerId }, { staffPin: '0000' });
    expect(wrongPin).toMatchObject({ status: 'denied', title: 'Staff only' });
    expect(await repo.getOpenVisit(jordan.id)).toBeNull();
  });

  it('unlocks manual entry only with the right PIN, and limits guesses', async () => {
    const { repo } = setup();
    expect(await repo.unlockManualEntry('0000')).toBe(false);
    expect(await repo.unlockManualEntry(DEMO_STAFF_PIN)).toBe(true);
    for (let i = 0; i < 5; i++) await repo.unlockManualEntry('1111');
    expect(await repo.unlockManualEntry(DEMO_STAFF_PIN)).toBe(false); // locked out for the minute
  });

  it('lets staff leave the kiosk only with the PIN, sharing the guess limit (G-01)', async () => {
    const { repo, advance } = setup();
    expect(await repo.authorizeKioskExit('')).toBe(false);
    expect(await repo.authorizeKioskExit('0000')).toBe(false);
    expect(await repo.authorizeKioskExit(DEMO_STAFF_PIN)).toBe(true);
    // Exit and manual entry share one counter, so guesses can't be split between them.
    for (let i = 0; i < 2; i++) await repo.unlockManualEntry('1111');
    expect(await repo.authorizeKioskExit(DEMO_STAFF_PIN)).toBe(false);
    advance(60_000);
    expect(await repo.authorizeKioskExit(DEMO_STAFF_PIN)).toBe(true);
  });

  it('gives no QR secret to a member who is not active (G-02)', async () => {
    const { repo } = setup();
    const [jordan, , morgan] = await repo.listDemoStudents();
    expect(morgan.status).toBe('expired');
    await expect(repo.getQrSecret(morgan.id)).rejects.toBeInstanceOf(MembershipInactiveError);
    await expect(repo.getQrSecret(morgan.id)).rejects.toMatchObject({ status: 'expired' });
    await expect(repo.getQrSecret(jordan.id)).resolves.toEqual(expect.any(String));
  });

  it('answers an unknown and a malformed Banner ID identically', async () => {
    const { repo } = setup();
    const unknown = await repo.processScan({ type: 'manual', bannerId: '950999999' }, STAFF);
    const malformed = await repo.processScan({ type: 'manual', bannerId: 'abc' }, STAFF);
    expect(unknown).toEqual(malformed);
  });

  it('allows 5 manual entries a minute, then returns a retry time (S-04)', async () => {
    const { repo, advance } = setup();
    for (let i = 0; i < 5; i++) {
      expect(await repo.processScan({ type: 'manual', bannerId: `95000000${i}` }, STAFF)).not.toHaveProperty('retryAfterSeconds');
    }
    advance(20_000);
    const blocked = await repo.processScan({ type: 'manual', bannerId: '950000009' }, STAFF);
    expect(blocked).toMatchObject({ status: 'denied', title: 'Too many scans', retryAfterSeconds: 40 });

    advance(40_000);
    expect(await repo.processScan({ type: 'manual', bannerId: '950000009' }, STAFF)).not.toHaveProperty('retryAfterSeconds');
  });

  it('allows 60 scans a minute per kiosk', async () => {
    const { repo } = setup();
    const card = { type: 'barcode' as const, data: '999999999', barcodeType: 'code39' };
    for (let i = 0; i < 60; i++) expect(await repo.processScan(card)).not.toHaveProperty('retryAfterSeconds');
    expect(await repo.processScan(card)).toMatchObject({ title: 'Too many scans', retryAfterSeconds: 60 });
  });

  it('invalidates codes drawn with the old secret after rotation (S-11)', async () => {
    const { repo, now } = setup();
    const [jordan] = await repo.listDemoStudents();
    const before = await repo.getQrSecret(jordan.id);
    const old = await qr(repo, jordan.id, now());

    await repo.rotateQrSecret(jordan.id);
    expect(await repo.getQrSecret(jordan.id)).not.toBe(before);
    expect(await repo.processScan(old)).toMatchObject({ status: 'denied', message: expect.stringContaining('Invalid code') });
    expect(await repo.processScan(await qr(repo, jordan.id, now()))).toMatchObject({ status: 'checked_in' });
  });

  it('returns only the first name and photo with a successful or duplicate scan (S-06)', async () => {
    const { repo } = setup();
    const [, taylor] = await repo.listDemoStudents();
    const card = { type: 'barcode' as const, data: taylor.cardBarcode, barcodeType: 'code39' };
    const first = await repo.processScan(card);
    expect(first.member).toEqual({ firstName: 'Taylor', photoUrl: null });
    expect(JSON.stringify(first)).not.toContain(taylor.lastName);
    expect((await repo.processScan(card)).member).toEqual({ firstName: 'Taylor', photoUrl: null });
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

  it('records a promotion for the promoted member, handed out once', async () => {
    const { repo, tiny } = classSetup();
    const [jordan, taylor] = await repo.listDemoStudents();
    await repo.bookClass(jordan.id, tiny.id);
    await repo.bookClass(taylor.id, tiny.id);
    expect(await repo.takePromotions(taylor.id)).toEqual([]);

    await repo.cancelBooking(jordan.id, tiny.id);
    expect(await repo.takePromotions(jordan.id)).toEqual([]);
    expect(await repo.takePromotions(taylor.id)).toEqual([{ sessionId: 'tiny', name: 'Tiny Class', startsAt: tiny.startsAt }]);
    expect(await repo.takePromotions(taylor.id)).toEqual([]);
  });

  it('records no promotion when a waitlisted member leaves', async () => {
    const { repo, tiny } = classSetup();
    const [jordan, taylor] = await repo.listDemoStudents();
    await repo.bookClass(jordan.id, tiny.id);
    await repo.bookClass(taylor.id, tiny.id);
    await repo.cancelBooking(taylor.id, tiny.id);
    expect(await repo.takePromotions(jordan.id)).toEqual([]);
    expect(await repo.takePromotions(taylor.id)).toEqual([]);
  });

  it('demo hook: another student cancels so the waitlisted member gets the spot', async () => {
    const { repo, tiny } = classSetup();
    const [jordan, taylor] = await repo.listDemoStudents();
    await repo.bookClass(jordan.id, tiny.id);
    await repo.bookClass(taylor.id, tiny.id);
    const listener = jest.fn();
    repo.subscribe(listener);

    repo.releaseSpotsFor(taylor.id, tiny.id);
    const [view] = await repo.getMyClasses(taylor.id);
    expect(view.mine).toEqual({ status: 'booked', position: null });
    expect(await repo.getMyClasses(jordan.id)).toEqual([]);
    expect(await repo.takePromotions(taylor.id)).toHaveLength(1);
    expect(listener).toHaveBeenCalledTimes(1);

    // Already booked: nothing more happens.
    repo.releaseSpotsFor(taylor.id, tiny.id);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('demo hook: reaches a member further back in a seeded waitlist', async () => {
    const { repo } = classSetup();
    const [jordan] = await repo.listDemoStudents();
    // A seeded class that's full of other students.
    const week = await Promise.all(['2026-12-09', '2026-12-10', '2026-12-11'].map((d) => repo.getSchedule(d, jordan.id)));
    const full = week.flat().find((s) => s.booked >= s.capacity && s.waiting < 10);
    expect(full).toBeDefined();
    expect(await repo.bookClass(jordan.id, full!.id)).toMatchObject({ status: 'waitlisted' });

    repo.releaseSpotsFor(jordan.id, full!.id);
    const mine = await repo.getMyClasses(jordan.id);
    expect(mine.find((s) => s.id === full!.id)?.mine?.status).toBe('booked');
    expect(await repo.takePromotions(jordan.id)).toMatchObject([{ sessionId: full!.id }]);
  });

  it('simulates a freed spot after the configured delay', async () => {
    jest.useFakeTimers();
    try {
      const repo = new DemoGymRepo({ clock: () => START, initialCrowd: 0, withHistory: false, simulateWaitlistMs: 5000 });
      repo.addSession({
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
      });
      const [jordan, taylor] = await repo.listDemoStudents();
      await repo.bookClass(jordan.id, 'tiny');
      await repo.bookClass(taylor.id, 'tiny');
      jest.advanceTimersByTime(4999);
      expect(await repo.takePromotions(taylor.id)).toEqual([]);
      jest.advanceTimersByTime(1);
      expect(await repo.takePromotions(taylor.id)).toMatchObject([{ sessionId: 'tiny' }]);
    } finally {
      jest.useRealTimers();
    }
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

describe('DemoGymRepo staff dashboard', () => {
  it('has a staff persona that is not one of the members', async () => {
    const repo = new DemoGymRepo({ clock: () => START });
    const staff = await repo.getDemoStaff();
    expect(staff).toMatchObject({ role: 'staff', status: 'active' });
    expect(await repo.getMember(staff!.id)).toBeNull();
  });

  it('reports four weeks of check-ins, classes and denials from the seeded history', async () => {
    const repo = new DemoGymRepo({ clock: () => START });
    const o = await repo.getStaffOverview();
    expect(o.daily).toHaveLength(28);
    expect(o.daily.at(-1)!.date).toBe(o.today);
    expect(o.dailyAverage).toBeGreaterThan(100);
    expect(o.uniqueThisWeek).toBeGreaterThan(0);
    expect(o.classTotals.sessions).toBeGreaterThan(50);
    expect(o.classTotals.fillRate).toBeGreaterThan(0.3);
    expect(o.classTotals.fillRate).toBeLessThanOrEqual(1);
    // ~82% of booked students attend in the demo.
    expect(o.classTotals.noShowRate).toBeGreaterThan(0.05);
    expect(o.classTotals.noShowRate).toBeLessThan(0.35);
    expect(o.denialGroups.find((g) => g.group === 'expired')!.count).toBeGreaterThan(20);
  });

  it('counts a live check-in today and a denied scan by its reason', async () => {
    const { repo } = setup();
    const before = await repo.getStaffOverview();
    const [jordan, , morgan] = await repo.listDemoStudents();
    const listener = jest.fn();
    repo.subscribe(listener);

    await repo.processScan({ type: 'barcode', data: jordan.cardBarcode, barcodeType: 'code128' });
    await repo.processScan({ type: 'barcode', data: morgan.cardBarcode, barcodeType: 'code128' });

    const after = await repo.getStaffOverview();
    expect(after.todayCheckIns).toBe(before.todayCheckIns + 1);
    expect(after.denialGroups.find((g) => g.group === 'expired')!.count).toBe(
      before.denialGroups.find((g) => g.group === 'expired')!.count + 1,
    );
    expect(listener).toHaveBeenCalledTimes(2); // the dashboard refreshes on denials too
  });

  it('looks members up by name or Banner ID prefix with their status', async () => {
    const { repo } = setup();
    const [jordan, , morgan] = await repo.listDemoStudents();
    await repo.processScan({ type: 'barcode', data: jordan.cardBarcode, barcodeType: 'code128' });

    const byName = await repo.searchMembers('morgan lee');
    expect(byName.find((m) => m.id === morgan.id)).toMatchObject({ status: 'expired', bannerId: morgan.bannerId });

    const byId = await repo.searchMembers(jordan.bannerId);
    expect(byId).toEqual([expect.objectContaining({ id: jordan.id, status: 'active', checkedIn: true })]);
    expect(byId[0].lastVisitAt).toBe(START);

    expect(await repo.searchMembers('j')).toEqual([]);
    expect((await repo.searchMembers('000')).length).toBe(20);
  });
});
