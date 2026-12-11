/**
 * Horizontal bars on one shared axis (0 → max), one series, each bar
 * direct-labeled with its value: no legend needed, and nothing is told by
 * color alone. The track behind each bar is the recessive axis reference.
 * "Show as table" swaps in the same numbers as a table.
 */
import { StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Button } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';

export function ViewToggle({ asTable, onToggle }: { asTable: boolean; onToggle: () => void }) {
  return (
    <View style={{ alignItems: 'flex-start' }}>
      <Button label={asTable ? 'Show as chart' : 'Show as table'} variant="tinted" size="small" onPress={onToggle} />
    </View>
  );
}

export type BarRow = {
  key: string;
  label: string;
  value: number;
  /** The direct label at the end of the row, e.g. "92%" or "41". */
  valueLabel: string;
  /** A second line under the bar, e.g. "38 sessions · 3 no-shows". */
  detail?: string;
};

type Props = {
  rows: BarRow[];
  /** The axis top every bar is measured against. */
  max: number;
  /** What the whole chart shows, for screen readers. */
  accessibilityLabel: string;
  asTable: boolean;
  table: { columns: string[]; rows: { key: string; cells: string[] }[] };
};

export function BarList({ rows, max, accessibilityLabel, asTable, table }: Props) {
  const theme = useTheme();

  if (asTable) {
    return (
      <View accessibilityLabel={accessibilityLabel}>
        <View style={[styles.tableRow, styles.tableHead, { borderBottomColor: theme.border }]}>
          {table.columns.map((c, i) => (
            <ThemedText key={c} type="footnote" themeColor="textSecondary" style={i === 0 ? styles.firstCell : styles.cell}>
              {c}
            </ThemedText>
          ))}
        </View>
        {table.rows.map((r, i) => (
          <View
            key={r.key}
            style={[styles.tableRow, i > 0 && { borderTopColor: theme.border, borderTopWidth: StyleSheet.hairlineWidth }]}>
            {r.cells.map((cell, j) => (
              <ThemedText
                key={j}
                type="subheadline"
                themeColor={j === 0 ? 'text' : 'textSecondary'}
                style={j === 0 ? styles.firstCell : [styles.cell, styles.tabular]}>
                {cell}
              </ThemedText>
            ))}
          </View>
        ))}
      </View>
    );
  }

  return (
    <View style={styles.list} accessibilityLabel={accessibilityLabel}>
      {rows.map((r) => (
        <View
          key={r.key}
          style={styles.row}
          accessible
          accessibilityLabel={`${r.label}: ${r.valueLabel}${r.detail ? `. ${r.detail}` : ''}`}>
          <View style={styles.labelRow}>
            <ThemedText type="subheadline" style={{ flex: 1 }} numberOfLines={1}>
              {r.label}
            </ThemedText>
            <ThemedText type="subheadline" style={[styles.tabular, { fontWeight: 600 }]}>
              {r.valueLabel}
            </ThemedText>
          </View>
          <View style={[styles.track, { backgroundColor: theme.fill }]}>
            {r.value > 0 && (
              <View
                style={[
                  styles.bar,
                  { width: `${Math.min(100, (r.value / max) * 100)}%`, backgroundColor: theme.chartEmphasis },
                ]}
              />
            )}
          </View>
          {r.detail && (
            <ThemedText type="footnote" themeColor="textSecondary">
              {r.detail}
            </ThemedText>
          )}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: 14 },
  row: { gap: 5 },
  labelRow: { flexDirection: 'row', alignItems: 'baseline', gap: 8 },
  track: { height: 10, borderRadius: 2, overflow: 'hidden' },
  // Square at the baseline (left), 4px rounded data end.
  bar: { height: '100%', minWidth: 2, borderTopRightRadius: 4, borderBottomRightRadius: 4 },
  tableRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 9 },
  tableHead: { borderBottomWidth: StyleSheet.hairlineWidth, paddingTop: 0 },
  firstCell: { flex: 2 },
  cell: { flex: 1, textAlign: 'right' },
  tabular: { fontVariant: ['tabular-nums'] },
});
