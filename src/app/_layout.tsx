import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { useColorScheme } from 'react-native';

import { ConfigErrorScreen } from '@/components/config-error';
import { dataConfig, SessionProvider, useSession } from '@/data/repo-context';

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

  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="index" />
      <Stack.Protected guard={!demo}>
        <Stack.Screen name="sign-in" />
      </Stack.Protected>
      <Stack.Protected guard={!!member && role !== 'kiosk'}>
        <Stack.Screen name="(student)" />
      </Stack.Protected>
      {/* The kiosk records check-ins: demo, or a signed-in kiosk / staff account. */}
      <Stack.Protected guard={demo || role === 'kiosk' || role === 'staff'}>
        <Stack.Screen name="kiosk" options={{ gestureEnabled: false }} />
      </Stack.Protected>
    </Stack>
  );
}
