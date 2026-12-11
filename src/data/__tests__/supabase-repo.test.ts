import { BOOKING_DENY_MESSAGES } from '@/lib/booking';
import { addDays, campusLocalToMs } from '@/lib/hours';
import { MembershipInactiveError } from '@/lib/membership';
import type { AppSupabaseClient } from '@/lib/supabase';

import { ERROR_MESSAGES, errorCode, friendlyError, SupabaseGymRepo } from '../supabase-repo';

type Result = { data: unknown; error: unknown };
type Call = { table: string; method: string; args: unknown[] };

const ok = (data: unknown): Result => ({ data, error: null });
const sqlError = (message: string, code = 'P0001'): Result => ({ data: null, error: { message, code } });

/**
 * A stand-in for the supabase-js client. `from(table)` returns a chainable,
 * awaitable query builder that resolves to the next queued result for that
 * table and records every filter it was given.
 */
function fakeClient({
  tables = {},
  rpcs = {},
  invoke = ok(null),
}: {
  tables?: Record<string, Result[]>;
  rpcs?: Record<string, Result>;
  invoke?: Result | (() => Promise<Result>);
} = {}) {
  const calls: Call[] = [];
  const queues = Object.fromEntries(Object.entries(tables).map(([t, results]) => [t, [...results]]));

  const builder = (table: string) => {
    const result = queues[table]?.shift() ?? ok(null);
    const proxy: unknown = new Proxy(
      {},
      {
        get(_target, method: string) {
          if (method === 'then') {
            return (resolve: (r: Result) => unknown, reject: (e: unknown) => unknown) =>
              Promise.resolve(result).then(resolve, reject);
          }
          return (...args: unknown[]) => {
            calls.push({ table, method, args });
            return proxy;
          };
        },
      },
    );
    return proxy;
  };

  const channel = { on: jest.fn(), subscribe: jest.fn() };
  channel.on.mockReturnValue(channel);
  channel.subscribe.mockReturnValue(channel);

  const client = {
    from: jest.fn((table: string) => builder(table)),
    rpc: jest.fn(async (name: string) => rpcs[name] ?? ok(null)),
    functions: { invoke: jest.fn(async () => (typeof invoke === 'function' ? invoke() : invoke)) },
    channel: jest.fn(() => channel),
    removeChannel: jest.fn(async () => 'ok'),
    auth: {
      getUser: jest.fn(async () => ok({ user: { id: 'user-1' } })),
      signOut: jest.fn(async (): Promise<{ error: unknown }> => ({ error: null })),
      signInWithOtp: jest.fn(async () => ok({ user: null, session: null })),
      verifyOtp: jest.fn(async () => ok({ session: {} })),
    },
  };
  const repo = new SupabaseGymRepo(client as unknown as AppSupabaseClient, { clock: () => NOW });
  const filters = (table: string) => calls.filter((c) => c.table === table);
  return { client, repo, calls, filters, channel };
}

const NOW = Date.UTC(2026, 11, 14, 15, 0, 0); // Mon 10:00 campus time
const DATE = '2026-12-14';

const session = (id: string, hour: number, extra: Partial<Record<string, unknown>> = {}) => ({
  id,
  class_id: `class-${id}`,
  instructor: 'Coach Ayers',
  room: 'Studio A',
  starts_at: new Date(campusLocalToMs(DATE, hour * 60)).toISOString(),
  ends_at: new Date(campusLocalToMs(DATE, hour * 60 + 45)).toISOString(),
  capacity: 10,
  cancelled: false,
  classes: { name: `Class ${id}`, category: 'cardio' },
  ...extra,
});

const memberRow = {
  id: 'member-1',
  banner_id: '950000001',
  card_barcode: '950000001',
  first_name: 'Ada',
  last_name: 'Lovelace',
  email: 'ada@aggies.ncat.edu',
  role: 'student',
  status: 'active',
};

