import { Redirect, router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Icon, IconTile, ListRow, Screen, Section, SectionBody } from '@/components/ui';
import { Brand, Radius, Spacing } from '@/constants/theme';
import { homeFor, useSession } from '@/data/repo-context';
import type { Member } from '@/data/types';

/**
 * Entry point. Demo mode: pick a sample student. Supabase mode: send the
 * visitor to sign-in, or to their home once signed in.
 */
export default function IndexScreen() {
  const { config, auth } = useSession();
  if (config.mode === 'demo') return <DemoWelcome warning={config.warning} />;

  if (auth.status === 'signed_in') return <Redirect href={homeFor(auth.member)} />;
  if (auth.status === 'loading') {
    return (
      <View style={styles.center}>
        <ActivityIndicator accessibilityLabel="Loading" />
      </View>
    );
  }
  return <Redirect href="/sign-in" />;
}

/** Demo sign-in: sample students only. Never shown in Supabase mode. */
function DemoWelcome({ warning }: { warning: string | null }) {
  const { repo, signInDemo } = useSession();
  const [students, setStudents] = useState<Member[]>([]);
  const [staff, setStaff] = useState<Member | null>(null);

  useEffect(() => {
    repo.listDemoStudents().then(setStudents);
    repo.getDemoStaff().then(setStaff);
  }, [repo]);

  const enterAs = (member: Member) => {
    signInDemo(member);
    router.replace(homeFor(member));
  };

  return (
    <Screen title="Aggie Fit" overline="N.C. A&T Campus Recreation · Demo">
      <View style={styles.hero}>
        <Icon name={{ ios: 'person.crop.rectangle.badge.plus', android: 'badge', web: 'badge' }} size={34} color={Brand.gold} />
        <ThemedText type="title2" style={{ color: Brand.white }}>
          Your Aggie OneCard is your gym pass.
        </ThemedText>
        <ThemedText type="subheadline" style={{ color: 'rgba(255,255,255,0.78)' }}>
          Tap your card or show your phone at the front desk. See how busy the gym is before you go.
        </ThemedText>
      </View>

      {warning ? (
        <Section>
          <SectionBody>
            <ThemedText type="footnote" themeColor="textSecondary" accessibilityRole="alert">
              {warning}
            </ThemedText>
          </SectionBody>
        </Section>
      ) : null}

      <Section
        header="Demo students"
        footer="Sample data only. No real student information is used."
        separatorInset={68 /* row padding 16 + avatar 36 + gap 16 */}>
        {students.map((s) => (
          <ListRow
            key={s.id}
            title={`${s.firstName} ${s.lastName}`}
            subtitle={s.status === 'active' ? 'Active membership' : 'Expired membership'}
            accessibilityLabel={`Continue as ${s.firstName} ${s.lastName}`}
            onPress={() => enterAs(s)}
            chevron
            leading={
              <View style={[styles.avatar, { backgroundColor: s.status === 'active' ? Brand.gold : '#8E8E93' }]}>
                <ThemedText type="subheadline" style={{ color: Brand.blueDark, fontWeight: 700 }}>
                  {s.firstName[0]}
                  {s.lastName[0]}
                </ThemedText>
              </View>
            }
          />
        ))}
      </Section>

      {staff ? (
        <Section header="Campus Rec staff" footer="Usage numbers, class fill rates, denied scans and member lookup. Staff and admins only.">
          <ListRow
            title="Staff Dashboard"
            subtitle={`Continue as ${staff.firstName} ${staff.lastName}, staff`}
            accessibilityLabel={`Open the staff dashboard as ${staff.firstName} ${staff.lastName}`}
            onPress={() => enterAs(staff)}
            chevron
            leading={
              <IconTile
                name={{ ios: 'chart.bar.xaxis', android: 'bar_chart', web: 'bar_chart' }}
                background={Brand.blueDark}
              />
            }
          />
        </Section>
      ) : null}

      <Section header="Front desk" footer="Turns this device into the check-in station. Best on an iPad.">
        <ListRow
          title="Open Kiosk Scanner"
          onPress={() => router.push('/kiosk')}
          chevron
          leading={
            <IconTile
              name={{ ios: 'qrcode.viewfinder', android: 'qr_code_scanner', web: 'qr_code_scanner' }}
              background={Brand.blue}
            />
          }
        />
      </Section>
    </Screen>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  hero: {
    backgroundColor: Brand.blue,
    borderRadius: Radius.card,
    padding: Spacing.four,
    gap: Spacing.two,
    borderBottomWidth: 5,
    borderBottomColor: Brand.gold,
    borderCurve: 'continuous',
  },
  avatar: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
});
