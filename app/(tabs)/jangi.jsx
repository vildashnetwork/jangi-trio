import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, Animated, Easing, Pressable, RefreshControl, ScrollView, StatusBar, StyleSheet, Text, TextInput, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api, getSession } from '../../src/api';
import { formatFCFA, ScreenState } from '../../src/components';
import { palette } from '../../src/theme';

const NIGHT = '#0D0610';
const LIGHT = '#FFF4EA';
const GLOW = '#FFE3C2';
const SOFT = '#B8A6B6';
const ROSE = palette.rose || '#C2587A';
const TONES = {
  pending: '#FFC66B',
  submitted: '#FFC66B',
  confirmed: '#7FE0A7',
  approved: '#7FE0A7',
  disbursed: '#7FE0A7',
  rejected: '#FF9A9A',
  overdue: '#FF9A9A',
  cancelled: '#B8A6B6',
  scheduled: '#FFC66B',
};
const STATUS_LABELS = {
  submitted: 'Awaiting review',
  confirmed: 'Confirmed',
  disbursed: 'Received',
};

function Field({ label, big, ...props }) {
  const [focused, setFocused] = useState(false);
  return (
    <View style={[styles.field, focused && styles.fieldFocused]}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TextInput
        {...props}
        accessibilityLabel={label}
        placeholderTextColor="#76657A"
        selectionColor={GLOW}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={[styles.input, big && styles.bigInput]}
      />
    </View>
  );
}

