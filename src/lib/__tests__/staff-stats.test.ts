import type { Booking, ClassSession } from '../booking';
import { campusLocalToMs } from '../hours';
import {
  aggregateCheckIns,
  aggregateClasses,
  aggregateDenials,
  matchesMemberQuery,
  parseMemberQuery,
  STATS_DAYS,
  summarizeStaffStats,
  weekStartOf,
  type StaffStatsRaw,
} from '../staff-stats';

// Thursday 2026-12-10, 3:00 pm campus time.
const TODAY = '2026-12-10';
const at = (date: string, hour: number, minute = 0) => campusLocalToMs(date, hour * 60 + minute);
const NOW = at(TODAY, 15);

describe('weekStartOf', () => {
  it('is the Monday of the campus week', () => {
    expect(weekStartOf('2026-12-10')).toBe('2026-12-07'); // Thursday
    expect(weekStartOf('2026-12-07')).toBe('2026-12-07'); // Monday
    expect(weekStartOf('2026-12-13')).toBe('2026-12-07'); // Sunday ends the week
  });
});

describe('aggregateCheckIns', () => {
  const visits = [
    { memberId: 'a', checkedInAt: at(TODAY, 7, 5) },
    { memberId: 'b', checkedInAt: at(TODAY, 12, 10) },
    { memberId: 'c', checkedInAt: at(TODAY, 12, 50) },
    { memberId: 'a', checkedInAt: at(TODAY, 16) }, // later than now: not yet
    { memberId: 'd', checkedInAt: at('2026-12-07', 9) }, // Monday this week
    { memberId: 'e', checkedInAt: at('2026-12-06', 9) }, // Sunday: last week
    { memberId: 'f', checkedInAt: at('2026-11-13', 9) }, // first day of the window
    { memberId: 'g', checkedInAt: at('2026-11-12', 23, 30) }, // just outside it
  ];

  it('counts each campus day of the window, oldest first, ending today', () => {
    const result = aggregateCheckIns(visits, NOW);
    expect(result.daily).toHaveLength(STATS_DAYS);
    expect(result.daily[0]).toEqual({ date: '2026-11-13', checkIns: 1 });
    expect(result.daily.at(-1)).toEqual({ date: TODAY, checkIns: 3 });
    expect(result.daily.reduce((s, d) => s + d.checkIns, 0)).toBe(6);
  });

  it('counts today by arrival hour and distinct members since Monday', () => {
    const result = aggregateCheckIns(visits, NOW);
    expect(result.todayHours).toEqual([
      { hour: 7, checkIns: 1 },
      { hour: 12, checkIns: 2 },
    ]);
    expect(result).toMatchObject({ today: TODAY, weekStart: '2026-12-07', uniqueThisWeek: 4 });
  });
});

describe('aggregateClasses', () => {
  const session = (id: string, date: string, extra: Partial<ClassSession> = {}): ClassSession => ({
    id,
    classId: 'spin',
    name: 'Spin',
    category: 'cardio',
    instructor: 'Coach',
    room: 'Studio',
    startsAt: at(date, 12),
    endsAt: at(date, 12, 45),
    capacity: 10,
    cancelled: false,
    ...extra,
  });
  const booking = (sessionId: string, memberId: string, status: Booking['status']): Booking => ({
    id: `${sessionId}-${memberId}`,
    sessionId,
    memberId,
    status,
    createdAt: 0,
  });

  it('counts booked spots, attendance by check-in or status, and skips today, cancelled and old sessions', () => {
    const sessions = [
      session('s1', '2026-12-09'),
      session('s2', '2026-12-08'),
      session('cancelled', '2026-12-08', { cancelled: true, startsAt: at('2026-12-08', 18), endsAt: at('2026-12-08', 19) }),
      session('today', TODAY, { startsAt: at(TODAY, 8), endsAt: at(TODAY, 9) }),
      session('old', '2026-11-01'),
      session('yoga', '2026-12-09', { name: 'Yoga', capacity: 4 }),
    ];
    const bookings = [
      booking('s1', 'a', 'booked'), // checked in 20 min early → attended
      booking('s1', 'b', 'booked'), // checked in 40 min early → no-show
      booking('s1', 'c', 'attended'),
      booking('s1', 'd', 'waitlisted'), // not a spot
      booking('s1', 'e', 'cancelled'),
      booking('s2', 'a', 'booked'), // no check-in that day → no-show
      booking('cancelled', 'a', 'booked'),
      booking('today', 'a', 'booked'),
      booking('old', 'a', 'booked'),
      booking('yoga', 'f', 'booked'), // checked in during class
    ];
    const visits = [
      { memberId: 'a', checkedInAt: at('2026-12-09', 11, 40) },
      { memberId: 'b', checkedInAt: at('2026-12-09', 11, 20) },
      { memberId: 'f', checkedInAt: at('2026-12-09', 12, 30) },
    ];
    expect(aggregateClasses(sessions, bookings, visits, NOW)).toEqual([
      { name: 'Spin', sessions: 2, capacity: 20, booked: 4, attended: 2 },
      { name: 'Yoga', sessions: 1, capacity: 4, booked: 1, attended: 1 },
    ]);
  });
});

