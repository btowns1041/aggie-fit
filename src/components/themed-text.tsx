import { Text, type TextProps } from 'react-native';

import { Type, type ThemeColor, type TypeStyle } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

export type ThemedTextProps = TextProps & {
  type?: TypeStyle;
  themeColor?: ThemeColor;
};

/** Text in one of Apple's text styles. Respects the user's text-size setting. */
export function ThemedText({ style, type = 'body', themeColor, ...rest }: ThemedTextProps) {
  const theme = useTheme();
  return <Text style={[Type[type], { color: theme[themeColor ?? 'text'] }, style]} {...rest} />;
}
