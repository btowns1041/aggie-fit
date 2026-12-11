// GENERATED from src/lib/process-scan.ts by scripts/sync-edge-shared.mjs. Do not edit here:
// change src/lib/process-scan.ts, then run `node scripts/sync-edge-shared.mjs`.
/**
 * The whole scan → decision pipeline, with storage behind an interface so the
 * demo backend and the Supabase Edge Function run exactly the same rules.
 * The caller performs the write (insert visit / set checked_out_at), and the
 * caller enforces who may scan (staff-only manual entry, rate limits), because
 * that depends on the signed-in account.
 *
 * The Edge Function runs a synced copy of this file from
 * supabase/functions/_shared/ (see scripts/sync-edge-shared.mjs).
 */
import { decideCheckIn, DENY_MESSAGES, type CheckInDecision, type MemberStatus } from './checkin.ts';
import { verifyQrToken } from './qr-token.ts';
import { classifyScan } from './scan.ts';

export type CheckInMethod = 'card' | 'app' | 'manual';

export type ScanMember = {
  id: string;
  firstName: string;
  status: MemberStatus;
  /** Shown large on the kiosk so staff can match the face (S-06). Null when none is on file. */
  photoUrl: string | null;
};

export type ScanLookup = {
  findMemberById(id: string): Promise<ScanMember | null>;
  findMemberByCard(value: string): Promise<ScanMember | null>;
  findMemberByBannerId(bannerId: string): Promise<ScanMember | null>;
  getQrSecret(memberId: string): Promise<string | null>;
  /**
   * Atomically records `window` as the member's last accepted QR window.
   * Returns false when a code from this window or a later one was already
   * accepted, so each code works once (S-05).
   */
  consumeQrWindow(memberId: string, window: number): Promise<boolean>;
  getOpenVisitStart(memberId: string): Promise<number | null>;
};

export type ScanInput =
  | { type: 'barcode'; data: string; barcodeType: string }
  | { type: 'manual'; bannerId: string };

export type ResolvedScan = {
  member: ScanMember | null;
  method: CheckInMethod;
  decision: CheckInDecision;
};

export const BANNER_ID_PATTERN = /^\d{9}$/;

/** Per scanner account (one kiosk or staff login), per minute. */
export const SCAN_RATE_LIMIT = { limit: 60, windowSeconds: 60 } as const;
/** Typed Banner IDs, per scanner account, per minute. Stops ID enumeration. */
export const MANUAL_RATE_LIMIT = { limit: 5, windowSeconds: 60 } as const;

const deny = (
  method: CheckInMethod,
  reason: Extract<CheckInDecision, { action: 'deny' }>['reason'],
  member: ScanMember | null = null,
): ResolvedScan => ({
  member,
  method,
  decision: { action: 'deny', reason },
});

export async function resolveScan(
  input: ScanInput,
  lookup: ScanLookup,
  nowMs: number,
  gymOpen: boolean,
): Promise<ResolvedScan> {
  let member: ScanMember | null;
  let method: CheckInMethod;

  if (input.type === 'manual') {
    method = 'manual';
    const bannerId = input.bannerId.trim();
    // A malformed ID and an unknown one get the same answer, so the kiosk is
    // not an oracle for which Banner IDs exist.
    if (!BANNER_ID_PATTERN.test(bannerId)) return deny(method, 'not_found');
    member = await lookup.findMemberByBannerId(bannerId);
  } else {
    const scan = classifyScan(input.data, input.barcodeType);
    if (scan.kind === 'unknown') return deny('card', 'invalid_code');

    if (scan.kind === 'app') {
      method = 'app';
      member = await lookup.findMemberById(scan.token.memberId);
      const secret = member ? await lookup.getQrSecret(member.id) : null;
      if (!member || !secret) return deny(method, 'invalid_code');
      const verification = verifyQrToken(scan.token, secret, nowMs);
      if (verification === 'invalid') return deny(method, 'invalid_code');
      if (verification === 'expired') return deny(method, 'code_expired', member);
      // Only a correctly signed, in-date code may spend the window.
      if (!(await lookup.consumeQrWindow(member.id, scan.token.window))) return deny(method, 'code_used', member);
    } else {
      // A card barcode is a fixed ID printed on plastic: anyone holding the
      // card (or a photo of it) can present it. There is no cryptographic fix
      // for that, so the kiosk shows the member's photo for staff to match.
      method = 'card';
      member = await lookup.findMemberByCard(scan.value);
    }
  }

  const openVisitStartedAt = member ? await lookup.getOpenVisitStart(member.id) : null;
  const decision = decideCheckIn({ member, openVisitStartedAt, gymOpen, nowMs });
  return { member, method, decision };
}

export type ScanOutcome = {
  status: 'checked_in' | 'checked_out' | 'duplicate' | 'denied';
  title: string;
  message: string;
  occupancy: number;
  /** Set for check-ins, check-outs and duplicates only: first name and photo, nothing else. */
  member: { firstName: string; photoUrl: string | null } | null;
  /** Set when the scanner hit a rate limit. */
  retryAfterSeconds?: number;
};

/** Only the first name and photo ever leave the backend, so the kiosk shows nothing sensitive. */
export function describeOutcome(resolved: ResolvedScan, occupancy: number): ScanOutcome {
  const name = resolved.member?.firstName ?? '';
  const member = resolved.member ? { firstName: resolved.member.firstName, photoUrl: resolved.member.photoUrl } : null;
  switch (resolved.decision.action) {
    case 'check_in':
      return { status: 'checked_in', title: `Welcome, ${name}!`, message: 'You’re checked in. Aggie Pride!', occupancy, member };
    case 'check_out':
      return { status: 'checked_out', title: `See you next time, ${name}!`, message: 'You’re checked out.', occupancy, member };
    case 'duplicate':
      return { status: 'duplicate', title: `You’re already in, ${name}`, message: 'Your check-in was already recorded.', occupancy, member };
    case 'deny':
      return {
        status: 'denied',
        title: 'Access denied',
        message: DENY_MESSAGES[resolved.decision.reason],
        occupancy,
        member: null,
      };
  }
}

/** Manual Banner ID entry from an account that is not staff (S-03). */
export function staffOnlyOutcome(occupancy: number): ScanOutcome {
  return {
    status: 'denied',
    title: 'Staff only',
    message: 'Banner ID entry needs a staff member. Please scan your card or app code.',
    occupancy,
    member: null,
  };
}

export function rateLimitedOutcome(retryAfterSeconds: number, occupancy: number): ScanOutcome {
  return {
    status: 'denied',
    title: 'Too many scans',
    message: `Please wait ${retryAfterSeconds} seconds and try again.`,
    occupancy,
    member: null,
    retryAfterSeconds,
  };
}
