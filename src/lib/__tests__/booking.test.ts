import type { MemberStatus } from '../checkin';
import {
  MAX_ACTIVE_BOOKINGS,
  MAX_WAITLIST,
  decideBooking,
  nextFromWaitlist,
  spotsLabel,
  waitlistPosition,
  type Booking,
  type ClassSession,
} from '../booking';

const HOUR = 60 * 60_000;
const NOW = Date.UTC(2026, 11, 8, 15); // 10 am campus time

function session(id: string, startsInHours: number, overrides: Partial<ClassSession> = {}): ClassSession {
  return {
    id,
    classId: 'yoga',
    name: 'Yoga',
    category: 'mind-body',
    instructor: 'Coach',
    room: 'Studio A',
    startsAt: NOW + startsInHours * HOUR,
    endsAt: NOW + startsInHours * HOUR + 45 * 60_000,
    capacity: 2,
    cancelled: false,
    ...overrides,
  };
}

let nextId = 1;
function booking(sessionId: string, memberId: string, status: Booking['status'] = 'booked', createdAt = nextId): Booking {
  return { id: `b${nextId++}`, sessionId, memberId, status, createdAt };
}

const member: { id: string; status: MemberStatus } = { id: 'm1', status: 'active' };

function decide(s: ClassSession, bookings: Booking[], sessions: ClassSession[] = [s], m = member) {
  return decideBooking({
    session: s,
    member: m,
    bookings,
    sessionsById: (id) => sessions.find((x) => x.id === id),
    now: NOW,
  });
}

describe('decideBooking', () => {
  it('books an open spot', () => {
    expect(decide(session('s1', 2), [])).toEqual({ action: 'book' });
  });

  it('denies inactive members', () => {
    expect(decide(session('s1', 2), [], undefined, { id: 'm1', status: 'expired' })).toEqual({
      action: 'deny',
      reason: 'not_active',
    });
  });

  it('denies cancelled, started and not-yet-open classes', () => {
    expect(decide(session('s1', 2, { cancelled: true }), [])).toMatchObject({ reason: 'class_cancelled' });
    expect(decide(session('s1', 0), [])).toMatchObject({ reason: 'already_started' });
    expect(decide(session('s1', -1), [])).toMatchObject({ reason: 'already_started' });
    expect(decide(session('s1', 8 * 24), [])).toMatchObject({ reason: 'not_open_yet' });
    expect(decide(session('s1', 7 * 24 - 1), [])).toEqual({ action: 'book' });
  });

  it('denies a second booking for the same class, but allows rebooking after cancelling', () => {
    const s = session('s1', 2);
    expect(decide(s, [booking('s1', 'm1')])).toMatchObject({ reason: 'already_booked' });
    expect(decide(s, [booking('s1', 'm1', 'waitlisted')])).toMatchObject({ reason: 'already_booked' });
    expect(decide(s, [booking('s1', 'm1', 'cancelled')])).toEqual({ action: 'book' });
  });

  it('denies overlapping classes but allows back-to-back ones', () => {
    const a = session('a', 2);
    const overlapping = session('b', 2.5);
    const backToBack = session('c', 2.75);
    expect(decide(overlapping, [booking('a', 'm1')], [a, overlapping])).toMatchObject({ reason: 'overlap' });
    expect(decide(backToBack, [booking('a', 'm1')], [a, backToBack])).toEqual({ action: 'book' });
  });

  it('caps upcoming bookings, ignoring past ones', () => {
    const held = Array.from({ length: MAX_ACTIVE_BOOKINGS }, (_, i) => session(`h${i}`, 24 + i * 2));
    const target = session('t', 3);
    const bookings = held.map((s) => booking(s.id, 'm1'));
    expect(decide(target, bookings, [...held, target])).toMatchObject({ reason: 'too_many' });

    const past = session('p', -5);
    const withPast = [...bookings.slice(1), booking('p', 'm1')];
    expect(decide(target, withPast, [...held, past, target])).toEqual({ action: 'book' });
  });

  it('waitlists when full, in order, up to the limit', () => {
    const s = session('s1', 2);
    const full = [booking('s1', 'x'), booking('s1', 'y')];
    expect(decide(s, full)).toEqual({ action: 'waitlist', position: 1 });
    expect(decide(s, [...full, booking('s1', 'z', 'waitlisted')])).toEqual({ action: 'waitlist', position: 2 });

    const queue = Array.from({ length: MAX_WAITLIST }, (_, i) => booking('s1', `w${i}`, 'waitlisted'));
    expect(decide(s, [...full, ...queue])).toMatchObject({ reason: 'waitlist_full' });
  });

  it('does not count cancelled bookings against capacity', () => {
    const s = session('s1', 2);
    expect(decide(s, [booking('s1', 'x'), booking('s1', 'y', 'cancelled')])).toEqual({ action: 'book' });
  });
});

describe('waitlist', () => {
  it('reports positions by sign-up time', () => {
    const bookings = [booking('s1', 'late', 'waitlisted', 200), booking('s1', 'early', 'waitlisted', 100)];
    expect(waitlistPosition(bookings, 's1', 'early')).toBe(1);
    expect(waitlistPosition(bookings, 's1', 'late')).toBe(2);
    expect(waitlistPosition(bookings, 's1', 'nobody')).toBeNull();
  });

  it('promotes the earliest waitlisted member when a spot frees up', () => {
    const s = session('s1', 2);
    const bookings = [
      booking('s1', 'a'),
      booking('s1', 'b', 'cancelled'),
      booking('s1', 'late', 'waitlisted', 200),
      booking('s1', 'early', 'waitlisted', 100),
    ];
    expect(nextFromWaitlist(bookings, s)?.memberId).toBe('early');
  });

  it('promotes nobody while the class is still full', () => {
    const s = session('s1', 2);
    expect(nextFromWaitlist([booking('s1', 'a'), booking('s1', 'b'), booking('s1', 'w', 'waitlisted')], s)).toBeNull();
  });
});

describe('spotsLabel', () => {
  it('describes spots left and the waitlist', () => {
    expect(spotsLabel(20, 16, 0)).toBe('4 spots left');
    expect(spotsLabel(20, 19, 0)).toBe('1 spot left');
    expect(spotsLabel(20, 20, 0)).toBe('Full');
    expect(spotsLabel(20, 20, 3)).toBe('Full · 3 waiting');
  });
});
