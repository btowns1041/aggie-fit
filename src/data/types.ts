import type { MemberStatus } from '@/lib/checkin';
import type { CheckInMethod, ScanInput, ScanOutcome } from '@/lib/process-scan';

export type MemberRole = 'student' | 'staff' | 'kiosk';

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

export type Occupancy = { count: number; capacity: number };

/**
 * Everything the screens need. DemoGymRepo implements it in memory for the
 * pitch; a Supabase implementation follows once a project is connected.
 */
export interface GymRepo {
  readonly mode: 'demo' | 'supabase';
  listDemoStudents(): Promise<Member[]>;
  getMember(id: string): Promise<Member | null>;
  getQrSecret(memberId: string): Promise<string>;
  getOpenVisit(memberId: string): Promise<Visit | null>;
  getOccupancy(): Promise<Occupancy>;
  processScan(input: ScanInput): Promise<ScanOutcome>;
  /** Called whenever check-ins change. Returns an unsubscribe function. */
  subscribe(listener: () => void): () => void;
}
