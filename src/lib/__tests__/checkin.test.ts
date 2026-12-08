import { AUTO_CHECKOUT_MINUTES, decideCheckIn } from '../checkin';

const NOW = Date.UTC(2026, 11, 8, 15, 0, 0);
const active = { status: 'active' as const };
const minutesAgo = (m: number) => NOW - m * 60_000;

describe('decideCheckIn', () => {
  it('checks in an active member with no open visit', () => {
    expect(decideCheckIn({ member: active, openVisitStartedAt: null, gymOpen: true, nowMs: NOW })).toEqual({
      action: 'check_in',
      closeStaleVisit: false,
    });
  });

  it('denies unknown cards', () => {
    expect(decideCheckIn({ member: null, openVisitStartedAt: null, gymOpen: true, nowMs: NOW })).toEqual({
      action: 'deny',
      reason: 'not_found',
    });
  });

  it.each(['suspended', 'expired'] as const)('denies %s members', (status) => {
    expect(decideCheckIn({ member: { status }, openVisitStartedAt: null, gymOpen: true, nowMs: NOW })).toEqual({
      action: 'deny',
      reason: status,
    });
  });

  it('denies check-in when the gym is closed', () => {
    expect(decideCheckIn({ member: active, openVisitStartedAt: null, gymOpen: false, nowMs: NOW })).toEqual({
      action: 'deny',
      reason: 'gym_closed',
    });
  });

  it('treats a quick second scan as a duplicate', () => {
    expect(
      decideCheckIn({ member: active, openVisitStartedAt: NOW - 10_000, gymOpen: true, nowMs: NOW }),
    ).toEqual({ action: 'duplicate' });
  });

  it('checks out on a later scan, even after closing', () => {
    expect(
      decideCheckIn({ member: active, openVisitStartedAt: minutesAgo(45), gymOpen: false, nowMs: NOW }),
    ).toEqual({ action: 'check_out' });
  });

  it('closes a stale visit and checks in again', () => {
    expect(
      decideCheckIn({
        member: active,
        openVisitStartedAt: minutesAgo(AUTO_CHECKOUT_MINUTES + 1),
        gymOpen: true,
        nowMs: NOW,
      }),
    ).toEqual({ action: 'check_in', closeStaleVisit: true });
  });
});
