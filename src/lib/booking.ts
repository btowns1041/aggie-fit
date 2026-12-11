/**
 * Class booking rules. Pure functions, shared by the demo backend and
 * mirrored by public.book_class() in Postgres so both behave the same.
 */
import type { MemberStatus } from './checkin';

/** Classes open for booking this many days ahead. */
export const BOOKING_WINDOW_DAYS = 7;
/** Waitlist length per class. Past this, a full class can't be joined. */
export const MAX_WAITLIST = 10;
/** Active (booked or waitlisted) future classes a member can hold at once. */
export const MAX_ACTIVE_BOOKINGS = 5;

export type ClassSession = {
  id: string;
  classId: string;
  name: string;
  category: string;
  instructor: string;
  room: string;
  startsAt: number;
  endsAt: number;
  capacity: number;
  cancelled: boolean;
};

export type BookingStatus = 'booked' | 'waitlisted' | 'cancelled' | 'attended';

export type Booking = {
  id: string;
  sessionId: string;
  memberId: string;
  status: BookingStatus;
  createdAt: number;
};

export type BookingDenyReason =
  | 'not_active'
  | 'class_cancelled'
  | 'already_started'
  | 'not_open_yet'
  | 'already_booked'
  | 'overlap'
  | 'too_many'
  | 'waitlist_full';

export type BookingDecision =
  | { action: 'book' }
  | { action: 'waitlist'; position: number }
  | { action: 'deny'; reason: BookingDenyReason };

export const BOOKING_DENY_MESSAGES: Record<BookingDenyReason, string> = {
  not_active: 'Your membership isn’t active. See the front desk.',
  class_cancelled: 'This class was cancelled.',
  already_started: 'This class has already started.',
  not_open_yet: `Booking opens ${BOOKING_WINDOW_DAYS} days before class.`,
  already_booked: 'You’re already signed up for this class.',
  overlap: 'You’re booked for another class at that time.',
  too_many: `You can hold up to ${MAX_ACTIVE_BOOKINGS} upcoming classes.`,
  waitlist_full: 'This class and its waitlist are full.',
};

const isActive = (b: Booking) => b.status === 'booked' || b.status === 'waitlisted';

/** Bookings for one session, oldest first (waitlist order). */
function forSession(bookings: Booking[], sessionId: string): Booking[] {
  return bookings.filter((b) => b.sessionId === sessionId).sort((a, b) => a.createdAt - b.createdAt);
}

export function bookedCount(bookings: Booking[], sessionId: string): number {
  return bookings.filter((b) => b.sessionId === sessionId && b.status === 'booked').length;
}

export function waitlistCount(bookings: Booking[], sessionId: string): number {
  return bookings.filter((b) => b.sessionId === sessionId && b.status === 'waitlisted').length;
}

/** 1-based waitlist position, or null if the member isn't waitlisted. */
export function waitlistPosition(bookings: Booking[], sessionId: string, memberId: string): number | null {
  const queue = forSession(bookings, sessionId).filter((b) => b.status === 'waitlisted');
  const index = queue.findIndex((b) => b.memberId === memberId);
  return index === -1 ? null : index + 1;
}

type DecideInput = {
  session: ClassSession;
  member: { id: string; status: MemberStatus };
  /** Every booking the backend knows about (any session, any member). */
  bookings: Booking[];
  /** Looks up the sessions behind the member's bookings, for the overlap check. */
  sessionsById: (id: string) => ClassSession | undefined;
  now: number;
};

export function decideBooking({ session, member, bookings, sessionsById, now }: DecideInput): BookingDecision {
  const deny = (reason: BookingDenyReason): BookingDecision => ({ action: 'deny', reason });

  if (member.status !== 'active') return deny('not_active');
  if (session.cancelled) return deny('class_cancelled');
  if (session.startsAt <= now) return deny('already_started');
  if (session.startsAt - now > BOOKING_WINDOW_DAYS * 24 * 60 * 60_000) return deny('not_open_yet');

  const mine = bookings.filter((b) => b.memberId === member.id && isActive(b));
  if (mine.some((b) => b.sessionId === session.id)) return deny('already_booked');

  const upcoming = mine
    .map((b) => sessionsById(b.sessionId))
    .filter((s): s is ClassSession => !!s && !s.cancelled && s.startsAt > now);
  if (upcoming.some((s) => s.startsAt < session.endsAt && session.startsAt < s.endsAt)) return deny('overlap');
  if (upcoming.length >= MAX_ACTIVE_BOOKINGS) return deny('too_many');

  if (bookedCount(bookings, session.id) < session.capacity) return { action: 'book' };
  const waiting = waitlistCount(bookings, session.id);
  if (waiting >= MAX_WAITLIST) return deny('waitlist_full');
  return { action: 'waitlist', position: waiting + 1 };
}

/**
 * After a cancellation: the waitlisted booking that should take the freed
 * spot (first come, first served), or null if no spot or nobody waiting.
 */
export function nextFromWaitlist(bookings: Booking[], session: ClassSession): Booking | null {
  if (bookedCount(bookings, session.id) >= session.capacity) return null;
  return forSession(bookings, session.id).find((b) => b.status === 'waitlisted') ?? null;
}

/** "4 spots left", "1 spot left", "Full · 2 waiting". */
export function spotsLabel(capacity: number, booked: number, waiting: number): string {
  const left = capacity - booked;
  if (left > 0) return `${left} ${left === 1 ? 'spot' : 'spots'} left`;
  return waiting > 0 ? `Full · ${waiting} waiting` : 'Full';
}
