import {
  createQrToken,
  parseQrToken,
  QR_WINDOW_SECONDS,
  secondsUntilRotation,
  verifyQrToken,
} from '../qr-token';

const MEMBER = '0b6f2a52-7d1e-4c55-9f0a-2f6c1e9b7a10';
const SECRET = 'a'.repeat(64);
const NOW = Date.UTC(2026, 11, 8, 15, 0, 0);

describe('qr-token', () => {
  it('round-trips a freshly created token', () => {
    const token = parseQrToken(createQrToken(MEMBER, SECRET, NOW));
    expect(token).not.toBeNull();
    expect(token!.memberId).toBe(MEMBER);
    expect(verifyQrToken(token!, SECRET, NOW)).toBe('valid');
  });

  it('accepts the neighbouring window for clock drift', () => {
    const token = parseQrToken(createQrToken(MEMBER, SECRET, NOW))!;
    expect(verifyQrToken(token, SECRET, NOW + QR_WINDOW_SECONDS * 1000)).toBe('valid');
  });

  it('expires a screenshot after two windows', () => {
    const token = parseQrToken(createQrToken(MEMBER, SECRET, NOW))!;
    expect(verifyQrToken(token, SECRET, NOW + 2 * QR_WINDOW_SECONDS * 1000)).toBe('expired');
  });

  it('rejects a token signed with another secret', () => {
    const token = parseQrToken(createQrToken(MEMBER, 'b'.repeat(64), NOW))!;
    expect(verifyQrToken(token, SECRET, NOW)).toBe('invalid');
  });

  it('rejects a token copied onto another member id', () => {
    const real = parseQrToken(createQrToken(MEMBER, SECRET, NOW))!;
    expect(verifyQrToken({ ...real, memberId: 'someone-else' }, SECRET, NOW)).toBe('invalid');
  });

  it('rejects a forged future window even with the right member', () => {
    const real = parseQrToken(createQrToken(MEMBER, SECRET, NOW))!;
    expect(verifyQrToken({ ...real, window: real.window + 1 }, SECRET, NOW)).toBe('invalid');
  });

  it.each([
    '',
    'hello',
    'AGF1.only.three',
    'AGF2.abc.123.0123456789abcdef',
    'AGF1.abc.12x.0123456789abcdef',
    'AGF1.abc.123.XYZ',
    'AGF1.bad id!.123.0123456789abcdef',
  ])('parses %p as null', (input) => {
    expect(parseQrToken(input)).toBeNull();
  });

  it('counts down to the next rotation', () => {
    expect(secondsUntilRotation(Date.UTC(2026, 0, 1, 0, 0, 0))).toBe(30);
    expect(secondsUntilRotation(Date.UTC(2026, 0, 1, 0, 0, 25))).toBe(5);
  });
});
