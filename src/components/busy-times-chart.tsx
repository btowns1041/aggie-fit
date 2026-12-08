/**
 * "Usual busy times": a single-series column chart in the emphasis style.
 * The hour being read is in the accent color; the rest are a recessive gray.
 * Tap, hover or focus a column to read it; the same numbers are available as
 * a list (the chart's table view) for anyone who can't use the bars.
 */
import { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withSpring } from 'react-native-reanimated';

import { Springs } from '@/components/motion';
import { ThemedText } from '@/components/themed-text';
import { Button, Section, SectionBody } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useSession } from '@/data/repo-context';
import { useTheme } from '@/hooks/use-theme';
import { compareToUsual, longHour, shortHour, type BusyHour } from '@/lib/busy-times';
import { toCampusTime } from '@/lib/hours';

const PLOT_HEIGHT = 128;
const MAX_BAR_WIDTH = 24;
const DAYS = [
  { short: 'S', long: 'Sunday' },
  { short: 'M', long: 'Monday' },
  { short: 'T', long: 'Tuesday' },
  { short: 'W', long: 'Wednesday' },
  { short: 'T', long: 'Thursday' },
  { short: 'F', long: 'Friday' },
  { short: 'S', long: 'Saturday' },
];

/** Rounds the axis top up to a clean step (10, 20, 50…). */
function niceMax(value: number): number {
  if (value <= 10) return 10;
  const step = value <= 50 ? 10 : value <= 100 ? 20 : 50;
  return Math.ceil(value / step) * step;
}

const people = (n: number) => `${Math.round(n)} ${Math.round(n) === 1 ? 'person' : 'people'}`;

type Props = { liveCount: number | null };

export function BusyTimesChart({ liveCount }: Props) {
  const { repo } = useSession();
  const theme = useTheme();
  const [now] = useState(() => toCampusTime(Date.now()));
  const [weekday, setWeekday] = useState(now.weekday);
  const [data, setData] = useState<BusyHour[] | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [showList, setShowList] = useState(false);
  const isToday = weekday === now.weekday;
  const nowHour = Math.floor(now.minutes / 60);

  useEffect(() => {
    let cancelled = false;
    repo
      .getBusyTimes(weekday)
      .then((d) => {
        if (!cancelled) setData(d);
      })
      .catch((error) => console.warn('[aggie-fit] busy times failed', error));
    return () => {
      cancelled = true;
    };
  }, [repo, weekday]);

  const max = useMemo(() => niceMax(Math.max(0, ...(data ?? []).map((d) => d.average))), [data]);

  // Default reading: "now" on today, otherwise the day's peak.
  const fallbackHour = useMemo(() => {
    if (!data?.length) return null;
    if (isToday && data.some((d) => d.hour === nowHour)) return nowHour;
    return data.reduce((a, b) => (b.average > a.average ? b : a)).hour;
  }, [data, isToday, nowHour]);
  const activeHour = selected !== null && data?.some((d) => d.hour === selected) ? selected : fallbackHour;
  const active = data?.find((d) => d.hour === activeHour) ?? null;

  const comparison =
    isToday && active && active.hour === nowHour && liveCount !== null ? compareToUsual(liveCount, active.average) : null;

  return (
    <Section
      header="Usual busy times"
      footer="Average number of people inside, from the last 4 weeks of check-ins. Tap a bar to see that hour.">
      <SectionBody style={{ gap: Spacing.three }}>
        {/* Filter first, above what it scopes. */}
        <View style={[styles.segmented, { backgroundColor: theme.fill }]} accessibilityRole="tablist">
          {DAYS.map((day, i) => {
            const isSelected = i === weekday;
            return (
              <Pressable
                key={day.long}
                accessibilityRole="tab"
                accessibilityLabel={day.long}
                accessibilityState={{ selected: isSelected }}
                onPress={() => {
                  setWeekday(i);
                  setSelected(null);
                }}
                style={[styles.segment, isSelected && [styles.segmentSelected, { backgroundColor: theme.backgroundElement }]]}>
                <ThemedText
                  type="footnote"
                  style={{ fontWeight: isSelected ? 700 : 500 }}
                  themeColor={isSelected ? 'text' : 'textSecondary'}>
                  {day.short}
                </ThemedText>
              </Pressable>
            );
          })}
        </View>

        {/* Readout: the value leads, the label follows. */}
        <View style={styles.readout} accessibilityLiveRegion="polite">
          <ThemedText type="title2" style={styles.tabular}>
            {active ? people(active.average) : '—'}
          </ThemedText>
          <ThemedText type="footnote" themeColor="textSecondary">
            {active
              ? `Usually at ${longHour(active.hour)} on ${DAYS[weekday].long}s`
              : data && data.length === 0
                ? `Closed on ${DAYS[weekday].long}s`
                : 'Loading…'}
          </ThemedText>
          {comparison && (
            <View style={styles.liveRow}>
              <View style={[styles.liveDot, { backgroundColor: theme.success }]} />
              <ThemedText type="footnote" style={{ fontWeight: 600 }}>
                Live: {liveCount} now ·{' '}
                {comparison === 'busier'
                  ? 'Busier than usual'
                  : comparison === 'quieter'
                    ? 'Quieter than usual'
                    : 'About as busy as usual'}
              </ThemedText>
            </View>
          )}
        </View>

        {showList ? (
          <View accessibilityLabel={`Usual busy times on ${DAYS[weekday].long}s`}>
            {(data ?? []).map((d, i) => (
              <View
                key={d.hour}
                style={[
                  styles.listRow,
                  i > 0 && { borderTopColor: theme.border, borderTopWidth: StyleSheet.hairlineWidth },
                ]}>
                <ThemedText type="subheadline">{longHour(d.hour)}</ThemedText>
                <ThemedText type="subheadline" themeColor="textSecondary" style={styles.tabular}>
                  {people(d.average)}
                </ThemedText>
              </View>
            ))}
          </View>
        ) : (
          data &&
          data.length > 0 && (
            <View>
              <View style={{ height: PLOT_HEIGHT }}>
                {/* Recessive solid hairline grid with clean ticks. */}
                {[max, max / 2, 0].map((tick) => (
                  <View
                    key={tick}
                    pointerEvents="none"
                    style={[
                      styles.gridLine,
                      { top: PLOT_HEIGHT - (tick / max) * PLOT_HEIGHT, backgroundColor: theme.border },
                    ]}>
                    {tick > 0 && (
                      <ThemedText type="caption" themeColor="textTertiary" style={[styles.tick, styles.tabular]}>
                        {tick}
                      </ThemedText>
                    )}
                  </View>
                ))}
                <View style={styles.bars}>
                  {data.map((d) => (
                    <Column
                      key={d.hour}
                      hour={d}
                      max={max}
                      emphasized={d.hour === activeHour}
                      emphasisColor={theme.chartEmphasis}
                      mutedColor={theme.chartMuted}
                      onSelect={() => setSelected(d.hour)}
                    />
                  ))}
                </View>
              </View>
              <View style={styles.axis}>
                {data.map((d) => {
                  const isNow = isToday && d.hour === nowHour;
                  return (
                    <View key={d.hour} style={styles.axisSlot}>
                      <ThemedText
                        type="caption"
                        themeColor={isNow ? 'text' : 'textTertiary'}
                        style={[styles.axisLabel, isNow && { fontWeight: 700 }]}>
                        {isNow ? 'now' : d.hour % 3 === 0 ? shortHour(d.hour) : ''}
                      </ThemedText>
                    </View>
                  );
                })}
              </View>
            </View>
          )
        )}

        {data && data.length > 0 && (
          <View style={{ alignItems: 'flex-start' }}>
            <Button
              label={showList ? 'Show as chart' : 'Show as list'}
              variant="tinted"
              size="small"
              onPress={() => setShowList((v) => !v)}
            />
          </View>
        )}
      </SectionBody>
    </Section>
  );
}