describe('error mapping (M-07)', () => {
  it('maps every booking code raised by the SQL functions to a friendly message', () => {
    const codes = [...Object.keys(BOOKING_DENY_MESSAGES), 'not_member', 'not_found', 'not_booked'];
    for (const code of codes) {
      const message = friendlyError({ message: code, code: 'P0001' });
      expect(message).toBe(ERROR_MESSAGES[code]);
      expect(message).not.toContain('_');
    }
    expect(friendlyError({ message: 'already_started' })).toBe(BOOKING_DENY_MESSAGES.already_started);
  });

  it('maps the claim_member codes', () => {
    for (const code of ['no_member', 'already_linked', 'email_not_verified']) {
      expect(errorCode({ message: code })).toBe(code);
      expect(friendlyError({ message: code })).toBe(ERROR_MESSAGES[code]);
    }
  });

  it('never shows raw database text', () => {
    const raw = { message: 'duplicate key value violates unique constraint "bookings_pkey"', code: '23505' };
    expect(friendlyError(raw)).toBe(ERROR_MESSAGES.unknown);
    expect(friendlyError(null)).toBe(ERROR_MESSAGES.unknown);
    expect(friendlyError('boom')).toBe(ERROR_MESSAGES.unknown);
  });

  it('recognises expired sessions, permission errors, rate limits and network failures', () => {
    expect(errorCode({ message: 'JWT expired', code: 'PGRST301' })).toBe('session_expired');
    expect(errorCode({ message: 'permission denied for table bookings', code: '42501' })).toBe('forbidden');
    expect(errorCode({ message: 'Too many', status: 429 })).toBe('rate_limited');
    expect(errorCode(new TypeError('Network request failed'))).toBe('network');
  });

  it('does not treat inherited object keys as codes', () => {
    expect(errorCode({ message: 'toString' })).toBe('unknown');
    expect(errorCode({ message: 'constructor' })).toBe('unknown');
  });
});

