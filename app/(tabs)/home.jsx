import React, { useCallback, useEffect, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { api, getSession } from '../../src/api';
import { Card, formatFCFA, ScreenState } from '../../src/components';
import { palette } from '../../src/theme';

export default function Home() {
  const [data, setData] = useState(null);
  const [savings, setSavings] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [name, setName] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      const session = await getSession();
      setName(session.user?.name || '');
      const [jangi, savingsData] = await Promise.all([api('/jangi/dashboard'), api('/savings/dashboard')]);
      setData(jangi);
      setSavings(savingsData);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  return (
    <ScreenState loading={loading} error={error} onRetry={load}>
      <ScrollView
        style={styles.page}
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} />}
      >
        <Text style={styles.kicker}>WELCOME</Text>
        <Text style={styles.title}>{name || 'Member'}</Text>
        <Card style={styles.hero}>
          <Text style={styles.heroLabel}>{data?.membership?.plan?.name || 'Jangi plan'}</Text>
          <Text style={styles.heroAmount}>{formatFCFA(data?.membership?.plan?.totalContribution)}</Text>
          <View style={styles.progressTrack}><View style={[styles.progressFill, { width: `${data?.membership?.plan?.totalContribution ? Math.min(100, (data.paid / data.membership.plan.totalContribution) * 100) : 0}%` }]} /></View>
          <View style={styles.progressLabels}>
            <Text style={styles.small}>Paid {formatFCFA(data?.paid)}</Text>
            <Text style={styles.small}>Remaining {formatFCFA(data?.outstanding)}</Text>
          </View>
        </Card>
        <View style={styles.grid}>
          <Card style={styles.metric}><Text style={styles.metricLabel}>My Savings</Text><Text style={styles.metricValue}>{formatFCFA(savings?.balance)}</Text></Card>
          <Card style={styles.metric}><Text style={styles.metricLabel}>Total Deposits</Text><Text style={styles.metricValue}>{formatFCFA(savings?.totalDeposits)}</Text></Card>
        </View>
        <Card>
          <Text style={styles.sectionTitle}>Current cycle</Text>
          {data?.cycle ? (
            <>
              <Text style={styles.cycleName}>{data.cycle.name}</Text>
              <Text style={styles.small}>{new Date(data.cycle.startDate).toLocaleDateString()} - {new Date(data.cycle.endDate).toLocaleDateString()}</Text>
            </>
          ) : <Text style={styles.small}>No active Jangi cycle</Text>}
        </Card>
      </ScrollView>
    </ScreenState>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: palette.cream },
  content: { padding: 20, gap: 14, paddingBottom: 100 },
  kicker: { color: palette.plum, letterSpacing: 2, fontWeight: '800', fontSize: 12, marginTop: 38 },
  title: { color: palette.ink, fontSize: 32, fontWeight: '800', marginBottom: 8 },
  hero: { backgroundColor: palette.burgundy, borderWidth: 0 },
  heroLabel: { color: '#F1DCE2', fontWeight: '700' },
  heroAmount: { color: '#fff', fontSize: 30, fontWeight: '800', marginTop: 8, marginBottom: 16 },
  progressTrack: { height: 7, borderRadius: 4, backgroundColor: 'rgba(255,255,255,.22)', overflow: 'hidden' },
  progressFill: { height: '100%', borderRadius: 4, backgroundColor: '#E8C9A6' },
  progressLabels: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 10 },
  small: { color: palette.muted, fontSize: 12 },
  grid: { flexDirection: 'row', gap: 12 },
  metric: { flex: 1, minHeight: 110, justifyContent: 'space-between' },
  metricLabel: { color: palette.muted, fontSize: 12, fontWeight: '700' },
  metricValue: { color: palette.ink, fontSize: 18, fontWeight: '800' },
  sectionTitle: { color: palette.ink, fontWeight: '800', fontSize: 18, marginBottom: 8 },
  cycleName: { color: palette.burgundy, fontWeight: '800', marginBottom: 4 },
});
