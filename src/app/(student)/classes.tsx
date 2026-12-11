import * as Haptics from 'expo-haptics';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Platform, Pressable, StyleSheet, Switch, View } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';

import { ThemedText } from '@/components/themed-text';
import { Button, Icon, ListRow, Screen, Section } from '@/components/ui';
import { Brand, Radius, Spacing } from '@/constants/theme';
import { useMyClasses, useSchedule, useSession } from '@/data/repo-context';
import type { ClassPromotion, ScheduledClass } from '@/data/types';
import { useClassReminders, type ClassReminders } from '@/hooks/use-class-reminders';
import { useTheme } from '@/hooks/use-theme';
import { MAX_WAITLIST, spotsLabel } from '@/lib/booking';
import { leadLabel, REMINDER_LEAD_MS } from '@/lib/class-reminders';
import { addDays, toCampusTime, weekdayOf } from '@/lib/hours';

const DAYS_SHOWN = 7;
const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const timeFormat = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' });
const dayTimeFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  weekday: 'short',
  hour: 'numeric',
  minute: '2-digit',
});
/** Campus dates are calendar dates, so format them at UTC noon to avoid shifting a day. */
const longDateFormat = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric' });
const longDate = (date: string) => longDateFormat.format(new Date(`${date}T12:00:00Z`));

function useNow(intervalMs = 30_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}

const haptic = (type: Haptics.NotificationFeedbackType) => {
  if (Platform.OS !== 'web') Haptics.notificationAsync(type).catch(() => {});
};

type Notice = { tone: 'success' | 'info' | 'error'; message: string };

const LEAD = leadLabel(REMINDER_LEAD_MS);

function promotionMessage(promotions: ClassPromotion[]): string {
  const [first, ...rest] = promotions;
  const more = rest.length === 0 ? '' : ` and ${rest.length} more ${rest.length === 1 ? 'class' : 'classes'}`;
  return `A spot opened up. You’re off the waitlist: ${first.name}, ${dayTimeFormat.format(first.startsAt)}${more}.`;
}