export default function Jangi() {
  const insets = useSafeAreaInsets();
  const [data, setData] = useState(null);
  const [userId, setUserId] = useState(null);
  const [contributions, setContributions] = useState([]);
  const [payouts, setPayouts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [amount, setAmount] = useState('');
  const [lateFeeAmount, setLateFeeAmount] = useState('');
  const [reference, setReference] = useState('');
  const [submitError, setSubmitError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const enter = useRef(new Animated.Value(0)).current;

  const load = useCallback(async () => {
    setError('');
    try {
      const session = await getSession();
      const userId = session.user?.id || session.user?._id;
      const [dashboard, contributionHistory, payoutHistory] = await Promise.all([
        api('/jangi/dashboard'),
        api('/contributions'),
        api('/payouts'),
      ]);
      const ownContributions = userId ? contributionHistory.filter((item) => (
        String(item.member?._id || item.member?.id || item.member) === String(userId)
      )) : [];
      const ownPayouts = userId ? payoutHistory.filter((item) => (
        String(item.member?._id || item.member?.id || item.member) === String(userId)
      )) : [];
      setUserId(userId || null);
      setData(dashboard);
      setContributions(ownContributions);
      setPayouts(ownPayouts);
      if (dashboard?.cycle?._id) {
        const now = new Date();
        const currentMonth = new Date(Date.UTC(now.getFullYear(), now.getMonth(), 1)).getTime();
        const installment = ownContributions.find((item) => String(item.cycle?._id || item.cycle) === String(dashboard.cycle._id)
          && new Date(item.month).getTime() === currentMonth);
        setLateFeeAmount(String(Math.max(0, (Number(installment?.lateFeeAmount) || 0) - (Number(installment?.lateFeePaid) || 0))));
      } else {
        setLateFeeAmount('');
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);
  useFocusEffect(useCallback(() => {
    StatusBar.setBarStyle('light-content');
    load();
    return () => StatusBar.setBarStyle('dark-content');
  }, [load]));

  useEffect(() => {
    if (loading) return;
    AccessibilityInfo.isReduceMotionEnabled().then((reduce) => {
      if (reduce) enter.setValue(1);
      else Animated.timing(enter, { toValue: 1, duration: 1200, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
    });
  }, [loading, enter]);

  const cycleActive = data?.cycle?.status === 'active';
  const canSubmit = Number(amount) > 0 && Boolean(data?.cycle?._id) && cycleActive && !submitting;

  const submit = async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    setSubmitError('');
    setSubmitted(false);
    try {
      const now = new Date();
      await api('/contributions', {
        method: 'POST',
        body: JSON.stringify({
          cycleId: data.cycle._id,
          // UTC, so the 1st of the month doesn't slip into the previous month in Cameroon
          month: new Date(Date.UTC(now.getFullYear(), now.getMonth(), 1)).toISOString(),
          amountPaid: Number(amount),
          lateFeePaid: Number(lateFeeAmount) || 0,
          paymentReference: reference.trim(),
        }),
      });
      setAmount('');
      setReference('');
      setSubmitted(true);
      await load();
    } catch (err) { setSubmitError(err.message); } finally { setSubmitting(false); }
  };

  const paid = Number(data?.paid) || 0;
  const outstanding = Number(data?.outstanding) || 0;
  const monthly = Number(data?.membership?.plan?.monthlyAmount) || 0;
  const currentMonthStart = new Date(Date.UTC(new Date().getFullYear(), new Date().getMonth(), 1)).getTime();
  const currentInstallment = contributions.find((item) => String(item.cycle?._id || item.cycle) === String(data?.cycle?._id)
    && new Date(item.month).getTime() === currentMonthStart);
  const feeOutstanding = Math.max(0, (Number(currentInstallment?.lateFeeAmount) || 0) - (Number(currentInstallment?.lateFeePaid) || 0));
  const drawByMember = new Map((data?.cycle?.drawResults || []).map((draw) => [
    String(draw.member?._id || draw.member?.id || draw.member),
    draw,
  ]));
  const positionRows = (data?.cycle?.participants || [])
    .map((member, index) => {
      const memberId = String(member?._id || member?.id || member);
      const draw = drawByMember.get(memberId);
      const finalized = Boolean(draw) && (
        (data.cycle.drawRulesVersion || 1) < 2
        || Boolean(draw.finalized)
        || (draw.attempts || 1) >= 2
      );
      return { member, memberId, draw, finalized, index };
    })
    .sort((a, b) => (a.draw?.position ?? Infinity) - (b.draw?.position ?? Infinity) || a.index - b.index);
  const myPosition = positionRows.find((row) => row.memberId === String(userId));
  const total = Number(data?.membership?.plan?.totalContribution) || paid + outstanding;
  const progress = total > 0 ? Math.min(1, paid / total) : 0;
  const count = monthly > 0 ? Math.round(total / monthly) : 0;
  const segmented = count >= 2 && count <= 24;
  const confirmedContributions = contributions.filter((item) => item.status === 'confirmed');
  const waitingContributions = contributions.filter((item) => item.status === 'submitted');
  const receivedPayouts = payouts.filter((item) => item.status === 'disbursed');
  const scheduledPayouts = payouts.filter((item) => ['scheduled', 'approved'].includes(item.status));
  const sumAmounts = (items, field) => items.reduce((sum, item) => sum + (Number(item[field]) || 0), 0);
  const transactions = [
    ...contributions
      .filter((item) => (Number(item.amountPaid) || 0) > 0
        || (Number(item.lateFeePaid) || 0) > 0
        || item.status === 'submitted')
      .map((item) => ({
      id: `contribution-${item._id}`,
      kind: 'contribution',
      amount: Number(item.amountPaid) || 0,
      date: item.paymentDate || item.month || item.createdAt,
      item,
      })),
    ...payouts.map((item) => ({
      id: `payout-${item._id}`,
      kind: 'payout',
      amount: Number(item.amount) || 0,
      date: item.disbursedAt || item.scheduledDate || item.createdAt,
      item,
    })),
  ].sort((a, b) => new Date(b.date || 0).getTime() - new Date(a.date || 0).getTime());
  const shortcuts = [['One month', monthly], ['Everything left', outstanding]].filter(([, value]) => value > 0);
  const rise = (distance) => ({
    opacity: enter,
    transform: [{ translateY: enter.interpolate({ inputRange: [0, 1], outputRange: [distance, 0] }) }],
  });
  const fillAmount = (value) => { setAmount(String(value)); setSubmitted(false); };

  return (
    <ScreenState loading={loading} error={error} onRetry={load}>
      <ScrollView
        style={styles.page}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        refreshControl={<RefreshControl tintColor={GLOW} progressViewOffset={insets.top} refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} />}
      >
        <LinearGradient colors={[NIGHT, '#4A1238', ROSE, NIGHT]} locations={[0, 0.45, 0.8, 1]} style={[styles.hero, { paddingTop: insets.top + 28 }]}>
          <View pointerEvents="none" style={styles.orbits}>
            {[340, 250, 160].map((size) => (
              <View key={size} style={[styles.orbit, { width: size, height: size, borderRadius: size / 2, top: (340 - size) / 2, right: (340 - size) / 2 }]} />
            ))}
          </View>
          <Text style={styles.title}>My Jangi</Text>
          {data?.cycle ? (
            <View style={styles.cycleDetails}>
              <Text style={styles.cycleName}>{data.cycle.name}</Text>
              <Text style={styles.cycleStatus}>
                {data.cycle.status === 'active' ? 'Selected by admin · Active' : 'Selected by admin · Planned'}
              </Text>
            </View>
          ) : <Text style={styles.muted}>No Jangi cycle has been selected yet.</Text>}
          <Animated.View style={rise(50)}>
            <Text style={styles.muted}>Left to pay</Text>
            <Text style={styles.giant} numberOfLines={1} adjustsFontSizeToFit>{formatFCFA(outstanding)}</Text>
          </Animated.View>
          <Animated.View style={rise(80)}>
            <View style={styles.segments} accessible accessibilityLabel={`${Math.round(progress * 100)} percent paid`}>
              {(segmented ? Array.from({ length: count }) : [0]).map((_, i) => {
                const share = segmented ? Math.max(0, Math.min(1, paid / monthly - i)) : progress;
                return (
                  <View key={i} style={styles.segment}>
                    <View style={[styles.fill, { width: `${share * 100}%` }]} />
                  </View>
                );
              })}
            </View>
            <View style={styles.row}>
              <Text style={styles.value}>{formatFCFA(paid)} paid</Text>
              <Text style={styles.value}>{Math.round(progress * 100)}%</Text>
            </View>
            {segmented && (
              <Text style={styles.muted}>{Math.min(count, Math.floor(paid / monthly))} of {count} monthly payments covered</Text>
            )}
          </Animated.View>
        </LinearGradient>

        <Animated.View style={[styles.body, rise(110)]}>
          {data?.cycle?._id ? (
            <View style={styles.positionCard}>
              <Text style={styles.section}>Member positions</Text>
              <Text style={styles.muted}>Your spot and the draw order for this Jangi roster.</Text>
              <View style={styles.myPosition}>
                <Text style={styles.positionLabel}>YOUR POSITION</Text>
                <Text style={styles.myPositionValue}>
                  {!myPosition ? 'Not on this roster' : myPosition.draw ? `Position ${myPosition.draw.position}` : 'Waiting to draw'}
                </Text>
                {myPosition?.draw ? (
                  <Text style={styles.muted}>
                    {myPosition.finalized ? 'Final position' : 'Provisional · one more shuffle is available'}
                  </Text>
                ) : null}
              </View>
              <Text style={styles.positionListTitle}>Fellow members</Text>
              {positionRows.length ? positionRows.map((row) => (
                <View key={row.memberId} style={[styles.positionRow, row.memberId === String(userId) && styles.positionRowMine]}>
                  <View style={styles.positionBadge}>
                    <Text style={styles.positionBadgeText}>{row.draw?.position || '–'}</Text>
                  </View>
                  <Text style={styles.positionMember} numberOfLines={1}>
                    {row.member?.name || 'Member'}{row.memberId === String(userId) ? ' · You' : ''}
                  </Text>
                  <Text style={styles.positionState}>
                    {row.draw ? (row.finalized ? 'Final' : 'Provisional') : 'Waiting'}
                  </Text>
                </View>
              )) : <Text style={styles.muted}>No members are on this cycle’s roster yet.</Text>}
            </View>
          ) : null}

          <Text style={styles.section}>Jangi statistics</Text>
          <Text style={styles.muted}>Totals across all your Jangi cycles</Text>
          <View style={styles.statsGrid}>
            <View style={styles.statCard}>
              <Text style={styles.statLabel}>Confirmed contributions</Text>
              <Text style={styles.statValue}>{formatFCFA(sumAmounts(confirmedContributions, 'amountPaid'))}</Text>
              <Text style={styles.statNote}>{confirmedContributions.length} transaction(s)</Text>
            </View>
            <View style={styles.statCard}>
              <Text style={styles.statLabel}>Awaiting review</Text>
              <Text style={styles.statValue}>{formatFCFA(sumAmounts(waitingContributions, 'amountPaid'))}</Text>
              <Text style={styles.statNote}>{waitingContributions.length} transaction(s)</Text>
            </View>
            <View style={styles.statCard}>
              <Text style={styles.statLabel}>Payouts received</Text>
              <Text style={styles.statValue}>{formatFCFA(sumAmounts(receivedPayouts, 'amount'))}</Text>
              <Text style={styles.statNote}>{receivedPayouts.length} payout(s)</Text>
            </View>
            <View style={styles.statCard}>
              <Text style={styles.statLabel}>Scheduled payouts</Text>
              <Text style={styles.statValue}>{formatFCFA(sumAmounts(scheduledPayouts, 'amount'))}</Text>
              <Text style={styles.statNote}>{scheduledPayouts.length} payout(s)</Text>
            </View>
          </View>

          <Text style={styles.section}>Record payment</Text>
          {currentInstallment?.dueDate ? (
            <Text style={styles.muted}>
              This month is due {new Date(currentInstallment.dueDate).toLocaleDateString()}.
              {feeOutstanding > 0 ? ` Late fee accrued: ${formatFCFA(feeOutstanding)}.` : ''}
            </Text>
          ) : null}
          <Field big label="Monthly contribution paid in FCFA" value={amount} keyboardType="number-pad" placeholder="0"
            onChangeText={(text) => { setAmount(text.replace(/\D/g, '')); setSubmitted(false); }} />
          <View style={styles.chips}>
            {shortcuts.map(([label, value]) => (
              <Pressable key={label} onPress={() => fillAmount(value)} accessibilityRole="button"
                style={({ pressed }) => [styles.chip, amount === String(value) && styles.chipOn, pressed && styles.pressed]}>
                <Text style={[styles.chipText, amount === String(value) && styles.chipTextOn]}>{label}</Text>
              </Pressable>
            ))}
          </View>
          {feeOutstanding > 0 ? (
            <Field label={`Late fee paid in FCFA (required: ${formatFCFA(feeOutstanding)})`} value={lateFeeAmount}
              keyboardType="number-pad" placeholder="0"
              onChangeText={(text) => { setLateFeeAmount(text.replace(/\D/g, '')); setSubmitted(false); }} />
          ) : null}
          <Field label="Payment reference" value={reference} onChangeText={setReference} autoCapitalize="characters" autoCorrect={false} placeholder="Transaction ID" />
          {submitError ? <Text style={styles.error}>{submitError}</Text> : null}
          {submitted ? <Text style={styles.success}>Payment sent for verification.</Text> : null}
          {!data?.cycle?._id
            ? <Text style={styles.muted}>Payments open when the admin selects and activates a Jangi cycle.</Text>
            : !cycleActive && <Text style={styles.muted}>This Jangi is scheduled. Payments open after the admin activates it.</Text>}
          <Pressable onPress={submit} disabled={!canSubmit} accessibilityRole="button"
            accessibilityState={{ disabled: !canSubmit, busy: submitting }}
            style={({ pressed }) => [styles.button, !canSubmit && !submitting && styles.dim, pressed && styles.pressed]}>
            {submitting ? <ActivityIndicator color={NIGHT} /> : (
              <Text style={styles.buttonText}>{cycleActive ? 'Submit for verification' : 'Payments locked until activation'}</Text>
            )}
          </Pressable>

          <Text style={styles.section}>Full transaction history</Text>
          <Text style={styles.muted}>Contributions and payouts from all Jangi cycles, newest first.</Text>
          {transactions.length ? transactions.map(({ id, kind, amount: transactionAmount, date, item }) => {
            const status = String(item.status || 'pending').toLowerCase();
            const tone = TONES[status] || GLOW;
            const dateLabel = date && !Number.isNaN(new Date(date).getTime())
              ? new Date(date).toLocaleString()
              : 'Date not recorded';
            const isPayout = kind === 'payout';
            return (
              <View key={id} style={styles.transaction}>
                <View style={styles.transactionTop}>
                  <View style={styles.transactionHeading}>
                    <Text style={styles.transactionTitle}>{isPayout ? 'Payout' : 'Contribution'}</Text>
                    <Text style={styles.transactionCycle}>{item.cycle?.name || 'Jangi cycle'}{isPayout ? ` · Position ${item.position}` : ''}</Text>
                  </View>
                  <Text style={[styles.transactionAmount, { color: isPayout ? '#7FE0A7' : LIGHT }]}>
                    {isPayout ? '+ ' : '− '}{formatFCFA(transactionAmount)}
                  </Text>
                </View>
                <View style={styles.transactionStatusRow}>
                  <Text style={styles.transactionMeta}>{isPayout
                    ? `Scheduled ${item.scheduledDate ? new Date(item.scheduledDate).toLocaleDateString() : 'date not set'}`
                    : `Payment date ${dateLabel}`}</Text>
                  <Text style={[styles.status, { color: tone }]}>{STATUS_LABELS[status] || status}</Text>
                </View>
                {!isPayout ? (
                  <>
                    <Text style={styles.transactionMeta}>
                      For {item.month ? new Date(item.month).toLocaleDateString(undefined, { month: 'long', year: 'numeric' }) : 'month not recorded'}
                      {Number(item.expectedAmount) > 0 ? ` · Expected ${formatFCFA(item.expectedAmount)}` : ''}
                    </Text>
                    {item.dueDate ? <Text style={styles.transactionMeta}>
                      Due {new Date(item.dueDate).toLocaleDateString()} · Late fee {formatFCFA(item.lateFeeAmount || 0)} · Paid {formatFCFA(item.lateFeePaid || 0)}
                    </Text> : null}
                    {item.paymentReference ? <Text style={styles.transactionMeta}>Reference: {item.paymentReference}</Text> : null}
                    {item.verifiedAt ? <Text style={styles.transactionMeta}>Reviewed {new Date(item.verifiedAt).toLocaleString()}{item.verifiedBy?.name ? ` by ${item.verifiedBy.name}` : ''}</Text> : null}
                    {item.rejectionReason ? <Text style={styles.transactionMeta}>Reason: {item.rejectionReason}</Text> : null}
                  </>
                ) : (
                  <>
                    {item.recipientConfirmedAt ? <Text style={styles.transactionMeta}>You confirmed receipt {new Date(item.recipientConfirmedAt).toLocaleString()}</Text> : null}
                    {item.disbursedAt ? <Text style={styles.transactionMeta}>Admin confirmed paid {new Date(item.disbursedAt).toLocaleString()}{item.disbursedBy?.name ? ` by ${item.disbursedBy.name}` : ''}</Text> : null}
                    {item.disbursementReference ? <Text style={styles.transactionMeta}>Transfer reference: {item.disbursementReference}</Text> : null}
                  </>
                )}
              </View>
            );
          }) : <Text style={styles.muted}>No contribution or payout transactions have been recorded yet.</Text>}
        </Animated.View>
      </ScrollView>
    </ScreenState>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: NIGHT },
  content: { paddingBottom: 100 },
  hero: { paddingHorizontal: 24, paddingBottom: 48, gap: 48, overflow: 'hidden' },
  orbits: { position: 'absolute', top: -70, right: -130, width: 340, height: 340 },
  orbit: { position: 'absolute', borderWidth: 1, borderColor: 'rgba(255,227,194,0.18)' },
  title: { color: LIGHT, fontSize: 48, fontWeight: '900', letterSpacing: -1.5 },
  cycleDetails: { gap: 4, marginTop: -34, marginBottom: -26 },
  cycleName: { color: GLOW, fontSize: 16, fontWeight: '900' },
  cycleStatus: { color: SOFT, fontSize: 12, fontWeight: '700' },
  giant: { color: LIGHT, fontSize: 68, fontWeight: '900', letterSpacing: -2 },
  segments: { flexDirection: 'row', gap: 3 },
  segment: { flex: 1, height: 14, borderRadius: 4, backgroundColor: 'rgba(255,255,255,0.2)', overflow: 'hidden' },
  fill: { height: '100%', backgroundColor: GLOW },
  row: { flexDirection: 'row', justifyContent: 'space-between', paddingTop: 12, paddingBottom: 4 },
  muted: { color: SOFT },
  value: { color: LIGHT, fontWeight: '800' },
  body: { paddingHorizontal: 24, gap: 14 },
  section: { color: LIGHT, fontSize: 22, fontWeight: '800', marginTop: 16 },
  field: { borderRadius: 20, paddingHorizontal: 20, paddingTop: 12, paddingBottom: 6, backgroundColor: 'rgba(255,255,255,0.07)', borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.14)' },
  fieldFocused: { borderColor: GLOW, backgroundColor: 'rgba(255,227,194,0.1)' },
  fieldLabel: { color: SOFT, fontSize: 12, fontWeight: '700' },
  input: { color: LIGHT, fontSize: 18, paddingVertical: 8, paddingHorizontal: 0 },
  bigInput: { fontSize: 40, fontWeight: '900' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  chip: { borderRadius: 999, borderWidth: 1, borderColor: 'rgba(255,227,194,0.4)', paddingHorizontal: 16, paddingVertical: 10 },
  chipOn: { backgroundColor: GLOW, borderColor: GLOW },
  chipText: { color: GLOW, fontWeight: '700' },
  chipTextOn: { color: NIGHT },
  error: { color: '#FF9A9A' },
  success: { color: GLOW, fontWeight: '700' },
  button: { height: 62, borderRadius: 31, backgroundColor: LIGHT, alignItems: 'center', justifyContent: 'center' },
  buttonText: { color: NIGHT, fontSize: 17, fontWeight: '800' },
  dim: { opacity: 0.45 },
  pressed: { transform: [{ scale: 0.97 }] },
  history: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 18, borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.12)' },
  dot: { width: 10, height: 10, borderRadius: 5 },
  historyAmount: { flex: 1, color: LIGHT, fontSize: 18, fontWeight: '800' },
  status: { fontWeight: '700', textTransform: 'capitalize' },
  statsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  statCard: { flexGrow: 1, flexBasis: '46%', minWidth: '46%', borderRadius: 16, padding: 14, gap: 5, backgroundColor: 'rgba(255,255,255,0.07)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)' },
  statLabel: { color: SOFT, fontSize: 12, fontWeight: '700' },
  statValue: { color: LIGHT, fontSize: 20, fontWeight: '900' },
  statNote: { color: SOFT, fontSize: 11 },
  positionCard: { gap: 12, padding: 16, borderRadius: 20, backgroundColor: 'rgba(255,255,255,0.06)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)' },
  myPosition: { gap: 4, padding: 16, borderRadius: 16, backgroundColor: 'rgba(255,227,194,0.1)', borderWidth: 1, borderColor: 'rgba(255,227,194,0.25)' },
  positionLabel: { color: GLOW, fontSize: 11, fontWeight: '800', letterSpacing: 0.8 },
  myPositionValue: { color: LIGHT, fontSize: 24, fontWeight: '900' },
  positionListTitle: { color: LIGHT, fontSize: 15, fontWeight: '800', marginTop: 4 },
  positionRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.08)' },
  positionRowMine: { backgroundColor: 'rgba(255,227,194,0.07)', borderRadius: 10, paddingHorizontal: 8 },
  positionBadge: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,227,194,0.16)' },
  positionBadgeText: { color: GLOW, fontWeight: '900' },
  positionMember: { flex: 1, color: LIGHT, fontWeight: '700' },
  positionState: { color: SOFT, fontSize: 11, fontWeight: '700' },
  transaction: { borderRadius: 18, padding: 16, gap: 9, backgroundColor: 'rgba(255,255,255,0.06)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)' },
  transactionTop: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 },
  transactionHeading: { flex: 1, gap: 3 },
  transactionTitle: { color: LIGHT, fontSize: 15, fontWeight: '900' },
  transactionCycle: { color: SOFT, fontSize: 12 },
  transactionAmount: { fontSize: 16, fontWeight: '900', textAlign: 'right' },
  transactionStatusRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 },
  transactionMeta: { color: SOFT, fontSize: 12, lineHeight: 18, flexShrink: 1 },
});