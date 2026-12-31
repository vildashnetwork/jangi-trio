import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { clearSession } from '../src/api';
import { PrimaryButton } from '../src/components';
import { useAppTheme } from '../src/theme';

export default function Pending() {
  const { colors } = useAppTheme();
  const signOut = async () => {
    await clearSession();
    router.replace('/');
  };
  return (
    <View style={[styles.page, { backgroundColor: colors.background }]}>
      <Text style={[styles.icon, { color: colors.success }]}>✓</Text>
      <Text style={[styles.title, { color: colors.text }]}>Approval pending</Text>
      <Text style={[styles.text, { color: colors.muted }]}>An authorized administrator will review your membership request.</Text>
      <PrimaryButton label="Back to sign in" onPress={signOut} />
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 16 },
  icon: { width: 76, height: 76, borderRadius: 38, backgroundColor: '#E8F1EC', textAlign: 'center', textAlignVertical: 'center', fontSize: 34, fontWeight: '800' },
  title: { fontSize: 28, fontWeight: '800' },
  text: { textAlign: 'center', lineHeight: 22, marginBottom: 8 },
});
