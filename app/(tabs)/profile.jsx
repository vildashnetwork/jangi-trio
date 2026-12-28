import React, { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { router } from 'expo-router';
import * as LocalAuthentication from 'expo-local-authentication';
import * as SecureStore from 'expo-secure-store';
import { clearSession, getSession } from '../../src/api';
import { Card, PrimaryButton } from '../../src/components';
import { palette } from '../../src/theme';

export default function Profile() {
  const [session, setSession] = useState(null);
  const [biometricEnabled, setBiometricEnabled] = useState(false);
  const [available, setAvailable] = useState(false);

  useEffect(() => {
    getSession().then(setSession);
    SecureStore.getItemAsync('biometricEnabled').then((value) => setBiometricEnabled(value === 'true'));
    LocalAuthentication.hasHardwareAsync().then(setAvailable);
  }, []);

  const toggleBiometric = async (value) => {
    if (value) {
      const result = await LocalAuthentication.authenticateAsync({ promptMessage: 'Confirm biometric setup' });
      if (!result.success) return;
    }
    setBiometricEnabled(value);
    await SecureStore.setItemAsync('biometricEnabled', value ? 'true' : 'false');
  };

  const signOut = async () => {
    await clearSession();
    router.replace('/');
  };

  return (
    <ScrollView style={styles.page} contentContainerStyle={styles.content}>
      <Text style={styles.title}>Profile</Text>
      <Card>
        <Text style={styles.name}>{session?.user?.name || 'Member'}</Text>
        <Text style={styles.muted}>{session?.user?.email}</Text>
      </Card>
      <Card style={styles.setting}>
        <View>
          <Text style={styles.settingTitle}>Biometric unlock</Text>
          <Text style={styles.muted}>{available ? 'Use your device security' : 'Not available on this device'}</Text>
        </View>
        <Switch value={biometricEnabled} onValueChange={toggleBiometric} disabled={!available} trackColor={{ true: palette.rose }} thumbColor={palette.surface} />
      </Card>
      <PrimaryButton label="Sign out" onPress={signOut} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: palette.cream },
  content: { padding: 20, gap: 12, paddingBottom: 100 },
  title: { color: palette.ink, fontSize: 32, fontWeight: '800', marginTop: 38 },
  name: { color: palette.ink, fontSize: 20, fontWeight: '800' },
  muted: { color: palette.muted },
  setting: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  settingTitle: { color: palette.ink, fontWeight: '800', marginBottom: 4 },
});
