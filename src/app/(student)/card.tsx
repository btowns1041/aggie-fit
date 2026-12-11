import { useKeepAwake } from 'expo-keep-awake';
import { useEffect, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { Easing, FadeIn, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import QRCode from 'react-native-qrcode-svg';

import { ThemedText } from '@/components/themed-text';
import { Button, Icon, Screen } from '@/components/ui';
import { Brand, Radius, Spacing } from '@/constants/theme';
import { useOpenVisit, useSession } from '@/data/repo-context';
import { membershipBlock, MembershipInactiveError, type MembershipBlock } from '@/lib/membership';
import { createQrToken, QR_WINDOW_SECONDS, secondsUntilRotation, windowFor } from '@/lib/qr-token';

/** A Wallet-style pass with a rotating, signed QR code. Never shows the full Banner ID. */
export default function CheckInScreen() {
  useKeepAwake();
  const { repo, member } = useSession();
  const visit = useOpenVisit(member?.id);
  const [secret, setSecret] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // G-02: a suspended or expired member gets no code. The status from sign-in
  // decides first; the database refusing the secret (status changed since) also counts.
  const [refused, setRefused] = useState<MembershipBlock | null>(null);
  const block = (member && membershipBlock(member.status)) ?? refused;
  const [now, setNow] = useState(() => Date.now());
  const remaining = useSharedValue(1);
  // S-11: reset the QR secret, e.g. after someone saw or photographed the code.
  const [resetStep, setResetStep] = useState<'idle' | 'confirm' | 'working'>('idle');
  const [resetNote, setResetNote] = useState<string | null>(null);

  useEffect(() => {
    if (!member || membershipBlock(member.status)) return;
    repo
      .getQrSecret(member.id)
      .then(setSecret)
      .catch((e: unknown) => {
        if (e instanceof MembershipInactiveError) setRefused(membershipBlock(e.status));
        else setError('Couldn’t load your code. Check your connection and try again.');
      });
  }, [repo, member]);

  const resetCode = async () => {
    if (!member) return;
    setResetStep('working');
    try {
      await repo.rotateQrSecret(member.id);
      setSecret(await repo.getQrSecret(member.id));
      setError(null);
      setResetNote('Done. Your old codes no longer work.');
    } catch {
      setResetNote('Couldn’t reset your code. Try again in a moment.');
    }
    setResetStep('idle');
  };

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
    remaining.set(msLeft / (QR_WINDOW_SECONDS * 1000));
    remaining.set(withTiming(0, { duration: msLeft, easing: Easing.linear }));
  }, [window, remaining]);

  // scaleX, not width: the bar drains for 30 s straight, and transforms skip layout on every frame.
  const barStyle = useAnimatedStyle(() => ({ transform: [{ scaleX: remaining.get() }] }));

  if (!member) return null;

  if (block) {
    return (
      <Screen title="Check-In" overline="Aggie OneCard" underTabBar>
        <View style={styles.pass} accessible accessibilityLabel={`${block.title}. ${block.message}`}>
          <View style={styles.passHeader}>
            <View style={{ flex: 1 }}>
              <ThemedText type="overline" style={{ color: Brand.gold }}>
                N.C. A&T Campus Rec
              </ThemedText>
              <ThemedText type="title2" style={{ color: Brand.white }}>
                {member.firstName} {member.lastName}
              </ThemedText>
            </View>
          </View>
          <View style={styles.blocked}>
            <Icon name={{ ios: 'exclamationmark.triangle.fill', android: 'warning', web: 'warning' }} size={44} color={Brand.gold} />
            <ThemedText type="title3" style={{ color: Brand.white, textAlign: 'center' }}>
              {block.title}
            </ThemedText>
            <ThemedText type="subheadline" style={[styles.passMeta, { textAlign: 'center' }]}>
              {block.message}
            </ThemedText>
          </View>
        </View>
      </Screen>
    );
  }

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
          : 'Hold your phone up to the scanner at the front desk. The code changes every 30 seconds and works once, so screenshots won’t work. Your physical Aggie OneCard works too.'}
      </ThemedText>

      <View style={styles.reset}>
        {resetStep === 'idle' ? (
          <Button
            label="Reset check-in code"
            variant="plain"
            size="small"
            onPress={() => {
              setResetNote(null);
              setResetStep('confirm');
            }}
          />
        ) : (
          <View style={styles.confirm} accessibilityLiveRegion="polite">
            <ThemedText type="subheadline" style={{ textAlign: 'center' }}>
              Reset your check-in code?
            </ThemedText>
            <ThemedText type="footnote" themeColor="textSecondary" style={{ textAlign: 'center' }}>
              Do this if someone else saw or copied your code. Every code shown before now will stop working.
            </ThemedText>
            <View style={styles.confirmButtons}>
              <View style={{ flex: 1 }}>
                <Button label="Cancel" variant="tinted" size="small" disabled={resetStep === 'working'} onPress={() => setResetStep('idle')} />
              </View>
              <View style={{ flex: 1 }}>
                <Button label={resetStep === 'working' ? 'Resetting…' : 'Reset'} size="small" disabled={resetStep === 'working'} onPress={resetCode} />
              </View>
            </View>
          </View>
        )}
        {resetNote ? (
          <ThemedText type="footnote" themeColor="textSecondary" style={{ textAlign: 'center' }} accessibilityLiveRegion="polite">
            {resetNote}
          </ThemedText>
        ) : null}
      </View>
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
    borderCurve: 'continuous',
    boxShadow: '0 12px 24px rgba(0, 0, 0, 0.18)',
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
    borderCurve: 'continuous',
    padding: Spacing.four,
    alignSelf: 'center',
    minWidth: 268,
    minHeight: 268,
    alignItems: 'center',
    justifyContent: 'center',
  },
  blocked: { alignItems: 'center', gap: Spacing.two, paddingVertical: Spacing.four },
  timer: { gap: Spacing.two, alignItems: 'center' },
  track: { alignSelf: 'stretch', height: 4, borderRadius: Radius.pill, backgroundColor: 'rgba(255,255,255,0.2)', overflow: 'hidden' },
  // Full width, scaled from the left edge; the track's rounded clip shapes the ends.
  trackFill: { height: '100%', width: '100%', transformOrigin: 'left', backgroundColor: Brand.gold },
  footer: { textAlign: 'center', paddingHorizontal: Spacing.four },
  reset: { alignItems: 'center', gap: Spacing.two },
  confirm: { alignSelf: 'stretch', gap: Spacing.two, paddingHorizontal: Spacing.three },
  confirmButtons: { flexDirection: 'row', gap: Spacing.two },
});
