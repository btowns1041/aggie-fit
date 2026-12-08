/**
 * The whole scan → decision pipeline, with storage behind an interface so the
 * demo backend and the Supabase Edge Function run exactly the same rules.
 * The caller performs the write (insert visit / set checked_out_at).
 */
import { decideCheckIn, DENY_MESSAGES, type CheckInDecision, type MemberStatus } from './checkin.ts';
import { verifyQrToken } from './qr-token.ts';
import { classifyScan } from './scan.ts';

export type CheckInMethod = 'card' | 'app' | 'manual';

export type ScanMember = { id: string; firstName: string; status: MemberStatus };

export type ScanLookup = {
  findMemberById(id: string): Promise<ScanMember | null>;
  findMemberByCard(value: string): Promise<ScanMember | null>;
  findMemberByBannerId(bannerId: string): Promise<ScanMember | null>;
  getQrSecret(memberId: string): Promise<string | null>;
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

const deny = (method: CheckInMethod, reason: Extract<CheckInDecision, { action: 'deny' }>['reason'], member: ScanMember | null = null): ResolvedScan => ({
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
    } else {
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
};

/** Only the first name ever leaves the backend, so the kiosk shows nothing sensitive. */
export function describeOutcome(resolved: ResolvedScan, occupancy: number): ScanOutcome {
  const name = resolved.member?.firstName ?? '';
  switch (resolved.decision.action) {
    case 'check_in':
      return { status: 'checked_in', title: `Welcome, ${name}!`, message: 'You’re checked in. Aggie Pride!', occupancy };
    case 'check_out':
      return { status: 'checked_out', title: `See you next time, ${name}!`, message: 'You’re checked out.', occupancy };
    case 'duplicate':
      return { status: 'duplicate', title: `You’re already in, ${name}`, message: 'Your check-in was already recorded.', occupancy };
    case 'deny':
      return { status: 'denied', title: 'Access denied', message: DENY_MESSAGES[resolved.decision.reason], occupancy };
  }
}
