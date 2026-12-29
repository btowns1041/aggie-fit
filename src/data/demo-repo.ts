import {
  BOOKING_DENY_MESSAGES,
  bookedCount,
  decideBooking,
  nextFromWaitlist,
  waitlistCount,
  waitlistPosition,
  type Booking,
  type ClassSession,
} from '@/lib/booking';
import { busyTimes, type BusyHour } from '@/lib/busy-times';
import { campusLocalToMs, gymStatusText, isGymOpen, toCampusTime } from '@/lib/hours';
import { MembershipInactiveError } from '@/lib/membership';
import { countOccupancy } from '@/lib/occupancy';
import {
  aggregateCheckIns,
  aggregateClasses,
  aggregateDenials,
  matchesMemberQuery,
  MEMBER_SEARCH_LIMIT,
  parseMemberQuery,
  summarizeStaffStats,
  type DenialEvent,
  type MemberSummary,
  type StaffOverview,
} from '@/lib/staff-stats';
import {
  describeOutcome,
  MANUAL_RATE_LIMIT,
  rateLimitedOutcome,
  resolveScan,
  SCAN_RATE_LIMIT,
  staffOnlyOutcome,
  type ScanInput,
  type ScanLookup,
  type ScanMember,
  type ScanOutcome,
} from '@/lib/process-scan';

import {
  buildDemoBookings,
  buildDemoHistory,
  buildDemoDenials,
  buildDemoMembers,
  buildDemoPastClasses,
  buildDemoSchedule,
  DEMO_ATTENDANCE,
  DEMO_STAFF,
  demoQrSecret,
  seededRandom,
} from './demo-seed';
import type { BookingResult, ClassPromotion, GymRepo, Member, Occupancy, ScanAuth, ScheduledClass, Visit } from './types';

export const DEMO_CAPACITY = 120;

/**
 * DEMO ONLY — NOT A SECRET. Unlocks Banner ID entry on the demo kiosk.
 * EXPO_PUBLIC_ variables are inlined into the app bundle, so anyone can read
 * this value. In Supabase mode it is never used: manual entry is allowed only
 * when the kiosk is signed in with a staff account, and the Edge Function
 * checks that role on every request.
 */
export const DEMO_STAFF_PIN: string = process.env.EXPO_PUBLIC_DEMO_STAFF_PIN || '2468';

/** The demo has one kiosk, so every scan counts against this scanner key. */
const DEMO_SCANNER = 'demo-kiosk';

/**
 * In-memory twin of public.rate_limit_hit(): a fixed window per key. `hit`
 * counts the attempt and says whether it is still under the limit.
 */
export class FixedWindowLimiter {
  private readonly windows = new Map<string, { start: number; hits: number }>();

  hit(key: string, limit: number, windowMs: number, nowMs: number): { ok: boolean; retryAfterSeconds: number } {
    let entry = this.windows.get(key);
    if (!entry || nowMs - entry.start >= windowMs) {
      entry = { start: nowMs, hits: 0 };
      this.windows.set(key, entry);
    }
    entry.hits += 1;
    const retryAfterSeconds = Math.max(1, Math.ceil((entry.start + windowMs - nowMs) / 1000));
    return { ok: entry.hits <= limit, retryAfterSeconds };
  }
}

/**
 * Today's hours line in demo mode. The demo gym never closes, so scanning can
 * be shown at any time; outside the real hours this says so instead of
 * showing "Closed" next to a full crowd meter.
 */
export function demoGymStatus(nowMs: number): ReturnType<typeof gymStatusText> {
  const real = gymStatusText(nowMs);
  return real.open ? real : { open: true, text: 'Open for the demo', label: 'Demo' };
}

/** A simulated person inside: they leave at `leavesAt` and someone else arrives. */
type CrowdSpot = { visit: Visit; leavesAt: number };

const MINUTE_MS = 60_000;

