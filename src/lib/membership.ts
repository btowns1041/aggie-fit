import type { MemberStatus } from './checkin';

/**
 * What the Check-In tab shows instead of a code when the membership isn't
 * active. The database also refuses the QR secret to these members
 * (migration 20261211030000_member_gaps.sql), so this is the explanation,
 * not the enforcement.
 */
export type MembershipBlock = { title: string; message: string };

const BLOCKS: Record<Exclude<MemberStatus, 'active'>, MembershipBlock> = {
  suspended: {
    title: 'Membership suspended',
    message: 'Your Campus Rec membership is suspended, so there’s no check-in code. See the front desk.',
  },
  expired: {
    title: 'Membership expired',
    message: 'Your Campus Rec membership has expired, so there’s no check-in code. See the front desk to renew.',
  },
};

/** null when the member may check in; otherwise what to tell them. */
export function membershipBlock(status: MemberStatus): MembershipBlock | null {
  return status === 'active' ? null : BLOCKS[status];
}

/** Thrown by GymRepo.getQrSecret when the membership isn't active. */
export class MembershipInactiveError extends Error {
  constructor(readonly status: Exclude<MemberStatus, 'active'>) {
    super('not_active');
    this.name = 'MembershipInactiveError';
  }
}
