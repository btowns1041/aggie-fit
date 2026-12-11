/**
 * The native side of class reminders: expo-notifications calls, the Android
 * channel, and the two small preferences (switch on/off, explanation shown).
 * The rules live in class-reminders.ts; this file only applies them.
 *
 * Local notifications work in Expo Go and development builds on iOS and
 * Android. Web has no scheduled notifications, so everything here is a no-op
 * there and the Classes screen hides the reminder controls.
 */
import * as Notifications from 'expo-notifications';
// Named imports: eslint's import/namespace can't follow these enums through the package's `export *`.
import { AndroidImportance, IosAuthorizationStatus } from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import {
  planReminders,
  REMINDER_LEAD_MS,
  type PermissionState,
  type RemindableClass,
  type ReminderPlan,
  type ScheduledReminder,
} from './class-reminders';

export const remindersSupported = Platform.OS === 'ios' || Platform.OS === 'android';

const ANDROID_CHANNEL_ID = 'class-reminders';
const ENABLED_KEY = 'aggiefit.reminders.enabled';
const ASKED_KEY = 'aggiefit.reminders.asked';

let configured: Promise<void> | null = null;

/**
 * Foreground display rules and the Android channel. Android 13+ only shows
 * the permission prompt once a channel exists, so this runs before asking.
 * Safe to call repeatedly; requests no permission.
 */
export function configureNotifications(): Promise<void> {
  if (!remindersSupported) return Promise.resolve();
  configured ??= (async () => {
    Notifications.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowBanner: true,
        shouldShowList: true,
        shouldPlaySound: false,
        shouldSetBadge: false,
      }),
    });
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync(ANDROID_CHANNEL_ID, {
        name: 'Class reminders',
        description: 'A reminder before each class you booked.',
        importance: AndroidImportance.HIGH,
      });
    }
  })().catch((error) => {
    configured = null;
    throw error;
  });
  return configured;
}

function toState(status: Notifications.NotificationPermissionsStatus): PermissionState {
  if (Platform.OS === 'ios') {
    const ios = status.ios?.status;
    if (
      ios === IosAuthorizationStatus.AUTHORIZED ||
      ios === IosAuthorizationStatus.PROVISIONAL ||
      ios === IosAuthorizationStatus.EPHEMERAL
    )
      return 'granted';
    if (ios === IosAuthorizationStatus.NOT_DETERMINED) return 'undetermined';
    return 'denied';
  }
  if (status.granted) return 'granted';
  return status.canAskAgain ? 'undetermined' : 'denied';
}

/** Reads the current permission without prompting. */
export async function getReminderPermission(): Promise<PermissionState> {
  if (!remindersSupported) return 'unavailable';
  return toState(await Notifications.getPermissionsAsync());
}

/** Shows the OS prompt (if the OS still allows it). Call only after the in-app explanation. */
export async function requestReminderPermission(): Promise<PermissionState> {
  if (!remindersSupported) return 'unavailable';
  await configureNotifications();
  const status = await Notifications.requestPermissionsAsync({
    ios: { allowAlert: true, allowSound: true, allowBadge: false },
  });
  return toState(status);
}

// ── Scheduling ──────────────────────────────────────────────────────────

/** The few expo-notifications calls the sync needs; tests pass a fake. */
export type ReminderScheduler = {
  getScheduled(): Promise<ScheduledReminder[]>;
  cancel(identifier: string): Promise<void>;
  schedule(spec: ReminderPlan['toSchedule'][number]): Promise<void>;
};

export const expoScheduler: ReminderScheduler = {
  async getScheduled() {
    const requests = await Notifications.getAllScheduledNotificationsAsync();
    return requests.map((r) => {
      const fireAt = r.content.data?.fireAt;
      return { identifier: r.identifier, fireAt: typeof fireAt === 'number' ? fireAt : null };
    });
  },
  cancel: (identifier) => Notifications.cancelScheduledNotificationAsync(identifier),
  async schedule(spec) {
    await Notifications.scheduleNotificationAsync({
      identifier: spec.identifier,
      content: { title: spec.content.title, body: spec.content.body, data: spec.content.data },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DATE,
        date: spec.fireAt,
        ...(Platform.OS === 'android' ? { channelId: ANDROID_CHANNEL_ID } : {}),
      },
    });
  },
};

/**
 * Brings the OS's scheduled reminders in line with the member's classes.
 * Cancels before scheduling so a replaced reminder keeps its identifier.
 */
export async function syncReminders(
  scheduler: ReminderScheduler,
  classes: RemindableClass[],
  { enabled, now = Date.now(), leadMs = REMINDER_LEAD_MS }: { enabled: boolean; now?: number; leadMs?: number },
): Promise<ReminderPlan> {
  const plan = planReminders({ classes, scheduled: await scheduler.getScheduled(), enabled, now, leadMs });
  for (const id of plan.toCancel) await scheduler.cancel(id);
  for (const spec of plan.toSchedule) await scheduler.schedule(spec);
  return plan;
}

// ── Preferences ─────────────────────────────────────────────────────────

async function readFlag(key: string): Promise<string | null> {
  if (!remindersSupported) return null;
  try {
    return await SecureStore.getItemAsync(key);
  } catch {
    return null;
  }
}

async function writeFlag(key: string, value: string) {
  if (!remindersSupported) return;
  await SecureStore.setItemAsync(key, value).catch((error) => console.warn('[aggie-fit] saving preference failed', error));
}

export type ReminderPrefs = { enabled: boolean; asked: boolean };

/** Reminders default to on; they only fire once the OS permission is granted. */
export async function loadReminderPrefs(): Promise<ReminderPrefs> {
  const [enabled, asked] = await Promise.all([readFlag(ENABLED_KEY), readFlag(ASKED_KEY)]);
  return { enabled: enabled !== 'false', asked: asked === 'true' };
}

export const saveRemindersEnabled = (enabled: boolean) => writeFlag(ENABLED_KEY, String(enabled));
export const saveRemindersAsked = () => writeFlag(ASKED_KEY, 'true');