type Options = {
  clock?: () => number;
  /** Whether the gym counts as open. Defaults to the real NCAT hours; the app's demo mode is always open. */
  gymOpen?: (nowMs: number) => boolean;
  /** How many simulated people are inside. Held steady: when one leaves, another arrives. */
  initialCrowd?: number;
  /** Generate four weeks of past visits for the busy-times chart. */
  withHistory?: boolean;
  /** Generate this week's class timetable and other students' bookings. */
  withClasses?: boolean;
  /**
   * Demo only: this long after the member joins a waitlist, other students
   * "cancel" until the member gets a spot, so the promotion banner can be
   * shown in a pitch. Off (null) by default; the app turns it on.
   */
  simulateWaitlistMs?: number | null;
};

const classTime = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  weekday: 'short',
  hour: 'numeric',
  minute: '2-digit',
});

/** In-memory backend for the pitch demo. State resets when the app reloads. */
export class DemoGymRepo implements GymRepo {
  readonly mode = 'demo' as const;
  private readonly members: Member[];
  private readonly visits: Visit[] = [];
  private readonly listeners = new Set<() => void>();
  private readonly clock: () => number;
  private readonly gymOpen: (nowMs: number) => boolean;
  private nextVisitId = 1;
  private readonly busyCache = new Map<number, BusyHour[]>();
  private readonly crowd: CrowdSpot[] = [];
  private readonly crowdRand = seededRandom(11);
  private nextArrival = 0;
  private readonly withClasses: boolean;
  /** The campus date the schedule and caches were last built for. */
  private currentDate: string;
  private readonly sessions: ClassSession[] = [];
  private readonly bookings: Booking[] = [];
  private nextBookingId = 1;
  /** Rotated QR secrets (S-11). Members not in here use their seeded secret. */
  private readonly qrSecrets = new Map<string, string>();
  private qrRotations = 0;
  /** Last accepted QR window per member, like member_qr_secrets.last_used_window (S-05). */
  private readonly lastUsedWindow = new Map<string, number>();
  private readonly limiter = new FixedWindowLimiter();
  private readonly promotions = new Map<string, ClassPromotion[]>();
  private readonly simulateWaitlistMs: number | null;
  /** Finished classes from before today, for the staff dashboard only. */
  private readonly pastSessions: ClassSession[] = [];
  private readonly pastBookings: Booking[] = [];
  /** Denied scans, like public.scan_denials. */
  private readonly denials: DenialEvent[] = [];

  constructor({
    clock = Date.now,
    gymOpen = isGymOpen,
    initialCrowd = 42,
    withHistory = true,
    withClasses = true,
    simulateWaitlistMs = null,
  }: Options = {}) {
    this.clock = clock;
    this.simulateWaitlistMs = simulateWaitlistMs;
    this.gymOpen = gymOpen;
    this.members = buildDemoMembers();
    const today = toCampusTime(clock()).date;
    this.currentDate = today;
    this.withClasses = withClasses;
    if (withHistory) {
      this.visits.push(...buildDemoHistory(this.members, today));
      this.denials.push(...buildDemoDenials(today));
    }
    this.seedCrowd(initialCrowd);
    if (withClasses) {
      this.sessions.push(...buildDemoSchedule(today));
      this.bookings.push(...buildDemoBookings(this.members, this.sessions, clock()));
      if (withHistory) {
        const past = buildDemoPastClasses(this.members, today);
        this.pastSessions.push(...past.sessions);
        this.pastBookings.push(...past.bookings);
      }
    }
  }

  private seedCrowd(count: number) {
    const rand = seededRandom(7);
    const now = this.clock();
    // Skip the three personas so they start checked out.
    for (const member of this.members.slice(3, 3 + count)) {
      const visit: Visit = {
        id: `v${this.nextVisitId++}`,
        memberId: member.id,
        checkedInAt: now - Math.floor(5 + rand() * 85) * MINUTE_MS,
        checkedOutAt: null,
        method: rand() < 0.6 ? 'app' : 'card',
      };
      this.visits.push(visit);
      this.crowd.push({ visit, leavesAt: now + Math.floor(10 + this.crowdRand() * 60) * MINUTE_MS });
    }
    this.nextArrival = 3 + count;
  }

