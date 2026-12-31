import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, Animated, Easing, Image, KeyboardAvoidingView, Platform, Pressable, RefreshControl, ScrollView, StatusBar, StyleSheet, Text, TextInput, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { VideoView, useVideoPlayer } from 'expo-video';
import { api, getSession } from '../../src/api';
import { useCelebration } from '../../src/celebration';
import { formatFCFA, ScreenState } from '../../src/components';
import { useAppTheme } from '../../src/theme';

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

function JangiBannerVideo({ uri }) {
  const player = useVideoPlayer(uri);
  useEffect(() => {
    player.muted = true;
    player.loop = true;
    player.play();
    return () => player.pause();
  }, [player]);
  return <VideoView player={player} style={StyleSheet.absoluteFill} nativeControls={false} contentFit="cover" playsInline />;
}

function JangiGalleryCarousel() {
  const [posts, setPosts] = useState([]);
  const [page, setPage] = useState(0);
  const [frame, setFrame] = useState({ width: 0, height: 0 });
  const [focused, setFocused] = useState(false);
  const scrollRef = useRef(null);

  useFocusEffect(useCallback(() => {
    setFocused(true);
    return () => setFocused(false);
  }, []));

  useEffect(() => {
    let active = true;
    api('/gallery')
      .then((result) => { if (active) setPosts(result.posts || []); })
      .catch((error) => console.error('Unable to load Jangi gallery carousel:', error));
    return () => { active = false; };
  }, []);

  const slides = posts.flatMap((post) => {
    const media = Array.isArray(post.media) && post.media.length ? post.media : [post];
    return media
      .filter((item) => item?.mediaUrl && ['image', 'video'].includes(item.mediaType))
      .map((item, index) => ({ id: `${post._id}-${index}`, item }));
  }).slice(0, 10);

  useEffect(() => {
    if (!focused || slides.length < 2 || !frame.width) return undefined;
    const timer = setTimeout(() => {
      const next = (page + 1) % slides.length;
      scrollRef.current?.scrollTo({ x: next * frame.width, animated: true });
      setPage(next);
    }, 5000);
    return () => clearTimeout(timer);
  }, [focused, frame.width, page, slides.length]);

  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill} onLayout={(event) => {
      const { width, height } = event.nativeEvent.layout;
      setFrame((current) => current.width === width && current.height === height ? current : { width, height });
    }}>
      {frame.width > 0 && slides.length > 0 ? (
        <ScrollView
          ref={scrollRef}
          style={StyleSheet.absoluteFill}
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          scrollEventThrottle={32}
          onMomentumScrollEnd={(event) => setPage(Math.max(0, Math.min(slides.length - 1, Math.round(event.nativeEvent.contentOffset.x / frame.width))))}
        >
          {slides.map(({ id, item }, index) => (
            <View key={id} style={{ width: frame.width, height: frame.height }}>
              {item.mediaType === 'video'
                ? focused && page === index
                  ? <JangiBannerVideo uri={item.mediaUrl} />
                  : item.thumbnailUrl
                    ? <Image source={{ uri: item.thumbnailUrl }} style={StyleSheet.absoluteFill} resizeMode="cover" />
                    : <View style={[StyleSheet.absoluteFill, { backgroundColor: '#17121D' }]} />
                : <Image source={{ uri: item.mediaUrl }} style={StyleSheet.absoluteFill} resizeMode="cover" />}
            </View>
          ))}
        </ScrollView>
      ) : null}
      <LinearGradient colors={['rgba(5,3,6,0.68)', 'rgba(5,3,6,0.82)']} style={StyleSheet.absoluteFill} />
    </View>
  );
}

function Field({ label, big, ...props }) {
  const { colors } = useAppTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [focused, setFocused] = useState(false);
  return (
    <View style={[styles.field, focused && styles.fieldFocused]}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TextInput
        {...props}
        accessibilityLabel={label}
        placeholderTextColor={colors.muted}
        selectionColor={colors.accent}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={[styles.input, big && styles.bigInput]}
      />
    </View>
  );
}

