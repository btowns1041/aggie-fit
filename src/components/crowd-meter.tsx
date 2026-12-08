import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';

import { Springs } from '@/components/motion';
import { ThemedText } from '@/components/themed-text';
import { Section, SectionBody } from '@/components/ui';
import { Brand, Radius, Spacing } from '@/constants/theme';
import type { Occupancy } from '@/data/types';
import { useTheme } from '@/hooks/use-theme';
import { crowdLevel, type CrowdLevel } from '@/lib/occupancy';

const LEVEL_COLORS: Record<CrowdLevel, string> = {
  'Not busy': '#34C759',
  Moderate: Brand.gold,
  Busy: '#FF9500',
  Packed: '#FF3B30',
};

export function CrowdMeter({ occupancy }: { occupancy: Occupancy | null }) {
  const theme = useTheme();
  const crowd = occupancy ? crowdLevel(occupancy.count, occupancy.capacity) : null;
  const fill = useSharedValue(0);

  // Springs from wherever the bar is now, so live updates glide instead of jump.
  useEffect(() => {
    if (crowd) fill.value = withSpring(Math.max(crowd.percent, 2), Springs.standard);
  }, [crowd, fill]);

  const fillStyle = useAnimatedStyle(() => ({ width: `${fill.value}%` }));

  return (
    <Section header="How busy is it" footer={occupancy ? `${occupancy.count} people inside · updates live` : undefined}>
      <SectionBody style={{ gap: Spacing.three }}>
        <View style={styles.row}>
          <ThemedText type="title1" style={{ color: crowd ? LEVEL_COLORS[crowd.level] : theme.textTertiary }}>
            {crowd?.level ?? '—'}
          </ThemedText>
          {crowd && (
            <ThemedText type="subheadline" themeColor="textSecondary" style={{ fontVariant: ['tabular-nums'] }}>
              {crowd.percent}% full
            </ThemedText>
          )}
        </View>
        <View
          accessibilityRole="progressbar"
          accessibilityLabel={crowd ? `Gym is ${crowd.percent} percent full, ${crowd.level}` : 'Loading'}
          accessibilityValue={{ min: 0, max: 100, now: crowd?.percent ?? 0 }}
          style={[styles.track, { backgroundColor: theme.fill }]}>
          <Animated.View
            style={[styles.fill, { backgroundColor: crowd ? LEVEL_COLORS[crowd.level] : 'transparent' }, fillStyle]}
          />
        </View>
      </SectionBody>
    </Section>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: Spacing.two },
  track: { height: 8, borderRadius: Radius.pill, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: Radius.pill },
});
