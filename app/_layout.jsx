import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { Stack, useRouter, useSegments } from 'expo-router';
import * as Notifications from 'expo-notifications';
import * as LocalAuthentication from 'expo-local-authentication';
import { Ionicons } from '@expo/vector-icons';
import AppHeader from '../src/app-header';
import { api, clearSession, getSession, getStoredItem, setStoredItem } from '../src/api';
import { authenticateWebBiometric, disableWebBiometric } from '../src/web-biometric';
import { ThemeProvider, useAppTheme } from '../src/theme';
import { CelebrationProvider } from '../src/celebration';
import { ChatCallProvider } from '../src/chat-call-manager';
import PwaInstallPrompt from '../src/pwa-install-prompt';

function AppShell({ locked, unlockError, onUnlock, onSignOut }) {
  const segments = useSegments();
  const router = useRouter();
  const { colors } = useAppTheme();
  const routeKey = segments.join('/') || 'index';
  const routeName = routeKey.split('/').pop();
  const [checkedRoute, setCheckedRoute] = useState(null);
  const currentRoute = segments[segments.length - 1];
  const showHeader = segments.includes('(tabs)') || currentRoute === 'jangi-admin' || currentRoute === 'jangi-draw' || currentRoute === 'gallery' || currentRoute === 'minutes';
  const signOut = async () => {
    if (await onSignOut()) router.replace('/');
  };
  useEffect(() => {
    let active = true;
    const isAuthRoute = ['email-auth', 'password-reset'].includes(routeName)
      || routeKey === 'auth/callback';
    const isPublicRoute = ['index', 'email-auth', 'password-reset'].includes(routeName)
      || routeKey === 'auth/callback';
    getSession().then(async (session) => {
      if (!active) return;
      const hasSession = Boolean(session.accessToken);
      let destination;

      if (routeName === 'register' && !session.registrationToken) {
        destination = hasSession ? '/home' : '/';
      } else if (!hasSession && !isPublicRoute && routeName !== 'register') {
        destination = '/';
      } else if (
        hasSession
        && session.user?.status === 'pending'
        && !['pending', 'register'].includes(routeName)
        && !isAuthRoute
      ) {
        destination = '/pending';
      } else if (hasSession && session.user?.status !== 'pending' && routeName === 'index') {
        await api('/auth/me');
        if (!active) return;
        destination = '/home';
      } else if (hasSession && session.user?.status !== 'pending' && routeName === 'pending') {
        destination = '/home';
      }

      setCheckedRoute(routeKey);
      if (destination) router.replace(destination);
    }).catch((error) => {
      if (!active) return;
      console.error('Unable to verify the current route session:', error);
      setCheckedRoute(routeKey);
      if (!isPublicRoute) router.replace('/');
    });
    return () => { active = false; };
  }, [routeKey, routeName, router]);
  useEffect(() => {
    const subscription = Notifications.addNotificationResponseReceivedListener((response) => {
      const { kind, url } = response.notification.request.content.data || {};
      const routeByPath = {
        '/activities': '/(tabs)/activities',
        '/jangi': '/(tabs)/jangi',
        '/savings': '/(tabs)/savings',
        '/minutes': '/minutes',
      };
      const destination = typeof url === 'string' ? routeByPath[url] : null;
      if (typeof destination === 'string') {
        router.push(destination);
      } else if (kind === 'chat_message' || kind === 'incoming_call') {
        router.push('/(tabs)/activities');
      }
    });
    return () => subscription.remove();
  }, [router]);

  if (locked) {
    return (
      <>
        <View style={[styles.lockScreen, { backgroundColor: colors.background }]}>
          <View style={[styles.lockIcon, { backgroundColor: `${colors.accent}18` }]}>
            <Ionicons name={Platform.OS === 'web' ? 'scan-outline' : 'finger-print'} size={54} color={colors.accent} />
          </View>
          <Text style={[styles.lockTitle, { color: colors.text }]}>Unlock Jangi Management</Text>
          <Text style={[styles.lockDescription, { color: colors.muted }]}>
            {Platform.OS === 'web'
              ? 'Face ID is used first when supported. Your device controls fallback, such as a PIN; your face data stays on your device.'
              : 'Verify with your device biometrics to access the app.'}
          </Text>
          {unlockError ? <Text style={[styles.lockError, { color: colors.danger }]}>{unlockError}</Text> : null}
          <Pressable
            onPress={onUnlock}
            accessibilityRole="button"
            accessibilityLabel={Platform.OS === 'web' ? 'Unlock with device passkey' : 'Unlock with biometrics'}
            style={({ pressed }) => [styles.unlockButton, { backgroundColor: colors.accent }, pressed && styles.unlockPressed]}
          >
            <Ionicons name={Platform.OS === 'web' ? 'scan-outline' : 'finger-print'} size={21} color={colors.background} />
            <Text style={[styles.unlockButtonText, { color: colors.background }]}>
              {Platform.OS === 'web' ? 'Unlock with device passkey' : 'Unlock with biometrics'}
            </Text>
          </Pressable>
          {Platform.OS === 'web' ? (
            <Pressable onPress={signOut} accessibilityRole="button" style={styles.signOutButton}>
              <Text style={[styles.signOutText, { color: colors.muted }]}>Sign out and reset passkey</Text>
            </Pressable>
          ) : null}
        </View>
        <PwaInstallPrompt />
      </>
    );
  }

  if (checkedRoute !== routeKey) return null;

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <AppHeader visible={showHeader} />
      <Stack screenOptions={{ headerShown: false }} />
      <PwaInstallPrompt />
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
      const verified = Platform.OS === 'web'
        ? await authenticateWebBiometric()
        : (await LocalAuthentication.authenticateAsync({
          promptMessage: 'Unlock Jangi Management',
          disableDeviceFallback: true,
          ...(Platform.OS === 'android' ? { biometricsSecurityLevel: 'strong' } : {}),
        })).success;
      if (verified) {
        pendingUnlock.current = false;
        setLocked(false);
      } else {
        setUnlockError('Biometric verification is required to continue.');
      }
    } catch (error) {
      setUnlockError(Platform.OS === 'web'
        ? error.message || 'Device passkey verification failed. Access remains locked.'
        : 'Biometric verification is unavailable. Access remains locked.');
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
        const shouldLock = Boolean(session.accessToken) && enabled === 'true';
        setLocked(shouldLock);
        setReady(true);
        if (shouldLock) await unlock();
      } catch {
        if (active) setReady(true);
      }
    })();
    return () => { active = false; };
  }, [unlock]);

  const signOutFromLock = useCallback(async () => {
    try {
      await clearSession();
      if (Platform.OS === 'web') {
        await setStoredItem('biometricEnabled', 'false');
        await disableWebBiometric();
      }
      pendingUnlock.current = false;
      setLocked(false);
      return true;
    } catch (error) {
      setUnlockError(error.message || 'Unable to sign out. Please try again.');
      return false;
    }
  }, []);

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

  useEffect(() => {
    if (Platform.OS !== 'web') return undefined;
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        backgroundCheck.current = Promise.all([getSession(), getStoredItem('biometricEnabled')])
          .then(([session, enabled]) => {
            if (session.accessToken && enabled === 'true') {
              pendingUnlock.current = true;
              setLocked(true);
              if (document.visibilityState === 'visible' && !authInProgress.current) unlock();
            }
          })
          .catch(() => {
            setUnlockError('Unable to verify app lock settings. Access remains locked.');
            setLocked(true);
          });
      } else if (document.visibilityState === 'visible' && pendingUnlock.current) {
        backgroundCheck.current.then(() => {
          if (pendingUnlock.current && !authInProgress.current) unlock();
        });
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [unlock]);

  if (!ready) return null;
  return (
    <ThemeProvider>
      <CelebrationProvider>
        <ChatCallProvider locked={locked}>
          <AppShell locked={locked} unlockError={unlockError} onUnlock={unlock} onSignOut={signOutFromLock} />
        </ChatCallProvider>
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
  signOutButton: { padding: 14, marginTop: 8 },
  signOutText: { fontSize: 13, fontWeight: '700' },
});
