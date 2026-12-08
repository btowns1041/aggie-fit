import { createQrToken } from '../qr-token';
import { classifyScan, normalizeCardValue } from '../scan';

describe('classifyScan', () => {
  it('recognizes an app QR token', () => {
    const data = createQrToken('member-1', 'secret', Date.now());
    expect(classifyScan(data, 'qr')).toMatchObject({ kind: 'app', token: { memberId: 'member-1' } });
  });

  it('recognizes a physical card barcode', () => {
    expect(classifyScan('950123456', 'code39')).toEqual({ kind: 'card', value: '950123456' });
  });

  it('strips Code 39 start/stop characters', () => {
    expect(normalizeCardValue(' *950123456* ')).toBe('950123456');
  });

  it('rejects a random QR code (e.g. a URL)', () => {
    expect(classifyScan('https://example.com', 'qr')).toEqual({ kind: 'unknown' });
  });

  it('rejects a malformed app token', () => {
    expect(classifyScan('AGF1.broken', 'qr')).toEqual({ kind: 'unknown' });
  });

  it('rejects barcode data with odd characters', () => {
    expect(classifyScan("950'; drop table", 'code128')).toEqual({ kind: 'unknown' });
  });
});
