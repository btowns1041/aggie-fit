/**
 * "Usual busy times": the average number of people inside during each open
 * hour of a weekday, from past check-ins. Same idea as the SQL function
 * public.busy_times() the Supabase backend uses.
 */
import { AUTO_CHECKOUT_MINUTES } from './checkin.ts';
import { REGULAR_HOURS, toCampusTime, type CampusTime } from './hours.ts';

export type BusyHour = { hour: number; average: number };

type VisitSpan = { checkedInAt: number; checkedOutAt: number | null };

const HOUR_MS = 3_600_000;

/** Open hours (0–23) for a weekday on the regular schedule. */
export function openHoursFor(weekday: number): number[] {
  const hours = REGULAR_HOURS[weekday];
  if (!hours) return [];
  const first = Math.floor(hours.open / 60);
  const last = Math.ceil(hours.close / 60) - 1;
  return Array.from({ length: last - first + 1 }, (_, i) => first + i);
}

/**
 * Eastern time is always a whole number of hours off UTC, so campus hours
 * line up with UTC hours. Converting once per UTC hour (not per visit) keeps
 * this fast enough for weeks of history on a phone.
 */
function makeHourLookup() {
  const cache = new Map<number, CampusTime>();
  return (utcHourStart: number) => {
    let local = cache.get(utcHourStart);
    if (!local) {
      local = toCampusTime(utcHourStart);
      cache.set(utcHourStart, local);
    }
    return local;
  };
}

/**
 * @param excludeDate campus date (YYYY-MM-DD) to leave out, normally today,
 *   so a half-finished day doesn't drag the average down.
 */
export function busyTimes(visits: VisitSpan[], weekday: number, excludeDate?: string): BusyHour[] {
  const lookup = makeHourLookup();
  // date → person-hours per local hour
  const byDate = new Map<string, number[]>();

  for (const visit of visits) {
    const end = visit.checkedOutAt ?? visit.checkedInAt + AUTO_CHECKOUT_MINUTES * 60_000;
    for (let hourStart = Math.floor(visit.checkedInAt / HOUR_MS) * HOUR_MS; hourStart < end; hourStart += HOUR_MS) {
      const local = lookup(hourStart);
      if (local.weekday !== weekday || local.date === excludeDate) continue;
      const overlap = Math.min(end, hourStart + HOUR_MS) - Math.max(visit.checkedInAt, hourStart);
      if (overlap <= 0) continue;
      let hours = byDate.get(local.date);
      if (!hours) {
        hours = new Array(24).fill(0);
        byDate.set(local.date, hours);
      }
      hours[Math.floor(local.minutes / 60)] += overlap / HOUR_MS;
    }
  }

  const days = byDate.size;
  return openHoursFor(weekday).map((hour) => {
    let total = 0;
    byDate.forEach((hours) => (total += hours[hour]));
    return { hour, average: days ? Math.round((total / days) * 10) / 10 : 0 };
  });
}

export type LiveComparison = 'busier' | 'usual' | 'quieter';

/** Compares the live count with the usual one for this hour, like "Busier than usual". */
export function compareToUsual(live: number, usual: number): LiveComparison | null {
  if (usual < 3) return null; // too little history to say
  const ratio = live / usual;
  if (ratio >= 1.2) return 'busier';
  if (ratio <= 0.8) return 'quieter';
  return 'usual';
}

/** "6a", "12p", "9p" style axis labels. */
export function shortHour(hour: number): string {
  const suffix = hour < 12 ? 'a' : 'p';
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${h12}${suffix}`;
}

/** "6 AM", "12 PM" for readouts. */
export function longHour(hour: number): string {
  const suffix = hour < 12 ? 'AM' : 'PM';
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${h12} ${suffix}`;
}
