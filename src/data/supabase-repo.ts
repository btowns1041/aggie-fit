/**
 * Live backend. Every read goes through row-level security as the signed-in
 * member; every write goes through a security-definer function or the
 * `check-in` Edge Function. The client holds only the anon / publishable key.
 */
import type { RealtimeChannel } from '@supabase/supabase-js';

import { BOOKING_DENY_MESSAGES, type ClassSession } from '@/lib/booking';
import { openHoursFor, type BusyHour } from '@/lib/busy-times';
import { addDays, campusLocalToMs } from '@/lib/hours';
import { MembershipInactiveError } from '@/lib/membership';
import { countOccupancy } from '@/lib/occupancy';
import type { CheckInMethod, ScanInput, ScanOutcome } from '@/lib/process-scan';
import {
  parseMemberQuery,
  summarizeStaffStats,
  type MemberSummary,
  type StaffOverview,
  type StaffStatsRaw,
} from '@/lib/staff-stats';
import type { AppSupabaseClient } from '@/lib/supabase';

import { NCAT_EMAIL_PATTERN } from './data-mode';

import type { BookingResult, ClassPromotion, GymRepo, Member, Occupancy, ScheduledClass, Visit } from './types';

// ── Errors ────────────────────────────────────────────────────────────────

/** Codes raised by claim_member(). */
export type ClaimErrorCode = 'no_member' | 'already_linked' | 'email_not_verified';

/**
 * The SQL functions raise a stable machine code as the error message (see
 * supabase/migrations). Every code the app can receive maps to a sentence a
 * student can act on; raw database text is never shown.
 */
export const ERROR_MESSAGES: Record<string, string> = {
  ...BOOKING_DENY_MESSAGES,
  not_staff: 'This page is for Campus Rec staff.',
  not_member: 'Your account isn’t linked to a Campus Rec membership. See the front desk.',
  not_found: 'That class isn’t on the schedule anymore.',
  not_booked: 'You’re not signed up for this class.',
  no_member: 'We couldn’t find a Campus Rec membership for this email. See the front desk to get set up.',
  already_linked: 'This membership is already linked to a different sign-in. See the front desk.',
  email_not_verified: 'Your email address isn’t verified yet. Sign in again with your NCAT account.',
  session_expired: 'Your session expired. Sign in again.',
  forbidden: 'You don’t have access to that.',
  network: 'Can’t reach Aggie Fit right now. Check your connection and try again.',
  rate_limited: 'Too many tries. Wait a minute and try again.',
  unknown: 'Something went wrong. Try again.',
};

type ErrorLike = { message?: unknown; code?: unknown; status?: unknown; name?: unknown };

/** The app's error code for a Supabase / PostgREST / auth error. */
export function errorCode(error: unknown): string {
  if (!error || typeof error !== 'object') return 'unknown';
  const e = error as ErrorLike;
  const message = typeof e.message === 'string' ? e.message.trim() : '';
  const code = typeof e.code === 'string' ? e.code : '';

  // Our own functions: `raise exception 'already_started'`.
  if (message && Object.hasOwn(ERROR_MESSAGES, message)) return message;
  if (code === 'PGRST301' || code === 'PGRST303' || e.status === 401 || /jwt expired/i.test(message)) {
    return 'session_expired';
  }
  if (code === '42501' || e.status === 403) return 'forbidden';
  if (e.status === 429 || code === 'over_email_send_rate_limit' || code === 'over_request_rate_limit') {
    return 'rate_limited';
  }
  if (/network request failed|failed to fetch|fetch failed|load failed/i.test(message) || e.name === 'FunctionsFetchError') {
    return 'network';
  }
  return 'unknown';
}

/** A message safe to show a student, for any error. */
export function friendlyError(error: unknown): string {
  return ERROR_MESSAGES[errorCode(error)] ?? ERROR_MESSAGES.unknown;
}