  /** Brings the simulated gym up to `now`. Called before anything reads or changes state. */
  private advanceTo(now: number) {
    this.refreshCrowd(now);
    const today = toCampusTime(now).date;
    if (today !== this.currentDate) this.startDay(today, now);
  }

  /** Swaps people whose visit is over for new arrivals, so the crowd never drains. */
  private refreshCrowd(now: number) {
    if (!this.crowd.some((spot) => spot.leavesAt <= now)) return;
    const inside = new Set(this.visits.filter((v) => v.checkedOutAt === null).map((v) => v.memberId));
    for (const spot of this.crowd) {
      while (spot.leavesAt <= now) {
        // Someone may already have scanned this person out at the kiosk.
        if (spot.visit.checkedOutAt === null) {
          spot.visit.checkedOutAt = spot.leavesAt;
          inside.delete(spot.visit.memberId);
        }
        const member = this.nextArriving(inside);
        inside.add(member.id);
        spot.visit = {
          id: `v${this.nextVisitId++}`,
          memberId: member.id,
          checkedInAt: spot.leavesAt,
          checkedOutAt: null,
          method: this.crowdRand() < 0.6 ? 'app' : 'card',
        };
        this.visits.push(spot.visit);
        spot.leavesAt += Math.floor(40 + this.crowdRand() * 60) * MINUTE_MS; // 40–100 min
      }
    }
  }

  /** The next active member who isn't inside, never one of the three personas. */
  private nextArriving(inside: Set<string>): Member {
    for (;;) {
      const member = this.members[3 + (this.nextArrival++ % (this.members.length - 3))];
      if (member.status === 'active' && !inside.has(member.id)) return member;
    }
  }

  /** A new campus day: extend the timetable and drop yesterday's cached averages. */
  private startDay(today: string, now: number) {
    this.currentDate = today;
    this.busyCache.clear();
    if (!this.withClasses) return;

    // Most booked students showed up to the classes that have now finished.
    const midnight = campusLocalToMs(today, 0);
    const finished = new Set(this.sessions.filter((s) => s.endsAt <= midnight).map((s) => s.id));
    const personas = new Set(this.members.slice(0, 3).map((m) => m.id));
    for (const b of this.bookings) {
      if (b.status !== 'booked' || !finished.has(b.sessionId) || personas.has(b.memberId)) continue;
      if (this.crowdRand() < DEMO_ATTENDANCE) b.status = 'attended';
    }

    const known = new Set(this.sessions.map((s) => s.id));
    const added = buildDemoSchedule(today).filter((s) => !known.has(s.id));
    this.sessions.push(...added);
    this.sessions.sort((a, b) => a.startsAt - b.startsAt);
    const seed = Number(today.replaceAll('-', ''));
    this.bookings.push(
      ...buildDemoBookings(this.members, added, now, seed).map((b) => ({ ...b, id: `${today}-${b.id}` })),
    );
  }

  private openVisitFor(memberId: string): Visit | undefined {
    return this.visits.find((v) => v.memberId === memberId && v.checkedOutAt === null);
  }

  private secretFor(memberId: string): string {
    return this.qrSecrets.get(memberId) ?? demoQrSecret(memberId);
  }

  /** The demo has no photos on file, so the kiosk falls back to an initials avatar. */
  private static toScanMember(m: Member | undefined): ScanMember | null {
    return m ? { id: m.id, firstName: m.firstName, status: m.status, photoUrl: null } : null;
  }

  private readonly lookup: ScanLookup = {
    findMemberById: async (id) => DemoGymRepo.toScanMember(this.members.find((m) => m.id === id)),
    findMemberByCard: async (value) => DemoGymRepo.toScanMember(this.members.find((m) => m.cardBarcode === value)),
    findMemberByBannerId: async (bannerId) => DemoGymRepo.toScanMember(this.members.find((m) => m.bannerId === bannerId)),
    getQrSecret: async (memberId) => this.secretFor(memberId),
    consumeQrWindow: async (memberId, window) => {
      const last = this.lastUsedWindow.get(memberId);
      if (last !== undefined && window <= last) return false;
      this.lastUsedWindow.set(memberId, window);
      return true;
    },
    getOpenVisitStart: async (memberId) => this.openVisitFor(memberId)?.checkedInAt ?? null,
  };