describe('aggregateDenials', () => {
  it('counts reasons over the window, today included', () => {
    const events = [
      { at: at(TODAY, 9), reason: 'expired' as const },
      { at: at(TODAY, 10), reason: 'expired' as const },
      { at: at('2026-11-13', 9), reason: 'suspended' as const },
      { at: at('2026-11-12', 9), reason: 'suspended' as const }, // too old
      { at: at(TODAY, 18), reason: 'gym_closed' as const }, // in the future
    ];
    expect(aggregateDenials(events, NOW)).toEqual([
      { reason: 'expired', count: 2 },
      { reason: 'suspended', count: 1 },
    ]);
  });
});

describe('summarizeStaffStats', () => {
  const raw: StaffStatsRaw = {
    today: TODAY,
    weekStart: '2026-12-07',
    daily: [
      { date: '2026-12-08', checkIns: 100 },
      { date: '2026-12-09', checkIns: 140 },
      { date: TODAY, checkIns: 30 },
    ],
    todayHours: [
      { hour: 7, checkIns: 12 },
      { hour: 9, checkIns: 3 },
      { hour: 12, checkIns: 12 },
    ],
    uniqueThisWeek: 88,
    classes: [
      { name: 'Yoga', sessions: 2, capacity: 40, booked: 20, attended: 15 },
      { name: 'Spin', sessions: 2, capacity: 32, booked: 32, attended: 30 },
      { name: 'Nothing ran', sessions: 0, capacity: 0, booked: 0, attended: 0 },
    ],
    denials: [
      { reason: 'expired', count: 9 },
      { reason: 'code_used', count: 2 },
      { reason: 'invalid_code', count: 1 },
      { reason: 'gym_closed', count: 4 },
    ],
  };

  it('derives today, the peak hour (earliest on a tie) and the average of past days', () => {
    const o = summarizeStaffStats(raw);
    expect(o.todayCheckIns).toBe(30);
    expect(o.peak).toEqual({ hour: 7, checkIns: 12 });
    expect(o.dailyAverage).toBe(120);
  });

  it('has no peak before the first check-in', () => {
    expect(summarizeStaffStats({ ...raw, todayHours: [] }).peak).toBeNull();
  });

  it('computes fill rate and no-shows overall and per class, fullest first', () => {
    const o = summarizeStaffStats(raw);
    expect(o.classTotals).toMatchObject({ sessions: 4, capacity: 72, booked: 52, attended: 45, noShows: 7 });
    expect(o.classTotals.fillRate).toBeCloseTo(52 / 72);
    expect(o.classRows.map((c) => [c.name, c.fillRate, c.noShows])).toEqual([
      ['Spin', 1, 2],
      ['Yoga', 0.5, 5],
    ]);
    expect(o.classRows[1].noShowRate).toBe(0.25);
  });

  it('groups denials in a fixed order, with zeros kept', () => {
    const o = summarizeStaffStats(raw);
    expect(o.denialGroups.map((g) => [g.group, g.count])).toEqual([
      ['expired', 9],
      ['suspended', 0],
      ['gym_closed', 4],
      ['bad_code', 3],
      ['not_found', 0],
    ]);
    expect(o.deniedTotal).toBe(16);
  });

  it('copes with no classes at all', () => {
    const o = summarizeStaffStats({ ...raw, classes: [] });
    expect(o.classTotals).toMatchObject({ fillRate: null, noShowRate: null, noShows: 0 });
    expect(o.classRows).toEqual([]);
  });
});

describe('member lookup queries', () => {
  it('treats 3–9 digits as a Banner ID prefix and 2+ characters as a name', () => {
    expect(parseMemberQuery(' 950123 ')).toEqual({ kind: 'banner', value: '950123' });
    expect(parseMemberQuery('95')).toBeNull();
    expect(parseMemberQuery('9501234567')).toBeNull();
    expect(parseMemberQuery('J')).toBeNull();
    expect(parseMemberQuery('  Jordan   Smith ')).toEqual({ kind: 'name', value: 'jordan smith' });
  });

  it('matches names case-insensitively, including first + last', () => {
    const m = { firstName: 'Jordan', lastName: 'Smith', bannerId: '000100000' };
    expect(matchesMemberQuery(m, parseMemberQuery('smi')!)).toBe(true);
    expect(matchesMemberQuery(m, parseMemberQuery('jordan s')!)).toBe(true);
    expect(matchesMemberQuery(m, parseMemberQuery('taylor')!)).toBe(false);
    expect(matchesMemberQuery(m, parseMemberQuery('000100')!)).toBe(true);
    expect(matchesMemberQuery(m, parseMemberQuery('100000')!)).toBe(false);
  });
});
