import { isVisitStale } from './checkin.ts';

export type VisitTimes = { checkedInAt: number; checkedOutAt: number | null };

/** People inside now: open visits that haven't passed the auto check-out time. */
export function countOccupancy(visits: VisitTimes[], nowMs: number): number {
  return visits.filter((v) => v.checkedOutAt === null && !isVisitStale(v.checkedInAt, nowMs)).length;
}

export type CrowdLevel = 'Not busy' | 'Moderate' | 'Busy' | 'Packed';

export function crowdLevel(count: number, capacity: number): { level: CrowdLevel; percent: number } {
  const percent = capacity > 0 ? Math.min(100, Math.round((count / capacity) * 100)) : 0;
  const level: CrowdLevel =
    percent < 35 ? 'Not busy' : percent < 65 ? 'Moderate' : percent < 90 ? 'Busy' : 'Packed';
  return { level, percent };
}
