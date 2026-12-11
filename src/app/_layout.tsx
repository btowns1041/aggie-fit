import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { useColorScheme } from 'react-native';

import { ConfigErrorScreen } from '@/components/config-error';
import { dataConfig, isStaffRole, SessionProvider, useSession } from '@/data/repo-context';

SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const colorScheme = useColorScheme();

  useEffect(() => {
    SplashScreen.hideAsync();
  }, []);

  return (
    <ThemeProvider value={colorScheme === 'dark' ? DarkTheme : DefaultTheme}>
      <StatusBar style="auto" />
      {dataConfig.ok ? (
        <SessionProvider config={dataConfig}>
          <AppStack />
        </SessionProvider>
      ) : (
        // A misconfigured build stops here instead of falling back to demo data.
        <ConfigErrorScreen problem={dataConfig.problem} fix={dataConfig.fix} />
      )}
    </ThemeProvider>
  );
}

function AppStack() {
  const { config, member } = useSession();
  const demo = config.mode === 'demo';
  const role = member?.role;
  const staff = isStaffRole(role);

  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="index" />
      <Stack.Protected guard={!demo}>
        <Stack.Screen name="sign-in" />
      </Stack.Protected>
      <Stack.Protected guard={!!member && role !== 'kiosk'}>
        <Stack.Screen name="(student)" />
      </Stack.Protected>
      {/* The kiosk records check-ins: demo, or a signed-in kiosk / staff / admin account. */}
      <Stack.Protected guard={demo || role === 'kiosk' || staff}>
        <Stack.Screen name="kiosk" options={{ gestureEnabled: false }} />
      </Stack.Protected>
      {/*
        Staff dashboard: by role in both modes. The demo signs in as its staff
        persona; in Supabase mode staff_overview() checks is_staff() again.
      */}
      <Stack.Protected guard={staff}>
        <Stack.Screen name="staff" />
      </Stack.Protected>
    </Stack>
  );
}
