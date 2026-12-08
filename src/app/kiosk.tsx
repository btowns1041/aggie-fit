import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import * as Haptics from 'expo-haptics';
import { useKeepAwake } from 'expo-keep-awake';
import { router } from 'expo-router';
import type { SymbolViewProps } from 'expo-symbols';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, TextInput, View } from 'react-native';
import Animated, { FadeIn, FadeOut, useReducedMotion } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Material, materializeIn, materializeOut, PressableScale } from '@/components/motion';
import { ThemedText } from '@/components/themed-text';
import { Button, Icon } from '@/components/ui';
import { Brand, Radius, Spacing } from '@/constants/theme';
import { useOccupancy, useSession } from '@/data/repo-context';
import type { Member } from '@/data/types';
import { crowdLevel } from '@/lib/occupancy';
import type { ScanInput, ScanOutcome } from '@/lib/process-scan';
import { createQrToken } from '@/lib/qr-token';
import { SCANNABLE_TYPES } from '@/lib/scan';

const RESULT_MS = 2500;
const SAME_CODE_COOLDOWN_MS = 4000;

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
  const busy = useRef(false);
  const lastScan = useRef<{ data: string; at: number } | null>(null);
  const resultTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (resultTimer.current) clearTimeout(resultTimer.current);
    },
    [],
  );

  const submit = useCallback(
    async (input: ScanInput) => {
      if (busy.current) return;
      busy.current = true;
      let outcome: ScanOutcome;
      try {
        outcome = await repo.processScan(input);
      } catch (error) {
        console.warn('[aggie-fit] scan failed', error);
        outcome = { status: 'denied', title: 'Something went wrong', message: 'Please try again or see staff.', occupancy: 0 };
      }
      // Visual and haptic fire together, on the event that caused them.
      setResult(outcome);
      Haptics.notificationAsync(HAPTIC[outcome.status]).catch(() => {});
      if (resultTimer.current) clearTimeout(resultTimer.current);
      resultTimer.current = setTimeout(() => {
        setResult(null);
        busy.current = false;
      }, RESULT_MS);
    },
    [repo],
  );

  const onBarcodeScanned = useCallback(
    ({ data, type }: BarcodeScanningResult) => {
      const now = Date.now();
      // The camera fires continuously while a code is in view; ignore repeats.
      if (lastScan.current && lastScan.current.data === data && now - lastScan.current.at < SAME_CODE_COOLDOWN_MS) return;
      lastScan.current = { data, at: now };
      submit({ type: 'barcode', data, barcodeType: type });
    },
    [submit],
  );

  const submitManual = () => {
    submit({ type: 'manual', bannerId });
    setBannerId('');
    setManualOpen(false);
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

      <SafeAreaView style={styles.overlay} pointerEvents="box-none">
        <View style={styles.topBar}>
          <PressableScale accessibilityRole="button" accessibilityLabel="Exit kiosk" onPress={() => router.back()}>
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

        {permission?.granted ? (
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
          {manualOpen ? (
            <Animated.View entering={FadeIn.duration(180)} style={{ gap: Spacing.two }}>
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
                  <Button label="Cancel" variant="plain" onPress={() => setManualOpen(false)} />
                </View>
                <View style={{ flex: 2 }}>
                  <Button label="Check In" variant="gold" disabled={bannerId.length !== 9} onPress={submitManual} />
                </View>
              </View>
            </Animated.View>
          ) : (
            <PressableScale accessibilityRole="button" onPress={() => setManualOpen(true)} style={styles.manualLink}>
              <Icon name={{ ios: 'keyboard', android: 'keyboard', web: 'keyboard' }} size={18} color={Brand.gold} />
              <ThemedText type="headline" style={{ color: Brand.gold }}>
                Enter Banner ID
              </ThemedText>
            </PressableScale>
          )}
          {repo.mode === 'demo' && !manualOpen && <DemoScanPanel onScan={submit} />}
        </Material>
      </SafeAreaView>

      {result && (
        <Animated.View
          entering={reduceMotion ? FadeIn.duration(150) : materializeIn}
          exiting={reduceMotion ? FadeOut.duration(150) : materializeOut}
          style={[StyleSheet.absoluteFill, styles.result, { backgroundColor: RESULT_STYLE[result.status].color }]}
          accessibilityLiveRegion="assertive"
          accessible
          accessibilityLabel={`${result.title}. ${result.message}`}>
          <Icon name={RESULT_STYLE[result.status].icon} size={112} color={Brand.white} />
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
function DemoScanPanel({ onScan }: { onScan: (input: ScanInput) => void }) {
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
  overlay: { flex: 1, justifyContent: 'space-between', padding: Spacing.three },
  topBar: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: Radius.pill,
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
  panel: { borderRadius: Radius.card, padding: Spacing.three, gap: Spacing.three },
  manualLink: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: Spacing.two, minHeight: 44 },
  manualButtons: { flexDirection: 'row', gap: Spacing.two },
  input: {
    backgroundColor: 'rgba(255,255,255,0.12)',
    borderRadius: Radius.button,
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
  result: { alignItems: 'center', justifyContent: 'center', padding: Spacing.five, gap: Spacing.three },
  resultTitle: { textAlign: 'center', fontSize: 40, lineHeight: 46, letterSpacing: -0.9 },
});
