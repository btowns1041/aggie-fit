import { busyTimes, compareToUsual, longHour, openHoursFor, shortHour } from '../busy-times';
import { addDays, campusLocalToMs, weekdayOf } from '../hours';

// Two Tuesdays in regular spring hours (Tue = 6 am – 12 am).
const TUE_1 = '2027-01-12';
const TUE_2 = '2027-01-19';
const at = (date: string, h: number, m = 0) => campusLocalToMs(date, h * 60 + m);

describe('date helpers', () => {
  it('adds days across months and years', () => {
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02');
    expect(addDays('2027-01-12', -28)).toBe('2026-12-15');
  });

  it('finds the weekday of a date', () => {
    expect(weekdayOf(TUE_1)).toBe(2);
  });

  it('converts campus local time to an instant in EST and EDT', () => {
    expect(at(TUE_1, 17)).toBe(Date.UTC(2027, 0, 12, 22)); // EST, UTC-5
    expect(at('2027-06-15', 17)).toBe(Date.UTC(2027, 5, 15, 21)); // EDT, UTC-4
  });
});

describe('busyTimes', () => {
  it('lists every open hour for the weekday', () => {
    expect(openHoursFor(2)).toEqual([6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23]);
    expect(openHoursFor(6)).toEqual([9, 10, 11, 12, 13]); // Sat 9 am – 2 pm
  });

  it('averages person-hours per hour across days', () => {
    const visits = [
      // Day 1: two people for the whole 5 pm hour
      { checkedInAt: at(TUE_1, 17), checkedOutAt: at(TUE_1, 18) },
      { checkedInAt: at(TUE_1, 17), checkedOutAt: at(TUE_1, 18) },
      // Day 2: one person for half of the 5 pm hour
      { checkedInAt: at(TUE_2, 17, 30), checkedOutAt: at(TUE_2, 18) },
    ];
    const five = busyTimes(visits, 2).find((h) => h.hour === 17);
    expect(five?.average).toBe(1.3); // (2 + 0.5) / 2 days, rounded
  });

  it('splits a visit across the hours it spans', () => {
    const visits = [{ checkedInAt: at(TUE_1, 16, 30), checkedOutAt: at(TUE_1, 18, 15) }];
    const result = Object.fromEntries(busyTimes(visits, 2).map((h) => [h.hour, h.average]));
    expect(result[16]).toBe(0.5);
    expect(result[17]).toBe(1);
    expect(result[18]).toBe(0.3); // 15 min, rounded
  });

  it('ignores other weekdays and the excluded date', () => {
    const visits = [
      { checkedInAt: at('2027-01-13', 17), checkedOutAt: at('2027-01-13', 18) }, // Wednesday
      { checkedInAt: at(TUE_2, 17), checkedOutAt: at(TUE_2, 18) },
    ];
    expect(busyTimes(visits, 2, TUE_2).every((h) => h.average === 0)).toBe(true);
  });

  it('counts an unclosed visit up to the auto check-out', () => {
    const visits = [{ checkedInAt: at(TUE_1, 6), checkedOutAt: null }];
    const result = Object.fromEntries(busyTimes(visits, 2).map((h) => [h.hour, h.average]));
    expect([result[6], result[7], result[8], result[9]]).toEqual([1, 1, 1, 0]);
  });
});

describe('compareToUsual', () => {
  it.each([
    [60, 40, 'busier'],
    [42, 40, 'usual'],
    [20, 40, 'quieter'],
    [5, 1, null],
  ] as const)('%i now vs %i usual is %p', (live, usual, expected) => {
    expect(compareToUsual(live, usual)).toBe(expected);
  });
});

describe('hour labels', () => {
  it('formats short and long hours', () => {
    expect([shortHour(6), shortHour(12), shortHour(21), shortHour(0)]).toEqual(['6a', '12p', '9p', '12a']);
    expect(longHour(17)).toBe('5 PM');
  });
});
