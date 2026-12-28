import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { clearSession } from '../src/api';
import { PrimaryButton } from '../src/components';
import { palette } from '../src/theme';

export default function Pending() {
  const signOut = async () => {
    await clearSession();
    router.replace('/');
  };
  return (
    <View style={styles.page}>
      <Text style={styles.icon}>✓</Text>
      <Text style={styles.title}>Approval pending</Text>
      <Text style={styles.text}>An authorized administrator will review your membership request.</Text>
      <PrimaryButton label="Back to sign in" onPress={signOut} />
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: palette.cream, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 16 },
  icon: { width: 76, height: 76, borderRadius: 38, backgroundColor: '#E8F1EC', color: palette.success, textAlign: 'center', textAlignVertical: 'center', fontSize: 34, fontWeight: '800' },
  title: { color: palette.ink, fontSize: 28, fontWeight: '800' },
  text: { color: palette.muted, textAlign: 'center', lineHeight: 22, marginBottom: 8 },
});
