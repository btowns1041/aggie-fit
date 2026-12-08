import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Icon, IconTile, ListRow, Screen, Section } from '@/components/ui';
import { Brand, Radius, Spacing } from '@/constants/theme';
import { useSession } from '@/data/repo-context';
import type { Member } from '@/data/types';

/**
 * Demo sign-in. Real sign-in (NCAT email / Microsoft SSO) replaces this when
 * the Supabase backend is connected.
 */
export default function WelcomeScreen() {
  const { repo, signIn } = useSession();
  const [students, setStudents] = useState<Member[]>([]);

  useEffect(() => {
    repo.listDemoStudents().then(setStudents);
  }, [repo]);

  const enterAs = (member: Member) => {
    signIn(member);
    router.replace('/(student)');
  };

  return (
    <Screen title="Aggie Fit" overline="N.C. A&T Campus Recreation">
      <View style={styles.hero}>
        <Icon name={{ ios: 'person.crop.rectangle.badge.plus', android: 'badge', web: 'badge' }} size={34} color={Brand.gold} />
        <ThemedText type="title2" style={{ color: Brand.white }}>
          Your Aggie OneCard is your gym pass.
        </ThemedText>
        <ThemedText type="subheadline" style={{ color: 'rgba(255,255,255,0.78)' }}>
          Tap your card or show your phone at the front desk. See how busy the gym is before you go.
        </ThemedText>
      </View>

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
  hero: {
    backgroundColor: Brand.blue,
    borderRadius: Radius.card,
    padding: Spacing.four,
    gap: Spacing.two,
    borderBottomWidth: 5,
    borderBottomColor: Brand.gold,
  },
  avatar: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
});
