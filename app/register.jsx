import React, { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import { api, getSession } from '../src/api';
import { Card, PrimaryButton } from '../src/components';
import { useAppTheme } from '../src/theme';

export default function Register() {
  const { colors } = useAppTheme();
  const [phone, setPhone] = useState('');
  const [planCode, setPlanCode] = useState('FULL');
  const [registrationToken, setRegistrationToken] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    getSession().then((session) => {
      setRegistrationToken(session.registrationToken || '');
    });
  }, []);

  const submit = async () => {
    setLoading(true);
    setError('');
    try {
      await api('/auth/register', { method: 'POST', body: JSON.stringify({ phone, planCode, registrationToken }) });
      router.replace('/pending');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={[styles.keyboard, { backgroundColor: colors.background }]}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      keyboardVerticalOffset={0}
    >
      <ScrollView contentContainerStyle={[styles.page, { backgroundColor: colors.background }] } keyboardShouldPersistTaps="handled">
        <Text style={[styles.title, { color: colors.text }]}>Complete membership</Text>
        <Text style={[styles.subtitle, { color: colors.muted }]}>Choose Full or Half even if no Jangi cycle is active yet. Your choice is saved for future cycles; your payout position is determined by that cycle’s draw.</Text>
        <Text style={[styles.label, { color: colors.text }]}>Phone number</Text>
        <TextInput value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="+237..." placeholderTextColor={colors.muted} style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]} />
        <View style={styles.plans}>
          {[
            ['FULL', 'Full name', '14,000 FCFA / month', '84,000 FCFA over 6 months', 'Payout every 3 months'],
            ['HALF', 'Half name', '7,000 FCFA / month', '42,000 FCFA over 6 months', 'Payout every 6 months'],
          ].map(([code, title, monthly, total, payout]) => (
            <Card key={code} style={[styles.plan, planCode === code && { borderColor: colors.accent, borderWidth: 2 }]}>
              <Text onPress={() => setPlanCode(code)} style={[styles.planTitle, { color: colors.text }]}>{title}</Text>
              <Text onPress={() => setPlanCode(code)} style={[styles.planMonthly, { color: colors.accent }]}>{monthly}</Text>
              <Text onPress={() => setPlanCode(code)} style={[styles.planText, { color: colors.muted }]}>{total}</Text>
              <Text onPress={() => setPlanCode(code)} style={[styles.planText, { color: colors.muted }]}>{payout}</Text>
            </Card>
          ))}
        </View>
        {error ? <Text style={[styles.error, { color: colors.danger }]}>{error}</Text> : null}
        <PrimaryButton label="Submit for approval" onPress={submit} loading={loading} disabled={phone.length < 6} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  keyboard: { flex: 1 },
  page: { flexGrow: 1, padding: 24, gap: 14 },
  title: { fontSize: 30, fontWeight: '800', marginTop: 28 },
  subtitle: { marginBottom: 8 },
  label: { fontWeight: '700', marginTop: 8 },
  input: { borderRadius: 16, borderWidth: 1, padding: 16 },
  plans: { gap: 12, marginVertical: 8 },
  plan: { gap: 5 },
  planTitle: { fontWeight: '800', fontSize: 18 },
  planMonthly: { fontWeight: '800' },
  planText: {},
  error: {},
});
