import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { useKeepAwake } from 'expo-keep-awake';
import { router } from 'expo-router';
import type { SymbolViewProps } from 'expo-symbols';
import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import { BackHandler, KeyboardAvoidingView, Platform, StyleSheet, TextInput, View } from 'react-native';
import Animated, { FadeIn, FadeOut, useReducedMotion } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Material, materializeIn, materializeOut, PressableScale } from '@/components/motion';
import { ThemedText } from '@/components/themed-text';
import { Button, Icon } from '@/components/ui';
import { Brand, Radius, Spacing } from '@/constants/theme';
import { DEMO_STAFF_PIN } from '@/data/demo-repo';
import { useOccupancy, useSession } from '@/data/repo-context';
import type { Member, ScanAuth } from '@/data/types';
import { crowdLevel } from '@/lib/occupancy';
import type { ScanInput, ScanOutcome } from '@/lib/process-scan';
import { createQrToken } from '@/lib/qr-token';
import { isRepeatScan, type LastScan } from '@/lib/repeat-scan';
import { SCANNABLE_TYPES } from '@/lib/scan';

const RESULT_MS = 2500;
/** Longer when a face is on screen, so staff have time to compare it. */
const RESULT_WITH_PHOTO_MS = 4000;
/** Banner ID entry re-locks itself this long after a staff member unlocks it. */
const STAFF_UNLOCK_MS = 2 * 60_000;

const RESULT_STYLE: Record<ScanOutcome['status'], { color: string; icon: SymbolViewProps['name'] }> = {
  checked_in: { color: Brand.success, icon: { ios: 'checkmark.circle.fill', android: 'check_circle', web: 'check_circle' } },
  checked_out: { color: Brand.blue, icon: { ios: 'hand.wave.fill', android: 'waving_hand', web: 'waving_hand' } },
  duplicate: { color: Brand.warning, icon: { ios: 'exclamationmark.circle.fill', android: 'error', web: 'error' } },
  denied: { color: Brand.danger, icon: { ios: 'xmark.circle.fill', android: 'cancel', web: 'cancel' } },
};

const HAPTIC: Record<ScanOutcome['status'], Haptics.NotificationFeedbackType> = {
  checked_in: Haptics.NotificationFeedbackType.Success,
  checked_out: Haptics.NotificationFeedbackType.Success,
  duplicate: Haptics.NotificationFeedbackType.Warning,
  denied: Haptics.NotificationFeedbackType.Error,
};