/** Throws a Supabase `{ error }` so callers can use try/catch. */
function check<T>(result: { data: T; error: unknown }): T {
  if (result.error) throw result.error;
  return result.data;
}

/** Like check(), for queries that must return a row (`.single()`). */
function required<T>(result: { data: T | null; error: unknown }): T {
  const data = check(result);
  if (data === null) throw new Error('Empty response from Supabase.');
  return data;
}

// ── Rows ──────────────────────────────────────────────────────────────────

type MemberRow = {
  id: string;
  banner_id: string;
  card_barcode: string | null;
  first_name: string;
  last_name: string;
  email: string;
  role: Member['role'];
  status: Member['status'];
};
const MEMBER_COLUMNS = 'id, banner_id, card_barcode, first_name, last_name, email, role, status';

export function toMember(row: MemberRow): Member {
  return {
    id: row.id,
    bannerId: row.banner_id,
    cardBarcode: row.card_barcode ?? '',
    firstName: row.first_name,
    lastName: row.last_name,
    email: row.email,
    role: row.role,
    status: row.status,
  };
}

type SessionRow = {
  id: string;
  class_id: string;
  instructor: string;
  room: string;
  starts_at: string;
  ends_at: string;
  capacity: number;
  cancelled: boolean;
  classes: { name: string; category: string } | null;
};
const SESSION_COLUMNS = 'id, class_id, instructor, room, starts_at, ends_at, capacity, cancelled, classes(name, category)';

export function toClassSession(row: SessionRow): ClassSession {
  return {
    id: row.id,
    classId: row.class_id,
    name: row.classes?.name ?? 'Class',
    category: row.classes?.category ?? 'general',
    instructor: row.instructor,
    room: row.room,
    startsAt: Date.parse(row.starts_at),
    endsAt: Date.parse(row.ends_at),
    capacity: row.capacity,
    cancelled: row.cancelled,
  };
}

type CountRow = { session_id: string; booked: number; waiting: number };
type OwnBookingRow = { session_id: string; status: 'booked' | 'waitlisted' };
type MyBookingRow = OwnBookingRow & { class_sessions: SessionRow | null };

const iso = (ms: number) => new Date(ms).toISOString();
const DAY_MS = 24 * 60 * 60_000;
/** class_session_counts() refuses ranges longer than this. */
const COUNTS_MAX_RANGE_MS = 14 * DAY_MS;
/** my_waitlist_positions() refuses more session ids than this per call. */
const WAITLIST_BATCH = 100;

const classTime = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  weekday: 'short',
  hour: 'numeric',
  minute: '2-digit',
});

// ── Staff dashboard ───────────────────────────────────────────────────────

const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v : []);

/** public.staff_overview()'s jsonb (snake_case, numbers may arrive as strings) → StaffStatsRaw. */
export function parseStaffOverview(json: unknown): StaffStatsRaw {
  const j = (json ?? {}) as Record<string, unknown>;
  return {
    today: String(j.today ?? ''),
    weekStart: String(j.week_start ?? ''),
    daily: list(j.daily).map((d) => ({ date: String(d.date), checkIns: num(d.check_ins) })),
    todayHours: list(j.today_hours).map((h) => ({ hour: num(h.hour), checkIns: num(h.check_ins) })),
    uniqueThisWeek: num(j.unique_this_week),
    classes: list(j.classes).map((c) => ({
      name: String(c.name ?? 'Class'),
      sessions: num(c.sessions),
      capacity: num(c.capacity),
      booked: num(c.booked),
      attended: num(c.attended),
    })),
    denials: list(j.denials).map((d) => ({ reason: String(d.reason) as StaffStatsRaw['denials'][number]['reason'], count: num(d.count) })),
  };
}

type MemberSearchRow = {
  id: string;
  first_name: string;
  last_name: string;
  banner_id: string;
  role: MemberSummary['role'];
  status: MemberSummary['status'];
  last_visit_at: string | null;
  checked_in: boolean;
};

