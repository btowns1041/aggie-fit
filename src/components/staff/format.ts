/** Display helpers for the staff dashboard. Dates are campus dates (YYYY-MM-DD). */

const utc = (date: string) => {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
};

const shortDate = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' });
const dayDate = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' });
const longDay = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric' });
const visitTime = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});

/** "Dec 7" */
export const formatShortDate = (date: string) => shortDate.format(utc(date));
/** "Tue, Dec 9" */
export const formatDayDate = (date: string) => dayDate.format(utc(date));
/** "Tuesday, December 9" */
export const formatLongDay = (date: string) => longDay.format(utc(date));
/** "Dec 9, 4:05 PM" in campus time */
export const formatVisit = (ms: number) => visitTime.format(new Date(ms));

/** 0.725 → "73%". null → "—". */
export const formatPercent = (ratio: number | null) => (ratio === null ? '—' : `${Math.round(ratio * 100)}%`);

export const formatCount = (n: number) => n.toLocaleString('en-US');

export const plural = (n: number, one: string, many = `${one}s`) => `${formatCount(n)} ${n === 1 ? one : many}`;

/**
 * Rounds an axis top up to a clean value whose half is also clean, without
 * wasting much height: 41 → 50, 180 → 200, 560 → 600, 1,200 → 1,500.
 */
export function niceMax(value: number): number {
  if (value <= 10) return 10;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  const step = magnitude >= 100 ? magnitude / 2 : magnitude;
  return Math.ceil(value / step) * step;
}
