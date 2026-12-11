import { membershipBlock, MembershipInactiveError } from '../membership';

describe('membershipBlock (G-02)', () => {
  it('lets active members check in', () => {
    expect(membershipBlock('active')).toBeNull();
  });

  it.each(['suspended', 'expired'] as const)('sends a %s member to the front desk', (status) => {
    const block = membershipBlock(status);
    expect(block?.title).toMatch(new RegExp(status, 'i'));
    expect(block?.message).toMatch(/front desk/);
    expect(block?.message).toMatch(/no check-in code/);
  });

  it('carries the status on the error the repos throw', () => {
    const error = new MembershipInactiveError('suspended');
    expect(error).toBeInstanceOf(Error);
    expect(error.status).toBe('suspended');
    expect(error.message).toBe('not_active');
  });
});