export default function Jangi() {
  const { colors, mode } = useAppTheme();
  const { showCelebration } = useCelebration();
  const styles = useMemo(() => createStyles(colors, mode), [colors, mode]);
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
    StatusBar.setBarStyle(mode === 'dark' ? 'light-content' : 'dark-content');
    load();
    return () => StatusBar.setBarStyle(mode === 'dark' ? 'light-content' : 'dark-content');
  }, [load, mode]));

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
      showCelebration({
        title: 'Jangi payment submitted!',
        message: 'Your contribution is awaiting admin confirmation.',
        amount: Number(amount) + (Number(lateFeeAmount) || 0),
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
      <KeyboardAvoidingView
        style={styles.page}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={0}
      >
      <ScrollView
        style={styles.page}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        refreshControl={<RefreshControl tintColor={colors.accent} refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} />}
      >
        <LinearGradient colors={mode === 'dark' ? [colors.background, colors.burgundy, colors.rose, colors.background] : ['#321126', colors.burgundy, '#7A2450', '#321126']} locations={[0, 0.45, 0.8, 1]} style={[styles.hero, { paddingTop: 28 }]}>
          <JangiGalleryCarousel />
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
            {submitting ? <ActivityIndicator color={mode === 'dark' ? colors.background : '#FFFFFF'} /> : (
              <Text style={styles.buttonText}>{cycleActive ? 'Submit for verification' : 'Payments locked until activation'}</Text>
            )}
          </Pressable>

          <Text style={styles.section}>Full transaction history</Text>
          <Text style={styles.muted}>Contributions and payouts from all Jangi cycles, newest first.</Text>
          {transactions.length ? transactions.map(({ id, kind, amount: transactionAmount, date, item }) => {
            const status = String(item.status || 'pending').toLowerCase();
            const tone = TONES[status] || colors.accent;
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
                  <Text style={[styles.transactionAmount, { color: isPayout ? colors.success : colors.text }]}>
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
      </KeyboardAvoidingView>
    </ScreenState>
  );
}

const createStyles = (colors, mode = 'dark') => StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.background },
  content: { paddingBottom: 100 },
  hero: { paddingHorizontal: 24, paddingBottom: 48, gap: 48, overflow: 'hidden' },
  orbits: { position: 'absolute', top: -70, right: -130, width: 340, height: 340 },
  orbit: { position: 'absolute', borderWidth: 1, borderColor: 'rgba(255,227,194,0.18)' },
  title: { color: '#FFF4EA', fontSize: 48, fontWeight: '900', letterSpacing: -1.5 },
  cycleDetails: { gap: 4, marginTop: -34, marginBottom: -26 },
  cycleName: { color: '#FFE3C2', fontSize: 16, fontWeight: '900' },
  cycleStatus: { color: '#D8C7D1', fontSize: 12, fontWeight: '700' },
  giant: { color: '#FFF4EA', fontSize: 68, fontWeight: '900', letterSpacing: -2 },
  segments: { flexDirection: 'row', gap: 3 },
  segment: { flex: 1, height: 14, borderRadius: 4, backgroundColor: 'rgba(255,255,255,0.2)', overflow: 'hidden' },
  fill: { height: '100%', backgroundColor: colors.accent },
  row: { flexDirection: 'row', justifyContent: 'space-between', paddingTop: 12, paddingBottom: 4 },
  muted: { color: colors.muted },
  value: { color: '#FFF4EA', fontWeight: '800' },
  body: { paddingHorizontal: 24, gap: 14 },
  section: { color: colors.text, fontSize: 22, fontWeight: '800', marginTop: 16 },
  field: { borderRadius: 20, paddingHorizontal: 20, paddingTop: 12, paddingBottom: 6, backgroundColor: colors.surface, borderWidth: 1.5, borderColor: colors.border },
  fieldFocused: { borderColor: colors.accent, backgroundColor: colors.surface },
  fieldLabel: { color: colors.muted, fontSize: 12, fontWeight: '700' },
  input: { color: colors.text, fontSize: 18, paddingVertical: 8, paddingHorizontal: 0 },
  bigInput: { fontSize: 40, fontWeight: '900' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  chip: { borderRadius: 999, borderWidth: 1, borderColor: colors.accent, paddingHorizontal: 16, paddingVertical: 10 },
  chipOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  chipText: { color: colors.accent, fontWeight: '700' },
  chipTextOn: { color: mode === 'dark' ? colors.background : '#FFFFFF' },
  error: { color: colors.danger },
  success: { color: colors.success, fontWeight: '700' },
  button: { height: 62, borderRadius: 31, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  buttonText: { color: mode === 'dark' ? colors.background : '#FFFFFF', fontSize: 17, fontWeight: '800' },
  dim: { opacity: 0.45 },
  pressed: { transform: [{ scale: 0.97 }] },
  history: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 18, borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.12)' },
  dot: { width: 10, height: 10, borderRadius: 5 },
  historyAmount: { flex: 1, color: colors.text, fontSize: 18, fontWeight: '800' },
  status: { fontWeight: '700', textTransform: 'capitalize' },
  statsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  statCard: { flexGrow: 1, flexBasis: '46%', minWidth: '46%', borderRadius: 16, padding: 14, gap: 5, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  statLabel: { color: colors.muted, fontSize: 12, fontWeight: '700' },
  statValue: { color: colors.text, fontSize: 20, fontWeight: '900' },
  statNote: { color: colors.muted, fontSize: 11 },
  positionCard: { gap: 12, padding: 16, borderRadius: 20, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  myPosition: { gap: 4, padding: 16, borderRadius: 16, backgroundColor: colors.background, borderWidth: 1, borderColor: colors.accent },
  positionLabel: { color: colors.accent, fontSize: 11, fontWeight: '800', letterSpacing: 0.8 },
  myPositionValue: { color: colors.text, fontSize: 24, fontWeight: '900' },
  positionListTitle: { color: colors.text, fontSize: 15, fontWeight: '800', marginTop: 4 },
  positionRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: colors.border },
  positionRowMine: { backgroundColor: colors.background, borderRadius: 10, paddingHorizontal: 8 },
  positionBadge: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background },
  positionBadgeText: { color: colors.accent, fontWeight: '900' },
  positionMember: { flex: 1, color: colors.text, fontWeight: '700' },
  positionState: { color: colors.muted, fontSize: 11, fontWeight: '700' },
  transaction: { borderRadius: 18, padding: 16, gap: 9, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  transactionTop: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 },
  transactionHeading: { flex: 1, gap: 3 },
  transactionTitle: { color: colors.text, fontSize: 15, fontWeight: '900' },
  transactionCycle: { color: colors.muted, fontSize: 12 },
  transactionAmount: { fontSize: 16, fontWeight: '900', textAlign: 'right' },
  transactionStatusRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 },
  transactionMeta: { color: colors.muted, fontSize: 12, lineHeight: 18, flexShrink: 1 },
});