export default function KioskScreen() {
  useKeepAwake();
  const { repo } = useSession();
  const occupancy = useOccupancy();
  const reduceMotion = useReducedMotion();
  const [permission, requestPermission] = useCameraPermissions();
  const [result, setResult] = useState<ScanOutcome | null>(null);
  const [manualOpen, setManualOpen] = useState(false);
  const [bannerId, setBannerId] = useState('');
  // S-03: Banner ID entry is staff-only. The PIN is held only while unlocked.
  const [staffPin, setStaffPin] = useState<string | null>(null);
  const [pinDraft, setPinDraft] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const lockTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // G-01: leaving the scanner needs the staff PIN (demo) or a staff session (Supabase).
  const [exitOpen, setExitOpen] = useState(false);
  const [exitDraft, setExitDraft] = useState('');
  const [exitError, setExitError] = useState<string | null>(null);
  const [exitChecking, setExitChecking] = useState(false);
  const busy = useRef(false);
  const lastScan = useRef<LastScan | null>(null);
  const resultTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (resultTimer.current) clearTimeout(resultTimer.current);
      if (lockTimer.current) clearTimeout(lockTimer.current);
    },
    [],
  );

  const lockManual = useCallback(() => {
    if (lockTimer.current) clearTimeout(lockTimer.current);
    setStaffPin(null);
    setPinDraft('');
    setPinError(null);
    setBannerId('');
    setManualOpen(false);
  }, []);

  const closeExit = () => {
    setExitOpen(false);
    setExitDraft('');
    setExitError(null);
  };

  const leaveKiosk = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/');
  };

  const tryExit = async (pin: string) => {
    if (exitChecking) return;
    setExitChecking(true);
    setExitDraft('');
    let ok = false;
    try {
      ok = await repo.authorizeKioskExit(pin);
    } catch (error) {
      console.warn('[aggie-fit] exit check failed', error);
    }
    setExitChecking(false);
    if (ok) {
      closeExit();
      leaveKiosk();
      return;
    }
    setExitOpen(true);
    setExitError(
      repo.mode === 'demo'
        ? 'Not unlocked. Check the PIN, or wait a minute after several tries.'
        : 'Only a staff account can leave the kiosk. Sign in as staff on this device to exit.',
    );
  };

  const onExitPress = () => {
    lockManual();
    setExitError(null);
    // Supabase: no PIN, the signed-in account's role decides.
    if (repo.mode === 'supabase') void tryExit('');
    else setExitOpen(true);
  };

  // Android's back button goes through the same gate (iOS swipe-back is off in _layout).
  const onHardwareBack = useEffectEvent(() => onExitPress());
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onHardwareBack();
      return true;
    });
    return () => sub.remove();
  }, []);

  const unlockManual = async () => {
    const pin = pinDraft;
    setPinDraft('');
    let ok = false;
    try {
      ok = await repo.unlockManualEntry(pin);
    } catch (error) {
      console.warn('[aggie-fit] unlock failed', error);
    }
    if (!ok) {
      setPinError('Not unlocked. Check the PIN, or wait a minute after several tries.');
      return;
    }
    setPinError(null);
    setStaffPin(pin);
    if (lockTimer.current) clearTimeout(lockTimer.current);
    lockTimer.current = setTimeout(lockManual, STAFF_UNLOCK_MS);
  };

  const submit = useCallback(
    async (input: ScanInput, auth?: ScanAuth) => {
      if (busy.current) return;
      busy.current = true;
      const scan: LastScan | null = input.type === 'barcode' ? { data: input.data, seenAt: Date.now(), accepted: false } : null;
      lastScan.current = scan;
      let outcome: ScanOutcome;
      try {
        outcome = await repo.processScan(input, auth);
      } catch (error) {
        console.warn('[aggie-fit] scan failed', error);
        outcome = {
          status: 'denied',
          title: 'Something went wrong',
          message: 'Please try again or see staff.',
          occupancy: 0,
          member: null,
        };
      }
      const accepted = outcome.status !== 'denied';
      // Visual and haptic fire together, on the event that caused them.
      setResult(outcome);
      Haptics.notificationAsync(HAPTIC[outcome.status]).catch(() => {});
      if (resultTimer.current) clearTimeout(resultTimer.current);
      resultTimer.current = setTimeout(
        () => {
          setResult(null);
          // The camera was paused behind the result, so the code may still be in view.
          if (scan) lastScan.current = { ...scan, seenAt: Date.now(), accepted };
          busy.current = false;
        },
        outcome.member ? RESULT_WITH_PHOTO_MS : RESULT_MS,
      );
    },
    [repo],
  );

  const onBarcodeScanned = useCallback(
    ({ data, type }: BarcodeScanningResult) => {
      if (busy.current) return;
      const now = Date.now();
      // The camera fires continuously while a code is in view; ignore repeats.
      const last = lastScan.current;
      if (last && isRepeatScan(last, data, now)) {
        lastScan.current = { ...last, seenAt: now };
        return;
      }
      submit({ type: 'barcode', data, barcodeType: type });
    },
    [submit],
  );

  const submitManual = () => {
    if (!staffPin) return;
    submit({ type: 'manual', bannerId }, { staffPin });
    setBannerId('');
  };

  const crowd = occupancy ? crowdLevel(occupancy.count, occupancy.capacity) : null;

  return (
    <View style={styles.root}>
      {permission?.granted && (
        <CameraView
          style={StyleSheet.absoluteFill}
          facing={Platform.OS === 'web' ? 'front' : 'back'}
          barcodeScannerSettings={{ barcodeTypes: [...SCANNABLE_TYPES] }}
          onBarcodeScanned={result ? undefined : onBarcodeScanned}
        />
      )}

      {/* The staff PIN and Banner ID fields sit in the bottom panel and auto-focus: lift
          it above the keyboard. Expo apps are edge-to-edge on Android, so the window
          doesn't resize there either; "padding" is the behavior Expo recommends for both. */}
      <KeyboardAvoidingView behavior="padding" style={styles.keyboard} pointerEvents="box-none">
        <SafeAreaView style={styles.overlay} pointerEvents="box-none">
          <View style={styles.topBar}>
            <PressableScale accessibilityRole="button" accessibilityLabel="Exit kiosk"
              accessibilityHint="Staff only"
              onPress={onExitPress}>
              <Material dark kind="thick" style={styles.chip}>
                <Icon name={{ ios: 'chevron.left', android: 'chevron_left', web: 'chevron_left' }} size={14} color={Brand.white} />
                <ThemedText type="subheadline" style={styles.onDark}>
                  Exit
                </ThemedText>
              </Material>
            </PressableScale>
            {occupancy && crowd && (
              <Material dark kind="thick" style={styles.chip}>
                <View style={[styles.liveDot]} />
                <ThemedText type="subheadline" style={[styles.onDark, { fontVariant: ['tabular-nums'] }]}>
                  {occupancy.count} inside · {crowd.level}
                </ThemedText>
              </Material>
            )}
          </View>

          {/* While staff type, the keyboard takes the room the viewfinder used (phones). */}
          {manualOpen || exitOpen ? null : permission?.granted ? (
            <View style={styles.center} pointerEvents="none">
              <Viewfinder />
              <ThemedText type="title3" style={styles.prompt}>
                Scan your Aggie OneCard or Check-In code
              </ThemedText>
            </View>
          ) : (
            <View style={styles.center}>
              <Icon name={{ ios: 'camera.fill', android: 'photo_camera', web: 'photo_camera' }} size={44} color="rgba(255,255,255,0.6)" />
              <ThemedText type="title3" style={[styles.onDark, { textAlign: 'center' }]}>
                {permission === null ? 'Starting camera…' : 'Camera access needed'}
              </ThemedText>
              {permission && !permission.granted && (
                <>
                  <ThemedText type="subheadline" style={styles.secondaryOnDark}>
                    The kiosk uses the camera to scan Aggie OneCards and check-in codes.
                  </ThemedText>
                  <Button label="Allow Camera" variant="gold" size="small" onPress={requestPermission} />
                </>
              )}
            </View>
          )}

          <Material dark kind="thick" style={styles.panel}>
            {exitOpen ? (
              <Animated.View entering={FadeIn.duration(180)} style={{ gap: Spacing.two }}>
                <ThemedText type="subheadline" style={styles.secondaryOnDark}>
                  {repo.mode === 'demo' ? 'Leaving the kiosk is for staff. Enter the staff PIN to exit.' : 'Leaving the kiosk is for staff.'}
                </ThemedText>
                {repo.mode === 'demo' && (
                  <TextInput
                    value={exitDraft}
                    onChangeText={(t) => {
                      setExitDraft(t.replace(/\D/g, '').slice(0, 8));
                      setExitError(null);
                    }}
                    placeholder="Staff PIN"
                    placeholderTextColor="rgba(255,255,255,0.45)"
                    keyboardType="number-pad"
                    secureTextEntry
                    autoFocus
                    accessibilityLabel="Staff PIN to exit the kiosk"
                    style={styles.input}
                    onSubmitEditing={() => tryExit(exitDraft)}
                  />
                )}
                {exitError ? (
                  <ThemedText type="footnote" style={{ color: '#FF9F0A', textAlign: 'center' }} accessibilityLiveRegion="polite">
                    {exitError}
                  </ThemedText>
                ) : null}
                <View style={styles.manualButtons}>
                  <View style={{ flex: 1 }}>
                    <Button label="Stay" variant="plain" onPress={closeExit} />
                  </View>
                  {repo.mode === 'demo' && (
                    <View style={{ flex: 2 }}>
                      <Button
                        label="Exit"
                        variant="gold"
                        disabled={exitDraft.length < 4 || exitChecking}
                        onPress={() => tryExit(exitDraft)}
                      />
                    </View>
                  )}
                </View>
              </Animated.View>
            ) : manualOpen && !staffPin ? (
              <Animated.View entering={FadeIn.duration(180)} style={{ gap: Spacing.two }}>
                <ThemedText type="subheadline" style={styles.secondaryOnDark}>
                  Banner ID entry is for staff. Enter the staff PIN to unlock it.
                </ThemedText>
                <TextInput
                  value={pinDraft}
                  onChangeText={(t) => {
                    setPinDraft(t.replace(/\D/g, '').slice(0, 8));
                    setPinError(null);
                  }}
                  placeholder="Staff PIN"
                  placeholderTextColor="rgba(255,255,255,0.45)"
                  keyboardType="number-pad"
                  secureTextEntry
                  autoFocus
                  accessibilityLabel="Staff PIN"
                  style={styles.input}
                  onSubmitEditing={unlockManual}
                />
                {pinError ? (
                  <ThemedText type="footnote" style={{ color: '#FF9F0A', textAlign: 'center' }} accessibilityLiveRegion="polite">
                    {pinError}
                  </ThemedText>
                ) : null}
                {repo.mode === 'demo' && (
                  <ThemedText type="caption" style={styles.secondaryOnDark}>
                    Demo only: the PIN is {DEMO_STAFF_PIN} (EXPO_PUBLIC_DEMO_STAFF_PIN). It is not a secret.
                  </ThemedText>
                )}
                <View style={styles.manualButtons}>
                  <View style={{ flex: 1 }}>
                    <Button label="Cancel" variant="plain" onPress={lockManual} />
                  </View>
                  <View style={{ flex: 2 }}>
                    <Button label="Unlock" variant="gold" disabled={pinDraft.length < 4} onPress={unlockManual} />
                  </View>
                </View>
              </Animated.View>
            ) : manualOpen ? (
              <Animated.View entering={FadeIn.duration(180)} style={{ gap: Spacing.two }}>
                <View style={styles.staffBadge}>
                  <Icon name={{ ios: 'lock.open.fill', android: 'lock_open', web: 'lock_open' }} size={14} color={Brand.gold} />
                  <ThemedText type="footnote" style={{ color: Brand.gold, fontWeight: 600 }}>
                    Staff mode · locks after 2 minutes
                  </ThemedText>
                </View>
                <TextInput
                  value={bannerId}
                  onChangeText={(t) => setBannerId(t.replace(/\D/g, '').slice(0, 9))}
                  placeholder="9-digit Banner ID"
                  placeholderTextColor="rgba(255,255,255,0.45)"
                  keyboardType="number-pad"
                  autoFocus
                  accessibilityLabel="Banner ID"
                  style={styles.input}
                  onSubmitEditing={submitManual}
                />
                <View style={styles.manualButtons}>
                  <View style={{ flex: 1 }}>
                    <Button label="Lock" variant="plain" onPress={lockManual} />
                  </View>
                  <View style={{ flex: 2 }}>
                    <Button label="Check In" variant="gold" disabled={bannerId.length !== 9} onPress={submitManual} />
                  </View>
                </View>
              </Animated.View>
            ) : (
              <PressableScale
                accessibilityRole="button"
                onPress={() => {
                  closeExit();
                  setManualOpen(true);
                }}
                style={styles.manualLink}>
                <Icon name={{ ios: 'lock.fill', android: 'lock', web: 'lock' }} size={18} color={Brand.gold} />
                <ThemedText type="headline" style={{ color: Brand.gold }}>
                  Staff: Enter Banner ID
                </ThemedText>
              </PressableScale>
            )}
            {repo.mode === 'demo' && !manualOpen && !exitOpen && <DemoScanPanel onScan={submit} />}
          </Material>
        </SafeAreaView>
      </KeyboardAvoidingView>

      {result && (
        <Animated.View
          entering={reduceMotion ? FadeIn.duration(150) : materializeIn}
          exiting={reduceMotion ? FadeOut.duration(150) : materializeOut}
          style={[StyleSheet.absoluteFill, styles.result, { backgroundColor: RESULT_STYLE[result.status].color }]}
          accessibilityLiveRegion="assertive"
          accessible
          accessibilityLabel={`${result.title}. ${result.message}`}>
          {result.member ? (
            <MemberPhoto member={result.member} status={result.status} />
          ) : (
            <Icon name={RESULT_STYLE[result.status].icon} size={112} color={Brand.white} />
          )}
          <ThemedText type="largeTitle" style={[styles.onDark, styles.resultTitle]}>
            {result.title}
          </ThemedText>
          <ThemedText type="title3" style={[styles.secondaryOnDark, { fontWeight: 500 }]}>
            {result.message}
          </ThemedText>
        </Animated.View>
      )}
    </View>
  );
}