// ── Scan outcomes ─────────────────────────────────────────────────────────

const SCAN_ERROR_MESSAGES: Record<string, string> = {
  unauthorized: 'This kiosk isn’t signed in. Sign in with the kiosk account.',
  forbidden: 'This account can’t record check-ins. Sign in with the kiosk account.',
  invalid_input: 'That code couldn’t be read. Try again.',
  invalid_json: 'That code couldn’t be read. Try again.',
  rate_limited: 'Too many scans. Wait a moment and try again.',
  staff_only: 'Banner ID entry is for staff. Ask someone at the desk.',
  network: 'Can’t reach the server. Check the kiosk’s connection.',
  server_error: 'Check-in failed. Try again or check in manually.',
};

const SCAN_STATUSES = new Set(['checked_in', 'checked_out', 'duplicate', 'denied']);

function isScanOutcome(value: unknown): value is ScanOutcome {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.status === 'string' &&
    SCAN_STATUSES.has(v.status) &&
    typeof v.title === 'string' &&
    typeof v.message === 'string' &&
    typeof v.occupancy === 'number'
  );
}

/** Reads `{ error: 'forbidden' }` from a failed Edge Function call. */
async function functionErrorCode(error: unknown): Promise<string> {
  const e = error as { name?: string; context?: { status?: number; json?: () => Promise<unknown> } };
  if (e?.name === 'FunctionsFetchError' || e?.name === 'FunctionsRelayError') return 'network';
  const context = e?.context;
  if (context && typeof context.json === 'function') {
    try {
      const body = (await context.json()) as { error?: unknown };
      if (typeof body?.error === 'string' && Object.hasOwn(SCAN_ERROR_MESSAGES, body.error)) return body.error;
    } catch {
      // Not JSON: fall through to the status code.
    }
    if (context.status === 401) return 'unauthorized';
    if (context.status === 403) return 'forbidden';
    if (context.status === 429) return 'rate_limited';
  }
  return 'server_error';
}

// ── Sign-in result ────────────────────────────────────────────────────────

export type LoadMemberResult =
  | { ok: true; member: Member }
  | { ok: false; reason: ClaimErrorCode | 'signed_out' | 'unknown'; message: string };

const CLAIM_CODES = new Set<string>(['no_member', 'already_linked', 'email_not_verified']);

// ── Repo ──────────────────────────────────────────────────────────────────

type Options = { clock?: () => number };

export class SupabaseGymRepo implements GymRepo {
  readonly mode = 'supabase' as const;
  private readonly listeners = new Set<() => void>();
  private channel: RealtimeChannel | null = null;
  private readonly clock: () => number;
  private lastOccupancy = 0;

  constructor(
    readonly client: AppSupabaseClient,
    { clock = Date.now }: Options = {},
  ) {
    this.clock = clock;
  }

  // ── Members & sign-in ────────────────────────────────────────────────

  async listDemoStudents(): Promise<Member[]> {
    return []; // Live mode never lists students.
  }

  async getDemoStaff(): Promise<Member | null> {
    return null; // Live mode: staff sign in with their own NCAT account.
  }

  async getMember(id: string): Promise<Member | null> {
    const row = check(await this.client.from('members').select(MEMBER_COLUMNS).eq('id', id).maybeSingle<MemberRow>());
    return row ? toMember(row) : null;
  }

