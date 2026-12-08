import '@/global.css';

import { Platform } from 'react-native';

/**
 * Aggie Blue and Gold, used as the tint and accent on top of Apple-style
 * system neutrals. Official logos need University Marketing approval.
 */
export const Brand = {
  blue: '#004684',
  blueDark: '#00305C',
  gold: '#FDB927',
  white: '#FFFFFF',
  // Apple's accessible (darker) system colors, so white text on them stays legible.
  success: '#248A3D',
  warning: '#C93400',
  danger: '#D70015',
} as const;

/** iOS grouped-list neutrals, adapted for light and dark. */
export const Colors = {
  light: {
    text: '#000000',
    textSecondary: '#6C6C70',
    textTertiary: '#8E8E93',
    background: '#F2F2F7',
    backgroundElement: '#FFFFFF',
    backgroundSelected: '#E5E5EA',
    fill: 'rgba(120,120,128,0.12)',
    border: '#C6C6C8',
    tint: Brand.blue,
    tintFill: 'rgba(0,70,132,0.10)',
    successFill: 'rgba(36,138,61,0.12)',
    success: '#248A3D',
    // Chart emphasis pair, validated with the dataviz palette script (≥3:1 vs surface, ΔE 25+).
    chartEmphasis: Brand.blue,
    chartMuted: '#8E8E93',
  },
  dark: {
    text: '#FFFFFF',
    textSecondary: '#98989F',
    textTertiary: '#636366',
    background: '#000000',
    backgroundElement: '#1C1C1E',
    backgroundSelected: '#2C2C2E',
    fill: 'rgba(120,120,128,0.24)',
    border: '#38383A',
    tint: Brand.gold,
    tintFill: 'rgba(253,185,39,0.16)',
    successFill: 'rgba(48,209,88,0.16)',
    success: '#30D158',
    chartEmphasis: Brand.gold,
    chartMuted: '#7C7C80',
  },
} as const;

export type ThemeColor = keyof typeof Colors.light & keyof typeof Colors.dark;

export const Fonts = Platform.select({
  ios: { sans: 'system-ui', serif: 'ui-serif', rounded: 'ui-rounded', mono: 'ui-monospace' },
  default: { sans: 'normal', serif: 'serif', rounded: 'normal', mono: 'monospace' },
  web: {
    sans: 'var(--font-display)',
    serif: 'var(--font-serif)',
    rounded: 'var(--font-rounded)',
    mono: 'var(--font-mono)',
  },
});

/**
 * Apple's text styles. Tracking is size-specific: large text is tightened,
 * small text opened up slightly. Leading gets relatively tighter as size grows.
 */
export const Type = {
  largeTitle: { fontSize: 34, lineHeight: 40, fontWeight: 700, letterSpacing: -0.7 },
  title1: { fontSize: 28, lineHeight: 34, fontWeight: 700, letterSpacing: -0.5 },
  title2: { fontSize: 22, lineHeight: 28, fontWeight: 700, letterSpacing: -0.35 },
  title3: { fontSize: 20, lineHeight: 25, fontWeight: 600, letterSpacing: -0.3 },
  headline: { fontSize: 17, lineHeight: 22, fontWeight: 600, letterSpacing: -0.2 },
  body: { fontSize: 17, lineHeight: 23, fontWeight: 400, letterSpacing: -0.2 },
  callout: { fontSize: 16, lineHeight: 21, fontWeight: 400, letterSpacing: -0.15 },
  subheadline: { fontSize: 15, lineHeight: 20, fontWeight: 400, letterSpacing: -0.1 },
  footnote: { fontSize: 13, lineHeight: 18, fontWeight: 400, letterSpacing: 0 },
  caption: { fontSize: 12, lineHeight: 16, fontWeight: 500, letterSpacing: 0.1 },
  /** Small caps-style section label: positive tracking for legibility. */
  overline: { fontSize: 12, lineHeight: 16, fontWeight: 600, letterSpacing: 0.6, textTransform: 'uppercase' },
} as const;

export type TypeStyle = keyof typeof Type;

/** 4-pt grid. */
export const Spacing = {
  half: 2,
  one: 4,
  two: 8,
  three: 16,
  four: 24,
  five: 32,
  six: 64,
} as const;

export const Radius = { card: 22, row: 14, button: 14, pill: 999 } as const;

export const MaxContentWidth = 640;

/** Fixed so screens can pad their scroll content under the translucent tab bar. */
export const TabBarHeight = 56;
