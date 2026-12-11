import { StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Icon, Screen, Section, SectionBody } from '@/components/ui';
import { Brand, Spacing } from '@/constants/theme';

/**
 * Shown instead of the app when the build's data mode is missing or wrong.
 * Students never see demo data by accident; staff see what to fix.
 */
export function ConfigErrorScreen({ problem, fix }: { problem: string; fix: string }) {
  return (
    <Screen title="Aggie Fit" overline="Setup needed">
      <Section footer="This message is for whoever built the app. No student data was loaded.">
        <SectionBody style={{ gap: Spacing.three }}>
          <View style={styles.row} accessibilityRole="alert">
            <Icon name={{ ios: 'exclamationmark.triangle.fill', android: 'warning', web: 'warning' }} size={28} color={Brand.warning} />
            <ThemedText type="headline" style={{ flex: 1 }}>
              {problem}
            </ThemedText>
          </View>
          <ThemedText type="subheadline" themeColor="textSecondary">
            {fix}
          </ThemedText>
        </SectionBody>
      </Section>
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three },
});
