import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import { Children, Fragment, isValidElement, type ReactNode } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, View, type ColorValue, type ViewStyle } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { PressableScale } from '@/components/motion';
import { ThemedText } from '@/components/themed-text';
import { Brand, MaxContentWidth, Radius, Spacing, TabBarHeight } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

type ScreenProps = {
  /** Large title, scrolls with the content like iOS. */
  title?: string;
  /** Small label above the title (e.g. today's date). */
  overline?: string;
  /** Element shown at the right of the title row (e.g. an avatar button). */
  accessory?: ReactNode;
  /** Pad the bottom for the floating tab bar. */
  underTabBar?: boolean;
  children: ReactNode;
};

export function Screen({ title, overline, accessory, underTabBar, children }: ScreenProps) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <SafeAreaView edges={['top']} style={[styles.screen, { backgroundColor: theme.background }]}>
      <ScrollView
        contentContainerStyle={{ paddingBottom: (underTabBar ? TabBarHeight + insets.bottom : insets.bottom) + Spacing.four }}
        contentInsetAdjustmentBehavior="never">
        <View style={styles.content}>
          {title && (
            <View style={styles.titleRow}>
              <View style={{ flex: 1 }}>
                {overline && (
                  <ThemedText type="overline" themeColor="textSecondary">
                    {overline}
                  </ThemedText>
                )}
                <ThemedText type="largeTitle" accessibilityRole="header">
                  {title}
                </ThemedText>
              </View>
              {accessory}
            </View>
          )}
          {children}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

/** An iOS inset-grouped section: optional header, rounded group, optional footer. */
export function Section({
  header,
  footer,
  children,
  style,
  separatorInset = Spacing.three,
}: {
  header?: string;
  footer?: string;
  children: ReactNode;
  style?: ViewStyle;
  /** Where separators start, so they line up with the row text rather than the leading icon. */
  separatorInset?: number;
}) {
  const theme = useTheme();
  const items = Children.toArray(children).filter(isValidElement);
  return (
    <View style={styles.section}>
      {header && (
        <ThemedText type="footnote" themeColor="textSecondary" style={styles.sectionHeader}>
          {header.toUpperCase()}
        </ThemedText>
      )}
      <View style={[styles.group, { backgroundColor: theme.backgroundElement }, style]}>
        {items.map((child, i) => (
          <Fragment key={child.key ?? i}>
            {i > 0 && (
              <View style={[styles.separator, { backgroundColor: theme.border, marginLeft: separatorInset }]} />
            )}
            {child}
          </Fragment>
        ))}
      </View>
      {footer && (
        <ThemedText type="footnote" themeColor="textSecondary" style={styles.sectionFooter}>
          {footer}
        </ThemedText>
      )}
    </View>
  );
}

/** A plain padded block inside a Section. Children are spaced like a stack (Spacing.three). */
export function SectionBody({ children, style }: { children: ReactNode; style?: ViewStyle }) {
  return <View style={[styles.body, style]}>{children}</View>;
}

type RowContentProps = {
  title: string;
  subtitle?: string;
  leading?: ReactNode;
  trailing?: ReactNode;
};

/** A row that only shows information. */
type StaticRowProps = RowContentProps & {
  onPress?: undefined;
  chevron?: never;
  accessibilityLabel?: never;
};

/** A row that does something when tapped. */
type PressableRowProps = RowContentProps & {
  onPress: () => void;
  /** Spoken instead of the title. */
  accessibilityLabel?: string;
  /** Shows a chevron: this row navigates somewhere. */
  chevron?: boolean;
};

/**
 * One row in a Section. Chevrons and accessibility labels only exist on rows
 * that can be tapped, so a static row can't promise navigation it doesn't do.
 */
export function ListRow({
  title,
  subtitle,
  leading,
  trailing,
  onPress,
  accessibilityLabel,
  chevron,
}: StaticRowProps | PressableRowProps) {
  const theme = useTheme();
  const content = (
    <View style={styles.row}>
      {leading}
      <View style={{ flex: 1, gap: 1 }}>
        <ThemedText type="body">{title}</ThemedText>
        {subtitle && (
          <ThemedText type="subheadline" themeColor="textSecondary">
            {subtitle}
          </ThemedText>
        )}
      </View>
      {trailing}
      {chevron && <Icon name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }} size={14} color={theme.textTertiary} />}
    </View>
  );
  if (!onPress) return content;
  return (
    <PressableScale
      onPress={onPress}
      pressedScale={0.985}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}>
      {content}
    </PressableScale>
  );
}

export function Icon({ name, size = 22, color }: { name: SymbolViewProps['name']; size?: number; color: ColorValue }) {
  return <SymbolView name={name} size={size} tintColor={color} />;
}

/** A rounded square icon tile, like iOS Settings rows. */
export function IconTile({ name, background }: { name: SymbolViewProps['name']; background: string }) {
  return (
    <View style={[styles.iconTile, { backgroundColor: background }]}>
      <Icon name={name} size={17} color={Brand.white} />
    </View>
  );
}

type ButtonProps = {
  label: string;
  onPress: () => void;
  /** filled: primary action. tinted: secondary. gold: brand accent. plain: text only. */
  variant?: 'filled' | 'tinted' | 'gold' | 'plain';
  size?: 'regular' | 'small';
  loading?: boolean;
  disabled?: boolean;
  accessibilityHint?: string;
};

export function Button({
  label,
  onPress,
  variant = 'filled',
  size = 'regular',
  loading,
  disabled,
  accessibilityHint,
}: ButtonProps) {
  const theme = useTheme();
  const palette = {
    filled: { bg: Brand.blue, fg: Brand.white },
    tinted: { bg: theme.tintFill, fg: theme.tint },
    gold: { bg: Brand.gold, fg: Brand.blueDark },
    plain: { bg: 'transparent', fg: theme.tint },
  }[variant];
  const inactive = disabled || loading;
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: inactive }}
      disabled={inactive}
      onPress={onPress}
      style={[
        size === 'small' ? styles.buttonSmall : styles.button,
        { backgroundColor: palette.bg },
        disabled && { opacity: 0.4 },
      ]}>
      {loading ? (
        <ActivityIndicator color={palette.fg} />
      ) : (
        <ThemedText type={size === 'small' ? 'subheadline' : 'headline'} style={{ color: palette.fg, fontWeight: 600 }}>
          {label}
        </ThemedText>
      )}
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: {
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
    paddingHorizontal: Spacing.three,
    gap: Spacing.four,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: Spacing.three,
    paddingTop: Spacing.three,
  },
  section: { gap: Spacing.two },
  sectionHeader: { paddingHorizontal: Spacing.three, letterSpacing: 0.3 },
  sectionFooter: { paddingHorizontal: Spacing.three },
  group: { borderRadius: Radius.row, overflow: 'hidden' },
  separator: { height: StyleSheet.hairlineWidth },
  body: { padding: Spacing.three, gap: Spacing.three },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    paddingHorizontal: Spacing.three,
    paddingVertical: 11,
    minHeight: 52,
  },
  iconTile: { width: 30, height: 30, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  button: {
    minHeight: 50,
    borderRadius: Radius.button,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: Spacing.four,
    paddingVertical: Spacing.two,
  },
  buttonSmall: {
    minHeight: 34,
    borderRadius: Radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: Spacing.three,
  },
});