/**
 * The member's photo, large, so the desk attendant can match the face to the
 * person scanning (S-06). This is the only defence against a borrowed or
 * copied card, whose barcode is a fixed ID. Without a photo on file (always,
 * in the demo) it shows an initial so the layout stays the same.
 */
function MemberPhoto({ member, status }: { member: NonNullable<ScanOutcome['member']>; status: ScanOutcome['status'] }) {
  const initial = member.firstName.trim().charAt(0).toUpperCase() || '?';
  return (
    <View style={styles.photoWrap}>
      {member.photoUrl ? (
        <Image
          source={member.photoUrl}
          style={styles.photo}
          contentFit="cover"
          accessibilityLabel={`Photo on file for ${member.firstName}`}
        />
      ) : (
        <View style={[styles.photo, styles.initials]} accessibilityLabel={`No photo on file for ${member.firstName}`}>
          <ThemedText style={styles.initialsText}>{initial}</ThemedText>
        </View>
      )}
      <View style={[styles.photoBadge, { backgroundColor: RESULT_STYLE[status].color }]}>
        <Icon name={RESULT_STYLE[status].icon} size={40} color={Brand.white} />
      </View>
      {!member.photoUrl && (
        <ThemedText type="footnote" style={[styles.secondaryOnDark, { marginTop: Spacing.two }]}>
          No photo on file · check ID
        </ThemedText>
      )}
    </View>
  );
}

