import { Stack, router, useSegments } from 'expo-router';
import { StatusBar } from 'react-native';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { ThemeProvider } from '@/context/ThemeContext';
import { AuthProvider, useAuth } from '@/context/AuthContext';
import { CartProvider } from '@/context/CartContext';
import { AddressProvider } from '@/context/AddressContext';
import { StateProvider } from '@/context/StateContext';
import { PaystackProvider } from 'react-native-paystack-webview';
import {
  useFonts,
  PlusJakartaSans_400Regular,
  PlusJakartaSans_500Medium,
  PlusJakartaSans_600SemiBold,
  PlusJakartaSans_700Bold,
  PlusJakartaSans_800ExtraBold,
} from '@expo-google-fonts/plus-jakarta-sans';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect } from 'react';
import { usePushNotifications } from '@/hooks/usePushNotifications';
import { setOnUnauthorized } from '@/services/api';
import { reportError } from '@/services/errorReporting';
import { initAnalytics, trackScreen } from '@/services/analytics';
import { UpdateGate } from '@/components/UpdateGate';
import { AgeConsentSheet } from '@/components/AgeConsentSheet';
import { TourProvider } from '@/components/tour/TourProvider';

SplashScreen.preventAutoHideAsync();

// Catches uncaught JS exceptions outside React render (async callbacks, timers) —
// ErrorBoundary only catches render-time errors. Installed once at module load,
// before any component mounts. Re-throws to the original handler so existing
// crash/dev-redbox behavior is unchanged.
const globalErrorUtils = (global as unknown as {
  ErrorUtils?: { setGlobalHandler: (cb: (error: Error, isFatal?: boolean) => void) => void; getGlobalHandler: () => (error: Error, isFatal?: boolean) => void };
}).ErrorUtils;
if (globalErrorUtils) {
  const originalHandler = globalErrorUtils.getGlobalHandler();
  globalErrorUtils.setGlobalHandler((error, isFatal) => {
    reportError(error, { source: 'global', context: { isFatal } });
    originalHandler(error, isFatal);
  });
}

function AppContent() {
  usePushNotifications();
  const { loading: authLoading, logout } = useAuth();

  // Route pattern (e.g. "(customer)/vendor/[id]"), not the concrete path — keeps ids out
  // of analytics and screen names low-cardinality enough to aggregate.
  const screen = useSegments().join('/');
  useEffect(() => { void initAnalytics(); }, []);
  useEffect(() => { if (screen) trackScreen(screen); }, [screen]);

  useEffect(() => {
    // When api.ts exhausts the refresh token, clear auth state and send to login.
    // Avoid redirect while the app is still mounting.
    let mounted = true;

    setOnUnauthorized(() => {
      if (!mounted) return;
      void logout();
    });

    return () => {
      mounted = false;
    };
  }, [logout, router]);

  useEffect(() => {
    if (!authLoading) SplashScreen.hideAsync();
  }, [authLoading]);

  if (authLoading) return null;

  return (
    <>
      <StatusBar translucent backgroundColor="transparent" />
      <UpdateGate />
      <AgeConsentSheet />
      <TourProvider>
      <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="index" />
      <Stack.Screen name="onboarding" />
      <Stack.Screen name="role-select" />
      <Stack.Screen name="login" />
      <Stack.Screen name="register" />
      <Stack.Screen name="verify-otp" />
      <Stack.Screen name="register-success" />
      <Stack.Screen name="(customer)" />
      <Stack.Screen name="(vendor)" />
      <Stack.Screen name="(rider)" />
      <Stack.Screen name="(company)" />
    </Stack>
      </TourProvider>
    </>
  );
}

export default function RootLayout() {
  const [fontsLoaded] = useFonts({
    PlusJakartaSans_400Regular,
    PlusJakartaSans_500Medium,
    PlusJakartaSans_600SemiBold,
    PlusJakartaSans_700Bold,
    PlusJakartaSans_800ExtraBold,
  });

  if (!fontsLoaded) return null;

  return (
    <ErrorBoundary>
      <ThemeProvider>
        <AuthProvider>
          <CartProvider>
            <AddressProvider>
              <StateProvider>
                <PaystackProvider publicKey={process.env.EXPO_PUBLIC_PAYSTACK_PUBLIC_KEY as string}>
                  <AppContent />
                </PaystackProvider>
              </StateProvider>
            </AddressProvider>
          </CartProvider>
        </AuthProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}
