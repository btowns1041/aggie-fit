/**
 * Front-desk member lookup: type a name or the start of a Banner ID and see
 * each match's membership status, whether they're inside, and their last
 * visit. Status is shown with an icon and a word, never color alone.
 */
import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, TextInput, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Icon, ListRow, Section, SectionBody } from '@/components/ui';
import { Brand, Radius, Spacing } from '@/constants/theme';
import { useSession } from '@/data/repo-context';
import { friendlyError } from '@/data/supabase-repo';
import { useTheme } from '@/hooks/use-theme';
import { parseMemberQuery, type MemberSummary } from '@/lib/staff-stats';

import { formatVisit } from './format';

const SEARCH_DELAY_MS = 250;

const STATUS = {
  active: { label: 'Active', color: Brand.success, icon: { ios: 'checkmark.circle.fill', android: 'check_circle', web: 'check_circle' } },
  expired: { label: 'Expired', color: Brand.warning, icon: { ios: 'clock.badge.exclamationmark.fill', android: 'event_busy', web: 'event_busy' } },
  suspended: { label: 'Suspended', color: Brand.danger, icon: { ios: 'nosign', android: 'block', web: 'block' } },
} as const;

type State =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'done'; query: string; results: MemberSummary[] }
  | { kind: 'error'; message: string };

export function MemberLookup() {
  const { repo } = useSession();
  const theme = useTheme();
  const [query, setQuery] = useState('');
  /** The last finished search. Idle and loading are derived from the query. */
  const [answer, setAnswer] = useState<{ query: string; state: State } | null>(null);
  const searchable = parseMemberQuery(query) !== null;
  const state: State = !searchable
    ? { kind: 'idle' }
    : answer?.query === query
      ? answer.state
      : { kind: 'loading' };

  useEffect(() => {
    if (!searchable) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      repo
        .searchMembers(query)
        .then((results) => !cancelled && setAnswer({ query, state: { kind: 'done', query: query.trim(), results } }))
        .catch((error) => !cancelled && setAnswer({ query, state: { kind: 'error', message: friendlyError(error) } }));
    }, SEARCH_DELAY_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [repo, query, searchable]);

  return (
    <Section header="Member lookup" footer="Search by name or the first 3+ digits of a Banner ID. Shows up to 20 members.">
      <SectionBody>
        <View style={[styles.field, { backgroundColor: theme.fill }]}>
          <Icon name={{ ios: 'magnifyingglass', android: 'search', web: 'search' }} size={16} color={theme.textSecondary} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Name or Banner ID"
            placeholderTextColor={theme.textTertiary}
            autoCapitalize="words"
            autoCorrect={false}
            clearButtonMode="while-editing"
            returnKeyType="search"
            accessibilityLabel="Search members by name or Banner ID"
            style={[styles.input, { color: theme.text }]}
          />
          {state.kind === 'loading' && <ActivityIndicator size="small" accessibilityLabel="Searching" />}
        </View>
        <View accessibilityLiveRegion="polite">
          {state.kind === 'error' && (
            <ThemedText type="footnote" style={{ color: Brand.danger }} accessibilityRole="alert">
              {state.message}
            </ThemedText>
          )}
          {state.kind === 'done' && state.results.length === 0 && (
            <ThemedText type="footnote" themeColor="textSecondary">
              No members match “{state.query}”.
            </ThemedText>
          )}
          {state.kind === 'done' && state.results.length > 0 && (
            <ThemedText type="footnote" themeColor="textSecondary">
              {state.results.length === 20 ? 'First 20 matches' : `${state.results.length} ${state.results.length === 1 ? 'match' : 'matches'}`}
            </ThemedText>
          )}
        </View>
      </SectionBody>
      {state.kind === 'done' ? state.results.map((m) => <MemberRow key={m.id} member={m} />) : null}
    </Section>
  );
}

function MemberRow({ member }: { member: MemberSummary }) {
  const status = STATUS[member.status];
  const where = member.checkedIn
    ? 'Inside now'
    : member.lastVisitAt
      ? `Last visit ${formatVisit(member.lastVisitAt)}`
      : 'No visits yet';
  const role = member.role === 'student' ? '' : ` · ${member.role[0].toUpperCase()}${member.role.slice(1)}`;
  return (
    <ListRow
      title={`${member.firstName} ${member.lastName}`}
      subtitle={`Banner ID ${member.bannerId}${role} · ${where}`}
      trailing={
        <View style={styles.badge} accessibilityLabel={`${status.label} membership`}>
          <Icon name={status.icon} size={15} color={status.color} />
          <ThemedText type="footnote" style={{ color: status.color, fontWeight: 600 }}>
            {status.label}
          </ThemedText>
        </View>
      }
    />
  );
}

const styles = StyleSheet.create({
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    borderRadius: Radius.button - 4,
    paddingHorizontal: Spacing.two + 2,
    minHeight: 40,
  },
  input: { flex: 1, fontSize: 17, paddingVertical: 8 },
  badge: { flexDirection: 'row', alignItems: 'center', gap: 4 },
});
