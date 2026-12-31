import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { palette, useAppTheme } from './theme';

export function Card({ children, style }) {
  const { colors } = useAppTheme();
  return <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }, style]}>{children}</View>;
}

export function PrimaryButton({ label, onPress, loading, disabled, style }) {
  const { colors, mode } = useAppTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || loading}
      style={({ pressed }) => [styles.button, { backgroundColor: colors.accent }, pressed && styles.pressed, (disabled || loading) && styles.disabled, style]}
    >
      {loading ? <ActivityIndicator color={mode === 'dark' ? colors.background : '#fff'} /> : <Text style={[styles.buttonText, { color: mode === 'dark' ? colors.background : '#fff' }]}>{label}</Text>}
    </Pressable>
  );
}

export function ScreenState({ loading, error, onRetry, children }) {
  const { colors } = useAppTheme();
  if (loading) return <View style={[styles.state, { backgroundColor: colors.background }]}><ActivityIndicator size="large" color={colors.accent} /></View>;
  if (error) return (
    <View style={[styles.state, { backgroundColor: colors.background }]}>
      <Text style={[styles.errorTitle, { color: colors.text }]}>Unable to load</Text>
      <Text style={[styles.errorText, { color: colors.danger }]}>{error}</Text>
      {onRetry && <PrimaryButton label="Try again" onPress={onRetry} />}
    </View>
  );
  return children;
}

export function formatFCFA(amount) {
  return `${Number(amount || 0).toLocaleString('en-US')} FCFA`;
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: palette.surface,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: palette.border,
    padding: 18,
    shadowColor: '#3A1B25',
    shadowOpacity: 0.07,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 },
  },
  button: {
    minHeight: 52,
    borderRadius: 16,
    backgroundColor: palette.burgundy,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 20,
  },
  pressed: { opacity: 0.86, transform: [{ scale: 0.99 }] },
  disabled: { opacity: 0.58 },
  buttonText: { color: '#fff', fontWeight: '700', fontSize: 16 },
  state: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24 },
  errorTitle: { color: palette.ink, fontSize: 20, fontWeight: '800' },
  errorText: { color: palette.danger, textAlign: 'center', marginBottom: 8 },
});