  /**
   * After sign-in: the member linked to this account, claiming it by
   * verified email the first time (public.claim_member()).
   */
  async loadSignedInMember(): Promise<LoadMemberResult> {
    const fail = (reason: Extract<LoadMemberResult, { ok: false }>['reason'], error?: unknown): LoadMemberResult => ({
      ok: false,
      reason,
      message: reason === 'signed_out' ? ERROR_MESSAGES.session_expired : error ? friendlyError(error) : ERROR_MESSAGES[reason],
    });
    try {
      // getUser() asks the server, so a revoked session doesn't count as signed in.
      const { data, error } = await this.client.auth.getUser();
      if (error || !data.user) return fail('signed_out');

      const linked = check(
        await this.client.from('members').select(MEMBER_COLUMNS).eq('auth_user_id', data.user.id).maybeSingle<MemberRow>(),
      );
      if (linked) return { ok: true, member: toMember(linked) };

      const claimed = await this.client.rpc('claim_member');
      if (claimed.error) {
        const code = errorCode(claimed.error);
        return CLAIM_CODES.has(code) ? fail(code as ClaimErrorCode) : fail('unknown', claimed.error);
      }
      const memberId = typeof claimed.data === 'string' ? claimed.data : null;
      const member = memberId ? await this.getMember(memberId) : null;
      return member ? { ok: true, member } : fail('unknown');
    } catch (error) {
      return fail('unknown', error);
    }
  }

  /**
   * Emails a one-time code. Only NCAT addresses; claim_member() then checks
   * the address against the membership roster, so an outside account gets
   * nothing even if this check were bypassed.
   */
  async sendEmailCode(email: string): Promise<{ ok: true } | { ok: false; message: string }> {
    const address = email.trim().toLowerCase();
    if (!NCAT_EMAIL_PATTERN.test(address)) {
      return { ok: false, message: 'Use your NCAT email (@ncat.edu or @aggies.ncat.edu).' };
    }
    const { error } = await this.client.auth.signInWithOtp({ email: address, options: { shouldCreateUser: true } });
    return error ? { ok: false, message: friendlyError(error) } : { ok: true };
  }

  async verifyEmailCode(email: string, code: string): Promise<{ ok: true } | { ok: false; message: string }> {
    const token = code.replace(/\s/g, '');
    if (!/^\d{6,10}$/.test(token)) return { ok: false, message: 'Enter the code from the email.' };
    const { error } = await this.client.auth.verifyOtp({ email: email.trim().toLowerCase(), token, type: 'email' });
    if (!error) return { ok: true };
    const expired = /expired|invalid/i.test(String((error as { message?: unknown }).message ?? ''));
    return { ok: false, message: expired ? 'That code is wrong or has expired. Check the email or send a new one.' : friendlyError(error) };
  }

  /** Signs out and clears the stored session, even when the server can't be reached. */
  async signOut(): Promise<void> {
    const { error } = await this.client.auth.signOut();
    if (error) await this.client.auth.signOut({ scope: 'local' });
  }

  async getQrSecret(memberId: string): Promise<string> {
    const row = check(
      await this.client
        .from('member_qr_secrets')
        .select('secret')
        .eq('member_id', memberId)
        .maybeSingle<{ secret: string }>(),
    );
    if (row) return row.secret;
    // RLS hides the secret from a member who isn't active (G-02): say why.
    const member = await this.getMember(memberId);
    if (member && member.status !== 'active') throw new MembershipInactiveError(member.status);
    throw new Error('No check-in code for this member.');
  }

  /** public.rotate_qr_secret(): members reset their own code; staff and admins anyone's (S-11). */
  async rotateQrSecret(memberId: string): Promise<void> {
    check(await this.client.rpc('rotate_qr_secret', { p_member_id: memberId }));
  }

  /**
   * Supabase mode has no PIN: manual entry unlocks only when the signed-in
   * account is active staff or admin. The check-in Edge Function enforces the
   * same rule server-side, so this only decides what the kiosk shows.
   */
  async unlockManualEntry(_pin: string): Promise<boolean> {
    return this.isActiveStaff();
  }

  /**
   * Supabase mode has no PIN: only a staff or admin session may leave the
   * kiosk. A kiosk account stays on the scanner (it has nowhere else to go).
   */
  async authorizeKioskExit(_pin: string): Promise<boolean> {
    return this.isActiveStaff();
  }

