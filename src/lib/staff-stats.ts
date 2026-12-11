/**
 * Staff dashboard numbers. Each backend produces the same raw aggregates
 * (the demo from memory in aggregate*(), Supabase from public.staff_overview()),
 * and summarizeStaffStats() derives everything the screen shows from them, so
 * both modes compute peaks, fill rates and no-shows in one place.
 */
import type { Booking, ClassSession } from './booking.ts';
import type { DenyReason, MemberStatus } from './checkin.ts';
import { addDays, campusLocalToMs, toCampusTime, weekdayOf } from './hours.ts';

/** Days of history the dashboard covers, today included. */
export const STATS_DAYS = 28;
/** A check-in this long before a class starts still counts as attending it. */
export const ATTEND_EARLY_MINUTES = 30;

export type DailyCount = { date: string; checkIns: number };
export type HourCount = { hour: number; checkIns: number };
export type ClassStatsRow = {
  name: string;
  /** Sessions that ran (not cancelled) and ended before today. */
  sessions: number;
  capacity: number;
  /** Booked spots, attended or not. Waitlisted and cancelled bookings don't count. */
  booked: number;
  attended: number;
};
export type DenialCount = { reason: DenyReason; count: number };

/** What both backends return. Dates are campus dates (YYYY-MM-DD). */
export type StaffStatsRaw = {
  today: string;
  /** Monday of the current campus week. */
  weekStart: string;
  /** One entry per day, oldest first, ending today: STATS_DAYS entries. */
  daily: DailyCount[];
  /** Today's arrivals per campus hour; hours with none may be left out. */
  todayHours: HourCount[];
  uniqueThisWeek: number;
  /** Per class, over the STATS_DAYS days before today. */
  classes: ClassStatsRow[];
  /** Denied scans per reason, over the last STATS_DAYS days including today. */
  denials: DenialCount[];
};

export type DenialGroup = 'expired' | 'suspended' | 'gym_closed' | 'bad_code' | 'not_found';

export const DENIAL_GROUPS: { group: DenialGroup; label: string; reasons: DenyReason[] }[] = [
  { group: 'expired', label: 'Expired membership', reasons: ['expired'] },
  { group: 'suspended', label: 'Suspended membership', reasons: ['suspended'] },
  { group: 'gym_closed', label: 'Gym closed', reasons: ['gym_closed'] },
  { group: 'bad_code', label: 'Expired, reused or invalid code', reasons: ['code_expired', 'code_used', 'invalid_code'] },
  { group: 'not_found', label: 'Card not recognized', reasons: ['not_found'] },
];

export type ClassSummary = ClassStatsRow & {
  /** booked / capacity, 0–1. Null when nothing ran. */
  fillRate: number | null;
  noShows: number;
  /** noShows / booked, 0–1. Null when nobody was booked. */
  noShowRate: number | null;
};

export type StaffOverview = StaffStatsRaw & {
  todayCheckIns: number;
  /** Today's busiest arrival hour so far; null before the first check-in. */
  peak: HourCount | null;
  /** Average check-ins per day over the full days before today. */
  dailyAverage: number;
  classTotals: ClassSummary;
  /** Fullest class first. */
  classRows: ClassSummary[];
  denialGroups: { group: DenialGroup; label: string; count: number }[];
  deniedTotal: number;
};

const ratio = (n: number, d: number) => (d > 0 ? n / d : null);

function summarizeClass(row: ClassStatsRow): ClassSummary {
  const noShows = Math.max(0, row.booked - row.attended);
  return { ...row, fillRate: ratio(row.booked, row.capacity), noShows, noShowRate: ratio(noShows, row.booked) };
}

export function summarizeStaffStats(raw: StaffStatsRaw): StaffOverview {
  const todayRow = raw.daily.find((d) => d.date === raw.today);
  const past = raw.daily.filter((d) => d.date < raw.today);
  // Ties go to the earlier hour.
  const peak = raw.todayHours
    .filter((h) => h.checkIns > 0)
    .reduce<HourCount | null>(
      (best, h) => (!best || h.checkIns > best.checkIns || (h.checkIns === best.checkIns && h.hour < best.hour) ? h : best),
      null,
    );

  const totals = raw.classes.reduce<ClassStatsRow>(
    (t, c) => ({
      name: 'All classes',
      sessions: t.sessions + c.sessions,
      capacity: t.capacity + c.capacity,
      booked: t.booked + c.booked,
      attended: t.attended + c.attended,
    }),
    { name: 'All classes', sessions: 0, capacity: 0, booked: 0, attended: 0 },
  );

  const denialGroups = DENIAL_GROUPS.map(({ group, label, reasons }) => ({
    group,
    label,
    count: raw.denials.filter((d) => reasons.includes(d.reason)).reduce((sum, d) => sum + d.count, 0),
  }));

  return {
    ...raw,
    todayCheckIns: todayRow?.checkIns ?? 0,
    peak,
    dailyAverage: past.length ? past.reduce((s, d) => s + d.checkIns, 0) / past.length : 0,
    classTotals: summarizeClass(totals),
    classRows: raw.classes
      .filter((c) => c.sessions > 0)
      .map(summarizeClass)
      .sort((a, b) => (b.fillRate ?? 0) - (a.fillRate ?? 0) || a.name.localeCompare(b.name)),
    denialGroups,
    deniedTotal: denialGroups.reduce((s, g) => s + g.count, 0),
  };
}