describe('booking', () => {
  it('books through book_class with only the session id', async () => {
    const { repo, client } = fakeClient({
      rpcs: { book_class: ok([{ result_status: 'booked', result_position: null }]) },
      tables: { class_sessions: [ok({ starts_at: session('s1', 12).starts_at, classes: { name: 'Lunch Spin' } })] },
    });
    const listener = jest.fn();
    repo.subscribe(listener);

    const result = await repo.bookClass('member-1', 's1');
    expect(client.rpc).toHaveBeenCalledWith('book_class', { p_session_id: 's1' });
    expect(result).toMatchObject({ ok: true, status: 'booked', position: null, message: expect.stringContaining('Lunch Spin') });
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('reports a waitlist place, then reads it back from my_waitlist_positions (G-04)', async () => {
    const { repo, client } = fakeClient({
      rpcs: {
        book_class: ok([{ result_status: 'waitlisted', result_position: 3 }]),
        class_session_counts: ok([{ session_id: 's1', booked: 10, waiting: 3 }]),
        my_waitlist_positions: ok([{ session_id: 's1', position: 3 }]),
      },
      tables: {
        class_sessions: [ok([session('s1', 12)])],
        bookings: [ok([{ session_id: 's1', status: 'waitlisted' }])],
      },
    });
    expect(await repo.bookClass('member-1', 's1')).toMatchObject({ ok: true, status: 'waitlisted', position: 3 });
    const [s1] = await repo.getSchedule(DATE, 'member-1');
    expect(s1.mine).toEqual({ status: 'waitlisted', position: 3 });
    expect(client.rpc).toHaveBeenCalledWith('my_waitlist_positions', { p_session_ids: ['s1'] });
  });

  it('shows the server’s waitlist place on a fresh launch, with no booking this session (G-04)', async () => {
    const { repo, client } = fakeClient({
      rpcs: { my_waitlist_positions: ok([{ session_id: 's1', position: 2 }]) },
      tables: {
        bookings: [
          ok([
            { session_id: 's1', status: 'waitlisted', class_sessions: session('s1', 12) },
            { session_id: 's2', status: 'booked', class_sessions: session('s2', 18) },
          ]),
        ],
      },
    });
    const mine = await repo.getMyClasses('member-1');
    expect(mine.map((c) => [c.id, c.mine])).toEqual([
      ['s1', { status: 'waitlisted', position: 2 }],
      ['s2', { status: 'booked', position: null }],
    ]);
    // Only waitlisted sessions are asked about.
    expect(client.rpc).toHaveBeenCalledWith('my_waitlist_positions', { p_session_ids: ['s1'] });
  });

  it('does not call my_waitlist_positions when nothing is waitlisted', async () => {
    const { repo, client } = fakeClient({
      tables: { class_sessions: [ok([session('s1', 7)])], bookings: [ok([{ session_id: 's1', status: 'booked' }])] },
    });
    await repo.getSchedule(DATE, 'member-1');
    expect(client.rpc).not.toHaveBeenCalledWith('my_waitlist_positions', expect.anything());
  });

  it('turns a refusal into a friendly message', async () => {
    const { repo } = fakeClient({ rpcs: { book_class: sqlError('overlap') } });
    expect(await repo.bookClass('member-1', 's1')).toEqual({ ok: false, message: BOOKING_DENY_MESSAGES.overlap });
  });

  it('cancels through cancel_booking and says whether it was a waitlist spot', async () => {
    const { repo, client } = fakeClient({
      tables: {
        bookings: [ok({ status: 'waitlisted' })],
        class_sessions: [ok({ starts_at: session('s1', 12).starts_at, classes: { name: 'Zumba' } })],
      },
    });
    const result = await repo.cancelBooking('member-1', 's1');
    expect(client.rpc).toHaveBeenCalledWith('cancel_booking', { p_session_id: 's1' });
    expect(result).toMatchObject({ ok: true, status: 'cancelled', message: 'Left the waitlist for Zumba.' });
  });

  it('maps cancel errors', async () => {
    const { repo } = fakeClient({ rpcs: { cancel_booking: sqlError('not_booked') } });
    expect(await repo.cancelBooking('member-1', 's1')).toEqual({ ok: false, message: ERROR_MESSAGES.not_booked });
  });
});

describe('schedule', () => {
  it('merges sessions, spot counts and the member’s own bookings for one campus day', async () => {
    const { repo, client, filters } = fakeClient({
      rpcs: {
        class_session_counts: ok([
          { session_id: 's1', booked: 4, waiting: 0 },
          { session_id: 's2', booked: 10, waiting: 2 },
        ]),
      },
      tables: {
        class_sessions: [ok([session('s1', 7), session('s2', 12), session('s3', 18, { cancelled: true })])],
        bookings: [ok([{ session_id: 's2', status: 'booked' }])],
      },
    });

    const schedule = await repo.getSchedule(DATE, 'member-1');

    const from = new Date(campusLocalToMs(DATE, 0)).toISOString();
    const to = new Date(campusLocalToMs(addDays(DATE, 1), 0)).toISOString();
    expect(client.rpc).toHaveBeenCalledWith('class_session_counts', { p_from: from, p_to: to });
    expect(filters('class_sessions')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ method: 'gte', args: ['starts_at', from] }),
        expect.objectContaining({ method: 'lt', args: ['starts_at', to] }),
      ]),
    );
    expect(filters('bookings')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ method: 'eq', args: ['member_id', 'member-1'] }),
        expect.objectContaining({ method: 'in', args: ['session_id', ['s1', 's2', 's3']] }),
      ]),
    );

    expect(schedule.map((s) => [s.id, s.name, s.booked, s.waiting, s.mine?.status ?? null, s.cancelled])).toEqual([
      ['s1', 'Class s1', 4, 0, null, false],
      ['s2', 'Class s2', 10, 2, 'booked', false],
      ['s3', 'Class s3', 0, 0, null, true],
    ]);
    expect(schedule[0].startsAt).toBe(campusLocalToMs(DATE, 7 * 60));
  });

  it('skips the bookings query when signed out or when there are no classes', async () => {
    const { repo, filters } = fakeClient({ tables: { class_sessions: [ok([session('s1', 7)]), ok([])] } });
    await repo.getSchedule(DATE, null);
    await repo.getSchedule(DATE, 'member-1');
    expect(filters('bookings')).toHaveLength(0);
  });

  it('lists my upcoming classes soonest first with counts', async () => {
    const { repo, client } = fakeClient({
      rpcs: { class_session_counts: ok([{ session_id: 's2', booked: 3, waiting: 0 }]) },
      tables: {
        bookings: [
          ok([
            { session_id: 's2', status: 'booked', class_sessions: session('s2', 18) },
            { session_id: 's1', status: 'waitlisted', class_sessions: session('s1', 12) },
          ]),
        ],
      },
    });
    const mine = await repo.getMyClasses('member-1');
    expect(mine.map((c) => [c.id, c.mine?.status, c.booked])).toEqual([
      ['s1', 'waitlisted', 0],
      ['s2', 'booked', 3],
    ]);
    expect(client.rpc).toHaveBeenCalledWith('class_session_counts', expect.any(Object));
  });

  it('surfaces query errors to the caller', async () => {
    const { repo } = fakeClient({ tables: { class_sessions: [sqlError('permission denied', '42501')] } });
    await expect(repo.getSchedule(DATE, null)).rejects.toMatchObject({ code: '42501' });
  });
});

