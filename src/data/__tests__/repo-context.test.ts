import { createRepo, homeFor } from '../repo-context';
import { DemoGymRepo } from '../demo-repo';
import { SupabaseGymRepo } from '../supabase-repo';
import type { Member } from '../types';

describe('createRepo', () => {
  it('builds the in-memory repo only in demo mode', () => {
    expect(createRepo({ ok: true, mode: 'demo', warning: null })).toBeInstanceOf(DemoGymRepo);
  });

  it('builds the Supabase repo in supabase mode, with no demo students', async () => {
    const repo = createRepo({
      ok: true,
      mode: 'supabase',
      url: 'https://abc.supabase.co',
      anonKey: 'sb_publishable_test',
      auth: { oauthProvider: 'azure', emailOtp: true },
      warning: null,
    });
    expect(repo).toBeInstanceOf(SupabaseGymRepo);
    expect(repo.mode).toBe('supabase');
    expect(await repo.listDemoStudents()).toEqual([]);
  });
});

describe('homeFor', () => {
  const member = (role: Member['role']) => ({ role }) as Member;
  it('sends kiosk accounts to the scanner, staff and admins to the dashboard, students to their tabs', () => {
    expect(homeFor(member('kiosk'))).toBe('/kiosk');
    expect(homeFor(member('student'))).toBe('/(student)');
    expect(homeFor(member('staff'))).toBe('/staff');
    expect(homeFor(member('admin'))).toBe('/staff');
  });
});