  async listDemoStudents() {
    return this.members.slice(0, 3);
  }

  async getDemoStaff() {
    return DEMO_STAFF;
  }

  async getMember(id: string) {
    return this.members.find((m) => m.id === id) ?? null;
  }

  /** Like the member_qr_secrets policy: only an active member gets a code. */
  async getQrSecret(memberId: string) {
    const member = this.members.find((m) => m.id === memberId);
    if (member && member.status !== 'active') throw new MembershipInactiveError(member.status);
    return this.secretFor(memberId);
  }

  /**
   * Demo rotation lives in this device's memory only: a phone and a separate
   * kiosk tablet in demo mode no longer agree after a reset until both reload.
   */
  async rotateQrSecret(memberId: string) {
    if (!this.members.some((m) => m.id === memberId)) throw new Error('Unknown member');
    this.qrRotations += 1;
    this.qrSecrets.set(memberId, demoQrSecret(`${memberId}:rotation:${this.qrRotations}:${this.clock()}`));
  }

  async unlockManualEntry(pin: string) {
    return this.checkStaffPin(pin);
  }

  /** Same PIN and the same guess limit as manual entry: one counter for both. */
  async authorizeKioskExit(pin: string) {
    return this.checkStaffPin(pin);
  }

  private checkStaffPin(pin: string) {
    const attempt = this.limiter.hit(`unlock:${DEMO_SCANNER}`, MANUAL_RATE_LIMIT.limit, MANUAL_RATE_LIMIT.windowSeconds * 1000, this.clock());
    return attempt.ok && pin === DEMO_STAFF_PIN;
  }

  async getOpenVisit(memberId: string) {
    this.advanceTo(this.clock());
    const visit = this.openVisitFor(memberId);
    if (!visit || countOccupancy([visit], this.clock()) === 0) return null; // stale = auto checked out
    return { ...visit };
  }

  async getOccupancy(): Promise<Occupancy> {
    const now = this.clock();
    this.advanceTo(now);
    return { count: countOccupancy(this.visits, now), capacity: DEMO_CAPACITY };
  }

  async getBusyTimes(weekday: number): Promise<BusyHour[]> {
    this.advanceTo(this.clock());
    // Today is excluded, so the answer only changes at midnight, when startDay() clears this.
    let result = this.busyCache.get(weekday);
    if (!result) {
      result = busyTimes(this.visits, weekday, toCampusTime(this.clock()).date);
      this.busyCache.set(weekday, result);
    }
    return result;
  }

  async processScan(input: ScanInput, auth: ScanAuth = {}): Promise<ScanOutcome> {
    const now = this.clock();
    this.advanceTo(now);
    const occupancy = () => countOccupancy(this.visits, now);

    // Same order as the Edge Function: every scan counts, then staff-only
    // manual entry (S-03), then the manual-entry limit (S-04).
    const scans = this.limiter.hit(`scan:${DEMO_SCANNER}`, SCAN_RATE_LIMIT.limit, SCAN_RATE_LIMIT.windowSeconds * 1000, now);
    if (!scans.ok) return rateLimitedOutcome(scans.retryAfterSeconds, occupancy());
    if (input.type === 'manual') {
      if (auth.staffPin !== DEMO_STAFF_PIN) return staffOnlyOutcome(occupancy());
      const manual = this.limiter.hit(`manual:${DEMO_SCANNER}`, MANUAL_RATE_LIMIT.limit, MANUAL_RATE_LIMIT.windowSeconds * 1000, now);
      if (!manual.ok) return rateLimitedOutcome(manual.retryAfterSeconds, occupancy());
    }

    const resolved = await resolveScan(input, this.lookup, now, this.gymOpen(now));
    const { decision, member, method } = resolved;

    if (member && decision.action === 'check_in') {
      const stale = this.openVisitFor(member.id);
      if (stale) stale.checkedOutAt = now;
      this.visits.push({ id: `v${this.nextVisitId++}`, memberId: member.id, checkedInAt: now, checkedOutAt: null, method });
    } else if (member && decision.action === 'check_out') {
      this.openVisitFor(member.id)!.checkedOutAt = now;
    }
    if (decision.action === 'deny') this.denials.push({ at: now, reason: decision.reason });
    if (decision.action !== 'duplicate') this.emit();

    return describeOutcome(resolved, occupancy());
  }

