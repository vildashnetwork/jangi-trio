import React, { useCallback, useEffect, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, TextInput } from 'react-native';
import { api } from '../../src/api';
import { Card, formatFCFA, PrimaryButton, ScreenState } from '../../src/components';
import { palette } from '../../src/theme';

export default function Savings() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [explanation, setExplanation] = useState('');
  const [actionError, setActionError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    setError('');
    try { setData(await api('/savings/dashboard')); } catch (err) { setError(err.message); } finally { setLoading(false); setRefreshing(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const requestAssistance = async () => {
    setSubmitting(true);
    setActionError('');
    try {
      await api('/savings/assistance', { method: 'POST', body: JSON.stringify({ requestedAmount: Number(amount), reason, explanation }) });
      setAmount(''); setReason(''); setExplanation('');
    } catch (err) { setActionError(err.message); } finally { setSubmitting(false); }
  };

  return (
    <ScreenState loading={loading} error={error} onRetry={load}>
      <ScrollView style={styles.page} contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} />}>
        <Text style={styles.title}>My Savings</Text>
        <Card style={styles.hero}>
          <Text style={styles.heroLabel}>Available balance</Text>
          <Text style={styles.heroAmount}>{formatFCFA(data?.balance)}</Text>
        </Card>
        <Card style={styles.metric}><Text style={styles.label}>Total deposits</Text><Text style={styles.value}>{formatFCFA(data?.totalDeposits)}</Text></Card>
        <Text style={styles.section}>Emergency assistance</Text>
        <TextInput value={amount} onChangeText={setAmount} keyboardType="number-pad" placeholder="Requested amount" style={styles.input} />
        <TextInput value={reason} onChangeText={setReason} placeholder="Reason" style={styles.input} />
        <TextInput value={explanation} onChangeText={setExplanation} placeholder="Supporting explanation" multiline style={[styles.input, styles.textArea]} />
        {actionError ? <Text style={styles.error}>{actionError}</Text> : null}
        <PrimaryButton label="Submit assistance request" onPress={requestAssistance} loading={submitting} disabled={!amount || !reason || explanation.length < 10} />
        <Text style={styles.section}>Recent transactions</Text>
        {data?.transactions?.length ? data.transactions.map((item) => (
          <Card key={item._id} style={styles.transaction}><Text style={styles.value}>{item.type}</Text><Text style={styles.label}>{formatFCFA(item.amount)}</Text></Card>
        )) : <Text style={styles.label}>No transactions</Text>}
      </ScrollView>
    </ScreenState>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: palette.cream },
  content: { padding: 20, gap: 12, paddingBottom: 100 },
  title: { color: palette.ink, fontSize: 32, fontWeight: '800', marginTop: 38 },
  hero: { backgroundColor: palette.plum, borderWidth: 0 },
  heroLabel: { color: '#F5E7EB' },
  heroAmount: { color: '#fff', fontSize: 30, fontWeight: '800', marginTop: 8 },
  metric: { flexDirection: 'row', justifyContent: 'space-between' },
  label: { color: palette.muted },
  value: { color: palette.ink, fontWeight: '800' },
  section: { color: palette.ink, fontSize: 18, fontWeight: '800', marginTop: 12 },
  input: { backgroundColor: palette.surface, borderWidth: 1, borderColor: palette.border, borderRadius: 16, padding: 16 },
  textArea: { minHeight: 96, textAlignVertical: 'top' },
  error: { color: palette.danger },
  transaction: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 14 },
});
