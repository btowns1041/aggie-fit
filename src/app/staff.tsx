import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { BarList, ViewToggle } from '@/components/staff/bar-list';
import { DailyCheckInsChart } from '@/components/staff/daily-check-ins-chart';
import { formatCount, formatPercent, formatShortDate, plural } from '@/components/staff/format';
import { MemberLookup } from '@/components/staff/member-lookup';
import { ThemedText } from '@/components/themed-text';
import { Button, IconTile, ListRow, Screen, Section, SectionBody } from '@/components/ui';
import { Brand, Radius, Spacing } from '@/constants/theme';
import { useSession } from '@/data/repo-context';
import { friendlyError } from '@/data/supabase-repo';
import { useTheme } from '@/hooks/use-theme';
import { longHour } from '@/lib/busy-times';
import type { StaffOverview } from '@/lib/staff-stats';

/**
 * Campus Rec staff dashboard. The route is guarded by role in _layout.tsx
 * (staff and admin only); in Supabase mode the SQL functions behind it check
 * the role again.
 */
export default function StaffScreen() {
  const { member, signOut } = useSession();
  const { overview, error, reload } = useStaffOverview();

  if (!member) return null;

  const leave = () => {
    void signOut();
    router.replace('/');
  };

  return (
    <Screen title="Campus Rec" overline={`Staff · ${member.firstName} ${member.lastName}`}>
      {error ? (
        <Section>
          <SectionBody>
            <ThemedText type="subheadline" accessibilityRole="alert">
              {error}
            </ThemedText>
            <View style={{ alignItems: 'flex-start' }}>
              <Button label="Try again" variant="tinted" size="small" onPress={reload} />
            </View>
          </SectionBody>
        </Section>
      ) : !overview ? (
        <View style={styles.loading}>
          <ActivityIndicator accessibilityLabel="Loading dashboard" />
        </View>
      ) : (
        <>
          <Tiles overview={overview} />
          <DailyCheckInsChart daily={overview.daily} today={overview.today} dailyAverage={overview.dailyAverage} />
          <ClassesCard overview={overview} />
          <DenialsCard overview={overview} />
        </>
      )}

      <MemberLookup />

      <Section header="Front desk">
        <ListRow
          title="Open Kiosk Scanner"
          onPress={() => router.push('/kiosk')}
          chevron
          leading={
            <IconTile name={{ ios: 'qrcode.viewfinder', android: 'qr_code_scanner', web: 'qr_code_scanner' }} background={Brand.blue} />
          }
        />
        <ListRow
          title="Sign Out"
          onPress={leave}
          leading={
            <IconTile
              name={{ ios: 'rectangle.portrait.and.arrow.right', android: 'logout', web: 'logout' }}
              background="#8E8E93"
            />
          }
        />
      </Section>
    </Screen>
  );
}

/** Loads on mount, whenever check-ins or scans change, and every minute. */
function useStaffOverview() {
  const { repo } = useSession();
  const [overview, setOverview] = useState<StaffOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const refresh = () => {
      repo
        .getStaffOverview()
        .then((o) => {
          if (cancelled) return;
          setOverview(o);
          setError(null);
        })
        .catch((e) => !cancelled && setError(friendlyError(e)));
    };
    refresh();
    const unsubscribe = repo.subscribe(refresh);
    const timer = setInterval(refresh, 60_000);
    return () => {
      cancelled = true;
      unsubscribe();
      clearInterval(timer);
    };
  }, [repo, attempt]);

  return { overview, error, reload: () => setAttempt((n) => n + 1) };
}

// ── Headline numbers ──────────────────────────────────────────────────────

function Tiles({ overview: o }: { overview: StaffOverview }) {
  const t = o.classTotals;
  return (
    <View style={styles.tiles}>
      <Tile
        label="Check-ins today"
        value={formatCount(o.todayCheckIns)}
        note={o.peak ? `Peak ${longHour(o.peak.hour)} · ${formatCount(o.peak.checkIns)}` : 'No check-ins yet'}
      />
      <Tile
        label="Students this week"
        value={formatCount(o.uniqueThisWeek)}
        note={`Unique, since Mon ${formatShortDate(o.weekStart)}`}
      />
      <Tile
        label="Class fill rate"
        value={formatPercent(t.fillRate)}
        note={`${formatCount(t.booked)} of ${formatCount(t.capacity)} spots, 4 wks`}
      />
      <Tile
        label="Class no-shows"
        value={formatCount(t.noShows)}
        note={t.noShowRate === null ? 'No bookings yet' : `${formatPercent(t.noShowRate)} of booked spots`}
      />
    </View>
  );
}

