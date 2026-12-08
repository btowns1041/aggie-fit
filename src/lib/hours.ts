/**
 * NCAT Campus Recreation Center hours, from
 * https://www.ncat.edu/campus-life/sports-and-fitness/campus-recreation-center/hours-of-operation.php
 * (read 2026-12-08). "Subject to change with notice": staff editing of hours
 * moves into the database in Phase 6.
 *
 * All times are campus local (America/New_York), whatever the device or
 * server time zone is.
 */
export const CAMPUS_TIME_ZONE = 'America/New_York';

/** Minutes after local midnight. close = 1440 means midnight. */
export type OpenHours = { open: number; close: number };
/** 0 = Sunday … 6 = Saturday */
type WeekSchedule = Record<number, OpenHours | null>;

const h = (hour: number, minute = 0) => hour * 60 + minute;

export const REGULAR_HOURS: WeekSchedule = {
  0: { open: h(14), close: h(21) }, // Sun 2 pm – 9 pm
  1: { open: h(6), close: h(24) }, // Mon 6 am – 12 am
  2: { open: h(6), close: h(24) },
  3: { open: h(6), close: h(24) },
  4: { open: h(6), close: h(24) }, // Thu
  5: { open: h(6), close: h(21) }, // Fri 6 am – 9 pm
  6: { open: h(9), close: h(14) }, // Sat 9 am – 2 pm
};

const weekdaysOnly = (hours: OpenHours): WeekSchedule => ({
  0: null, 1: hours, 2: hours, 3: hours, 4: hours, 5: hours, 6: null,
});

export type HoursException = {
  label: string;
  /** Inclusive local dates, YYYY-MM-DD */
  from: string;
  to: string;
  schedule: WeekSchedule;
};

export const HOURS_EXCEPTIONS: HoursException[] = [
  {
    // The page lists the end date as "December 11, 2027", which looks like a
    // typo for 2026. Confirm with Campus Rec.
    label: 'Finals Week',
    from: '2026-12-07',
    to: '2026-12-11',
    schedule: weekdaysOnly({ open: h(8), close: h(21) }),
  },
  {
    label: 'Winter Break',
    from: '2026-12-12',
    to: '2026-12-23',
    schedule: weekdaysOnly({ open: h(8), close: h(17) }),
  },
  {
    label: 'University Closed',
    from: '2026-12-24',
    to: '2027-01-01',
    schedule: { 0: null, 1: null, 2: null, 3: null, 4: null, 5: null, 6: null },
  },
  {
    label: 'Winter Break',
    from: '2027-01-02',
    to: '2027-01-10',
    schedule: weekdaysOnly({ open: h(8), close: h(17) }),
  },
];

export type CampusTime = { date: string; weekday: number; minutes: number };

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Converts an instant to campus-local date, weekday and minutes after midnight. */
export function toCampusTime(nowMs: number): CampusTime {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: CAMPUS_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(nowMs));
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? '';
  return {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    weekday: WEEKDAYS.indexOf(get('weekday')),
    minutes: Number(get('hour')) * 60 + Number(get('minute')),
  };
}

export function hoursForDate(date: string, weekday: number): {
  hours: OpenHours | null;
  label: string | null;
} {
  const exception = HOURS_EXCEPTIONS.find((e) => date >= e.from && date <= e.to);
  if (exception) return { hours: exception.schedule[weekday] ?? null, label: exception.label };
  return { hours: REGULAR_HOURS[weekday] ?? null, label: null };
}

export function isGymOpen(nowMs: number): boolean {
  const { date, weekday, minutes } = toCampusTime(nowMs);
  const { hours } = hoursForDate(date, weekday);
  return !!hours && minutes >= hours.open && minutes < hours.close;
}

/** e.g. "Tuesday, December 8", in campus time. */
export function campusDateLabel(nowMs: number): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: CAMPUS_TIME_ZONE,
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  }).format(new Date(nowMs));
}

export function formatMinutes(minutes: number): string {
  const hour24 = Math.floor(minutes / 60) % 24;
  const minute = minutes % 60;
  const suffix = hour24 < 12 ? 'am' : 'pm';
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return minute === 0 ? `${hour12} ${suffix}` : `${hour12}:${String(minute).padStart(2, '0')} ${suffix}`;
}

/** e.g. "Open now · until 9 pm", "Closed · opens 8 am", "Closed today". */
export function gymStatusText(nowMs: number): { open: boolean; text: string; label: string | null } {
  const { date, weekday, minutes } = toCampusTime(nowMs);
  const { hours, label } = hoursForDate(date, weekday);
  if (!hours) return { open: false, text: 'Closed today', label };
  if (minutes < hours.open) return { open: false, text: `Closed · opens ${formatMinutes(hours.open)}`, label };
  if (minutes >= hours.close) return { open: false, text: 'Closed for the day', label };
  return { open: true, text: `Open now · until ${formatMinutes(hours.close)}`, label };
}