/** Four corner brackets: frames the target without boxing in the camera. */
function Viewfinder() {
  return (
    <View style={styles.viewfinder}>
      <View style={[styles.corner, { top: 0, left: 0, borderTopWidth: 5, borderLeftWidth: 5, borderTopLeftRadius: 24 }]} />
      <View style={[styles.corner, { top: 0, right: 0, borderTopWidth: 5, borderRightWidth: 5, borderTopRightRadius: 24 }]} />
      <View style={[styles.corner, { bottom: 0, left: 0, borderBottomWidth: 5, borderLeftWidth: 5, borderBottomLeftRadius: 24 }]} />
      <View style={[styles.corner, { bottom: 0, right: 0, borderBottomWidth: 5, borderRightWidth: 5, borderBottomRightRadius: 24 }]} />
    </View>
  );
}

/** Demo-only shortcuts so the flow can be shown on a simulator with no camera. */
function DemoScanPanel({ onScan }: { onScan: (input: ScanInput, auth?: ScanAuth) => void }) {
  const { repo } = useSession();
  const [students, setStudents] = useState<Member[]>([]);
  useEffect(() => {
    repo.listDemoStudents().then(setStudents);
  }, [repo]);
  if (students.length < 3) return null;
  const [jordan, taylor, morgan] = students;

  const phone = async (m: Member) =>
    onScan({ type: 'barcode', data: createQrToken(m.id, await repo.getQrSecret(m.id), Date.now()), barcodeType: 'qr' });
  const card = (m: Member) => onScan({ type: 'barcode', data: m.cardBarcode, barcodeType: 'code39' });

  return (
    <View style={styles.demo}>
      <View style={styles.divider} />
      <ThemedText type="overline" style={styles.secondaryOnDark}>
        Demo · simulate a scan
      </ThemedText>
      <View style={styles.demoRow}>
        <DemoChip label={`${jordan.firstName}’s phone`} onPress={() => phone(jordan)} />
        <DemoChip label={`${taylor.firstName}’s card`} onPress={() => card(taylor)} />
        <DemoChip label={`${morgan.firstName} (expired)`} onPress={() => card(morgan)} />
        <DemoChip
          label="Unknown card"
          onPress={() => onScan({ type: 'barcode', data: '999999999', barcodeType: 'code39' })}
        />
      </View>
    </View>
  );
}

