import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';

import { DemoGymRepo } from './demo-repo';
import type { GymRepo, Member, Occupancy, ScheduledClass, Visit } from './types';

type SessionValue = {
  repo: GymRepo;
  member: Member | null;
  signIn: (member: Member) => void;
  signOut: () => void;
};

const SessionContext = createContext<SessionValue | null>(null);

/**
 * Demo mode only for now. When a Supabase project is connected, pick the
 * repo from EXPO_PUBLIC_DATA_MODE here and replace signIn with real auth.
 */
const demoRepo = new DemoGymRepo();

export function SessionProvider({ children }: { children: ReactNode }) {
  const [member, setMember] = useState<Member | null>(null);
  const signIn = useCallback((m: Member) => setMember(m), []);
  const signOut = useCallback(() => setMember(null), []);
  return (
    <SessionContext.Provider value={{ repo: demoRepo, member, signIn, signOut }}>{children}</SessionContext.Provider>
  );
}

export function useSession(): SessionValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error('useSession must be used inside <SessionProvider>');
  return value;
}

/** Re-runs `load` on mount, whenever check-ins change, and every 30 s (for auto check-outs). */
function useLiveValue<T>(load: (repo: GymRepo) => Promise<T>, deps: unknown[]): T | null {
  const { repo } = useSession();
  const [value, setValue] = useState<T | null>(null);

  useEffect(() => {
    let cancelled = false;
    const refresh = () => {
      load(repo)
        .then((v) => !cancelled && setValue(v))
        .catch((error) => console.warn('[aggie-fit] refresh failed', error));
    };
    refresh();
    const unsubscribe = repo.subscribe(refresh);
    const timer = setInterval(refresh, 30_000);
    return () => {
      cancelled = true;
      unsubscribe();
      clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repo, ...deps]);

  return value;
}

export function useOccupancy(): Occupancy | null {
  return useLiveValue((repo) => repo.getOccupancy(), []);
}

/** undefined while loading, null when not checked in. */
export function useOpenVisit(memberId: string | undefined): Visit | null | undefined {
  const value = useLiveValue(
    async (repo) => ({ visit: memberId ? await repo.getOpenVisit(memberId) : null }),
    [memberId],
  );
  return value === null ? undefined : value.visit;
}

/** Classes on a campus date for this member; null while loading. Refreshes when bookings change. */
export function useSchedule(date: string, memberId: string | null): ScheduledClass[] | null {
  return useLiveValue((repo) => repo.getSchedule(date, memberId), [date, memberId]);
}

/** The member's upcoming booked and waitlisted classes; null while loading. */
export function useMyClasses(memberId: string | undefined): ScheduledClass[] | null {
  return useLiveValue(async (repo) => (memberId ? repo.getMyClasses(memberId) : []), [memberId]);
}
