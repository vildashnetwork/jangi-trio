import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StatusBar, StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { api, clearSession, saveSession } from '../../src/api';

function firstParam(value) {
  return Array.isArray(value) ? value[0] : value;
}

export default function GoogleAuthCallback() {
  const params = useLocalSearchParams();
  const code = firstParam(params.code);
  const authError = firstParam(params.error);
  const state = firstParam(params.state);
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(true);
  const [continueWithEmail, setContinueWithEmail] = useState(false);
  const processed = useRef(false);

  useEffect(() => {
    if (processed.current) return undefined;
    processed.current = true;
    let active = true;

    const completeSignIn = async () => {
      try {
        const expectedState = window.sessionStorage.getItem('googleOAuthState');
        window.sessionStorage.removeItem('googleOAuthState');
        if (authError) {
          const emailRequired = authError === 'email_signin_required';
          setContinueWithEmail(emailRequired);
          setMessage(emailRequired
            ? 'This account uses email and password. Continue with email to sign in.'
            : `Google sign-in failed: ${authError}`);
          setLoading(false);
          return;
        }

        if (!state || !expectedState || expectedState !== state) {
          throw new Error('Google sign-in state did not match. Please try again.');
        }

        if (!code) throw new Error('Google did not return a login code.');

        const session = await api('/auth/google/exchange', {
          method: 'POST',
          body: JSON.stringify({ code, state }),
        });
        await clearSession();
        await saveSession({
          accessToken: session.accessToken,
          refreshToken: session.refreshToken,
          registrationToken: session.registrationToken,
          user: session.user,
        });

        if (!active) return;
        if (session.needsRegistration) router.replace('/register');
        else if (session.membershipStatus === 'pending') router.replace('/pending');
        else router.replace('/home');
      } catch (error) {
        if (active) {
          setMessage(error.message || 'Unable to complete Google sign-in.');
          setLoading(false);
        }
      }
    };

    completeSignIn();
    return () => { active = false; };
  }, [authError, code, state]);

  return (
    <View style={styles.screen}>
      <StatusBar barStyle="light-content" />
      <Text style={styles.title}>Google sign-in</Text>
      {loading ? (
        <ActivityIndicator color="#E9B44C" size="large" />
      ) : (
        <>
          <Text style={styles.message} accessibilityLiveRegion="polite">{message}</Text>
          <Pressable
            onPress={() => router.replace(continueWithEmail ? '/email-auth' : '/')}
            accessibilityRole="button"
            style={({ pressed }) => [styles.button, pressed && styles.pressed]}
          >
            <Text style={styles.buttonText}>{continueWithEmail ? 'Continue with email' : 'Return to sign in'}</Text>
          </Pressable>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 28, gap: 20, backgroundColor: '#1B0710' },
  title: { color: '#FFF6E6', fontSize: 25, fontWeight: '800', textAlign: 'center' },
  message: { color: '#C9A3AC', fontSize: 16, lineHeight: 24, maxWidth: 420, textAlign: 'center' },
  button: { minHeight: 54, minWidth: 220, alignItems: 'center', justifyContent: 'center', borderRadius: 999, paddingHorizontal: 24, backgroundColor: '#E9B44C' },
  buttonText: { color: '#1B0710', fontSize: 16, fontWeight: '800' },
  pressed: { opacity: 0.82 },
});
