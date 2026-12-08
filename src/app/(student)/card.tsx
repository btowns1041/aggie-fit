import { useKeepAwake } from 'expo-keep-awake';
import { useEffect, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { Easing, FadeIn, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import QRCode from 'react-native-qrcode-svg';

import { ThemedText } from '@/components/themed-text';
import { Icon, Screen } from '@/components/ui';
import { Brand, Radius, Spacing } from '@/constants/theme';
import { useOpenVisit, useSession } from '@/data/repo-context';
import { createQrToken, QR_WINDOW_SECONDS, secondsUntilRotation, windowFor } from '@/lib/qr-token';

/** A Wallet-style pass with a rotating, signed QR code. Never shows the full Banner ID. */
export default function CheckInScreen() {
  useKeepAwake();
  const { repo, member } = useSession();
  const visit = useOpenVisit(member?.id);
  const [secret, setSecret] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const remaining = useSharedValue(1);

  useEffect(() => {
    if (!member) return;
    repo
      .getQrSecret(member.id)
      .then(setSecret)
      .catch(() => setError('Couldn’t load your code. Check your connection and try again.'));
  }, [repo, member]);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const window = windowFor(now);
  const token = useMemo(
    () => (member && secret ? createQrToken(member.id, secret, now) : null),
    // Rebuild only when the 30-second window changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [member, secret, window],
  );

  // Continuous feedback: the bar drains smoothly to the next rotation instead of ticking.
  useEffect(() => {
    const msLeft = secondsUntilRotation(Date.now()) * 1000;
    remaining.value = msLeft / (QR_WINDOW_SECONDS * 1000);
    remaining.value = withTiming(0, { duration: msLeft, easing: Easing.linear });
  }, [window, remaining]);

  const barStyle = useAnimatedStyle(() => ({ width: `${remaining.value * 100}%` }));

  if (!member) return null;

  return (
    <Screen title="Check-In" overline="Aggie OneCard" underTabBar>
      <View style={styles.pass}>
        <View style={styles.passHeader}>
          <View style={{ flex: 1 }}>
            <ThemedText type="overline" style={{ color: Brand.gold }}>
              N.C. A&T Campus Rec
            </ThemedText>
            <ThemedText type="title2" style={{ color: Brand.white }}>
              {member.firstName} {member.lastName}
            </ThemedText>
            <ThemedText type="footnote" style={styles.passMeta}>
              Banner ID ••••{member.bannerId.slice(-4)}
            </ThemedText>
          </View>
          {visit && (
            <View style={styles.badge}>
              <Icon name={{ ios: 'checkmark', android: 'check', web: 'check' }} size={12} color={Brand.white} />
              <ThemedText type="caption" style={{ color: Brand.white, fontWeight: 700 }}>
                IN
              </ThemedText>
            </View>
          )}
        </View>

        <View
          style={styles.qrWrap}
          accessible
          accessibilityLabel="Your check-in code. Hold it up to the scanner at the front desk.">
          {token ? (
            // Crossfade (never a slide) when the code changes: calm, and fine with Reduce Motion.
            <Animated.View key={window} entering={FadeIn.duration(220)}>
              <QRCode value={token} size={220} color="#000000" backgroundColor={Brand.white} ecl="M" />
            </Animated.View>
          ) : (
            <ThemedText type="subheadline" style={{ color: '#3A3A3C', textAlign: 'center' }}>
              {error ?? 'Loading…'}
            </ThemedText>
          )}
        </View>

        <View style={styles.timer}>
          <View style={styles.track}>
            <Animated.View style={[styles.trackFill, barStyle]} />
          </View>
          <ThemedText type="caption" style={[styles.passMeta, { fontVariant: ['tabular-nums'] }]}>
            New code in {secondsUntilRotation(now)}s
          </ThemedText>
        </View>
      </View>

      <ThemedText type="footnote" themeColor="textSecondary" style={styles.footer}>
        {visit
          ? 'Scan again at the front desk to check out.'
          : 'Hold your phone up to the scanner at the front desk. The code changes every 30 seconds, so screenshots won’t work. Your physical Aggie OneCard works too.'}
      </ThemedText>
    </Screen>
  );
}

const styles = StyleSheet.create({
  pass: {
    backgroundColor: Brand.blue,
    borderRadius: Radius.card,
    padding: Spacing.four,
    gap: Spacing.four,
    borderBottomWidth: 5,
    borderBottomColor: Brand.gold,
    shadowColor: '#000',
    shadowOpacity: 0.18,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 12 },
    elevation: 6,
  },
  passHeader: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.three },
  passMeta: { color: 'rgba(255,255,255,0.72)' },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: '#248A3D',
    borderRadius: Radius.pill,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  qrWrap: {
    backgroundColor: Brand.white,
    borderRadius: 16,
    padding: Spacing.four,
    alignSelf: 'center',
    minWidth: 268,
    minHeight: 268,
    alignItems: 'center',
    justifyContent: 'center',
  },
  timer: { gap: Spacing.two, alignItems: 'center' },
  track: { alignSelf: 'stretch', height: 4, borderRadius: Radius.pill, backgroundColor: 'rgba(255,255,255,0.2)', overflow: 'hidden' },
  trackFill: { height: '100%', borderRadius: Radius.pill, backgroundColor: Brand.gold },
  footer: { textAlign: 'center', paddingHorizontal: Spacing.four },
});