describe('crowd', () => {
  it('trims busy times to open hours, filling hours with no data', async () => {
    const { repo, client } = fakeClient({
      rpcs: { busy_times: ok([{ hour: 3, avg_people: '9.0' }, { hour: 7, avg_people: '12.5' }, { hour: 17, avg_people: 40 }]) },
    });
    const hours = await repo.getBusyTimes(1);
    expect(client.rpc).toHaveBeenCalledWith('busy_times', { p_weekday: 1 });
    expect(hours.find((h) => h.hour === 3)).toBeUndefined(); // closed at 3 AM
    expect(hours.find((h) => h.hour === 7)).toEqual({ hour: 7, average: 12.5 });
    expect(hours.find((h) => h.hour === 17)).toEqual({ hour: 17, average: 40 });
    expect(hours.find((h) => h.hour === 9)).toEqual({ hour: 9, average: 0 });
  });

  it('reads occupancy and capacity, and listens to facility_status with Realtime', async () => {
    const { repo, client, channel } = fakeClient({
      tables: { facility_status: [ok({ occupancy: 57 })], facility_settings: [ok({ capacity: 150 })] },
    });
    expect(await repo.getOccupancy()).toEqual({ count: 57, capacity: 150 });

    const listener = jest.fn();
    const stop = repo.subscribe(listener);
    const stop2 = repo.subscribe(jest.fn());
    expect(client.channel).toHaveBeenCalledTimes(1);
    expect(channel.on).toHaveBeenCalledWith(
      'postgres_changes',
      { event: 'UPDATE', schema: 'public', table: 'facility_status' },
      expect.any(Function),
    );
    (channel.on.mock.calls[0][2] as () => void)();
    expect(listener).toHaveBeenCalledTimes(1);

    stop();
    expect(client.removeChannel).not.toHaveBeenCalled();
    stop2();
    expect(client.removeChannel).toHaveBeenCalledTimes(1);
  });
});

