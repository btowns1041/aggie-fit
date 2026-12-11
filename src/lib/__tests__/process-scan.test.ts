import { createQrToken, QR_WINDOW_SECONDS } from '../qr-token';
import { describeOutcome, resolveScan, type ScanLookup, type ScanMember } from '../process-scan';

const NOW = Date.UTC(2026, 11, 8, 15, 0, 0);
const SECRET = 'b'.repeat(64);
const ALEX: ScanMember = { id: '0b6f2a52-7d1e-4c55-9f0a-2f6c1e9b7a10', firstName: 'Alex', status: 'active', photoUrl: 'https://example.edu/alex.jpg' };

function fakeLookup(): ScanLookup & { used: Map<string, number> } {
  const used = new Map<string, number>();
  return {
    used,
    findMemberById: async (id) => (id === ALEX.id ? ALEX : null),
    findMemberByCard: async (value) => (value === 'CARD1234' ? ALEX : null),
    findMemberByBannerId: async (id) => (id === '950000001' ? ALEX : null),
    getQrSecret: async () => SECRET,
    consumeQrWindow: async (memberId, window) => {
      const last = used.get(memberId);
      if (last !== undefined && window <= last) return false;
      used.set(memberId, window);
      return true;
    },
    getOpenVisitStart: async () => null,
  };
}

const qr = (nowMs: number, secret = SECRET) => ({ type: 'barcode' as const, data: createQrToken(ALEX.id, secret, nowMs), barcodeType: 'qr' });

describe('resolveScan single-use codes', () => {
  it('records the window of an accepted code', async () => {
    const lookup = fakeLookup();
    const resolved = await resolveScan(qr(NOW), lookup, NOW, true);
    expect(resolved.decision).toEqual({ action: 'check_in', closeStaleVisit: false });
    expect(lookup.used.get(ALEX.id)).toBe(Math.floor(NOW / 1000 / QR_WINDOW_SECONDS));
  });

  it('denies a replayed code as code_used', async () => {
    const lookup = fakeLookup();
    await resolveScan(qr(NOW), lookup, NOW, true);
    const replay = await resolveScan(qr(NOW), lookup, NOW + 5_000, true);
    expect(replay.decision).toEqual({ action: 'deny', reason: 'code_used' });
    expect(describeOutcome(replay, 0).message).toMatch(/already scanned/);
  });

  it('does not spend a window on a forged or expired code', async () => {
    const lookup = fakeLookup();
    expect((await resolveScan(qr(NOW, 'c'.repeat(64)), lookup, NOW, true)).decision).toEqual({ action: 'deny', reason: 'invalid_code' });
    const stale = qr(NOW - 5 * QR_WINDOW_SECONDS * 1000);
    expect((await resolveScan(stale, lookup, NOW, true)).decision).toEqual({ action: 'deny', reason: 'code_expired' });
    expect(lookup.used.size).toBe(0);
  });

  it('never consumes a window for card or manual scans', async () => {
    const lookup = fakeLookup();
    await resolveScan({ type: 'barcode', data: 'CARD1234', barcodeType: 'code128' }, lookup, NOW, true);
    await resolveScan({ type: 'manual', bannerId: '950000001' }, lookup, NOW, true);
    expect(lookup.used.size).toBe(0);
  });
});

describe('describeOutcome privacy', () => {
  it('includes the first name and photo for a check-in, nothing for a denial', async () => {
    const lookup = fakeLookup();
    const ok = describeOutcome(await resolveScan(qr(NOW), lookup, NOW, true), 1);
    expect(ok.member).toEqual({ firstName: 'Alex', photoUrl: 'https://example.edu/alex.jpg' });
    expect(Object.keys(ok.member!)).toEqual(['firstName', 'photoUrl']);

    const closed = describeOutcome(await resolveScan(qr(NOW + 60_000), lookup, NOW + 60_000, false), 1);
    expect(closed).toMatchObject({ status: 'denied', member: null });
  });

  it('gives an unknown and a malformed Banner ID the same answer', async () => {
    const lookup = fakeLookup();
    const unknown = describeOutcome(await resolveScan({ type: 'manual', bannerId: '950999999' }, lookup, NOW, true), 3);
    const malformed = describeOutcome(await resolveScan({ type: 'manual', bannerId: '95-0' }, lookup, NOW, true), 3);
    expect(unknown).toEqual(malformed);
  });
});
