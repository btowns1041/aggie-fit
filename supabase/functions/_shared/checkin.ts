// GENERATED from src/lib/checkin.ts by scripts/sync-edge-shared.mjs. Do not edit here:
// change src/lib/checkin.ts, then run `node scripts/sync-edge-shared.mjs`.
/**
 * Check-in rules, kept free of I/O so the demo backend, the Edge Function
 * and the tests all share one decision.
 */
export const AUTO_CHECKOUT_MINUTES = 180;
/** A second scan within this many seconds is treated as an accidental double scan. */
export const DOUBLE_SCAN_SECONDS = 60;

export type MemberStatus = 'active' | 'suspended' | 'expired';

export type DenyReason =
  | 'not_found'
  | 'suspended'
  | 'expired'
  | 'gym_closed'
  | 'code_expired'
  | 'code_used'
  | 'invalid_code';

export type CheckInDecision =
  | { action: 'check_in'; closeStaleVisit: boolean }
  | { action: 'check_out' }
  | { action: 'duplicate' }
  | { action: 'deny'; reason: DenyReason };

export type DecisionInput = {
  member: { status: MemberStatus } | null;
  /** Start time (ms) of the member's visit with no check-out, if any. */
  openVisitStartedAt: number | null;
  gymOpen: boolean;
  nowMs: number;
};

export function isVisitStale(startedAtMs: number, nowMs: number): boolean {
  return nowMs - startedAtMs >= AUTO_CHECKOUT_MINUTES * 60_000;
}

export function decideCheckIn({ member, openVisitStartedAt, gymOpen, nowMs }: DecisionInput): CheckInDecision {
  if (!member) return { action: 'deny', reason: 'not_found' };
  if (member.status !== 'active') return { action: 'deny', reason: member.status };

  if (openVisitStartedAt !== null && !isVisitStale(openVisitStartedAt, nowMs)) {
    if (nowMs - openVisitStartedAt < DOUBLE_SCAN_SECONDS * 1000) return { action: 'duplicate' };
    // Checking out is always allowed, even after closing time.
    return { action: 'check_out' };
  }

  if (!gymOpen) return { action: 'deny', reason: 'gym_closed' };
  return { action: 'check_in', closeStaleVisit: openVisitStartedAt !== null };
}

export const DENY_MESSAGES: Record<DenyReason, string> = {
  not_found: 'Card not recognized. Please see the front desk.',
  suspended: 'Membership suspended. Please see the front desk.',
  expired: 'Membership expired. Please see the front desk.',
  gym_closed: 'The gym is closed right now.',
  code_expired: 'This code has expired. Refresh your card in the app.',
  code_used: 'This code was already scanned. Wait for a new code on your card, then scan again.',
  invalid_code: 'Invalid code. Please open your card in the app.',
};