  private async isActiveStaff(): Promise<boolean> {
    try {
      const { data, error } = await this.client.auth.getUser();
      if (error || !data.user) return false;
      const row = check(
        await this.client
          .from('members')
          .select('role, status')
          .eq('auth_user_id', data.user.id)
          .maybeSingle<{ role: Member['role']; status: Member['status'] }>(),
      );
      return !!row && row.status === 'active' && (row.role === 'staff' || row.role === 'admin');
    } catch {
      return false;
    }
  }

  async getOpenVisit(memberId: string): Promise<Visit | null> {
    const row = check(
      await this.client
        .from('check_ins')
        .select('id, member_id, checked_in_at, checked_out_at, method')
        .eq('member_id', memberId)
        .is('checked_out_at', null)
        .maybeSingle<{ id: string; member_id: string; checked_in_at: string; checked_out_at: null; method: CheckInMethod }>(),
    );
    if (!row) return null;
    const visit: Visit = {
      id: row.id,
      memberId: row.member_id,
      checkedInAt: Date.parse(row.checked_in_at),
      checkedOutAt: null,
      method: row.method,
    };
    // Past the auto check-out time but not yet closed by the cron job: treat as out.
    return countOccupancy([visit], this.clock()) === 0 ? null : visit;
  }

  // ── Crowd ────────────────────────────────────────────────────────────

  async getOccupancy(): Promise<Occupancy> {
    const [status, settings] = await Promise.all([
      this.client.from('facility_status').select('occupancy').single<{ occupancy: number }>(),
      this.client.from('facility_settings').select('capacity').single<{ capacity: number }>(),
    ]);
    const count = required(status).occupancy;
    this.lastOccupancy = count;
    return { count, capacity: required(settings).capacity };
  }

  async getBusyTimes(weekday: number): Promise<BusyHour[]> {
    const rows = check(await this.client.rpc('busy_times', { p_weekday: weekday })) as
      | { hour: number; avg_people: number | string | null }[]
      | null;
    const byHour = new Map((rows ?? []).map((r) => [Number(r.hour), Number(r.avg_people ?? 0)]));
    // Same shape as src/lib/busy-times.ts: one entry per open hour, zero when nobody came.
    return openHoursFor(weekday).map((hour) => ({ hour, average: byHour.get(hour) ?? 0 }));
  }

  // ── Scans ────────────────────────────────────────────────────────────

  async processScan(input: ScanInput): Promise<ScanOutcome> {
    const denied = (code: string): ScanOutcome => ({
      status: 'denied',
      title: 'Check-in failed',
      message: SCAN_ERROR_MESSAGES[code] ?? SCAN_ERROR_MESSAGES.server_error,
      occupancy: this.lastOccupancy,
      member: null,
    });
    let result: { data: unknown; error: unknown };
    try {
      // supabase-js sends the signed-in kiosk's access token; the function checks its role.
      result = await this.client.functions.invoke('check-in', { body: input });
    } catch {
      return denied('network');
    }
    if (result.error) return denied(await functionErrorCode(result.error));
    if (!isScanOutcome(result.data)) return denied('server_error');

    const outcome = result.data;
    this.lastOccupancy = outcome.occupancy;
    if (outcome.status === 'checked_in' || outcome.status === 'checked_out') this.emit();
    return outcome;
  }

  // ── Classes ──────────────────────────────────────────────────────────

  /** Booked / waiting counts for sessions starting in [from, to), in ≤14-day calls. */
  private async countsBetween(from: number, to: number): Promise<Map<string, CountRow>> {
    const counts = new Map<string, CountRow>();
    for (let start = from; start < to; start += COUNTS_MAX_RANGE_MS) {
      const end = Math.min(to, start + COUNTS_MAX_RANGE_MS);
      const rows = check(
        await this.client.rpc('class_session_counts', { p_from: iso(start), p_to: iso(end) }),
      ) as CountRow[] | null;
      for (const row of rows ?? []) counts.set(row.session_id, row);
    }
    return counts;
  }