describe('scans', () => {
  it('posts the scan to the check-in Edge Function and passes the outcome through', async () => {
    const outcome = { status: 'checked_in', title: 'Welcome, Ada!', message: 'You’re checked in.', occupancy: 58 };
    const { repo, client } = fakeClient({ invoke: ok(outcome) });
    const listener = jest.fn();
    repo.subscribe(listener);
    const input = { type: 'manual', bannerId: '950000001' } as const;
    expect(await repo.processScan(input)).toEqual(outcome);
    expect(client.functions.invoke).toHaveBeenCalledWith('check-in', { body: input });
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('explains a non-kiosk account instead of failing silently', async () => {
    const context = { status: 403, json: async () => ({ error: 'forbidden' }) };
    const { repo } = fakeClient({ invoke: { data: null, error: { name: 'FunctionsHttpError', context } } });
    expect(await repo.processScan({ type: 'manual', bannerId: '950000001' })).toMatchObject({
      status: 'denied',
      message: expect.stringContaining('kiosk account'),
    });
  });

  it('handles network failures and malformed replies', async () => {
    const offline = fakeClient({ invoke: { data: null, error: { name: 'FunctionsFetchError', context: {} } } });
    expect(await offline.repo.processScan({ type: 'manual', bannerId: '1' })).toMatchObject({
      status: 'denied',
      message: expect.stringContaining('connection'),
    });
    const garbage = fakeClient({ invoke: ok({ hello: 'world' }) });
    expect(await garbage.repo.processScan({ type: 'manual', bannerId: '1' })).toMatchObject({ status: 'denied' });
  });
});

describe('kiosk staff features', () => {
  it('explains staff-only Banner ID entry instead of blaming the account', async () => {
    const context = { status: 403, json: async () => ({ error: 'staff_only' }) };
    const { repo } = fakeClient({ invoke: { data: null, error: { name: 'FunctionsHttpError', context } } });
    expect(await repo.processScan({ type: 'manual', bannerId: '000000001' })).toMatchObject({
      status: 'denied',
      message: expect.stringContaining('for staff'),
      member: null,
    });
  });

  it('rotates a QR secret through rotate_qr_secret and surfaces failures', async () => {
    const { repo, client } = fakeClient();
    await repo.rotateQrSecret('member-1');
    expect(client.rpc).toHaveBeenCalledWith('rotate_qr_secret', { p_member_id: 'member-1' });

    const denied = fakeClient({ rpcs: { rotate_qr_secret: sqlError('forbidden') } });
    await expect(denied.repo.rotateQrSecret('someone-else')).rejects.toBeTruthy();
  });

  it.each([
    ['staff', 'active', true],
    ['admin', 'active', true],
    ['kiosk', 'active', false],
    ['student', 'active', false],
    ['staff', 'suspended', false],
  ])('unlocks manual entry for %s / %s: %s', async (role, status, expected) => {
    const { repo } = fakeClient({ tables: { members: [ok({ role, status })] } });
    expect(await repo.unlockManualEntry('any-pin')).toBe(expected);
  });

  it.each([
    ['staff', 'active', true],
    ['admin', 'active', true],
    ['kiosk', 'active', false],
    ['student', 'active', false],
    ['staff', 'suspended', false],
  ])('lets %s / %s leave the kiosk: %s (G-01)', async (role, status, expected) => {
    const { repo } = fakeClient({ tables: { members: [ok({ role, status })] } });
    // The PIN is ignored in Supabase mode: even the demo PIN does nothing.
    expect(await repo.authorizeKioskExit('2468')).toBe(expected);
  });

  it('keeps the kiosk locked when signed out or the lookup fails (G-01)', async () => {
    const signedOut = fakeClient();
    signedOut.client.auth.getUser.mockResolvedValueOnce(ok({ user: null }));
    expect(await signedOut.repo.authorizeKioskExit('')).toBe(false);
    const failing = fakeClient({ tables: { members: [sqlError('boom', 'XX000')] } });
    expect(await failing.repo.authorizeKioskExit('')).toBe(false);
  });

  it('explains a missing QR secret for a suspended member (G-02)', async () => {
    const memberRow = { id: 'm3', banner_id: '000000003', card_barcode: null, first_name: 'Sam', last_name: 'S', email: 's@aggies.ncat.edu', role: 'student', status: 'suspended' };
    const { repo } = fakeClient({ tables: { member_qr_secrets: [ok(null)], members: [ok(memberRow)] } });
    const failure = repo.getQrSecret('m3');
    await expect(failure).rejects.toBeInstanceOf(MembershipInactiveError);
    await expect(failure).rejects.toMatchObject({ status: 'suspended' });

    const active = fakeClient({ tables: { member_qr_secrets: [ok(null)], members: [ok({ ...memberRow, status: 'active' })] } });
    await expect(active.repo.getQrSecret('m3')).rejects.not.toBeInstanceOf(MembershipInactiveError);

    const found = fakeClient({ tables: { member_qr_secrets: [ok({ secret: 'abc' })] } });
    await expect(found.repo.getQrSecret('m1')).resolves.toBe('abc');
  });

  it('keeps manual entry locked when signed out', async () => {
    const { repo, client } = fakeClient();
    client.auth.getUser.mockResolvedValueOnce(ok({ user: null }));
    expect(await repo.unlockManualEntry('2468')).toBe(false);
  });
});

describe('sign-in', () => {
  it('uses the already-linked member without claiming again', async () => {
    const { repo, client, filters } = fakeClient({ tables: { members: [ok(memberRow)] } });
    expect(await repo.loadSignedInMember()).toEqual({
      ok: true,
      member: expect.objectContaining({ id: 'member-1', firstName: 'Ada', bannerId: '950000001' }),
    });
    expect(filters('members')).toContainEqual(expect.objectContaining({ method: 'eq', args: ['auth_user_id', 'user-1'] }));
    expect(client.rpc).not.toHaveBeenCalled();
  });

  it('claims the member by verified email on first sign-in', async () => {
    const { repo, client } = fakeClient({
      tables: { members: [ok(null), ok(memberRow)] },
      rpcs: { claim_member: ok('member-1') },
    });
    expect(await repo.loadSignedInMember()).toMatchObject({ ok: true, member: { id: 'member-1' } });
    expect(client.rpc).toHaveBeenCalledWith('claim_member');
  });

  it.each(['no_member', 'already_linked', 'email_not_verified'] as const)('reports %s from claim_member', async (code) => {
    const { repo } = fakeClient({ tables: { members: [ok(null)] }, rpcs: { claim_member: sqlError(code) } });
    expect(await repo.loadSignedInMember()).toEqual({ ok: false, reason: code, message: ERROR_MESSAGES[code] });
  });

  it('treats a rejected token as signed out', async () => {
    const { repo, client } = fakeClient();
    client.auth.getUser.mockResolvedValueOnce({ data: { user: null }, error: { message: 'invalid JWT' } } as never);
    expect(await repo.loadSignedInMember()).toMatchObject({ ok: false, reason: 'signed_out' });
  });

  it('sends email codes only to NCAT addresses', async () => {
    const { repo, client } = fakeClient();
    expect(await repo.sendEmailCode('someone@gmail.com')).toMatchObject({ ok: false });
    expect(client.auth.signInWithOtp).not.toHaveBeenCalled();
    expect(await repo.sendEmailCode(' Ada@Aggies.NCAT.edu ')).toEqual({ ok: true });
    expect(client.auth.signInWithOtp).toHaveBeenCalledWith({
      email: 'ada@aggies.ncat.edu',
      options: { shouldCreateUser: true },
    });
  });

  it('verifies the emailed code', async () => {
    const { repo, client } = fakeClient();
    expect(await repo.verifyEmailCode('ada@aggies.ncat.edu', '12 34 56')).toEqual({ ok: true });
    expect(client.auth.verifyOtp).toHaveBeenCalledWith({ email: 'ada@aggies.ncat.edu', token: '123456', type: 'email' });
    expect(await repo.verifyEmailCode('ada@aggies.ncat.edu', 'abc')).toMatchObject({ ok: false });
  });

  it('clears the local session even if the server sign-out fails', async () => {
    const { repo, client } = fakeClient();
    client.auth.signOut.mockResolvedValueOnce({ error: { message: 'Network request failed' } });
    await repo.signOut();
    expect(client.auth.signOut).toHaveBeenLastCalledWith({ scope: 'local' });
  });
});

describe('SupabaseGymRepo staff dashboard', () => {
  it('maps staff_overview() jsonb (numbers as strings too) through summarizeStaffStats', async () => {
    const { repo, client } = fakeClient({
      rpcs: {
        staff_overview: ok({
          today: '2026-12-10',
          week_start: '2026-12-07',
          daily: [
            { date: '2026-12-09', check_ins: '140' },
            { date: '2026-12-10', check_ins: 31 },
          ],
          today_hours: [{ hour: 17, check_ins: 9 }],
          unique_this_week: 212,
          classes: [{ name: 'Zumba', sessions: 2, capacity: 60, booked: 54, attended: 50 }],
          denials: [
            { reason: 'expired', count: 4 },
            { reason: 'invalid_code', count: 1 },
          ],
        }),
      },
    });
    const o = await repo.getStaffOverview();
    expect(client.rpc).toHaveBeenCalledWith('staff_overview');
    expect(o).toMatchObject({ todayCheckIns: 31, peak: { hour: 17, checkIns: 9 }, uniqueThisWeek: 212, dailyAverage: 140 });
    expect(o.classTotals).toMatchObject({ fillRate: 0.9, noShows: 4 });
    expect(o.denialGroups.find((g) => g.group === 'bad_code')!.count).toBe(1);
  });

  it('turns not_staff into a sentence, never raw database text', async () => {
    const { repo } = fakeClient({ rpcs: { staff_overview: sqlError('not_staff') } });
    const error = await repo.getStaffOverview().catch((e) => e);
    expect(friendlyError(error)).toBe(ERROR_MESSAGES.not_staff);
  });

  it('searches members through staff_member_search() and skips queries too short to search', async () => {
    const { repo, client } = fakeClient({
      rpcs: {
        staff_member_search: ok([
          {
            id: 'm1',
            first_name: 'Jordan',
            last_name: 'Smith',
            banner_id: '950000001',
            role: 'student',
            status: 'suspended',
            last_visit_at: '2026-12-09T21:05:00Z',
            checked_in: false,
          },
        ]),
      },
    });
    expect(await repo.searchMembers(' j ')).toEqual([]);
    expect(client.rpc).not.toHaveBeenCalled();

    expect(await repo.searchMembers(' smith ')).toEqual([
      expect.objectContaining({ id: 'm1', status: 'suspended', lastVisitAt: Date.parse('2026-12-09T21:05:00Z'), checkedIn: false }),
    ]);
    expect(client.rpc).toHaveBeenCalledWith('staff_member_search', { p_query: 'smith' });
  });

  it('has no demo staff persona', async () => {
    expect(await fakeClient().repo.getDemoStaff()).toBeNull();
  });
});