export default function ClassesScreen() {
  const { repo, member } = useSession();
  const theme = useTheme();
  const now = useNow();
  const [today] = useState(() => toCampusTime(Date.now()).date);
  const [date, setDate] = useState(today);
  const schedule = useSchedule(date, member?.id ?? null);
  const mine = useMyClasses(member?.id);
  const [pending, setPending] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reminders = useClassReminders(mine);
  /** The one-time "remind me before class?" card, shown after a booking. */
  const [offerReminders, setOfferReminders] = useState(false);
  const memberId = member?.id;

  useEffect(
    () => () => {
      if (noticeTimer.current) clearTimeout(noticeTimer.current);
    },
    [],
  );

  const showNotice = (next: Notice, durationMs = 4000) => {
    setNotice(next);
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(null), durationMs);
  };

  // Waitlist promotions (demo mode): shown while this screen is in front.
  // Promotions that happen elsewhere wait in the repo until the student comes back.
  useFocusEffect(
    useCallback(() => {
      if (!memberId) return;
      let active = true;
      const check = () => {
        repo
          .takePromotions(memberId)
          .then((promotions) => {
            if (!active || promotions.length === 0) return;
            showNotice({ tone: 'success', message: promotionMessage(promotions) }, 7000);
            haptic(Haptics.NotificationFeedbackType.Success);
          })
          .catch((error) => console.warn('[aggie-fit] reading promotions failed', error));
      };
      check();
      const unsubscribe = repo.subscribe(check);
      return () => {
        active = false;
        unsubscribe();
      };
    }, [repo, memberId]),
  );

  if (!member) return null;

  const act = async (session: ScheduledClass, action: 'book' | 'cancel') => {
    setPending(session.id);
    try {
      const result =
        action === 'book' ? await repo.bookClass(member.id, session.id) : await repo.cancelBooking(member.id, session.id);
      showNotice({
        tone: !result.ok ? 'error' : result.status === 'waitlisted' ? 'info' : 'success',
        message: result.message,
      });
      // The permission explanation comes after the first booking, never at launch.
      if (result.ok && action === 'book' && reminders.shouldOffer()) setOfferReminders(true);
      haptic(
        !result.ok
          ? Haptics.NotificationFeedbackType.Error
          : result.status === 'waitlisted'
            ? Haptics.NotificationFeedbackType.Warning
            : Haptics.NotificationFeedbackType.Success,
      );
    } catch (error) {
      console.warn('[aggie-fit] booking failed', error);
      showNotice({ tone: 'error', message: 'Something went wrong. Try again.' });
    } finally {
      setPending(null);
    }
  };

  const noticeColors =
    notice?.tone === 'success'
      ? { fill: theme.successFill, icon: theme.success }
      : notice?.tone === 'info'
        ? { fill: theme.tintFill, icon: theme.tint }
        : { fill: 'rgba(215,0,21,0.10)', icon: Brand.danger };

  const days = Array.from({ length: DAYS_SHOWN }, (_, i) => addDays(today, i));

  return (
    <Screen title="Classes" overline="Free for students" underTabBar>
      {/* Day picker: the filter sits above what it scopes. */}
      <View style={[styles.days, { backgroundColor: theme.fill }]} accessibilityRole="tablist">
        {days.map((d) => {
          const selected = d === date;
          return (
            <Pressable
              key={d}
              accessibilityRole="tab"
              accessibilityLabel={d === today ? `Today, ${longDate(d)}` : longDate(d)}
              accessibilityState={{ selected }}
              onPress={() => setDate(d)}
              style={[styles.day, selected && [styles.daySelected, { backgroundColor: theme.backgroundElement }]]}>
              <ThemedText type="caption" themeColor={selected ? 'tint' : 'textSecondary'} style={{ fontWeight: 600 }}>
                {d === today ? 'Today' : WEEKDAY_SHORT[weekdayOf(d)]}
              </ThemedText>
              <ThemedText type="headline" themeColor={selected ? 'text' : 'textSecondary'} style={styles.tabular}>
                {Number(d.slice(8))}
              </ThemedText>
            </Pressable>
          );
        })}
      </View>

      {notice && (
        <Animated.View
          entering={FadeIn.duration(180)}
          exiting={FadeOut.duration(180)}
          accessibilityLiveRegion="polite"
          style={[styles.notice, { backgroundColor: noticeColors.fill }]}>
          <Icon
            name={
              notice.tone === 'success'
                ? { ios: 'checkmark.circle.fill', android: 'check_circle', web: 'check_circle' }
                : notice.tone === 'info'
                  ? { ios: 'clock.fill', android: 'schedule', web: 'schedule' }
                  : { ios: 'exclamationmark.circle.fill', android: 'error', web: 'error' }
            }
            size={20}
            color={noticeColors.icon}
          />
          <ThemedText type="subheadline" style={{ flex: 1, fontWeight: 600 }}>
            {notice.message}
          </ThemedText>
        </Animated.View>
      )}

      {offerReminders && (
        <ReminderOffer
          onAccept={() => {
            setOfferReminders(false);
            void reminders.accept();
          }}
          onDecline={() => {
            setOfferReminders(false);
            reminders.decline();
          }}
        />
      )}

      {mine && mine.length > 0 && (
        <Section header="Your classes">
          {mine.map((c) => (
            <ListRow
              key={c.id}
              title={c.name}
              subtitle={`${dayTimeFormat.format(c.startsAt)} · ${c.room}`}
              trailing={<StatusPill session={c} />}
              onPress={() => setDate(toCampusTime(c.startsAt).date)}
              accessibilityLabel={`${c.name}, ${dayTimeFormat.format(c.startsAt)}. ${
                c.mine?.status === 'booked' ? 'Booked' : c.mine?.position ? `Waitlist number ${c.mine.position}` : 'Waitlisted'
              }. Show that day.`}
            />
          ))}
        </Section>
      )}

      <Section
        header={date === today ? `Today · ${longDate(date)}` : longDate(date)}
        footer="Book up to 7 days ahead. Cancel before class starts so someone on the waitlist gets your spot.">
        {schedule === null ? (
          <ListRow title="Loading…" />
        ) : schedule.length === 0 ? (
          <ListRow title="No classes this day" subtitle="Open gym and courts are available during open hours." />
        ) : (
          // Rows get primitives and one shared callback, so the 30-second clock
          // only re-renders the rows whose started/ended state actually flips.
          schedule.map((c) => (
            <ClassRow
              key={c.id}
              session={c}
              started={c.startsAt <= now}
              ended={c.endsAt <= now}
              pending={pending === c.id}
              onAct={act}
            />
          ))
        )}
      </Section>

      {reminders.supported && <ReminderSettings reminders={reminders} />}
    </Screen>
  );
}

