import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { BusyTimesChart } from '@/components/busy-times-chart';
import { CrowdMeter } from '@/components/crowd-meter';
import { PressableScale } from '@/components/motion';
import { ThemedText } from '@/components/themed-text';
import { Button, Icon, IconTile, ListRow, Screen, Section, SectionBody } from '@/components/ui';
import { Brand, Radius, Spacing } from '@/constants/theme';
import { useMyClasses, useOccupancy, useOpenVisit, useSession } from '@/data/repo-context';
import { useTheme } from '@/hooks/use-theme';
import { campusDateLabel, gymStatusText } from '@/lib/hours';

function useNow(intervalMs = 30_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}

const upNextFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  weekday: 'short',
  hour: 'numeric',
  minute: '2-digit',
});

function duration(ms: number) {
  const minutes = Math.max(0, Math.round(ms / 60_000));
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} hr ${minutes % 60} min`;
}

export default function TodayScreen() {
  const { member, signOut } = useSession();
  const theme = useTheme();
  const occupancy = useOccupancy();
  const visit = useOpenVisit(member?.id);
  const myClasses = useMyClasses(member?.id);
  const nextClass = myClasses?.[0];
  const now = useNow();
  const status = gymStatusText(now);

  if (!member) return null;

  const avatar = (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={`Signed in as ${member.firstName} ${member.lastName}. Sign out`}
      onPress={() => {
        signOut();
        router.replace('/');
      }}
      style={[styles.avatar, { backgroundColor: Brand.gold }]}>
      <ThemedText type="headline" style={{ color: Brand.blueDark }}>
        {member.firstName[0]}
        {member.lastName[0]}
      </ThemedText>
    </PressableScale>
  );

  return (
    <Screen title="Today" overline={campusDateLabel(now)} accessory={avatar} underTabBar>
      {/* The one thing most people open the app for comes first. */}
      {visit ? (
        <View style={[styles.checkedIn, { backgroundColor: theme.successFill }]}>
          <Icon name={{ ios: 'checkmark.circle.fill', android: 'check_circle', web: 'check_circle' }} size={30} color={theme.success} />
          <View style={{ flex: 1 }}>
            <ThemedText type="title3" style={{ color: theme.success }}>
              You’re checked in
            </ThemedText>
            <ThemedText type="subheadline" themeColor="textSecondary">
              Inside for {duration(now - visit.checkedInAt)} · scan again to check out
            </ThemedText>
          </View>
        </View>
      ) : (
        <Section>
          <SectionBody style={{ gap: Spacing.three }}>
            <View style={styles.readyRow}>
              <IconTile name={{ ios: 'qrcode', android: 'qr_code_2', web: 'qr_code_2' }} background={Brand.blue} />
              <View style={{ flex: 1 }}>
                <ThemedText type="headline">Ready to work out?</ThemedText>
                <ThemedText type="subheadline" themeColor="textSecondary">
                  Show your code at the front desk, or use your Aggie OneCard.
                </ThemedText>
              </View>
            </View>
            <Button
              label="Show Check-In Code"
              disabled={visit === undefined}
              onPress={() => router.push('/(student)/card')}
            />
          </SectionBody>
        </Section>
      )}

      <Section header="Campus Rec Center">
        <ListRow
          title={status.text}
          subtitle={status.label ? `${status.label} hours` : 'Regular hours'}
          leading={<View style={[styles.dot, { backgroundColor: status.open ? '#34C759' : '#FF3B30' }]} />}
        />
      </Section>

      {nextClass && (
        <Section header="Up next">
          <ListRow
            title={nextClass.name}
            subtitle={`${upNextFormat.format(nextClass.startsAt)} · ${nextClass.room}${
              nextClass.mine?.status === 'waitlisted'
                ? nextClass.mine.position
                  ? ` · Waitlist #${nextClass.mine.position}`
                  : ' · Waitlisted'
                : ''
            }`}
            leading={<IconTile name={{ ios: 'calendar', android: 'event', web: 'event' }} background={Brand.gold} />}
            onPress={() => router.push('/(student)/classes')}
            chevron
          />
        </Section>
      )}

      <CrowdMeter occupancy={occupancy} />

      <BusyTimesChart liveCount={occupancy?.count ?? null} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  avatar: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', marginBottom: 4 },
  checkedIn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    padding: Spacing.three,
    borderRadius: Radius.row,
  },
  readyRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three },
  dot: { width: 10, height: 10, borderRadius: Radius.pill, marginHorizontal: 10 },
});
