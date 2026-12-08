import { formatMinutes, gymStatusText, isGymOpen, toCampusTime } from '../hours';

// Eastern Standard Time is UTC-5 in December and January.
const est = (y: number, mo: number, d: number, hh: number, mm = 0) => Date.UTC(y, mo - 1, d, hh + 5, mm);

describe('campus hours', () => {
  it('converts to campus local time regardless of device zone', () => {
    expect(toCampusTime(est(2026, 12, 8, 10, 15))).toEqual({ date: '2026-12-08', weekday: 2, minutes: 615 });
  });

  it('uses finals week hours (8 am – 9 pm)', () => {
    expect(isGymOpen(est(2026, 12, 8, 7, 30))).toBe(false);
    expect(isGymOpen(est(2026, 12, 8, 8, 0))).toBe(true);
    expect(isGymOpen(est(2026, 12, 8, 20, 59))).toBe(true);
    expect(isGymOpen(est(2026, 12, 8, 21, 0))).toBe(false);
  });

  it('is closed on winter-break weekends and the university closure', () => {
    expect(isGymOpen(est(2026, 12, 12, 12))).toBe(false); // Saturday
    expect(isGymOpen(est(2026, 12, 14, 12))).toBe(true); // Monday 8–5
    expect(isGymOpen(est(2026, 12, 14, 17, 30))).toBe(false);
    expect(isGymOpen(est(2026, 12, 28, 12))).toBe(false); // university closed
  });

  it('returns to regular spring hours on Jan 11, 2027', () => {
    expect(isGymOpen(est(2027, 1, 12, 23, 30))).toBe(true); // Tue until midnight
    expect(isGymOpen(est(2027, 1, 15, 21, 30))).toBe(false); // Fri closes 9 pm
    expect(isGymOpen(est(2027, 1, 16, 9, 0))).toBe(true); // Sat 9–2
    expect(isGymOpen(est(2027, 1, 17, 13, 59))).toBe(false); // Sun opens 2 pm
  });

  it('describes the status for the home screen', () => {
    expect(gymStatusText(est(2026, 12, 8, 7))).toEqual({
      open: false,
      text: 'Closed · opens 8 am',
      label: 'Finals Week',
    });
    expect(gymStatusText(est(2027, 1, 12, 10)).text).toBe('Open now · until 12 am');
  });

  it('formats times', () => {
    expect(formatMinutes(0)).toBe('12 am');
    expect(formatMinutes(14 * 60 + 30)).toBe('2:30 pm');
    expect(formatMinutes(24 * 60)).toBe('12 am');
  });
});
