import { createQrToken } from '../qr-token';
import { isRepeatScan, OUT_OF_VIEW_MS } from '../repeat-scan';

const NOW = Date.UTC(2026, 11, 25, 15);
const code = (member: string, at = NOW) => createQrToken(member, `secret-${member}`, at);

describe('isRepeatScan', () => {
  it('lets the first scan through', () => {
    expect(isRepeatScan(null, code('a'), NOW)).toBe(false);
  });

  it('ignores an accepted phone that stays in view, even after its code rotates', () => {
    const last = { data: code('a'), seenAt: NOW, accepted: true };
    expect(isRepeatScan(last, code('a'), NOW + 100)).toBe(true);
    expect(isRepeatScan(last, code('a', NOW + 30_000), NOW + 100)).toBe(true);
  });

  it('ignores an accepted card that stays in view', () => {
    const last = { data: '000100000', seenAt: NOW, accepted: true };
    expect(isRepeatScan(last, '000100000', NOW + 100)).toBe(true);
  });

  it('never holds up the next person', () => {
    const last = { data: code('a'), seenAt: NOW, accepted: true };
    expect(isRepeatScan(last, code('b'), NOW + 100)).toBe(false);
    expect(isRepeatScan(last, '000100037', NOW + 100)).toBe(false);
  });

  it('counts the same phone again once it has been out of view', () => {
    const last = { data: code('a'), seenAt: NOW, accepted: true };
    expect(isRepeatScan(last, code('a'), NOW + OUT_OF_VIEW_MS)).toBe(false);
  });

  it('after a refusal, ignores the same code but takes a fresh one right away', () => {
    const last = { data: code('a'), seenAt: NOW, accepted: false };
    expect(isRepeatScan(last, code('a'), NOW + 100)).toBe(true);
    expect(isRepeatScan(last, code('a', NOW + 30_000), NOW + 100)).toBe(false);
  });
});