function ReminderOffer({ onAccept, onDecline }: { onAccept: () => void; onDecline: () => void }) {
  const theme = useTheme();
  return (
    <Animated.View
      entering={FadeIn.duration(180)}
      exiting={FadeOut.duration(180)}
      accessibilityLiveRegion="polite"
      style={[styles.offer, { backgroundColor: theme.backgroundElement }]}>
      <View style={styles.offerHeader}>
        <Icon name={{ ios: 'bell.badge.fill', android: 'notifications_active', web: 'notifications_active' }} size={22} color={theme.tint} />
        <ThemedText type="headline" style={{ flex: 1 }}>
          Get a reminder before class?
        </ThemedText>
      </View>
      <ThemedText type="subheadline" themeColor="textSecondary">
        Aggie Fit can notify you {LEAD} before each class you book, so you get there on time or can cancel early
        enough for someone on the waitlist to take your spot. Nothing else. You can turn reminders off below at
        any time.
      </ThemedText>
      <View style={styles.offerActions}>
        <Button label="Not now" variant="plain" size="small" onPress={onDecline} />
        <Button
          label="Turn on reminders"
          size="small"
          onPress={onAccept}
          accessibilityHint="Asks your phone for permission to show class reminders"
        />
      </View>
    </Animated.View>
  );
}

function ReminderSettings({ reminders }: { reminders: ClassReminders }) {
  const denied = reminders.permission === 'denied';
  const footer = denied
    ? 'Notifications are turned off for Aggie Fit. Tap the switch to open Settings and allow them.'
    : `A notification ${LEAD} before each class you’re booked for. Cancelling a booking removes its reminder.`;
  return (
    <Section header="Reminders" footer={footer}>
      <ListRow
        title="Class reminders"
        subtitle={`${LEAD[0].toUpperCase()}${LEAD.slice(1)} before class`}
        trailing={
          <Switch
            value={reminders.on}
            onValueChange={(on) => void reminders.setOn(on)}
            disabled={reminders.permission === null}
            accessibilityLabel="Class reminders"
            accessibilityHint={denied ? 'Opens Settings to allow notifications' : undefined}
          />
        }
      />
    </Section>
  );
}

function StatusPill({ session }: { session: ScheduledClass }) {
  const theme = useTheme();
  const booked = session.mine?.status === 'booked';
  return (
    <View style={[styles.pill, { backgroundColor: booked ? theme.successFill : theme.tintFill }]}>
      <ThemedText type="footnote" style={{ color: booked ? theme.success : theme.tint, fontWeight: 600 }}>
        {booked ? 'Booked' : session.mine?.position ? `Waitlist #${session.mine.position}` : 'Waitlisted'}
      </ThemedText>
    </View>
  );
}

type ClassRowProps = {
  session: ScheduledClass;
  started: boolean;
  ended: boolean;
  pending: boolean;
  onAct: (session: ScheduledClass, action: 'book' | 'cancel') => void;
};