// ── In-memory aggregation (demo backend) ──────────────────────────────────
// Same definitions as public.staff_overview(); keep the two in step.

/** Monday of the campus week containing `date`. */
export function weekStartOf(date: string): string {
  return addDays(date, -((weekdayOf(date) + 6) % 7));
}

type Arrival = { memberId: string; checkedInAt: number };

export function aggregateCheckIns(visits: Arrival[], nowMs: number, days = STATS_DAYS) {
  const today = toCampusTime(nowMs).date;
  const weekStart = weekStartOf(today);
  const first = addDays(today, -(days - 1));
  const daily = new Map<string, number>();
  for (let i = 0; i < days; i++) daily.set(addDays(first, i), 0);
  const todayHours = new Map<number, number>();
  const weekMembers = new Set<string>();

  for (const v of visits) {
    if (v.checkedInAt > nowMs) continue;
    const local = toCampusTime(v.checkedInAt);
    if (local.date < first || local.date > today) continue;
    daily.set(local.date, (daily.get(local.date) ?? 0) + 1);
    if (local.date === today) {
      const hour = Math.floor(local.minutes / 60);
      todayHours.set(hour, (todayHours.get(hour) ?? 0) + 1);
    }
    if (local.date >= weekStart) weekMembers.add(v.memberId);
  }

  return {
    today,
    weekStart,
    daily: [...daily].map(([date, checkIns]) => ({ date, checkIns })),
    todayHours: [...todayHours].sort((a, b) => a[0] - b[0]).map(([hour, checkIns]) => ({ hour, checkIns })),
    uniqueThisWeek: weekMembers.size,
  };
}

/**
 * Per class, over sessions that ran in the `days` days before today. A booked
 * member attended when the booking is marked attended or they checked in from
 * ATTEND_EARLY_MINUTES before the start until the end.
 */
export function aggregateClasses(
  sessions: ClassSession[],
  bookings: Booking[],
  visits: Arrival[],
  nowMs: number,
  days = STATS_DAYS,
): ClassStatsRow[] {
  const today = toCampusTime(nowMs).date;
  const from = campusLocalToMs(addDays(today, -days), 0);
  const to = campusLocalToMs(today, 0);
  const arrivals = new Map<string, number[]>();
  for (const v of visits) {
    const list = arrivals.get(v.memberId);
    if (list) list.push(v.checkedInAt);
    else arrivals.set(v.memberId, [v.checkedInAt]);
  }
  const bySession = new Map<string, Booking[]>();
  for (const b of bookings) {
    if (b.status !== 'booked' && b.status !== 'attended') continue;
    const list = bySession.get(b.sessionId);
    if (list) list.push(b);
    else bySession.set(b.sessionId, [b]);
  }

  const byClass = new Map<string, ClassStatsRow>();
  for (const s of sessions) {
    if (s.cancelled || s.startsAt < from || s.endsAt > to) continue;
    const row = byClass.get(s.name) ?? { name: s.name, sessions: 0, capacity: 0, booked: 0, attended: 0 };
    row.sessions += 1;
    row.capacity += s.capacity;
    for (const b of bySession.get(s.id) ?? []) {
      row.booked += 1;
      const showedUp =
        b.status === 'attended' ||
        (arrivals.get(b.memberId) ?? []).some((t) => t >= s.startsAt - ATTEND_EARLY_MINUTES * 60_000 && t <= s.endsAt);
      if (showedUp) row.attended += 1;
    }
    byClass.set(s.name, row);
  }
  return [...byClass.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export type DenialEvent = { at: number; reason: DenyReason };

export function aggregateDenials(events: DenialEvent[], nowMs: number, days = STATS_DAYS): DenialCount[] {
  const from = campusLocalToMs(addDays(toCampusTime(nowMs).date, -(days - 1)), 0);
  const counts = new Map<DenyReason, number>();
  for (const e of events) {
    if (e.at < from || e.at > nowMs) continue;
    counts.set(e.reason, (counts.get(e.reason) ?? 0) + 1);
  }
  return [...counts].map(([reason, count]) => ({ reason, count }));
}

// ── Member lookup ────────────────────────────────────────────────────────

export const MEMBER_SEARCH_LIMIT = 20;

export type MemberSummary = {
  id: string;
  firstName: string;
  lastName: string;
  bannerId: string;
  role: 'student' | 'staff' | 'admin' | 'kiosk';
  status: MemberStatus;
  /** Most recent check-in, if any. */
  lastVisitAt: number | null;
  /** Inside right now (an open, not yet auto-closed visit). */
  checkedIn: boolean;
};

export type MemberQuery = { kind: 'banner'; value: string } | { kind: 'name'; value: string };

/**
 * What a lookup means. Digits search Banner IDs by prefix (3–9 digits);
 * anything else searches names (2+ characters). Too short → null: no search.
 * Same rules as public.staff_member_search().
 */
export function parseMemberQuery(query: string): MemberQuery | null {
  const q = query.trim().replace(/\s+/g, ' ');
  if (/^\d+$/.test(q)) return q.length >= 3 && q.length <= 9 ? { kind: 'banner', value: q } : null;
  if (q.length < 2 || q.length > 80) return null;
  return { kind: 'name', value: q.toLowerCase() };
}

export function matchesMemberQuery(member: { firstName: string; lastName: string; bannerId: string }, query: MemberQuery): boolean {
  if (query.kind === 'banner') return member.bannerId.startsWith(query.value);
  return `${member.firstName} ${member.lastName}`.toLowerCase().includes(query.value);
}
