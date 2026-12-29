import React, { useEffect, useState } from 'react';
import { Platform } from 'react-native';
import { Stack } from 'expo-router';
import * as LocalAuthentication from 'expo-local-authentication';
import { getSession, getStoredItem } from '../src/api';

export default function Layout() {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    (async () => {
      const session = await getSession();
      if (session.accessToken && Platform.OS !== 'web') {
        const enabled = await getStoredItem('biometricEnabled');
        if (enabled === 'true') {
          const types = await LocalAuthentication.supportedAuthenticationTypesAsync();
          if (types.length) await LocalAuthentication.authenticateAsync({ promptMessage: 'Unlock Jangi Management' });
        }
      }
      setReady(true);
    })();
  }, []);

  if (!ready) return null;
  return <Stack screenOptions={{ headerShown: false }} />;
}
