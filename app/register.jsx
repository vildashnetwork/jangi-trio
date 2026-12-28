import React, { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import { api, getSession } from '../src/api';
import { Card, PrimaryButton } from '../src/components';
import { palette } from '../src/theme';

export default function Register() {
  const [phone, setPhone] = useState('');
  const [planCode, setPlanCode] = useState('FULL');
  const [email, setEmail] = useState('');
  const [idToken, setIdToken] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    getSession().then((session) => {
      setEmail(session.user?.email || '');
      setIdToken(session.idToken || '');
    });
  }, []);

  const submit = async () => {
    setLoading(true);
    setError('');
    try {
      await api('/auth/register', { method: 'POST', body: JSON.stringify({ phone, planCode, email, idToken }) });
      router.replace('/pending');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <ScrollView contentContainerStyle={styles.page}>
      <Text style={styles.title}>Complete membership</Text>
      <Text style={styles.subtitle}>Choose your Jangi participation plan.</Text>
      <Text style={styles.label}>Phone number</Text>
      <TextInput value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="+237..." style={styles.input} />
      <View style={styles.plans}>
        {[
          ['FULL', 'Full name', '14,000 FCFA / month', '84,000 FCFA over 6 months', 'Payout every 3 months'],
          ['HALF', 'Half name', '7,000 FCFA / month', '42,000 FCFA over 6 months', 'Payout every 6 months'],
        ].map(([code, title, monthly, total, payout]) => (
          <Card key={code} style={[styles.plan, planCode === code && styles.selected]}>
            <Text onPress={() => setPlanCode(code)} style={styles.planTitle}>{title}</Text>
            <Text onPress={() => setPlanCode(code)} style={styles.planMonthly}>{monthly}</Text>
            <Text onPress={() => setPlanCode(code)} style={styles.planText}>{total}</Text>
            <Text onPress={() => setPlanCode(code)} style={styles.planText}>{payout}</Text>
          </Card>
        ))}
      </View>
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <PrimaryButton label="Submit for approval" onPress={submit} loading={loading} disabled={phone.length < 6} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flexGrow: 1, backgroundColor: palette.cream, padding: 24, gap: 14 },
  title: { color: palette.ink, fontSize: 30, fontWeight: '800', marginTop: 28 },
  subtitle: { color: palette.muted, marginBottom: 8 },
  label: { color: palette.ink, fontWeight: '700', marginTop: 8 },
  input: { backgroundColor: palette.surface, borderRadius: 16, borderWidth: 1, borderColor: palette.border, padding: 16, color: palette.ink },
  plans: { gap: 12, marginVertical: 8 },
  plan: { gap: 5 },
  selected: { borderColor: palette.plum, borderWidth: 2 },
  planTitle: { color: palette.ink, fontWeight: '800', fontSize: 18 },
  planMonthly: { color: palette.burgundy, fontWeight: '800' },
  planText: { color: palette.muted },
  error: { color: palette.danger },
});
