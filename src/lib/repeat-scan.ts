/**
 * The kiosk camera reports a code many times a second for as long as it is in
 * view. One presentation should count once, however long the phone or card is
 * held there, so repeats are ignored until it has been out of view for a moment.
 */
import { isQrToken, parseQrToken } from './qr-token.ts';

/** Out of view this long means the next sighting is a new, deliberate scan. */
export const OUT_OF_VIEW_MS = 3000;

export type LastScan = {
  data: string;
  /** When the code was last in view (or when its result left the screen). */
  seenAt: number;
  /** True once the scan was recognized: a check-in, check-out or duplicate. */
  accepted: boolean;
};

/** An app code changes every 30 s, but it is still the same phone. */
function presenter(data: string): string {
  const token = isQrToken(data.trim()) ? parseQrToken(data) : null;
  return token ? `member:${token.memberId}` : data;
}

/**
 * After an accepted scan, the same phone or card is a repeat, even when its
 * code rotates. After a refused one only the identical code is, so a fresh
 * code works right away.
 */
export function isRepeatScan(last: LastScan | null, data: string, nowMs: number): boolean {
  if (!last || nowMs - last.seenAt >= OUT_OF_VIEW_MS) return false;
  return last.accepted ? presenter(last.data) === presenter(data) : last.data === data;
}