  // ── Classes ────────────────────────────────────────────────────────────

  /** Test/demo hook: add a session directly. */
  addSession(session: ClassSession) {
    this.sessions.push(session);
    this.sessions.sort((a, b) => a.startsAt - b.startsAt);
  }

  private view(session: ClassSession, memberId: string | null): ScheduledClass {
    const own = memberId
      ? this.bookings.find(
          (b) => b.sessionId === session.id && b.memberId === memberId && (b.status === 'booked' || b.status === 'waitlisted'),
        )
      : undefined;
    return {
      ...session,
      booked: bookedCount(this.bookings, session.id),
      waiting: waitlistCount(this.bookings, session.id),
      mine: own
        ? {
            status: own.status as 'booked' | 'waitlisted',
            position: own.status === 'waitlisted' ? waitlistPosition(this.bookings, session.id, own.memberId) : null,
          }
        : null,
    };
  }

  async getSchedule(date: string, memberId: string | null): Promise<ScheduledClass[]> {
    this.advanceTo(this.clock());
    return this.sessions
      .filter((s) => toCampusTime(s.startsAt).date === date)
      .map((s) => this.view(s, memberId));
  }

  async getMyClasses(memberId: string): Promise<ScheduledClass[]> {
    const now = this.clock();
    this.advanceTo(now);
    const mine = new Set(
      this.bookings
        .filter((b) => b.memberId === memberId && (b.status === 'booked' || b.status === 'waitlisted'))
        .map((b) => b.sessionId),
    );
    return this.sessions
      .filter((s) => mine.has(s.id) && !s.cancelled && s.endsAt > now)
      .map((s) => this.view(s, memberId));
  }

  async bookClass(memberId: string, sessionId: string): Promise<BookingResult> {
    const member = this.members.find((m) => m.id === memberId);
    const session = this.sessions.find((s) => s.id === sessionId);
    if (!member || !session) return { ok: false, message: 'That class isn’t on the schedule.' };

    const now = this.clock();
    const decision = decideBooking({
      session,
      member,
      bookings: this.bookings,
      sessionsById: (id) => this.sessions.find((s) => s.id === id),
      now,
    });
    if (decision.action === 'deny') return { ok: false, message: BOOKING_DENY_MESSAGES[decision.reason] };

    const status = decision.action === 'book' ? 'booked' : 'waitlisted';
    // One row per member and class (like the database's unique constraint): rebooking reuses it.
    const existing = this.bookings.find((b) => b.sessionId === sessionId && b.memberId === memberId);
    if (existing) {
      existing.status = status;
      existing.createdAt = now;
    } else {
      this.bookings.push({ id: `mb${this.nextBookingId++}`, sessionId, memberId, status, createdAt: now });
    }
    this.emit();
    if (status === 'waitlisted' && this.simulateWaitlistMs !== null) {
      setTimeout(() => this.releaseSpotsFor(memberId, sessionId), this.simulateWaitlistMs);
    }

    const when = classTime.format(session.startsAt);
    return decision.action === 'book'
      ? { ok: true, status, position: null, message: `You’re in: ${session.name}, ${when}.` }
      : {
          ok: true,
          status,
          position: decision.position,
          message: `Class is full. You’re #${decision.position} on the waitlist.`,
        };
  }

