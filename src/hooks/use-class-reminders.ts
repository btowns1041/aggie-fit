import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Linking } from 'react-native';

import type { ScheduledClass } from '@/data/types';
import { shouldOfferReminders, type PermissionState } from '@/lib/class-reminders';
import {
  configureNotifications,
  expoScheduler,
  getReminderPermission,
  loadReminderPrefs,
  remindersSupported,
  requestReminderPermission,
  saveRemindersAsked,
  saveRemindersEnabled,
  syncReminders,
  type ReminderPrefs,
} from '@/lib/notifications';

export type ClassReminders = {
  /** False on web: no controls, no prompts. */
  supported: boolean;
  /** null until the OS permission is read. */
  permission: PermissionState | null;
  /** What the switch shows: the student wants reminders and the OS allows them. */
  on: boolean;
  /** Call after a successful booking: true means show the explanation card. */
  shouldOffer: () => boolean;
  /** "Turn on reminders" on the explanation card: then the OS prompt. */
  accept: () => Promise<void>;
  /** "Not now" on the explanation card. Never offered again; the switch still works. */
  decline: () => void;
  /** The switch on the Classes screen. */
  setOn: (on: boolean) => Promise<void>;
};

/**
 * Keeps local class reminders in step with the member's booked classes, and
 * owns the permission flow. Reading the permission never prompts; the OS
 * prompt only appears from accept() or the switch, both after a booking or a
 * tap, never at launch.
 */
export function useClassReminders(classes: ScheduledClass[] | null): ClassReminders {
  const [prefs, setPrefs] = useState<ReminderPrefs | null>(null);
  const [permission, setPermission] = useState<PermissionState | null>(remindersSupported ? null : 'unavailable');
  const syncing = useRef<Promise<unknown>>(Promise.resolve());

  const refreshPermission = useCallback(() => {
    getReminderPermission()
      .then(setPermission)
      .catch((error) => console.warn('[aggie-fit] reading notification permission failed', error));
  }, []);

  useEffect(() => {
    if (!remindersSupported) return;
    loadReminderPrefs().then(setPrefs);
    refreshPermission();
    // The student may flip notifications in Settings and come back.
    const sub = AppState.addEventListener('change', (state) => state === 'active' && refreshPermission());
    return () => sub.remove();
  }, [refreshPermission]);

  // Reconcile whenever classes, the switch or the permission change. Runs are
  // chained so two quick refreshes can't interleave cancel/schedule calls.
  useEffect(() => {
    if (!remindersSupported || !prefs || !classes || permission !== 'granted') return;
    const enabled = prefs.enabled;
    syncing.current = syncing.current
      .then(() => configureNotifications())
      .then(() => syncReminders(expoScheduler, classes, { enabled }))
      .catch((error) => console.warn('[aggie-fit] syncing class reminders failed', error));
  }, [classes, prefs, permission]);

  const shouldOffer = useCallback(
    () => remindersSupported && prefs !== null && permission !== null && shouldOfferReminders(permission, prefs.asked),
    [prefs, permission],
  );

  const decline = useCallback(() => {
    setPrefs((p) => (p ? { ...p, asked: true } : p));
    void saveRemindersAsked();
  }, []);

  const saveEnabled = useCallback(async (enabled: boolean) => {
    setPrefs((p) => (p ? { ...p, enabled } : p));
    await saveRemindersEnabled(enabled);
  }, []);

  const accept = useCallback(async () => {
    decline(); // the explanation has been shown either way
    await saveEnabled(true);
    try {
      setPermission(await requestReminderPermission());
    } catch (error) {
      console.warn('[aggie-fit] notification permission request failed', error);
    }
  }, [decline, saveEnabled]);

  const setOn = useCallback(
    async (on: boolean) => {
      if (!on) return saveEnabled(false);
      // iOS and Android only let the student re-enable a denied app from Settings.
      if (permission === 'denied') return Linking.openSettings();
      if (permission === 'granted') return saveEnabled(true);
      return accept();
    },
    [permission, saveEnabled, accept],
  );

  return {
    supported: remindersSupported,
    permission,
    on: !!prefs?.enabled && permission === 'granted',
    shouldOffer,
    accept,
    decline,
    setOn,
  };
}
