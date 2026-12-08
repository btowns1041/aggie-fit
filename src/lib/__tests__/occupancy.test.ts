import { AUTO_CHECKOUT_MINUTES } from '../checkin';
import { countOccupancy, crowdLevel } from '../occupancy';

const NOW = Date.UTC(2026, 11, 8, 15);

describe('occupancy', () => {
  it('counts only open, non-stale visits', () => {
    const visits = [
      { checkedInAt: NOW - 30 * 60_000, checkedOutAt: null },
      { checkedInAt: NOW - 60 * 60_000, checkedOutAt: NOW - 5 * 60_000 },
      { checkedInAt: NOW - (AUTO_CHECKOUT_MINUTES + 5) * 60_000, checkedOutAt: null },
    ];
    expect(countOccupancy(visits, NOW)).toBe(1);
  });

  it.each([
    [0, 'Not busy'],
    [50, 'Moderate'],
    [80, 'Busy'],
    [120, 'Packed'],
  ] as const)('%i of 120 people is %s', (count, level) => {
    expect(crowdLevel(count, 120).level).toBe(level);
  });

  it('caps the percentage at 100', () => {
    expect(crowdLevel(200, 120).percent).toBe(100);
  });
});
