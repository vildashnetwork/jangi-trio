import React, { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import * as AuthSession from 'expo-auth-session';
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import { PrimaryButton, Card } from '../src/components';
import { palette } from '../src/theme';
import { api, getSession, saveSession } from '../src/api';
import { appConfig } from '../src/config';

WebBrowser.maybeCompleteAuthSession();

export default function Onboarding() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    (async () => {
      const session = await getSession();
      if (session.accessToken && session.user?.status !== 'pending') router.replace('/home');
    })();
  }, []);

  const signIn = async () => {
    setLoading(true);
    setError('');
    try {
      const redirectUri = appConfig.googleRedirectUri;
      const stateRequestConfig = {
        clientId: 'jangi-mobile',
        redirectUri,
        responseType: AuthSession.ResponseType.Code,
        scopes: [],
        usePKCE: false,
      };
      const state = Array.from({ length: 4 }, () => new AuthSession.AuthRequest(stateRequestConfig).state).join('');
      const start = await api(`/auth/google/start?state=${encodeURIComponent(state)}`);
      const result = await WebBrowser.openAuthSessionAsync(start.authorizationUrl, redirectUri);
      if (result.type !== 'success' || !result.url) return;

      const callback = Linking.parse(result.url);
      const params = callback.queryParams || {};
      if (params.state !== state) throw new Error('Google sign-in state did not match');
      if (params.error) throw new Error(`Google sign-in failed: ${params.error}`);
      if (typeof params.code !== 'string') throw new Error('Google did not return a login code');

      const session = await api('/auth/google/exchange', {
        method: 'POST',
        body: JSON.stringify({ code: params.code, state }),
      });
      await saveSession({
        accessToken: session.accessToken,
        refreshToken: session.refreshToken,
        registrationToken: session.registrationToken,
        user: session.user,
      });
      if (session.needsRegistration) router.replace('/register');
      else if (session.membershipStatus === 'pending') router.replace('/pending');
      else router.replace('/home');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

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
      <PrimaryButton label="Continue with Google" loading={loading} onPress={signIn} />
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
