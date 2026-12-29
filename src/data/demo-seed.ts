/**
 * Deterministic fake members for demos. Same seed → same people and QR
 * secrets on every device, so a phone's QR code scans on a separate kiosk
 * tablet even in demo mode. NOT real students; never ship this to production.
 */
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';

import type { Booking, ClassSession } from '@/lib/booking';
import type { DenyReason } from '@/lib/checkin';
import { REGULAR_HOURS, addDays, campusLocalToMs, weekdayOf } from '@/lib/hours';
import type { DenialEvent } from '@/lib/staff-stats';

import type { Member, Visit } from './types';

const FIRST = ['Jordan', 'Taylor', 'Morgan', 'Aaliyah', 'Malik', 'Jada', 'Isaiah', 'Kennedy', 'Xavier', 'Nia', 'Elijah', 'Imani', 'Caleb', 'Zuri', 'Marcus', 'Amara', 'Darius', 'Kiara', 'Jalen', 'Destiny'];
const LAST = ['Smith', 'Brooks', 'Lee', 'Johnson', 'Williams', 'Davis', 'Harris', 'Robinson', 'Walker', 'Young', 'King', 'Wright', 'Green', 'Baker', 'Hill', 'Scott', 'Adams', 'Carter', 'Mitchell', 'Turner'];

