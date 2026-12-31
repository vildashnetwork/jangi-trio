import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { Stack, useRouter, useSegments } from 'expo-router';
import * as Notifications from 'expo-notifications';
import * as LocalAuthentication from 'expo-local-authentication';
import { Ionicons } from '@expo/vector-icons';
import AppHeader from '../src/app-header';
import { getSession, getStoredItem } from '../src/api';
import { ThemeProvider, useAppTheme } from '../src/theme';
import { CelebrationProvider } from '../src/celebration';

function AppShell({ locked, unlockError, onUnlock }) {
  const segments = useSegments();
  const router = useRouter();
  const { colors } = useAppTheme();
  const currentRoute = segments[segments.length - 1];
  const showHeader = segments.includes('(tabs)') || currentRoute === 'jangi-admin' || currentRoute === 'jangi-draw' || currentRoute === 'gallery' || currentRoute === 'minutes';
  useEffect(() => {
    const subscription = Notifications.addNotificationResponseReceivedListener((response) => {
      const { kind } = response.notification.request.content.data || {};
      if (kind === 'chat_message') router.push('/(tabs)/activities');
    });
    return () => subscription.remove();
  }, [router]);

  if (locked) {
    return (
      <View style={[styles.lockScreen, { backgroundColor: colors.background }]}>
        <View style={[styles.lockIcon, { backgroundColor: `${colors.accent}18` }]}>
          <Ionicons name="finger-print" size={54} color={colors.accent} />
        </View>
        <Text style={[styles.lockTitle, { color: colors.text }]}>Unlock Jangi Management</Text>
        <Text style={[styles.lockDescription, { color: colors.muted }]}>
          Verify with your device biometrics to access the app.
        </Text>
        {unlockError ? <Text style={[styles.lockError, { color: colors.danger }]}>{unlockError}</Text> : null}
        <Pressable
          onPress={onUnlock}
          accessibilityRole="button"
          accessibilityLabel="Unlock with biometrics"
          style={({ pressed }) => [styles.unlockButton, { backgroundColor: colors.accent }, pressed && styles.unlockPressed]}
        >
          <Ionicons name="finger-print" size={21} color={colors.background} />
          <Text style={[styles.unlockButtonText, { color: colors.background }]}>Unlock with biometrics</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <AppHeader visible={showHeader} />
      <Stack screenOptions={{ headerShown: false }} />
    </View>
  );
}

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

export default function Layout() {
  const [ready, setReady] = useState(false);
  const [locked, setLocked] = useState(false);
  const [unlockError, setUnlockError] = useState('');
  const authInProgress = useRef(false);
  const pendingUnlock = useRef(false);
  const backgroundCheck = useRef(Promise.resolve());
  const appState = useRef(AppState.currentState);

  const unlock = useCallback(async () => {
    if (authInProgress.current) return;
    authInProgress.current = true;
    setLocked(true);
    setUnlockError('');
    try {
      const result = await LocalAuthentication.authenticateAsync({
        promptMessage: 'Unlock Jangi Management',
        disableDeviceFallback: true,
        ...(Platform.OS === 'android' ? { biometricsSecurityLevel: 'strong' } : {}),
      });
      if (result.success) {
        pendingUnlock.current = false;
        setLocked(false);
      } else {
        setUnlockError('Biometric verification is required to continue.');
      }
    } catch {
      setUnlockError('Biometric verification is unavailable. Access remains locked.');
    } finally {
      authInProgress.current = false;
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [session, enabled] = await Promise.all([getSession(), getStoredItem('biometricEnabled')]);
        if (!active) return;
        const shouldLock = Platform.OS !== 'web' && Boolean(session.accessToken) && enabled === 'true';
        setLocked(shouldLock);
        setReady(true);
        if (shouldLock) await unlock();
      } catch {
        if (active) setReady(true);
      }
    })();
    return () => { active = false; };
  }, [unlock]);

  useEffect(() => {
    if (Platform.OS === 'web') return undefined;
    const subscription = AppState.addEventListener('change', (nextState) => {
      const previousState = appState.current;
      appState.current = nextState;
      if (authInProgress.current) return;

      if (nextState === 'background') {
        backgroundCheck.current = Promise.all([getSession(), getStoredItem('biometricEnabled')])
          .then(([session, enabled]) => {
            if (session.accessToken && enabled === 'true') {
              pendingUnlock.current = true;
              setLocked(true);
            }
          })
          .catch(() => {
            setUnlockError('Unable to verify app lock settings. Access remains locked.');
            setLocked(true);
          });
      } else if (nextState === 'active' && previousState === 'background') {
        backgroundCheck.current.then(() => {
          if (pendingUnlock.current && !authInProgress.current) unlock();
        });
      }
    });
    return () => subscription.remove();
  }, [unlock]);

  if (!ready) return null;
  return (
    <ThemeProvider>
      <CelebrationProvider>
        <AppShell locked={locked} unlockError={unlockError} onUnlock={unlock} />
      </CelebrationProvider>
    </ThemeProvider>
  );
}

const styles = StyleSheet.create({
  lockScreen: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 28 },
  lockIcon: { width: 100, height: 100, borderRadius: 32, alignItems: 'center', justifyContent: 'center', marginBottom: 24 },
  lockTitle: { fontSize: 24, fontWeight: '900', textAlign: 'center' },
  lockDescription: { fontSize: 14, lineHeight: 21, textAlign: 'center', marginTop: 9, maxWidth: 300 },
  lockError: { fontSize: 13, lineHeight: 19, textAlign: 'center', marginTop: 18 },
  unlockButton: { minHeight: 50, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 9, borderRadius: 14, paddingHorizontal: 20, marginTop: 24 },
  unlockButtonText: { fontSize: 14, fontWeight: '900' },
  unlockPressed: { opacity: 0.82, transform: [{ scale: 0.99 }] },
});