type ColumnProps = {
  hour: BusyHour;
  max: number;
  emphasized: boolean;
  emphasisColor: string;
  mutedColor: string;
  onSelect: () => void;
};

/** One hour. The whole column slot is the hit target, not just the painted bar. */
function Column({ hour, max, emphasized, emphasisColor, mutedColor, onSelect }: ColumnProps) {
  const reduceMotion = useReducedMotion();
  const height = useSharedValue(0);
  const target = Math.max(2, (hour.average / max) * PLOT_HEIGHT);

  // Bars spring from wherever they are, so switching days mid-animation never jumps.
  useEffect(() => {
    height.value = reduceMotion ? target : withSpring(target, Springs.standard);
  }, [target, reduceMotion, height]);

  const barStyle = useAnimatedStyle(() => ({ height: height.value }));

  return (
    <Pressable
      style={styles.column}
      onPressIn={onSelect}
      onHoverIn={onSelect}
      onFocus={onSelect}
      accessibilityRole="button"
      accessibilityLabel={`${longHour(hour.hour)}, usually ${people(hour.average)}`}
      accessibilityState={{ selected: emphasized }}>
      <Animated.View style={[styles.bar, { backgroundColor: emphasized ? emphasisColor : mutedColor }, barStyle]} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  segmented: { flexDirection: 'row', borderRadius: 9, padding: 2 },
  segment: { flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 30, borderRadius: 7 },
  segmentSelected: {
    shadowColor: '#000',
    shadowOpacity: 0.12,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 1 },
    elevation: 1,
  },
  readout: { gap: 2, minHeight: 66 },
  liveRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 },
  liveDot: { width: 8, height: 8, borderRadius: 4 },
  gridLine: { position: 'absolute', left: 0, right: 0, height: StyleSheet.hairlineWidth },
  tick: { position: 'absolute', right: 0, bottom: 2 },
  bars: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, flexDirection: 'row', alignItems: 'flex-end', paddingRight: 24 },
  // 1px padding each side → 2px surface gap between adjacent bars.
  column: { flex: 1, height: PLOT_HEIGHT, justifyContent: 'flex-end', alignItems: 'center', paddingHorizontal: 1 },
  // 4px rounded data end, square at the baseline.
  bar: { width: '100%', maxWidth: MAX_BAR_WIDTH, borderTopLeftRadius: 4, borderTopRightRadius: 4 },
  axis: { flexDirection: 'row', paddingRight: 24, marginTop: 6 },
  axisSlot: { flex: 1, height: 16 },
  axisLabel: { position: 'absolute', left: '50%', width: 40, marginLeft: -20, textAlign: 'center', fontVariant: ['tabular-nums'] },
  listRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 10 },
  tabular: { fontVariant: ['tabular-nums'] },
});
