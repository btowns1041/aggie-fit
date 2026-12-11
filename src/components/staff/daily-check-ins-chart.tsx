/**
 * Check-ins per day, the last 4 weeks: one series of columns on one axis.
 * The day being read is in the emphasis color, the rest recessive gray, with
 * a readout above (no legend: one series). Tap, hover or focus a column to
 * read it; "Show as table" lists every day.
 */
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Section, SectionBody } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { weekdayOf } from '@/lib/hours';
import type { DailyCount } from '@/lib/staff-stats';

import { ViewToggle } from './bar-list';
import { formatCount, formatDayDate, formatLongDay, formatShortDate, niceMax, plural } from './format';

const PLOT_HEIGHT = 140;
const TICK_GUTTER = 32;

type Props = { daily: DailyCount[]; today: string; dailyAverage: number };

export function DailyCheckInsChart({ daily, today, dailyAverage }: Props) {
  const theme = useTheme();
  const [selected, setSelected] = useState<string | null>(null);
  const [asTable, setAsTable] = useState(false);
  const max = niceMax(Math.max(0, ...daily.map((d) => d.checkIns)));
  const active = daily.find((d) => d.date === selected) ?? daily.find((d) => d.date === today) ?? daily.at(-1);

  return (
    <Section
      header="Check-ins per day"
      footer={`Last 4 weeks, today so far included. Average ${formatCount(Math.round(dailyAverage))} a day before today.`}>
      <SectionBody>
        <View style={styles.readout} accessibilityLiveRegion="polite">
          <ThemedText type="title2" style={styles.tabular}>
            {active ? plural(active.checkIns, 'check-in') : '—'}
          </ThemedText>
          <ThemedText type="footnote" themeColor="textSecondary">
            {active ? (active.date === today ? `Today so far, ${formatLongDay(active.date)}` : formatLongDay(active.date)) : ''}
          </ThemedText>
        </View>

        {asTable ? (
          <View accessibilityLabel="Check-ins per day, newest first">
            <View style={[styles.tableRow, styles.tableHead, { borderBottomColor: theme.border }]}>
              <ThemedText type="footnote" themeColor="textSecondary">
                Day
              </ThemedText>
              <ThemedText type="footnote" themeColor="textSecondary">
                Check-ins
              </ThemedText>
            </View>
            {[...daily].reverse().map((d, i) => (
              <View
                key={d.date}
                style={[styles.tableRow, i > 0 && { borderTopColor: theme.border, borderTopWidth: StyleSheet.hairlineWidth }]}>
                <ThemedText type="subheadline">{d.date === today ? `${formatDayDate(d.date)} (today)` : formatDayDate(d.date)}</ThemedText>
                <ThemedText type="subheadline" themeColor="textSecondary" style={styles.tabular}>
                  {formatCount(d.checkIns)}
                </ThemedText>
              </View>
            ))}
          </View>
        ) : (
          <View>
            <View style={{ height: PLOT_HEIGHT }}>
              {/* One axis: a recessive hairline grid at 0, half and the top, labeled on the right. */}
              {[max, max / 2, 0].map((tick) => (
                <View
                  key={tick}
                  pointerEvents="none"
                  style={[styles.gridLine, { top: PLOT_HEIGHT - (tick / max) * PLOT_HEIGHT, backgroundColor: theme.border }]}>
                  {tick > 0 && (
                    <ThemedText type="caption" themeColor="textTertiary" style={[styles.tick, styles.tabular]}>
                      {formatCount(tick)}
                    </ThemedText>
                  )}
                </View>
              ))}
              <View style={styles.columns}>
                {daily.map((d) => {
                  const emphasized = d.date === active?.date;
                  const select = () => setSelected(d.date);
                  return (
                    <Pressable
                      key={d.date}
                      style={styles.column}
                      onPressIn={select}
                      onHoverIn={select}
                      onFocus={select}
                      accessibilityRole="button"
                      accessibilityLabel={`${formatLongDay(d.date)}: ${plural(d.checkIns, 'check-in')}`}
                      accessibilityState={{ selected: emphasized }}>
                      <View
                        style={[
                          styles.bar,
                          {
                            height: d.checkIns > 0 ? Math.max(2, (d.checkIns / max) * PLOT_HEIGHT) : 0,
                            backgroundColor: emphasized ? theme.chartEmphasis : theme.chartMuted,
                          },
                        ]}
                      />
                    </Pressable>
                  );
                })}
              </View>
            </View>
            {/* Mondays are labeled, so each label starts a week. */}
            <View style={styles.axis}>
              {daily.map((d) => (
                <View key={d.date} style={styles.axisSlot}>
                  {weekdayOf(d.date) === 1 && (
                    <ThemedText type="caption" themeColor="textTertiary" style={styles.axisLabel}>
                      {formatShortDate(d.date)}
                    </ThemedText>
                  )}
                </View>
              ))}
            </View>
          </View>
        )}

        <ViewToggle asTable={asTable} onToggle={() => setAsTable((v) => !v)} />
      </SectionBody>
    </Section>
  );
}

const styles = StyleSheet.create({
  readout: { gap: 2 },
  gridLine: { position: 'absolute', left: 0, right: 0, height: StyleSheet.hairlineWidth },
  tick: { position: 'absolute', right: 0, bottom: 2 },
  columns: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: 'row',
    alignItems: 'flex-end',
    paddingRight: TICK_GUTTER,
  },
  // 1px padding each side → a 2px surface gap between adjacent bars.
  column: { flex: 1, height: PLOT_HEIGHT, justifyContent: 'flex-end', paddingHorizontal: 1 },
  // 4px rounded data end, square at the baseline.
  bar: { width: '100%', borderTopLeftRadius: 4, borderTopRightRadius: 4 },
  axis: { flexDirection: 'row', paddingRight: TICK_GUTTER, marginTop: 6 },
  axisSlot: { flex: 1, height: 16 },
  axisLabel: { position: 'absolute', left: 0, width: 48, fontVariant: ['tabular-nums'] },
  tableRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 9 },
  tableHead: { borderBottomWidth: StyleSheet.hairlineWidth, paddingTop: 0 },
  tabular: { fontVariant: ['tabular-nums'] },
});
