import { busyTimes, type BusyHour } from '@/lib/busy-times';
import { isGymOpen, toCampusTime } from '@/lib/hours';
import { countOccupancy } from '@/lib/occupancy';
import { describeOutcome, resolveScan, type ScanInput, type ScanLookup, type ScanOutcome } from '@/lib/process-scan';

import { buildDemoHistory, buildDemoMembers, demoQrSecret, seededRandom } from './demo-seed';
import type { GymRepo, Member, Occupancy, Visit } from './types';

export const DEMO_CAPACITY = 120;

type Options = {
  clock?: () => number;
  /** Whether the gym counts as open. Defaults to the real NCAT hours; the demo can override it. */
  gymOpen?: (nowMs: number) => boolean;
  /** How many people are already inside when the demo starts. */
  initialCrowd?: number;
  /** Generate four weeks of past visits for the busy-times chart. */
  withHistory?: boolean;
};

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

  constructor({ clock = Date.now, gymOpen = isGymOpen, initialCrowd = 42, withHistory = true }: Options = {}) {
    this.clock = clock;
    this.gymOpen = gymOpen;
    this.members = buildDemoMembers();
    if (withHistory) this.visits.push(...buildDemoHistory(this.members, toCampusTime(clock()).date));
    this.seedCrowd(initialCrowd);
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
