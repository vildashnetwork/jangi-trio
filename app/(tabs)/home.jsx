import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo, Animated, Easing, Image, Platform, Pressable, RefreshControl, ScrollView,
  StatusBar, StyleSheet, Text, View,
} from 'react-native';
import { useFocusEffect } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api, getSession } from '../../src/api';
import { formatFCFA, ScreenState } from '../../src/components';
import { palette } from '../../src/theme';

const night = '#1B0710';
const wine = '#4A0F24';
const gold = '#E9B44C';
const ivory = '#FFF6E6';
const rose = '#D5B3BB';
const serif = Platform.select({ ios: 'Georgia', default: 'serif' });
const DAY = 86400000;

// Rolls a money figure from its previous value to the new one.
function useCountUp(target, reduceMotion) {
  const [value, setValue] = useState(0);
  const last = useRef(0);

  useEffect(() => {
    const end = Number(target);
    if (!Number.isFinite(end)) return undefined;
    if (reduceMotion) {
      last.current = end;
      setValue(end);
      return undefined;
    }
    const from = last.current;
    let frame;
    let start;
    const tick = (time) => {
      start = start ?? time;
      const t = Math.min(1, (time - start) / 1200);
      last.current = Math.round(from + (end - from) * (1 - Math.pow(1 - t, 3)));
      setValue(last.current);
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [target, reduceMotion]);

  return target == null ? target : value;
}

function cycleStatus(cycle) {
  if (!cycle) return null;
  const start = new Date(cycle.startDate).getTime();
  const end = new Date(cycle.endDate).getTime();
  const now = Date.now();
  const days = (ms) => {
    const n = Math.ceil(ms / DAY);
    return `${n} ${n === 1 ? 'day' : 'days'}`;
  };
  let label = `${days(end - now)} left`;
  if (cycle.status === 'planned') {
    label = now < start ? `Starts in ${days(start - now)}` : 'Scheduled · waiting for activation';
  }
  else if (now > end) label = 'Cycle ended';
  const elapsed = end > start ? Math.max(0, Math.min(1, (now - start) / (end - start))) : 0;
  return { label, elapsed };
}

export default function Home() {
  const [data, setData] = useState(null);
  const [savings, setSavings] = useState(null);
  const [payouts, setPayouts] = useState([]);
  const [confirmingPayoutId, setConfirmingPayoutId] = useState(null);
  const [payoutError, setPayoutError] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const [reduceMotion, setReduceMotion] = useState(false);
  const insets = useSafeAreaInsets();
  const enter = useRef(new Animated.Value(0)).current;
  const fill = useRef(new Animated.Value(0)).current;

  const load = useCallback(async () => {
    setError('');
    try {
      const session = await getSession();
      setName(session.user?.name || '');
      const userId = session.user?.id || session.user?._id;
      const [jangi, savingsData, payoutList] = await Promise.all([
        api('/jangi/dashboard'),
        api('/savings/dashboard'),
        api('/payouts'),
      ]);
      setData(jangi);
      setSavings(savingsData);
      setPayouts(userId ? payoutList.filter((payout) => (
        String(payout.member?._id || payout.member?.id || payout.member) === String(userId)
      )) : []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => { AccessibilityInfo.isReduceMotionEnabled().then(setReduceMotion); }, []);

  useFocusEffect(useCallback(() => {
    StatusBar.setBarStyle('light-content');
    load();
    return () => StatusBar.setBarStyle('dark-content');
  }, [load]));

  const plan = data?.membership?.plan;
  const total = Number(plan?.totalContribution)
    || (Number(plan?.monthlyAmount) * Number(plan?.durationMonths))
    || 0;
  const ratio = total ? Math.max(0, Math.min(1, (data?.paid || 0) / total)) : 0;
  const cycle = cycleStatus(data?.cycle);

  useEffect(() => {
    if (loading) return;
    if (reduceMotion) {
      enter.setValue(1);
      fill.setValue(ratio);
      return;
    }
    const ease = Easing.out(Easing.cubic);
    Animated.parallel([
      Animated.timing(enter, { toValue: 1, duration: 900, easing: ease, useNativeDriver: true }),
      Animated.timing(fill, { toValue: ratio, duration: 1400, delay: 300, easing: ease, useNativeDriver: false }),
    ]).start();
  }, [loading, ratio, reduceMotion, enter, fill]);

  const totalShown = useCountUp(total, reduceMotion);
  const balanceShown = useCountUp(savings?.balance, reduceMotion);
  const depositsShown = useCountUp(savings?.totalDeposits, reduceMotion);

  const rise = (distance) => ({
    opacity: enter,
    transform: [{ translateY: enter.interpolate({ inputRange: [0, 1], outputRange: [distance, 0] }) }],
  });
  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';

  const confirmPayoutReceipt = async (payout) => {
    setPayoutError('');
    setConfirmingPayoutId(payout._id);
    try {
      const updated = await api(`/payouts/${payout._id}/confirm-receipt`, { method: 'POST' });
      setPayouts((current) => current.map((item) => (
        item._id === updated._id ? { ...item, ...updated } : item
      )));
    } catch (err) {
      setPayoutError(err.message);
    } finally {
      setConfirmingPayoutId(null);
    }
  };

  return (
    <ScreenState loading={loading} error={error} onRetry={load}>
      <ScrollView
        style={styles.page}
        contentContainerStyle={styles.content}
        refreshControl={(
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => { setRefreshing(true); load(); }}
            tintColor={gold}
            colors={[wine]}
            progressViewOffset={insets.top}
          />
        )}
      >
        <View style={[styles.stage, { paddingTop: insets.top + 16 }]}>
          <View pointerEvents="none" style={styles.overscroll} />
          <View pointerEvents="none" style={styles.clip}>
            <View style={[styles.halo, { width: 420, height: 420, borderRadius: 210, top: -190, right: -160 }]} />
            <View style={[styles.halo, { width: 260, height: 260, borderRadius: 130, top: -110, right: -80 }]} />
            <View style={[styles.ring, { width: 300, height: 300, borderRadius: 150, bottom: -170, left: -110 }]} />
            <View style={[styles.ring, { width: 220, height: 220, borderRadius: 110, bottom: -130, left: -70 }]} />
          </View>

          <View style={styles.greeting}>
            <View style={styles.medallion}>
              <Image
                source={require('../../assets/trio-jangi-logo.png')}
                style={styles.logo}
                resizeMode="contain"
                accessibilityLabel="Trio Jangi logo"
              />
            </View>
            <View style={styles.flex}>
              <Text style={styles.hello}>{greeting}</Text>
              <Text style={styles.name} numberOfLines={1}>{name || 'Member'}</Text>
            </View>
          </View>

          <Animated.View style={rise(50)}>
            <Text style={styles.planName}>{plan?.name || 'Jangi plan'}</Text>
            {plan ? (
              <Text style={styles.planDetails}>
                {formatFCFA(plan.monthlyAmount)} / month · {formatFCFA(total)} over {plan.durationMonths} months · payout every {plan.payoutEveryMonths} months
              </Text>
            ) : null}
            <Text style={styles.amount} numberOfLines={1} adjustsFontSizeToFit>{formatFCFA(totalShown)}</Text>
            <View style={styles.track}>
              <Animated.View style={[styles.fill, { width: fill.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] }) }]} />
            </View>
            <Text style={styles.percent}>{Math.round(ratio * 100)}% paid</Text>
            <View style={styles.split}>
              <View style={styles.flex}>
                <Text style={styles.splitLabel}>Paid</Text>
                <Text style={styles.splitValue}>{formatFCFA(data?.paid)}</Text>
              </View>
              <View style={[styles.flex, styles.right]}>
                <Text style={styles.splitLabel}>Remaining</Text>
                <Text style={styles.splitValue}>{formatFCFA(data?.outstanding)}</Text>
              </View>
            </View>
          </Animated.View>
        </View>

        <Animated.View style={[styles.body, rise(90)]}>
          <View style={styles.grid}>
            <View style={[styles.card, styles.flex]}>
              <Text style={styles.cardLabel}>My savings</Text>
              <Text style={styles.cardValue} numberOfLines={1} adjustsFontSizeToFit>{formatFCFA(balanceShown)}</Text>
            </View>
            <View style={[styles.card, styles.flex]}>
              <Text style={styles.cardLabel}>Total deposits</Text>
              <Text style={styles.cardValue} numberOfLines={1} adjustsFontSizeToFit>{formatFCFA(depositsShown)}</Text>
            </View>
          </View>

          <View style={styles.card}>
            <Text style={styles.section}>Jangi selected by admin</Text>
            {cycle ? (
              <>
                <Text style={styles.cycleName}>{data.cycle.name}</Text>
                <Text style={styles.cycleStatus}>{data.cycle.status === 'active' ? 'Active' : 'Planned'}</Text>
                <Text style={styles.days}>{cycle.label}</Text>
                <View style={styles.cycleTrack}>
                  <View style={[styles.cycleFill, { width: `${cycle.elapsed * 100}%` }]} />
                </View>
                <View style={styles.split}>
                  <Text style={styles.date}>{new Date(data.cycle.startDate).toLocaleDateString()}</Text>
                  <Text style={styles.date}>{new Date(data.cycle.endDate).toLocaleDateString()}</Text>
                </View>
              </>
            ) : <Text style={styles.date}>The admin has not selected a Jangi cycle yet.</Text>}
          </View>

          {payouts.length > 0 && (
            <View style={styles.card}>
              <Text style={styles.section}>My scheduled payouts</Text>
              {payoutError ? <Text style={styles.receiptError}>{payoutError}</Text> : null}
              {payouts.map((payout) => {
                const scheduledDate = payout.scheduledDate ? new Date(payout.scheduledDate) : null;
                const dateReached = Boolean(scheduledDate) && scheduledDate.getTime() <= Date.now();
                const canConfirmReceipt = ['scheduled', 'approved'].includes(payout.status)
                  && Boolean(scheduledDate)
                  && !payout.recipientConfirmedAt;
                return (
                  <View key={payout._id} style={styles.payoutRecord}>
                    <View style={styles.split}>
                      <Text style={styles.cycleName}>{payout.cycle?.name || 'Jangi payout'}</Text>
                      <Text style={styles.payoutPosition}>Position {payout.position}</Text>
                    </View>
                    <Text style={styles.payoutAmount}>{formatFCFA(payout.amount)}</Text>
                    <Text style={styles.payoutDetails}>
                      Scheduled {scheduledDate ? scheduledDate.toLocaleDateString() : 'date not set'}
                    </Text>
                    {payout.status === 'disbursed' ? (
                      <Text style={styles.receiptNotice}>
                        Payment confirmed by the admin {payout.disbursedAt ? `on ${new Date(payout.disbursedAt).toLocaleDateString()}` : ''}.
                      </Text>
                    ) : payout.recipientConfirmedAt ? (
                      <Text style={styles.receiptNotice}>
                        You confirmed receipt {new Date(payout.recipientConfirmedAt).toLocaleDateString()}. Waiting for admin confirmation.
                      </Text>
                    ) : canConfirmReceipt && dateReached ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityState={{ disabled: confirmingPayoutId === payout._id }}
                        disabled={confirmingPayoutId === payout._id}
                        onPress={() => confirmPayoutReceipt(payout)}
                        style={[styles.receiptButton, confirmingPayoutId === payout._id && styles.receiptButtonDisabled]}
                      >
                        <Text style={styles.receiptButtonText}>
                          {confirmingPayoutId === payout._id ? 'Confirming…' : 'Confirm I received funds'}
                        </Text>
                      </Pressable>
                    ) : canConfirmReceipt ? (
                      <Text style={styles.receiptNotice}>
                        Confirm receipt here after the funds arrive on {scheduledDate.toLocaleDateString()}.
                      </Text>
                    ) : ['scheduled', 'approved'].includes(payout.status) && !scheduledDate ? (
                      <Text style={styles.receiptNotice}>
                        Waiting for the admin to schedule this payout before you can confirm receipt.
                      </Text>
                    ) : (
                      <Text style={styles.receiptNotice}>Payout status: {payout.status}</Text>
                    )}
                  </View>
                );
              })}
            </View>
          )}
        </Animated.View>
      </ScrollView>
    </ScreenState>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  page: { flex: 1, backgroundColor: palette.cream },
  content: { paddingBottom: 32 },
  stage: { backgroundColor: night, paddingHorizontal: 24, paddingBottom: 32, borderBottomLeftRadius: 40, borderBottomRightRadius: 40 },
  overscroll: { position: 'absolute', left: 0, right: 0, top: -600, height: 600, backgroundColor: night },
  clip: { ...StyleSheet.absoluteFillObject, overflow: 'hidden', borderBottomLeftRadius: 40, borderBottomRightRadius: 40 },
  halo: { position: 'absolute', backgroundColor: wine, opacity: 0.45 },
  ring: { position: 'absolute', borderWidth: 1, borderColor: 'rgba(233,180,76,0.3)' },
  greeting: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 32 },
  medallion: { width: 60, height: 60, borderRadius: 30, backgroundColor: ivory, borderWidth: 2, borderColor: gold, alignItems: 'center', justifyContent: 'center' },
  logo: { width: 46, height: 46 },
  hello: { color: rose, fontSize: 14 },
  name: { color: ivory, fontFamily: serif, fontSize: 26, fontWeight: '700' },
  planName: { color: gold, fontWeight: '700', fontSize: 15 },
  planDetails: { color: rose, fontSize: 12, lineHeight: 18, marginTop: 4 },
  amount: { color: ivory, fontFamily: serif, fontSize: 52, fontWeight: '700', marginTop: 6, marginBottom: 18 },
  track: { height: 12, borderRadius: 6, backgroundColor: 'rgba(255,255,255,0.14)', overflow: 'hidden' },
  fill: { height: '100%', borderRadius: 6, backgroundColor: gold },
  percent: { color: gold, fontSize: 12, fontWeight: '700', marginTop: 8 },
  split: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 14 },
  right: { alignItems: 'flex-end' },
  splitLabel: { color: rose, fontSize: 12 },
  splitValue: { color: ivory, fontSize: 17, fontWeight: '800', marginTop: 2 },
  body: { padding: 20, gap: 14 },
  grid: { flexDirection: 'row', gap: 12 },
  card: {
    backgroundColor: palette.surface, borderRadius: 22, borderWidth: 1, borderColor: palette.border, padding: 18,
    shadowColor: night, shadowOpacity: 0.08, shadowRadius: 12, shadowOffset: { width: 0, height: 6 }, elevation: 3,
  },
  cardLabel: { color: palette.muted, fontSize: 12, fontWeight: '700', marginBottom: 18 },
  cardValue: { color: palette.ink, fontFamily: serif, fontSize: 22, fontWeight: '700' },
  section: { color: palette.ink, fontWeight: '800', fontSize: 18, marginBottom: 10 },
  cycleName: { color: palette.burgundy, fontWeight: '800', fontSize: 16 },
  cycleStatus: { color: palette.muted, fontSize: 12, fontWeight: '700', marginTop: 4, textTransform: 'capitalize' },
  days: { color: palette.ink, fontFamily: serif, fontSize: 28, fontWeight: '700', marginTop: 8, marginBottom: 14 },
  cycleTrack: { height: 6, borderRadius: 3, backgroundColor: palette.border, overflow: 'hidden' },
  cycleFill: { height: '100%', backgroundColor: palette.burgundy },
  date: { color: palette.muted, fontSize: 12 },
  payoutRecord: { borderTopWidth: 1, borderTopColor: palette.border, paddingTop: 14, marginTop: 8, gap: 8 },
  payoutPosition: { color: palette.muted, fontSize: 12, fontWeight: '700' },
  payoutAmount: { color: palette.burgundy, fontFamily: serif, fontSize: 26, fontWeight: '800' },
  payoutDetails: { color: palette.muted, fontSize: 12 },
  receiptNotice: { color: palette.burgundy, fontSize: 13, fontWeight: '600', lineHeight: 19 },
  receiptError: { color: '#A12535', fontSize: 13, fontWeight: '700' },
  receiptButton: { backgroundColor: palette.burgundy, borderRadius: 12, paddingVertical: 13, paddingHorizontal: 16, alignItems: 'center', marginTop: 4 },
  receiptButtonDisabled: { opacity: 0.55 },
  receiptButtonText: { color: ivory, fontSize: 14, fontWeight: '800' },
});