import React, { useState } from 'react';
import {
  ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView,
  StatusBar, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { api } from '../src/api';
import { useAppTheme } from '../src/theme';

export default function PasswordReset() {
  const { token } = useLocalSearchParams();
  const resetToken = Array.isArray(token) ? token[0] : token;
  const { colors } = useAppTheme();
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [loading, setLoading] = useState(false);
  const [complete, setComplete] = useState(false);
  const [error, setError] = useState('');

  const submit = async () => {
    setError('');
    if (!resetToken) {
      setError('This reset link is invalid or has expired. Request a new one.');
      return;
    }
    if (password.length < 8) {
      setError('Your password must be at least 8 characters.');
      return;
    }
    if (password !== confirmation) {
      setError('The passwords do not match.');
      return;
    }

    setLoading(true);
    try {
      await api('/auth/email/reset-password', {
        method: 'POST',
        body: JSON.stringify({ token: resetToken, newPassword: password }),
      });
      setComplete(true);
    } catch (requestError) {
      setError(requestError.message || 'Password could not be reset. Request a new link and try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={[styles.screen, { backgroundColor: colors.background }]}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      <StatusBar barStyle={colors.background === '#0D0610' ? 'light-content' : 'dark-content'} />
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <Text style={[styles.eyebrow, { color: colors.accent }]}>ACCOUNT SECURITY</Text>
          <Text style={[styles.title, { color: colors.text }]}>Choose a new password</Text>
          <Text style={[styles.description, { color: colors.muted }]}>
            Use at least 8 characters. This reset link can only be used once.
          </Text>

          {complete ? (
            <>
              <Text style={[styles.success, { color: colors.success || '#2E9D65' }]}>
                Your password has been reset. Sign in with your new password.
              </Text>
              <Pressable
                onPress={() => router.replace('/email-auth')}
                accessibilityRole="button"
                style={[styles.button, { backgroundColor: colors.accent }]}
              >
                <Text style={[styles.buttonText, { color: colors.background }]}>Back to sign in</Text>
              </Pressable>
            </>
          ) : (
            <>
              <TextInput
                value={password}
                onChangeText={setPassword}
                placeholder="New password"
                placeholderTextColor={colors.muted}
                secureTextEntry
                autoCapitalize="none"
                autoComplete="new-password"
                textContentType="newPassword"
                accessibilityLabel="New password"
                style={[styles.input, { color: colors.text, borderColor: colors.border }]}
              />
              <TextInput
                value={confirmation}
                onChangeText={setConfirmation}
                placeholder="Confirm new password"
                placeholderTextColor={colors.muted}
                secureTextEntry
                autoCapitalize="none"
                autoComplete="new-password"
                textContentType="newPassword"
                accessibilityLabel="Confirm new password"
                onSubmitEditing={submit}
                style={[styles.input, { color: colors.text, borderColor: colors.border }]}
              />
              {error ? <Text style={[styles.error, { color: colors.danger }]} accessibilityLiveRegion="polite">{error}</Text> : null}
              <Pressable
                onPress={submit}
                disabled={loading}
                accessibilityRole="button"
                accessibilityState={{ disabled: loading, busy: loading }}
                style={[styles.button, { backgroundColor: colors.accent, opacity: loading ? 0.65 : 1 }]}
              >
                {loading
                  ? <ActivityIndicator color={colors.background} />
                  : <Text style={[styles.buttonText, { color: colors.background }]}>Reset password</Text>}
              </Pressable>
            </>
          )}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { flexGrow: 1, justifyContent: 'center', padding: 24 },
  card: { width: '100%', maxWidth: 460, alignSelf: 'center', padding: 24, borderRadius: 24, borderWidth: 1, gap: 14 },
  eyebrow: { fontSize: 12, fontWeight: '800', letterSpacing: 1.5 },
  title: { fontSize: 28, fontWeight: '800' },
  description: { fontSize: 15, lineHeight: 22, marginBottom: 4 },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 13, fontSize: 16 },
  error: { fontSize: 14, lineHeight: 20 },
  success: { fontSize: 15, lineHeight: 22 },
  button: { minHeight: 48, borderRadius: 13, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16, marginTop: 4 },
  buttonText: { fontSize: 16, fontWeight: '800' },
});