/** mulberry32: tiny seeded PRNG */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function demoUuid(rand: () => number): string {
  const hex = Array.from({ length: 32 }, () => Math.floor(rand() * 16).toString(16)).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export function demoQrSecret(memberId: string): string {
  return bytesToHex(sha256(utf8ToBytes(`aggie-fit-demo:${memberId}`)));
}

/** Roughly the share of NCAT students who use Campus Rec in a semester. */
export const DEMO_MEMBER_COUNT = 1500;
/** Obviously fake prefix for demo Banner IDs and card barcodes. */
export const DEMO_ID_PREFIX = '000';

export function buildDemoMembers(seed = 1891): Member[] {
  const rand = seededRandom(seed);
  return Array.from({ length: DEMO_MEMBER_COUNT }, (_, i) => {
    // The first three are the named demo personas; Morgan's membership is expired.
    const firstName = i < 3 ? FIRST[i] : FIRST[Math.floor(rand() * FIRST.length)];
    const lastName = i < 3 ? LAST[i] : LAST[Math.floor(rand() * LAST.length)];
    // Real NCAT Banner IDs start with 950. Demo IDs start with 000 so a demo
    // card or code can never match a real student, even by accident.
    const bannerId = `${DEMO_ID_PREFIX}${String(100000 + i * 37).padStart(6, '0')}`;
    return {
      id: demoUuid(rand),
      bannerId,
      cardBarcode: bannerId,
      firstName,
      lastName,
      email: `${firstName[0].toLowerCase()}${lastName.toLowerCase()}${i}@aggies.ncat.edu`,
      role: 'student',
      status: demoStatus(i),
    } satisfies Member;
  });
}

/**
 * Morgan (persona 3) is expired. A handful of later members are expired or
 * suspended so the staff lookup shows every status; they sit past the first
 * 60, so none of them start the demo inside the gym.
 */
function demoStatus(i: number): Member['status'] {
  if (i === 2) return 'expired';
  if (i < 60) return 'active';
  if (i % 41 === 0) return 'suspended';
  if (i % 17 === 0) return 'expired';
  return 'active';
}

/**
 * The demo's Campus Rec staff account, for the staff dashboard. Not one of
 * the members: it never checks in, books or shows up in the stats.
 */
export const DEMO_STAFF: Member = {
  id: 'demo-staff-0000-0000-000000000001',
  bannerId: `${DEMO_ID_PREFIX}999999`,
  cardBarcode: `${DEMO_ID_PREFIX}999999`,
  firstName: 'Avery',
  lastName: 'Campbell',
  email: 'acampbell@ncat.edu',
  role: 'staff',
  status: 'active',
};

/** Relative arrivals per campus hour: morning bump, lunch, big late-afternoon peak. */
const ARRIVAL_CURVE: Record<number, number> = {
  6: 0.35, 7: 0.6, 8: 0.5, 9: 0.35, 10: 0.35, 11: 0.5, 12: 0.65, 13: 0.5, 14: 0.45,
  15: 0.7, 16: 1, 17: 1, 18: 0.9, 19: 0.75, 20: 0.55, 21: 0.4, 22: 0.25, 23: 0.12,
};
/** Sun … Sat */
const WEEKDAY_FACTOR = [0.7, 1.1, 1, 1, 0.95, 0.75, 0.6];
const PEAK_ARRIVALS_PER_HOUR = 52;

export const DEMO_HISTORY_DAYS = 28;

/**
 * Four weeks of finished visits before `today` (a campus date), on the regular
 * semester schedule, so the "usual busy times" chart has a realistic shape.
 */
export function buildDemoHistory(members: Member[], today: string, seed = 2027): Visit[] {
  const rand = seededRandom(seed);
  const visits: Visit[] = [];
  for (let back = DEMO_HISTORY_DAYS; back >= 1; back--) {
    const date = addDays(today, -back);
    const weekday = weekdayOf(date);
    const hours = REGULAR_HOURS[weekday];
    if (!hours) continue;
    const closeMs = campusLocalToMs(date, Math.min(hours.close, 24 * 60 - 1));
    for (let minute = hours.open; minute < hours.close; minute += 60) {
      const hour = Math.floor(minute / 60);
      // Weekend days have short hours, so use a flatter curve for them.
      const shape = weekday === 0 || weekday === 6 ? 0.75 : (ARRIVAL_CURVE[hour] ?? 0.3);
      const expected = PEAK_ARRIVALS_PER_HOUR * WEEKDAY_FACTOR[weekday] * shape;
      const arrivals = Math.max(0, Math.round(expected * (0.8 + rand() * 0.4)));
      const hourStart = campusLocalToMs(date, minute);
      for (let i = 0; i < arrivals; i++) {
        // Skewed toward regulars: a few hundred come most days, many come now and then.
        const member = members[Math.floor(rand() ** 2.5 * members.length)];
        const checkedInAt = hourStart + Math.floor(rand() * 60) * 60_000;
        if (checkedInAt >= closeMs) continue;
        const stay = (40 + Math.floor(rand() * 60)) * 60_000; // 40–100 min
        visits.push({
          id: `h${visits.length + 1}`,
          memberId: member.id,
          checkedInAt,
          checkedOutAt: Math.min(checkedInAt + stay, closeMs),
          method: rand() < 0.6 ? 'app' : 'card',
        });
      }
    }
  }
  return visits;
}

// ── Classes (Phase 4) ─────────────────────────────────────────────────────

type ClassTemplate = {
  classId: string;
  name: string;
  category: 'cardio' | 'strength' | 'mind-body' | 'dance';
  instructor: string;
  room: string;
  capacity: number;
  minutes: number;
  /** 0–1: how full this class tends to get. Shapes the seeded bookings. */
  popularity: number;
  /** Weekdays (0 = Sunday) and campus-local start minute. */
  slots: { weekdays: number[]; start: number }[];
};

const at = (hour: number, minute = 0) => hour * 60 + minute;
const MON_WED_FRI = [1, 3, 5];
const TUE_THU = [2, 4];
const WEEKDAYS = [1, 2, 3, 4, 5];

/**
 * A plausible weekly timetable inside the regular semester hours. Made up for
 * the demo; the real one comes from Campus Rec staff in Phase 6.
 */
export const DEMO_CLASSES: ClassTemplate[] = [
  { classId: 'sunrise-hiit', name: 'Sunrise HIIT', category: 'cardio', instructor: 'Coach Simmons', room: 'Main Gym', capacity: 20, minutes: 45, popularity: 0.7, slots: [{ weekdays: MON_WED_FRI, start: at(6, 30) }] },
  { classId: 'power-yoga', name: 'Power Yoga', category: 'mind-body', instructor: 'Coach Ayers', room: 'Studio A', capacity: 18, minutes: 60, popularity: 0.75, slots: [{ weekdays: TUE_THU, start: at(7) }] },
  { classId: 'lunch-spin', name: 'Lunch Spin', category: 'cardio', instructor: 'Coach Daniels', room: 'Cycle Studio', capacity: 16, minutes: 40, popularity: 0.95, slots: [{ weekdays: WEEKDAYS, start: at(12, 10) }] },
  { classId: 'strength-101', name: 'Strength 101', category: 'strength', instructor: 'Coach Grant', room: 'Weight Room', capacity: 12, minutes: 45, popularity: 0.85, slots: [{ weekdays: MON_WED_FRI, start: at(16) }] },
  { classId: 'pilates-core', name: 'Pilates Core', category: 'mind-body', instructor: 'Coach Ayers', room: 'Studio A', capacity: 15, minutes: 45, popularity: 0.6, slots: [{ weekdays: TUE_THU, start: at(16, 30) }] },
  { classId: 'aggie-bootcamp', name: 'Aggie Bootcamp', category: 'strength', instructor: 'Coach Simmons', room: 'Main Gym', capacity: 24, minutes: 50, popularity: 0.9, slots: [{ weekdays: [1, 3], start: at(17, 30) }] },
  { classId: 'zumba', name: 'Zumba', category: 'dance', instructor: 'Coach Rivera', room: 'Studio B', capacity: 30, minutes: 55, popularity: 1, slots: [{ weekdays: TUE_THU, start: at(18) }] },
  { classId: 'evening-spin', name: 'Evening Spin', category: 'cardio', instructor: 'Coach Daniels', room: 'Cycle Studio', capacity: 16, minutes: 45, popularity: 0.8, slots: [{ weekdays: [1, 2, 3, 4], start: at(19, 30) }] },
  { classId: 'weekend-flow', name: 'Weekend Yoga Flow', category: 'mind-body', instructor: 'Coach Ayers', room: 'Studio A', capacity: 20, minutes: 60, popularity: 0.55, slots: [{ weekdays: [6], start: at(10) }] },
  { classId: 'saturday-hiit', name: 'Saturday HIIT', category: 'cardio', instructor: 'Coach Grant', room: 'Main Gym', capacity: 20, minutes: 45, popularity: 0.5, slots: [{ weekdays: [6], start: at(11, 30) }] },
  { classId: 'stretch-recover', name: 'Stretch & Recover', category: 'mind-body', instructor: 'Coach Rivera', room: 'Studio A', capacity: 20, minutes: 45, popularity: 0.45, slots: [{ weekdays: [0], start: at(16) }] },
];

/** Today plus the next six days: everything that can be booked right now. */
export const DEMO_SCHEDULE_DAYS = 7;

export function buildDemoSchedule(today: string, days = DEMO_SCHEDULE_DAYS): ClassSession[] {
  const sessions: ClassSession[] = [];
  for (let offset = 0; offset < days; offset++) {
    const date = addDays(today, offset);
    const weekday = weekdayOf(date);
    for (const c of DEMO_CLASSES) {
      for (const slot of c.slots) {
        if (!slot.weekdays.includes(weekday)) continue;
        const startsAt = campusLocalToMs(date, slot.start);
        sessions.push({
          id: `${c.classId}-${date}-${slot.start}`,
          classId: c.classId,
          name: c.name,
          category: c.category,
          instructor: c.instructor,
          room: c.room,
          startsAt,
          endsAt: startsAt + c.minutes * 60_000,
          capacity: c.capacity,
          cancelled: false,
        });
      }
    }
  }
  return sessions.sort((a, b) => a.startsAt - b.startsAt);
}

/** Other students' bookings, so some classes are nearly full and a few have waitlists. */
export function buildDemoBookings(members: Member[], sessions: ClassSession[], now: number, seed = 412): Booking[] {
  const rand = seededRandom(seed);
  const popularity = new Map(DEMO_CLASSES.map((c) => [c.classId, c.popularity]));
  // Never the three personas: they start with no bookings.
  const pool = members.slice(3).filter((m) => m.status === 'active');
  const bookings: Booking[] = [];
  for (const s of sessions) {
    const fill = (popularity.get(s.classId) ?? 0.6) * (0.55 + rand() * 0.6);
    const booked = Math.min(s.capacity, Math.round(s.capacity * fill));
    const waiting = booked >= s.capacity ? Math.floor(rand() * 4) : 0;
    const offset = Math.floor(rand() * pool.length);
    for (let i = 0; i < booked + waiting; i++) {
      bookings.push({
        id: `cb${bookings.length + 1}`,
        sessionId: s.id,
        memberId: pool[(offset + i) % pool.length].id,
        status: i < booked ? 'booked' : 'waitlisted',
        createdAt: now - (booked + waiting - i) * 37 * 60_000,
      });
    }
  }
  return bookings;
}

/** Share of booked students who show up to a past demo class. */
export const DEMO_ATTENDANCE = 0.82;

/**
 * The four weeks of classes before `today`, with bookings: booked spots that
 * were used are marked attended, the rest are no-shows. Only the staff
 * dashboard reads these; students see today onward.
 */
export function buildDemoPastClasses(
  members: Member[],
  today: string,
  days = DEMO_HISTORY_DAYS,
  seed = 733,
): { sessions: ClassSession[]; bookings: Booking[] } {
  const first = addDays(today, -days);
  const sessions = buildDemoSchedule(first, days);
  const bookings = buildDemoBookings(members, sessions, campusLocalToMs(first, 0), seed);
  const rand = seededRandom(seed + 1);
  for (const b of bookings) {
    if (b.status === 'booked' && rand() < DEMO_ATTENDANCE) b.status = 'attended';
  }
  // Waitlists of finished classes are history, not queues.
  return { sessions, bookings: bookings.filter((b) => b.status !== 'waitlisted') };
}

/** Rough daily rates of each denial at the demo front desk. */
const DENIAL_RATES: [DenyReason, number][] = [
  ['expired', 3.2],
  ['suspended', 0.6],
  ['gym_closed', 1.1],
  ['code_expired', 1.4],
  ['code_used', 0.5],
  ['invalid_code', 0.4],
  ['not_found', 0.9],
];

/** Denied scans for the four weeks before `today`, spread over open hours. */
export function buildDemoDenials(today: string, days = DEMO_HISTORY_DAYS, seed = 919): DenialEvent[] {
  const rand = seededRandom(seed);
  const events: DenialEvent[] = [];
  for (let back = days; back >= 1; back--) {
    const date = addDays(today, -back);
    const hours = REGULAR_HOURS[weekdayOf(date)];
    if (!hours) continue;
    for (const [reason, rate] of DENIAL_RATES) {
      const count = Math.floor(rate * (0.4 + rand() * 1.2) + rand());
      for (let i = 0; i < count; i++) {
        // "Gym closed" happens just before opening; everything else while open.
        const minute =
          reason === 'gym_closed'
            ? hours.open - 1 - Math.floor(rand() * 20)
            : hours.open + Math.floor(rand() * (hours.close - hours.open));
        events.push({ at: campusLocalToMs(date, Math.min(minute, 24 * 60 - 1)), reason });
      }
    }
  }
  return events.sort((a, b) => a.at - b.at);
}
