import React, { useCallback, useEffect, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { api } from '../../src/api';
import { Card, formatFCFA, PrimaryButton, ScreenState } from '../../src/components';
import { palette } from '../../src/theme';

export default function Jangi() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [amount, setAmount] = useState('');
  const [reference, setReference] = useState('');
  const [submitError, setSubmitError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    setError('');
    try { setData(await api('/jangi/dashboard')); } catch (err) { setError(err.message); } finally { setLoading(false); setRefreshing(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const submit = async () => {
    if (!data?.cycle?._id) return;
    setSubmitting(true);
    setSubmitError('');
    try {
      await api('/contributions', { method: 'POST', body: JSON.stringify({
        cycleId: data.cycle._id,
        month: new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString(),
        amountPaid: Number(amount),
        paymentReference: reference,
      }) });
      setAmount('');
      setReference('');
      await load();
    } catch (err) { setSubmitError(err.message); } finally { setSubmitting(false); }
  };

  return (
    <ScreenState loading={loading} error={error} onRetry={load}>
      <ScrollView style={styles.page} contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} />}>
        <Text style={styles.title}>My Jangi</Text>
        <Card>
          <Text style={styles.label}>Expected contribution</Text>
          <Text style={styles.amount}>{formatFCFA(data?.membership?.plan?.monthlyAmount)}</Text>
          <View style={styles.row}><Text style={styles.muted}>Paid</Text><Text style={styles.value}>{formatFCFA(data?.paid)}</Text></View>
          <View style={styles.row}><Text style={styles.muted}>Outstanding</Text><Text style={styles.value}>{formatFCFA(data?.outstanding)}</Text></View>
        </Card>
        <Text style={styles.section}>Record payment</Text>
        <TextInput value={amount} onChangeText={setAmount} keyboardType="number-pad" placeholder="Amount in FCFA" style={styles.input} />
        <TextInput value={reference} onChangeText={setReference} placeholder="Payment reference" style={styles.input} />
        {submitError ? <Text style={styles.error}>{submitError}</Text> : null}
        <PrimaryButton label="Submit for verification" onPress={submit} loading={submitting} disabled={!amount || Number(amount) <= 0 || !data?.cycle} />
        <Text style={styles.section}>Payment history</Text>
        {data?.contribution?.length ? data.contribution.map((item) => (
          <Card key={item._id} style={styles.history}>
            <Text style={styles.value}>{formatFCFA(item.amountPaid)}</Text>
            <Text style={styles.muted}>{item.status}</Text>
          </Card>
        )) : <Text style={styles.muted}>No payment records</Text>}
      </ScrollView>
    </ScreenState>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: palette.cream },
  content: { padding: 20, gap: 12, paddingBottom: 100 },
  title: { color: palette.ink, fontSize: 32, fontWeight: '800', marginTop: 38 },
  label: { color: palette.muted },
  amount: { color: palette.burgundy, fontSize: 28, fontWeight: '800', marginVertical: 10 },
  row: { flexDirection: 'row', justifyContent: 'space-between', paddingTop: 8 },
  muted: { color: palette.muted },
  value: { color: palette.ink, fontWeight: '800' },
  section: { color: palette.ink, fontSize: 18, fontWeight: '800', marginTop: 12 },
  input: { backgroundColor: palette.surface, borderWidth: 1, borderColor: palette.border, borderRadius: 16, padding: 16 },
  error: { color: palette.danger },
  history: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 14 },
});
