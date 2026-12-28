import React, { useEffect, useState } from 'react';
import { Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import * as Google from 'expo-auth-session/providers/google';
import { PrimaryButton, Card } from '../src/components';
import { palette } from '../src/theme';
import { api, getSession, saveSession } from '../src/api';

WebBrowser.maybeCompleteAuthSession();

export default function Onboarding() {
  const clientIds = {
    iosClientId: process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID,
    androidClientId: process.env.EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID,
    webClientId: process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID,
  };
  const platformClientId = Platform.OS === 'android'
    ? clientIds.androidClientId
    : Platform.OS === 'ios'
      ? clientIds.iosClientId
      : clientIds.webClientId;

  if (!platformClientId) {
    return <GoogleSetupRequired />;
  }

  return <GoogleOnboarding clientIds={clientIds} />;
}

function GoogleSetupRequired() {
  return (
    <ScrollView contentContainerStyle={styles.page}>
      <View style={styles.brandMark}><Text style={styles.brandText}>J</Text></View>
      <Text style={styles.kicker}>PRIVATE MEMBER CIRCLE</Text>
      <Text style={styles.title}>Grow together,{'\n'}with clarity.</Text>
      <Card style={styles.featureCard}>
        <Text style={styles.featureTitle}>Google sign-in needs setup</Text>
        <Text style={styles.featureText}>
          Add an OAuth client ID for {Platform.OS} to mobile/.env, then restart Expo with its cache cleared.
          The ID must be created for this app in Google Cloud Console.
        </Text>
      </Card>
    </ScrollView>
  );
}

function GoogleOnboarding({ clientIds }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [request, response, promptAsync] = Google.useAuthRequest(clientIds);

  useEffect(() => {
    (async () => {
      const session = await getSession();
      if (session.accessToken && session.user?.status !== 'pending') router.replace('/home');
    })();
  }, []);

  useEffect(() => {
    if (response?.type !== 'success') return;
    (async () => {
      setLoading(true);
      setError('');
      try {
        const idToken = response.authentication?.idToken;
        const result = await api('/auth/google', { method: 'POST', body: JSON.stringify({ idToken }) });
        await saveSession({ idToken, user: result.user });
        if (result.needsRegistration) router.replace('/register');
        else if (result.membershipStatus === 'pending') router.replace('/pending');
        else {
          await saveSession({ accessToken: result.accessToken, refreshToken: result.refreshToken, user: result.user });
          router.replace('/home');
        }
      } catch (err) {
        setError(err.message);
      } finally {
        setLoading(false);
      }
    })();
  }, [response]);

  return (
    <ScrollView contentContainerStyle={styles.page}>
      <View style={styles.brandMark}><Text style={styles.brandText}>J</Text></View>
      <Text style={styles.kicker}>PRIVATE MEMBER CIRCLE</Text>
      <Text style={styles.title}>Grow together,{'\n'}with clarity.</Text>
      <Text style={styles.subtitle}>Jangi and savings records in one secure, beautifully simple place.</Text>
      <Card style={styles.featureCard}>
        <Text style={styles.featureTitle}>Private access</Text>
        <Text style={styles.featureText}>New accounts require invitation and administrator approval.</Text>
      </Card>
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <PrimaryButton label="Continue with Google" loading={loading} disabled={!request} onPress={() => promptAsync()} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flexGrow: 1, backgroundColor: palette.cream, padding: 24, justifyContent: 'center', gap: 18 },
  brandMark: { width: 72, height: 72, borderRadius: 36, backgroundColor: palette.burgundy, alignItems: 'center', justifyContent: 'center' },
  brandText: { color: '#fff', fontSize: 38, fontWeight: '800' },
  kicker: { color: palette.plum, letterSpacing: 2, fontWeight: '800', fontSize: 12 },
  title: { color: palette.ink, fontSize: 38, lineHeight: 44, fontWeight: '800' },
  subtitle: { color: palette.muted, fontSize: 16, lineHeight: 24 },
  featureCard: { marginVertical: 8 },
  featureTitle: { color: palette.ink, fontWeight: '800', fontSize: 17 },
  featureText: { color: palette.muted, lineHeight: 21, marginTop: 6 },
  error: { color: palette.danger, textAlign: 'center' },
});
