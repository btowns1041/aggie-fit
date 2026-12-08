/**
 * Motion and material primitives, following Apple's fluid-interface rules:
 * - feedback on touch-down, never only on release
 * - critically damped springs (dampingRatio 1) that animate from the current
 *   value, so any motion can be interrupted
 * - translucent materials for floating chrome, solid when the user asks for
 *   reduced transparency
 */
import { BlurView } from 'expo-blur';
import { useEffect, useState, type ReactNode } from 'react';
import {
  AccessibilityInfo,
  Platform,
  Pressable,
  StyleSheet,
  View,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
  type EntryAnimationsValues,
  type ExitAnimationsValues,
} from 'react-native-reanimated';

import { useColorScheme } from '@/hooks/use-color-scheme';

/** Apple's response/damping mapped onto Reanimated (duration = perceptual ms). */
export const Springs = {
  /** Default UI motion: no overshoot. */
  standard: { duration: 400, dampingRatio: 1 },
  /** Small, quick state changes. */
  snappy: { duration: 250, dampingRatio: 1 },
  /** Touch-down feedback. */
  press: { duration: 120, dampingRatio: 1 },
} as const;

export function useReduceTransparency(): boolean {
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    if (Platform.OS === 'web') {
      if (typeof window === 'undefined' || !window.matchMedia) return;
      const query = window.matchMedia('(prefers-reduced-transparency: reduce)');
      const update = () => setReduce(query.matches);
      update();
      query.addEventListener('change', update);
      return () => query.removeEventListener('change', update);
    }
    AccessibilityInfo.isReduceTransparencyEnabled().then(setReduce).catch(() => {});
    const sub = AccessibilityInfo.addEventListener('reduceTransparencyChanged', setReduce);
    return () => sub.remove();
  }, []);
  return reduce;
}

type PressableScaleProps = Omit<PressableProps, 'style'> & {
  style?: StyleProp<ViewStyle>;
  /** How far to shrink on press. Large surfaces should shrink less. */
  pressedScale?: number;
  children: ReactNode;
};

/**
 * Shrinks on touch-down with a fast critically damped spring and returns on
 * release. With Reduce Motion on, dims instead of scaling.
 */
export function PressableScale({
  style,
  pressedScale = 0.97,
  children,
  onPressIn,
  onPressOut,
  ...rest
}: PressableScaleProps) {
  const reduceMotion = useReducedMotion();
  const pressed = useSharedValue(0);

  const animatedStyle = useAnimatedStyle(() =>
    reduceMotion
      ? { opacity: 1 - pressed.value * 0.35 }
      : { transform: [{ scale: 1 - pressed.value * (1 - pressedScale) }] },
  );

  return (
    <Pressable
      {...rest}
      hitSlop={rest.hitSlop ?? 8}
      onPressIn={(e) => {
        pressed.value = withSpring(1, Springs.press);
        onPressIn?.(e);
      }}
      onPressOut={(e) => {
        pressed.value = withSpring(0, Springs.snappy);
        onPressOut?.(e);
      }}>
      <Animated.View style={[style, animatedStyle]}>{children}</Animated.View>
    </Pressable>
  );
}

type MaterialProps = {
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
  /** 'chrome' for bars, 'thick' for larger floating panels over busy content (e.g. camera). */
  kind?: 'chrome' | 'thick';
  /** Force the dark material (e.g. over the kiosk camera). */
  dark?: boolean;
};

/** A translucent blurred layer. Falls back to a solid surface when transparency is reduced. */
export function Material({ style, children, kind = 'chrome', dark }: MaterialProps) {
  const scheme = useColorScheme();
  const reduceTransparency = useReduceTransparency();
  const isDark = dark ?? scheme === 'dark';

  if (reduceTransparency) {
    return <View style={[{ backgroundColor: isDark ? '#1C1C1E' : '#F9F9F9' }, style]}>{children}</View>;
  }
  return (
    <BlurView
      intensity={kind === 'thick' ? 80 : 60}
      tint={
        isDark
          ? kind === 'thick'
            ? 'systemThickMaterialDark'
            : 'systemChromeMaterialDark'
          : 'systemChromeMaterialLight'
      }
      style={[styles.material, style]}>
      {children}
    </BlurView>
  );
}

/**
 * Entering animation for surfaces that "materialize": fade in while settling
 * from slightly smaller, on a critically damped spring.
 */
export function materializeIn(_values: EntryAnimationsValues) {
  'worklet';
  return {
    initialValues: { opacity: 0, transform: [{ scale: 0.94 }] },
    animations: {
      opacity: withTiming(1, { duration: 160 }),
      transform: [{ scale: withSpring(1, Springs.standard) }],
    },
  };
}

/** The same path in reverse, so a surface leaves the way it arrived. */
export function materializeOut(_values: ExitAnimationsValues) {
  'worklet';
  return {
    initialValues: { opacity: 1, transform: [{ scale: 1 }] },
    animations: {
      opacity: withTiming(0, { duration: 160 }),
      transform: [{ scale: withSpring(0.96, Springs.snappy) }],
    },
  };
}

const styles = StyleSheet.create({
  material: { overflow: 'hidden' },
});
