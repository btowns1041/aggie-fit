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
import { isGymOpen, toCampusTime } from '@/lib/hours';
import { countOccupancy } from '@/lib/occupancy';
import { describeOutcome, resolveScan, type ScanInput, type ScanLookup, type ScanOutcome } from '@/lib/process-scan';

import {
  buildDemoBookings,
  buildDemoHistory,
  buildDemoMembers,
  buildDemoSchedule,
  demoQrSecret,
  seededRandom,
} from './demo-seed';
import type { BookingResult, GymRepo, Member, Occupancy, ScheduledClass, Visit } from './types';

export const DEMO_CAPACITY = 120;

type Options = {
  clock?: () => number;
  /** Whether the gym counts as open. Defaults to the real NCAT hours; the demo can override it. */
  gymOpen?: (nowMs: number) => boolean;
  /** How many people are already inside when the demo starts. */
  initialCrowd?: number;
  /** Generate four weeks of past visits for the busy-times chart. */
  withHistory?: boolean;
  /** Generate this week's class timetable and other students' bookings. */
  withClasses?: boolean;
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
  private readonly sessions: ClassSession[] = [];
  private readonly bookings: Booking[] = [];
  private nextBookingId = 1;

  constructor({
    clock = Date.now,
    gymOpen = isGymOpen,
    initialCrowd = 42,
    withHistory = true,
    withClasses = true,
  }: Options = {}) {
    this.clock = clock;
    this.gymOpen = gymOpen;
    this.members = buildDemoMembers();
    const today = toCampusTime(clock()).date;
    if (withHistory) this.visits.push(...buildDemoHistory(this.members, today));
    this.seedCrowd(initialCrowd);
    if (withClasses) {
      this.sessions.push(...buildDemoSchedule(today));
      this.bookings.push(...buildDemoBookings(this.members, this.sessions, clock()));
    }
  }

  private seedCrowd(count: number) {
    const rand = seededRandom(7);
    const now = this.clock();
    // Skip the three personas so they start checked out.
    for (const member of this.members.slice(3, 3 + count)) {
      this.visits.push({
        id: `v${this.nextVisitId++}`,
        memberId: member.id,
        checkedInAt: now - Math.floor(5 + rand() * 85) * 60_000,
        checkedOutAt: null,
        method: rand() < 0.6 ? 'app' : 'card',
      });
    }
  }

  private openVisitFor(memberId: string): Visit | undefined {
    return this.visits.find((v) => v.memberId === memberId && v.checkedOutAt === null);
  }

  private readonly lookup: ScanLookup = {
    findMemberById: async (id) => this.members.find((m) => m.id === id) ?? null,
    findMemberByCard: async (value) => this.members.find((m) => m.cardBarcode === value) ?? null,
    findMemberByBannerId: async (bannerId) => this.members.find((m) => m.bannerId === bannerId) ?? null,
    getQrSecret: async (memberId) => demoQrSecret(memberId),
    getOpenVisitStart: async (memberId) => this.openVisitFor(memberId)?.checkedInAt ?? null,
  };

  async listDemoStudents() {
    return this.members.slice(0, 3);
  }

  async getMember(id: string) {
    return this.members.find((m) => m.id === id) ?? null;
  }

  async getQrSecret(memberId: string) {
    return demoQrSecret(memberId);
  }

  async getOpenVisit(memberId: string) {
    const visit = this.openVisitFor(memberId);
    if (!visit || countOccupancy([visit], this.clock()) === 0) return null; // stale = auto checked out
    return { ...visit };
  }

  async getOccupancy(): Promise<Occupancy> {
    return { count: countOccupancy(this.visits, this.clock()), capacity: DEMO_CAPACITY };
  }

  async getBusyTimes(weekday: number): Promise<BusyHour[]> {
    // History doesn't change while the app runs, and today is excluded, so cache per weekday.
    let result = this.busyCache.get(weekday);
    if (!result) {
      result = busyTimes(this.visits, weekday, toCampusTime(this.clock()).date);
      this.busyCache.set(weekday, result);
    }
    return result;
  }

  async processScan(input: ScanInput): Promise<ScanOutcome> {
    const now = this.clock();
    const resolved = await resolveScan(input, this.lookup, now, this.gymOpen(now));
    const { decision, member, method } = resolved;

    if (member && decision.action === 'check_in') {
      const stale = this.openVisitFor(member.id);
      if (stale) stale.checkedOutAt = now;
      this.visits.push({ id: `v${this.nextVisitId++}`, memberId: member.id, checkedInAt: now, checkedOutAt: null, method });
    } else if (member && decision.action === 'check_out') {
      this.openVisitFor(member.id)!.checkedOutAt = now;
    }
    if (decision.action === 'check_in' || decision.action === 'check_out') this.emit();

    return describeOutcome(resolved, countOccupancy(this.visits, now));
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
    return this.sessions
      .filter((s) => toCampusTime(s.startsAt).date === date)
      .map((s) => this.view(s, memberId));
  }

  async getMyClasses(memberId: string): Promise<ScheduledClass[]> {
    const now = this.clock();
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
    if (wasBooked) {
      const promoted = nextFromWaitlist(this.bookings, session);
      if (promoted) promoted.status = 'booked';
    }
    this.emit();
    return {
      ok: true,
      status: 'cancelled',
      position: null,
      message: wasBooked ? `Cancelled ${session.name}.` : `Left the waitlist for ${session.name}.`,
    };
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