function Tile({ label, value, note }: { label: string; value: string; note: string }) {
  const theme = useTheme();
  return (
    <View
      style={[styles.tile, { backgroundColor: theme.backgroundElement }]}
      accessible
      accessibilityLabel={`${label}: ${value}. ${note}`}>
      <ThemedText type="footnote" themeColor="textSecondary">
        {label}
      </ThemedText>
      <ThemedText type="title1" style={styles.tabular}>
        {value}
      </ThemedText>
      <ThemedText type="caption" themeColor="textSecondary">
        {note}
      </ThemedText>
    </View>
  );
}

// ── Classes ───────────────────────────────────────────────────────────────

function ClassesCard({ overview: o }: { overview: StaffOverview }) {
  const [asTable, setAsTable] = useState(false);
  const rows = o.classRows;
  return (
    <Section
      header="Class fill rate"
      footer="Booked spots out of capacity for classes that ran in the last 4 weeks. A no-show is a booked student who didn’t check in by the end of class.">
      <SectionBody>
        {rows.length === 0 ? (
          <ThemedText type="subheadline" themeColor="textSecondary">
            No classes ran in the last 4 weeks.
          </ThemedText>
        ) : (
          <>
            <BarList
              accessibilityLabel="Class fill rate by class, fullest first"
              max={1}
              asTable={asTable}
              rows={rows.map((c) => ({
                key: c.name,
                label: c.name,
                value: c.fillRate ?? 0,
                valueLabel: formatPercent(c.fillRate),
                detail: `${plural(c.sessions, 'session')} · ${plural(c.noShows, 'no-show')} (${formatPercent(c.noShowRate)})`,
              }))}
              table={{
                columns: ['Class', 'Sessions', 'Fill', 'No-shows'],
                rows: [...rows, o.classTotals].map((c) => ({
                  key: c.name,
                  cells: [c.name, formatCount(c.sessions), formatPercent(c.fillRate), `${formatCount(c.noShows)} (${formatPercent(c.noShowRate)})`],
                })),
              }}
            />
            {!asTable && <AxisNote left="0%" right="100% full" />}
            <ViewToggle asTable={asTable} onToggle={() => setAsTable((v) => !v)} />
          </>
        )}
      </SectionBody>
    </Section>
  );
}

// ── Denied scans ──────────────────────────────────────────────────────────

function DenialsCard({ overview: o }: { overview: StaffOverview }) {
  const [asTable, setAsTable] = useState(false);
  const max = Math.max(1, ...o.denialGroups.map((g) => g.count));
  return (
    <Section header="Denied scans" footer="Kiosk scans that didn’t let someone in, last 4 weeks, by reason.">
      <SectionBody>
        <View style={{ gap: 2 }}>
          <ThemedText type="title2" style={styles.tabular}>
            {plural(o.deniedTotal, 'denied scan')}
          </ThemedText>
        </View>
        <BarList
          accessibilityLabel="Denied scans by reason"
          max={max}
          asTable={asTable}
          rows={o.denialGroups.map((g) => ({ key: g.group, label: g.label, value: g.count, valueLabel: formatCount(g.count) }))}
          table={{
            columns: ['Reason', 'Scans', 'Share'],
            rows: o.denialGroups.map((g) => ({
              key: g.group,
              cells: [g.label, formatCount(g.count), formatPercent(o.deniedTotal ? g.count / o.deniedTotal : null)],
            })),
          }}
        />
        {!asTable && <AxisNote left="0" right={`${formatCount(max)} scans`} />}
        <ViewToggle asTable={asTable} onToggle={() => setAsTable((v) => !v)} />
      </SectionBody>
    </Section>
  );
}

/** The shared axis's ends, under a bar list. */
function AxisNote({ left, right }: { left: string; right: string }) {
  return (
    <View style={styles.axisNote} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <ThemedText type="caption" themeColor="textTertiary">
        {left}
      </ThemedText>
      <ThemedText type="caption" themeColor="textTertiary">
        {right}
      </ThemedText>
    </View>
  );
}

const styles = StyleSheet.create({
  loading: { paddingVertical: Spacing.six, alignItems: 'center' },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two + 4 },
  tile: {
    flexGrow: 1,
    flexBasis: '45%',
    minWidth: 140,
    borderRadius: Radius.row,
    borderCurve: 'continuous',
    padding: Spacing.three,
    gap: 2,
  },
  axisNote: { flexDirection: 'row', justifyContent: 'space-between', marginTop: -8 },
  tabular: { fontVariant: ['tabular-nums'] },
});