  /**
   * The member's own waitlist places, from my_waitlist_positions() (G-04).
   * RLS hides other members' bookings, so the database counts the line.
   */
  private async waitlistPositions(own: OwnBookingRow[]): Promise<Map<string, number>> {
    const waiting = own.filter((b) => b.status === 'waitlisted').map((b) => b.session_id);
    const positions = new Map<string, number>();
    for (let i = 0; i < waiting.length; i += WAITLIST_BATCH) {
      const rows = check(
        await this.client.rpc('my_waitlist_positions', { p_session_ids: waiting.slice(i, i + WAITLIST_BATCH) }),
      ) as { session_id: string; position: number }[] | null;
      for (const row of rows ?? []) positions.set(row.session_id, Number(row.position));
    }
    return positions;
  }

  private view(
    session: ClassSession,
    counts: Map<string, CountRow>,
    own: OwnBookingRow | undefined,
    positions: Map<string, number>,
  ): ScheduledClass {
    const count = counts.get(session.id);
    return {
      ...session,
      booked: count?.booked ?? 0,
      waiting: count?.waiting ?? 0,
      mine: own
        ? {
            status: own.status,
            position: own.status === 'waitlisted' ? (positions.get(session.id) ?? null) : null,
          }
        : null,
    };
  }

  async getSchedule(date: string, memberId: string | null): Promise<ScheduledClass[]> {
    const from = campusLocalToMs(date, 0);
    const to = campusLocalToMs(addDays(date, 1), 0);
    const [sessionRows, counts] = await Promise.all([
      this.client
        .from('class_sessions')
        .select(SESSION_COLUMNS)
        .gte('starts_at', iso(from))
        .lt('starts_at', iso(to))
        .order('starts_at')
        .then((r) => check(r as { data: SessionRow[] | null; error: unknown }) ?? []),
      this.countsBetween(from, to),
    ]);
    const sessions = sessionRows.map(toClassSession);

    const own = new Map<string, OwnBookingRow>();
    if (memberId && sessions.length > 0) {
      const rows = check(
        await this.client
          .from('bookings')
          .select('session_id, status')
          .eq('member_id', memberId)
          .in('status', ['booked', 'waitlisted'])
          .in(
            'session_id',
            sessions.map((s) => s.id),
          ),
      ) as OwnBookingRow[] | null;
      for (const row of rows ?? []) own.set(row.session_id, row);
    }
    const positions = await this.waitlistPositions([...own.values()]);
    return sessions.map((s) => this.view(s, counts, own.get(s.id), positions));
  }

  async getMyClasses(memberId: string): Promise<ScheduledClass[]> {
    const rows = check(
      await this.client
        .from('bookings')
        .select(`session_id, status, class_sessions!inner(${SESSION_COLUMNS})`)
        .eq('member_id', memberId)
        .in('status', ['booked', 'waitlisted'])
        .eq('class_sessions.cancelled', false)
        .gt('class_sessions.ends_at', iso(this.clock())),
    ) as MyBookingRow[] | null;

    const mine = (rows ?? [])
      .filter((r): r is MyBookingRow & { class_sessions: SessionRow } => r.class_sessions !== null)
      .map((r) => ({ session: toClassSession(r.class_sessions), own: { session_id: r.session_id, status: r.status } }))
      .sort((a, b) => a.session.startsAt - b.session.startsAt);
    if (mine.length === 0) return [];

    const [counts, positions] = await Promise.all([
      this.countsBetween(mine[0].session.startsAt, mine[mine.length - 1].session.startsAt + 1),
      this.waitlistPositions(mine.map((m) => m.own)),
    ]);
    return mine.map(({ session, own }) => this.view(session, counts, own, positions));
  }

