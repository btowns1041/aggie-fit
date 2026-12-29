import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';

import { createSupabaseClient } from '@/lib/supabase';

import { resolveDataConfig, readDataEnv, type DataConfig } from './data-mode';
import { DemoGymRepo } from './demo-repo';
import { SupabaseGymRepo, type ClaimErrorCode } from './supabase-repo';
import type { GymRepo, Member, Occupancy, ScheduledClass, Visit } from './types';

export type ReadyConfig = Extract<DataConfig, { ok: true }>;

/** Read once at startup. See data-mode.ts for the rules. */
export const dataConfig: DataConfig = resolveDataConfig(readDataEnv());

export type AuthState =
  | { status: 'loading' }
  | { status: 'signed_out' }
  /** Signed in with Supabase, but claim_member() refused (or failed). */
  | { status: 'claim_error'; reason: ClaimErrorCode | 'unknown'; message: string }
  | { status: 'signed_in'; member: Member };

type SessionValue = {
  config: ReadyConfig;
  repo: GymRepo;
  /** The live repo in Supabase mode, for sign-in. null in demo mode. */
  live: SupabaseGymRepo | null;
  auth: AuthState;
  member: Member | null;
  /** Demo mode only: pretend to be one of the sample students. */
  signInDemo: (member: Member) => void;
  /** Clears the member and, in Supabase mode, the stored session. */
  signOut: () => Promise<void>;
  /** Re-runs the member lookup / claim after a claim error. */
  retryClaim: () => void;
};

const SessionContext = createContext<SessionValue | null>(null);

let sharedRepo: GymRepo | null = null;

/** Demo: how long after joining a waitlist a spot "opens up" (shows the promotion banner). */
const DEMO_WAITLIST_MS = 8_000;

/** One repo per app run. Demo mode never creates a Supabase client. */
export function createRepo(config: ReadyConfig): GymRepo {
  return config.mode === 'demo'
    ? // Always open: the demo has to work at night, on weekends and over breaks.
      new DemoGymRepo({ simulateWaitlistMs: DEMO_WAITLIST_MS, gymOpen: () => true })
    : new SupabaseGymRepo(createSupabaseClient(config.url, config.anonKey));
}

function getRepo(config: ReadyConfig): GymRepo {
  sharedRepo ??= createRepo(config);
  return sharedRepo;
}

/** Staff and admins: the Campus Rec dashboard and its tools. */
export function isStaffRole(role: Member['role'] | undefined): boolean {
  return role === 'staff' || role === 'admin';
}

/**
 * Where a signed-in member lands: kiosk accounts go straight to the scanner,
 * staff and admins to the dashboard, students to their tabs.
 */
export function homeFor(member: Member): '/kiosk' | '/staff' | '/(student)' {
  if (member.role === 'kiosk') return '/kiosk';
  return isStaffRole(member.role) ? '/staff' : '/(student)';
}

export function SessionProvider({ config, children }: { config: ReadyConfig; children: ReactNode }) {
  const [repo] = useState(() => getRepo(config));
  const live = repo instanceof SupabaseGymRepo ? repo : null;
  const [auth, setAuth] = useState<AuthState>(live ? { status: 'loading' } : { status: 'signed_out' });
  const loadedUserId = useRef<string | null>(null);
  const loadSeq = useRef(0);

  const loadMember = useCallback(async () => {
    if (!live) return;
    const seq = ++loadSeq.current;
    setAuth({ status: 'loading' });
    const result = await live.loadSignedInMember();
    if (seq !== loadSeq.current) return; // a newer sign-in or sign-out won
    if (result.ok) setAuth({ status: 'signed_in', member: result.member });
    else if (result.reason === 'signed_out') setAuth({ status: 'signed_out' });
    else setAuth({ status: 'claim_error', reason: result.reason, message: result.message });
  }, [live]);

  useEffect(() => {
    if (!live) return;
    const { data } = live.client.auth.onAuthStateChange((_event, session) => {
      if (!session) {
        loadedUserId.current = null;
        loadSeq.current++;
        setAuth({ status: 'signed_out' });
        return;
      }
      // Token refreshes and tab refocus re-send the same user; only a new user needs a lookup.
      if (session.user.id === loadedUserId.current) return;
      loadedUserId.current = session.user.id;
      // Supabase warns against awaiting its own calls inside this callback, so defer.
      setTimeout(() => void loadMember(), 0);
    });
    return () => data.subscription.unsubscribe();
  }, [live, loadMember]);

  const signInDemo = useCallback(
    (member: Member) => {
      if (live) throw new Error('Demo sign-in is not available in Supabase mode.');
      setAuth({ status: 'signed_in', member });
    },
    [live],
  );

  const signOut = useCallback(async () => {
    loadSeq.current++;
    loadedUserId.current = null;
    setAuth({ status: 'signed_out' });
    if (live) {
      try {
        await live.signOut();
      } catch (error) {
        console.warn('[aggie-fit] sign-out failed', error);
      }
    }
  }, [live]);

  const retryClaim = useCallback(() => void loadMember(), [loadMember]);

  const member = auth.status === 'signed_in' ? auth.member : null;
  return (
    <SessionContext.Provider value={{ config, repo, live, auth, member, signInDemo, signOut, retryClaim }}>
      {children}
    </SessionContext.Provider>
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
