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