function DemoChip({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <PressableScale accessibilityRole="button" onPress={onPress} style={styles.demoChip}>
      <ThemedText type="subheadline" style={styles.onDark}>
        {label}
      </ThemedText>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#05121F' },
  keyboard: { flex: 1 },
  overlay: { flex: 1, justifyContent: 'space-between', padding: Spacing.three },
  topBar: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: Radius.pill,
    borderCurve: 'continuous',
    paddingHorizontal: 14,
    minHeight: 36,
  },
  liveDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#30D158' },
  onDark: { color: Brand.white },
  secondaryOnDark: { color: 'rgba(255,255,255,0.72)', textAlign: 'center' },
  center: { alignItems: 'center', gap: Spacing.three, paddingHorizontal: Spacing.four },
  viewfinder: { width: 260, height: 260 },
  corner: { position: 'absolute', width: 56, height: 56, borderColor: Brand.gold },
  prompt: {
    color: Brand.white,
    textAlign: 'center',
    textShadowColor: 'rgba(0,0,0,0.6)',
    textShadowRadius: 8,
  },
  panel: { borderRadius: Radius.card, borderCurve: 'continuous', padding: Spacing.three, gap: Spacing.three },
  manualLink: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: Spacing.two, minHeight: 44 },
  manualButtons: { flexDirection: 'row', gap: Spacing.two },
  input: {
    backgroundColor: 'rgba(255,255,255,0.12)',
    borderRadius: Radius.button,
    borderCurve: 'continuous',
    paddingHorizontal: Spacing.three,
    minHeight: 52,
    fontSize: 22,
    letterSpacing: 3,
    color: Brand.white,
    fontVariant: ['tabular-nums'],
  },
  demo: { gap: Spacing.two },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: 'rgba(255,255,255,0.2)' },
  demoRow: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two, justifyContent: 'center' },
  demoChip: {
    backgroundColor: 'rgba(255,255,255,0.14)',
    borderRadius: Radius.pill,
    paddingHorizontal: 14,
    minHeight: 36,
    justifyContent: 'center',
  },
  staffBadge: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  photoWrap: { alignItems: 'center' },
  photo: { width: 220, height: 220, borderRadius: 110, borderWidth: 6, borderColor: Brand.white },
  initials: { backgroundColor: 'rgba(0,0,0,0.22)', alignItems: 'center', justifyContent: 'center' },
  initialsText: { color: Brand.white, fontSize: 104, lineHeight: 120, fontWeight: 700 },
  photoBadge: {
    position: 'absolute',
    top: 160,
    left: 160,
    width: 64,
    height: 64,
    borderRadius: 32,
    borderWidth: 4,
    borderColor: Brand.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  result: { alignItems: 'center', justifyContent: 'center', padding: Spacing.five, gap: Spacing.three },
  resultTitle: { textAlign: 'center', fontSize: 40, lineHeight: 46, letterSpacing: -0.9 },
});
