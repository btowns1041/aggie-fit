import type { ClassSession } from '@/lib/booking';
import type { BusyHour } from '@/lib/busy-times';
import type { MemberStatus } from '@/lib/checkin';
import type { CheckInMethod, ScanInput, ScanOutcome } from '@/lib/process-scan';
import type { MemberSummary, StaffOverview } from '@/lib/staff-stats';

/** admin = staff plus member management (migration 20261211010000_admin_role.sql). */
export type MemberRole = 'student' | 'staff' | 'admin' | 'kiosk';

export type Member = {
  id: string;
  bannerId: string;
  cardBarcode: string;
  firstName: string;
  lastName: string;
  email: string;
  role: MemberRole;
  status: MemberStatus;
};

export type Visit = {
  id: string;
  memberId: string;
  checkedInAt: number;
  checkedOutAt: number | null;
  method: CheckInMethod;
};

/** Who is at the kiosk. Only the demo backend reads it; see processScan. */
export type ScanAuth = { staffPin?: string };

export type Occupancy = { count: number; capacity: number };

/** A class session as the schedule shows it to one member. */
export type ScheduledClass = ClassSession & {
  booked: number;
  waiting: number;
  /** This member's active booking, if any. position is their waitlist place. */
  mine: { status: 'booked' | 'waitlisted'; position: number | null } | null;
};

/**
 * A waitlisted member got a spot because someone cancelled. Demo mode shows
 * these as an in-app banner; Supabase mode records them in
 * public.notification_outbox for a push sender (docs/notifications.md).
 */
export type ClassPromotion = { sessionId: string; name: string; startsAt: number };

export type BookingResult =
  | { ok: true; status: 'booked' | 'waitlisted' | 'cancelled'; position: number | null; message: string }
  | { ok: false; message: string };

/**
 * Everything the screens need. DemoGymRepo implements it in memory for the
 * pitch; a Supabase implementation follows once a project is connected.
 */
export interface GymRepo {
  readonly mode: 'demo' | 'supabase';
  listDemoStudents(): Promise<Member[]>;
  /** The sample Campus Rec staff account for the demo. Live mode: null (staff sign in). */
  getDemoStaff(): Promise<Member | null>;
  getMember(id: string): Promise<Member | null>;
  /**
   * The member's QR secret. Rejects with MembershipInactiveError (from
   * src/lib/membership.ts) when the membership is suspended or expired.
   */
  getQrSecret(memberId: string): Promise<string>;
  /**
   * Replaces the member's QR secret, so every code drawn with the old one stops
   * working (S-11). Members rotate their own; staff may rotate anyone's.
   */
  rotateQrSecret(memberId: string): Promise<void>;
  getOpenVisit(memberId: string): Promise<Visit | null>;
  getOccupancy(): Promise<Occupancy>;
  /** Average people inside per open hour of a weekday (0 = Sunday), from recent weeks. */
  getBusyTimes(weekday: number): Promise<BusyHour[]>;
  /**
   * Records a kiosk scan. Manual Banner ID entry is staff-only (S-03): the
   * demo checks `auth.staffPin`; the Supabase backend ignores it and the
   * Edge Function checks the signed-in account's role instead. Both apply the
   * same per-scanner rate limits (S-04).
   */
  processScan(input: ScanInput, auth?: ScanAuth): Promise<ScanOutcome>;
  /**
   * Unlocks manual Banner ID entry on the kiosk. Demo: checks the demo staff
   * PIN. Supabase: true only when the signed-in account's role is staff
   * (the Edge Function enforces it again either way).
   */
  unlockManualEntry(pin: string): Promise<boolean>;
  /**
   * May this person leave the kiosk screen? Demo: the staff PIN (rate limited
   * together with unlockManualEntry). Supabase: the PIN is ignored; true only
   * when the signed-in account is active staff or admin, so a kiosk account
   * can't be walked out of the scanner.
   */
  authorizeKioskExit(pin: string): Promise<boolean>;
  /** Classes on a campus date (YYYY-MM-DD), with this member's booking state. */
  getSchedule(date: string, memberId: string | null): Promise<ScheduledClass[]>;
  /** The member's booked and waitlisted classes that haven't ended, soonest first. */
  getMyClasses(memberId: string): Promise<ScheduledClass[]>;
  bookClass(memberId: string, sessionId: string): Promise<BookingResult>;
  cancelBooking(memberId: string, sessionId: string): Promise<BookingResult>;
  /**
   * Waitlist promotions the member hasn't been shown yet; each is returned
   * once. Demo only: Supabase mode returns [] because the database queues
   * promotions for push instead (notification_outbox).
   */
  takePromotions(memberId: string): Promise<ClassPromotion[]>;
  /**
   * Usage numbers for the staff dashboard (src/lib/staff-stats.ts). Supabase:
   * public.staff_overview(), which refuses anyone but active staff and admins.
   */
  getStaffOverview(): Promise<StaffOverview>;
  /**
   * Staff member lookup by name or Banner ID prefix (parseMemberQuery). A query
   * too short to search returns []. Supabase: public.staff_member_search(), staff
   * and admins only.
   */
  searchMembers(query: string): Promise<MemberSummary[]>;
  /** Called whenever check-ins or bookings change. Returns an unsubscribe function. */
  subscribe(listener: () => void): () => void;
}
