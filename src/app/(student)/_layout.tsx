import { Redirect, Tabs } from 'expo-router';
import { StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Material } from '@/components/motion';
import { Icon } from '@/components/ui';
import { TabBarHeight } from '@/constants/theme';
import { useSession } from '@/data/repo-context';
import { useTheme } from '@/hooks/use-theme';

export default function StudentLayout() {
  const { member } = useSession();
  const theme = useTheme();
  const insets = useSafeAreaInsets();

  if (!member) return <Redirect href="/" />;

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: theme.tint,
        tabBarInactiveTintColor: theme.textTertiary,
        tabBarLabelStyle: { fontSize: 10, fontWeight: 600, letterSpacing: 0.1 },
        // Translucent bar: content scrolls underneath it.
        tabBarStyle: {
          position: 'absolute',
          height: TabBarHeight + insets.bottom,
          borderTopWidth: StyleSheet.hairlineWidth,
          borderTopColor: theme.border,
          backgroundColor: 'transparent',
          elevation: 0,
        },
        tabBarBackground: () => <Material style={StyleSheet.absoluteFill} />,
      }}>
      <Tabs.Screen
        name="index"
        options={{
          title: 'Today',
          tabBarIcon: ({ color }) => (
            <Icon name={{ ios: 'figure.strengthtraining.traditional', android: 'fitness_center', web: 'fitness_center' }} color={color} size={24} />
          ),
        }}
      />
      <Tabs.Screen
        name="classes"
        options={{
          title: 'Classes',
          tabBarIcon: ({ color }) => (
            <Icon name={{ ios: 'calendar', android: 'event', web: 'event' }} color={color} size={24} />
          ),
        }}
      />
      <Tabs.Screen
        name="card"
        options={{
          title: 'Check-In',
          tabBarIcon: ({ color }) => (
            <Icon name={{ ios: 'qrcode', android: 'qr_code_2', web: 'qr_code_2' }} color={color} size={24} />
          ),
        }}
      />
    </Tabs>
  );
}