  async cancelBooking(memberId: string, sessionId: string): Promise<BookingResult> {
    const session = this.sessions.find((s) => s.id === sessionId);
    const booking = this.bookings.find(
      (b) => b.sessionId === sessionId && b.memberId === memberId && (b.status === 'booked' || b.status === 'waitlisted'),
    );
    if (!session || !booking) return { ok: false, message: 'You’re not signed up for this class.' };
    if (session.startsAt <= this.clock()) return { ok: false, message: BOOKING_DENY_MESSAGES.already_started };

    const wasBooked = booking.status === 'booked';
    booking.status = 'cancelled';
    if (wasBooked) this.promoteFromWaitlist(session);
    this.emit();
    return {
      ok: true,
      status: 'cancelled',
      position: null,
      message: wasBooked ? `Cancelled ${session.name}.` : `Left the waitlist for ${session.name}.`,
    };
  }

  /** Same rule as cancel_booking(): the freed spot goes to the first in line. */
  private promoteFromWaitlist(session: ClassSession) {
    const promoted = nextFromWaitlist(this.bookings, session);
    if (!promoted) return;
    promoted.status = 'booked';
    const queue = this.promotions.get(promoted.memberId) ?? [];
    queue.push({ sessionId: session.id, name: session.name, startsAt: session.startsAt });
    this.promotions.set(promoted.memberId, queue);
  }

  /**
   * Demo hook: other students cancel, one at a time, until `memberId` is off
   * the waitlist for `sessionId` (or nobody else is left to cancel). Does
   * nothing if the member already left the waitlist or the class started.
   */
  releaseSpotsFor(memberId: string, sessionId: string) {
    const session = this.sessions.find((s) => s.id === sessionId);
    if (!session || session.cancelled || session.startsAt <= this.clock()) return;
    const waiting = () =>
      this.bookings.some((b) => b.sessionId === sessionId && b.memberId === memberId && b.status === 'waitlisted');
    let changed = false;
    while (waiting()) {
      const other = this.bookings.find((b) => b.sessionId === sessionId && b.memberId !== memberId && b.status === 'booked');
      if (!other) break;
      other.status = 'cancelled';
      this.promoteFromWaitlist(session);
      changed = true;
    }
    if (changed) this.emit();
  }

  async takePromotions(memberId: string): Promise<ClassPromotion[]> {
    const queue = this.promotions.get(memberId) ?? [];
    this.promotions.delete(memberId);
    return queue;
  }

  // ── Staff ──────────────────────────────────────────────────────────────
  // The demo has no accounts, so these don't check a role; the route is
  // guarded by the demo staff persona's role instead. Supabase checks is_staff().

  async getStaffOverview(): Promise<StaffOverview> {
    const now = this.clock();
    this.advanceTo(now);
    return summarizeStaffStats({
      ...aggregateCheckIns(this.visits, now),
      classes: aggregateClasses(
        [...this.pastSessions, ...this.sessions],
        [...this.pastBookings, ...this.bookings],
        this.visits,
        now,
      ),
      denials: aggregateDenials(this.denials, now),
    });
  }

  async searchMembers(query: string): Promise<MemberSummary[]> {
    const parsed = parseMemberQuery(query);
    if (!parsed) return [];
    const now = this.clock();
    this.advanceTo(now);
    return this.members
      .filter((m) => matchesMemberQuery(m, parsed))
      .sort((a, b) => a.lastName.localeCompare(b.lastName) || a.firstName.localeCompare(b.firstName))
      .slice(0, MEMBER_SEARCH_LIMIT)
      .map((m) => {
        const visits = this.visits.filter((v) => v.memberId === m.id && v.checkedInAt <= now);
        const open = this.openVisitFor(m.id);
        return {
          id: m.id,
          firstName: m.firstName,
          lastName: m.lastName,
          bannerId: m.bannerId,
          role: m.role,
          status: m.status,
          lastVisitAt: visits.length ? Math.max(...visits.map((v) => v.checkedInAt)) : null,
          checkedIn: !!open && countOccupancy([open], now) > 0,
        };
      });
  }

  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit() {
    this.listeners.forEach((listener) => listener());
  }
}