  private async sessionLabel(sessionId: string): Promise<{ name: string; when: string } | null> {
    const { data } = await this.client
      .from('class_sessions')
      .select('starts_at, classes(name)')
      .eq('id', sessionId)
      .maybeSingle<{ starts_at: string; classes: { name: string } | null }>();
    return data ? { name: data.classes?.name ?? 'class', when: classTime.format(Date.parse(data.starts_at)) } : null;
  }

  async bookClass(_memberId: string, sessionId: string): Promise<BookingResult> {
    // The member comes from the session token (auth.uid()), never from the client.
    const { data, error } = await this.client.rpc('book_class', { p_session_id: sessionId });
    if (error) return { ok: false, message: friendlyError(error) };

    const row = (Array.isArray(data) ? data[0] : data) as { result_status?: string; result_position?: number | null } | null;
    const status = row?.result_status === 'waitlisted' ? 'waitlisted' : 'booked';
    const position = status === 'waitlisted' ? (row?.result_position ?? null) : null;
    this.emit();

    if (status === 'waitlisted') {
      return {
        ok: true,
        status,
        position,
        message: position ? `Class is full. You’re #${position} on the waitlist.` : 'Class is full. You’re on the waitlist.',
      };
    }
    const label = await this.sessionLabel(sessionId).catch(() => null);
    return {
      ok: true,
      status,
      position: null,
      message: label ? `You’re in: ${label.name}, ${label.when}.` : 'You’re in!',
    };
  }

  async cancelBooking(memberId: string, sessionId: string): Promise<BookingResult> {
    const [own, label] = await Promise.all([
      this.client
        .from('bookings')
        .select('status')
        .eq('member_id', memberId)
        .eq('session_id', sessionId)
        .maybeSingle<{ status: string }>()
        .then((r) => r.data),
      this.sessionLabel(sessionId).catch(() => null),
    ]);
    const { error } = await this.client.rpc('cancel_booking', { p_session_id: sessionId });
    if (error) return { ok: false, message: friendlyError(error) };
    this.emit();
    const name = label?.name ?? 'the class';
    return {
      ok: true,
      status: 'cancelled',
      position: null,
      message: own?.status === 'waitlisted' ? `Left the waitlist for ${name}.` : `Cancelled ${name}.`,
    };
  }

  /**
   * Promotions happen inside another member's cancel_booking() call, which
   * queues a row in notification_outbox for a push sender (see
   * docs/notifications.md). There's no in-app feed in this mode; the promoted
   * class shows as booked on the next refresh and gets its local reminder.
   */
  async takePromotions(_memberId: string): Promise<ClassPromotion[]> {
    return [];
  }

  // ── Staff ────────────────────────────────────────────────────────────

  /** public.staff_overview(): raises not_staff unless the caller is active staff or admin. */
  async getStaffOverview(): Promise<StaffOverview> {
    return summarizeStaffStats(parseStaffOverview(check(await this.client.rpc('staff_overview'))));
  }

  /** public.staff_member_search(): staff and admins only, at most 20 rows. */
  async searchMembers(query: string): Promise<MemberSummary[]> {
    if (!parseMemberQuery(query)) return [];
    const rows = check(await this.client.rpc('staff_member_search', { p_query: query.trim() })) as MemberSearchRow[] | null;
    return (rows ?? []).map((r) => ({
      id: r.id,
      firstName: r.first_name,
      lastName: r.last_name,
      bannerId: r.banner_id,
      role: r.role,
      status: r.status,
      lastVisitAt: r.last_visit_at ? Date.parse(r.last_visit_at) : null,
      checkedIn: r.checked_in,
    }));
  }

  // ── Live updates ─────────────────────────────────────────────────────

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    if (!this.channel) {
      // The crowd meter moves on every check-in without anyone polling.
      this.channel = this.client
        .channel('facility_status')
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'facility_status' }, () => this.emit())
        .subscribe();
    }
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0 && this.channel) {
        void this.client.removeChannel(this.channel);
        this.channel = null;
      }
    };
  }

  private emit() {
    this.listeners.forEach((listener) => listener());
  }
}