function ClassRow({ session: c, started, ended, pending, onAct }: ClassRowProps) {
  const theme = useTheme();
  const onBook = () => onAct(c, 'book');
  const onCancel = () => onAct(c, 'cancel');
  const minutes = Math.round((c.endsAt - c.startsAt) / 60_000);
  const left = c.capacity - c.booked;
  const full = left <= 0;
  const scarce = full || left <= 3;

  let status: { text: string; color: string; bold: boolean };
  if (c.cancelled) status = { text: 'Cancelled', color: theme.textTertiary, bold: false };
  else if (c.mine?.status === 'booked') status = { text: '✓ You’re booked', color: theme.success, bold: true };
  else if (c.mine?.status === 'waitlisted')
    status = {
      text: c.mine.position ? `You’re #${c.mine.position} on the waitlist` : 'You’re on the waitlist',
      color: theme.tint,
      bold: true,
    };
  else
    status = {
      text: spotsLabel(c.capacity, c.booked, c.waiting),
      color: scarce ? Brand.warning : theme.textSecondary,
      bold: scarce,
    };

  let action: ReactNode = null;
  if (c.cancelled) action = null;
  else if (started)
    action = (
      <ThemedText type="footnote" themeColor="textTertiary">
        {ended ? 'Ended' : 'Started'}
      </ThemedText>
    );
  else if (c.mine)
    action = (
      <Button
        label={c.mine.status === 'booked' ? 'Cancel' : 'Leave'}
        variant="plain"
        size="small"
        loading={pending}
        onPress={onCancel}
        accessibilityHint={c.mine.status === 'booked' ? `Cancels your spot in ${c.name}` : `Leaves the ${c.name} waitlist`}
      />
    );
  else if (full)
    action = (
      <Button
        label={c.waiting >= MAX_WAITLIST ? 'Full' : 'Waitlist'}
        variant="tinted"
        size="small"
        loading={pending}
        disabled={c.waiting >= MAX_WAITLIST}
        onPress={onBook}
        accessibilityHint={`Joins the waitlist for ${c.name}`}
      />
    );
  else
    action = (
      <Button label="Book" size="small" loading={pending} onPress={onBook} accessibilityHint={`Books a spot in ${c.name}`} />
    );

  return (
    <View style={[styles.classRow, (started || c.cancelled) && { opacity: 0.55 }]}>
      <View style={styles.timeCol}>
        <ThemedText type="subheadline" style={[styles.tabular, { fontWeight: 600 }]}>
          {timeFormat.format(c.startsAt)}
        </ThemedText>
        <ThemedText type="caption" themeColor="textTertiary">
          {minutes} min
        </ThemedText>
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <ThemedText type="headline">{c.name}</ThemedText>
        <ThemedText type="footnote" themeColor="textSecondary">
          {c.instructor} · {c.room}
        </ThemedText>
        <ThemedText type="footnote" style={{ color: status.color, fontWeight: status.bold ? 600 : 400 }}>
          {status.text}
        </ThemedText>
      </View>
      <View style={styles.actionCol}>{action}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  days: { flexDirection: 'row', borderRadius: Radius.row, borderCurve: 'continuous', padding: 3 },
  day: { flex: 1, alignItems: 'center', paddingVertical: 6, borderRadius: Radius.row - 3, borderCurve: 'continuous', gap: 1 },
  daySelected: { boxShadow: '0 1px 4px rgba(0, 0, 0, 0.12)' },
  notice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    padding: Spacing.three,
    borderRadius: Radius.row,
    borderCurve: 'continuous',
  },
  offer: { gap: Spacing.two, padding: Spacing.three, borderRadius: Radius.row, borderCurve: 'continuous' },
  offerHeader: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  offerActions: { flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', gap: Spacing.two },
  pill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: Radius.pill },
  classRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    paddingHorizontal: Spacing.three,
    paddingVertical: 12,
  },
  timeCol: { width: 78 },
  actionCol: { minWidth: 76, alignItems: 'flex-end' },
  tabular: { fontVariant: ['tabular-nums'] },
});
