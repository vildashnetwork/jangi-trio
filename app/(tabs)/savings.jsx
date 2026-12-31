import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, Animated, Easing, Image, KeyboardAvoidingView, PanResponder, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { VideoView, useVideoPlayer } from 'expo-video';
import { api } from '../../src/api';
import { useCelebration } from '../../src/celebration';
import { formatFCFA, ScreenState } from '../../src/components';
import { useAppTheme } from '../../src/theme';

const GOLD = '#E9B44C', EDGE = '#8A5F17';

function SavingsBannerVideo({ uri }) {
  const player = useVideoPlayer(uri);
  useEffect(() => {
    player.muted = true;
    player.loop = true;
    player.play();
    return () => player.pause();
  }, [player]);
  return <VideoView player={player} style={StyleSheet.absoluteFill} nativeControls={false} contentFit="cover" playsInline />;
}

function SavingsGalleryCarousel() {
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
      .catch((error) => console.error('Unable to load Savings gallery carousel:', error));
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
                  ? <SavingsBannerVideo uri={item.mediaUrl} />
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

// Swings its children up into place, one after another.
function Rise({ children, delay = 0, still }) {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.spring(v, { toValue: 1, delay: still ? 0 : delay, friction: 7, tension: 45, useNativeDriver: true }).start();
  }, [v]);
  const move = (from, to) => v.interpolate({ inputRange: [0, 1], outputRange: [from, to] });
  return (
    <Animated.View style={{
      opacity: still ? 1 : v, transform: [{ perspective: 900 },
      { translateY: still ? 0 : move(40, 0) }, { rotateX: still ? '0deg' : move('-35deg', '0deg') }]
    }}>
      {children}
    </Animated.View>
  );
}

// The balance card: floats, and tilts toward your finger.
function TiltCard({ balance, still }) {
  const tilt = useRef(new Animated.ValueXY()).current;
  const float = useRef(new Animated.Value(0)).current;
  const spin = useRef(new Animated.Value(0)).current;
  const [shown, setShown] = useState(0);
  const target = Number(balance) || 0;

  useEffect(() => {
    if (still) { setShown(target); return undefined; }
    let frame;
    const start = Date.now();
    const tick = () => {
      const p = Math.min((Date.now() - start) / 1100, 1);
      setShown(p === 1 ? target : Math.round(target * (1 - (1 - p) ** 3)));
      if (p < 1) frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [target, still]);

  useEffect(() => {
    if (still) return undefined;
    const ease = { easing: Easing.inOut(Easing.sin), useNativeDriver: true };
    const loops = [
      Animated.loop(Animated.sequence([
        Animated.timing(float, { toValue: 1, duration: 2200, ...ease }),
        Animated.timing(float, { toValue: 0, duration: 2200, ...ease }),
      ])),
      Animated.loop(Animated.timing(spin, { toValue: 1, duration: 4500, easing: Easing.linear, useNativeDriver: true })),
    ];
    loops.forEach((l) => l.start());
    return () => loops.forEach((l) => l.stop());
  }, [float, spin, still]);

  const settle = () => Animated.spring(tilt, { toValue: { x: 0, y: 0 }, friction: 4, useNativeDriver: true }).start();
  const pan = useRef(PanResponder.create({
    onMoveShouldSetPanResponder: (_e, g) => Math.abs(g.dx) > 6 && Math.abs(g.dx) > Math.abs(g.dy),
    onPanResponderMove: (_e, g) => tilt.setValue({ x: g.dx, y: g.dy }),
    onPanResponderTerminationRequest: () => false,
    onPanResponderRelease: settle,
    onPanResponderTerminate: settle,
  })).current;
  const clamp = (value, out) => value.interpolate({ inputRange: [-150, 150], outputRange: out, extrapolate: 'clamp' });

  return (
    <Animated.View {...pan.panHandlers} style={[styles.heroWrap, {
      transform: [{ perspective: 800 },
      { translateY: float.interpolate({ inputRange: [0, 1], outputRange: [0, -7] }) },
      { rotateY: clamp(tilt.x, ['-22deg', '22deg']) }, { rotateX: clamp(tilt.y, ['16deg', '-16deg']) }]
    }]}>
      <LinearGradient colors={['#8B2F63', '#4A1238', '#1F0718']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.hero}>
        <SavingsGalleryCarousel />
        <View style={styles.ring} />
        <Animated.View style={[styles.coin, {
          transform: [{ perspective: 500 },
          { rotateY: spin.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }) }]
        }]}>
          <Text style={styles.coinText}>F</Text>
        </Animated.View>
        <Text style={styles.heroLabel}>Available balance</Text>
        <Text style={styles.heroAmount} numberOfLines={1} adjustsFontSizeToFit accessibilityLabel={formatFCFA(balance)}>
          {formatFCFA(balance == null ? balance : shown)}
        </Text>
      </LinearGradient>
    </Animated.View>
  );
}

// A raised key that sinks into its edge when pressed.
function Button3D({ label, onPress, loading, disabled }) {
  const off = disabled || loading;
  return (
    <Pressable onPress={onPress} disabled={off} accessibilityRole="button" accessibilityLabel={label}
      accessibilityState={{ disabled: off, busy: loading }} style={{ opacity: disabled ? 0.5 : 1 }}>
      {({ pressed }) => (
        <View style={styles.keyBase}>
          <View style={[styles.key, { transform: [{ translateY: pressed ? 0 : -6 }] }]}>
            {loading ? <ActivityIndicator color="#1F0718" /> : <Text style={styles.keyText}>{label}</Text>}
          </View>
        </View>
      )}
    </Pressable>
  );
}

export default function Savings() {
  const { colors } = useAppTheme();
  const { showCelebration } = useCelebration();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [amount, setAmount] = useState('');
  const [depositAmount, setDepositAmount] = useState('');
  const [depositReference, setDepositReference] = useState('');
  const [depositSubmitting, setDepositSubmitting] = useState(false);
  const [depositMessage, setDepositMessage] = useState('');
  const [reason, setReason] = useState('');
  const [explanation, setExplanation] = useState('');
  const [actionError, setActionError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [sent, setSent] = useState(false);
  const [still, setStill] = useState(false);

  const load = useCallback(async () => {
    setError('');
    try { setData(await api('/savings/dashboard')); } catch (err) { setError(err.message); } finally { setLoading(false); setRefreshing(false); }
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { AccessibilityInfo.isReduceMotionEnabled().then(setStill); }, []);

  const requestAssistance = async () => {
    setSubmitting(true);
    setActionError('');
    setSent(false);
    try {
      await api('/savings/assistance', { method: 'POST', body: JSON.stringify({ requestedAmount: Number(amount), reason, explanation }) });
      setAmount(''); setReason(''); setExplanation('');
      setSent(true);
    } catch (err) { setActionError(err.message); } finally { setSubmitting(false); }
  };

  const submitDeposit = async () => {
    setDepositSubmitting(true);
    setActionError('');
    setDepositMessage('');
    try {
      await api('/savings/transactions', {
        method: 'POST',
        body: JSON.stringify({
          amount: Number(depositAmount),
          reference: depositReference.trim() || undefined,
        }),
      });
      showCelebration({
        title: 'Deposit submitted!',
        message: 'Your savings deposit is awaiting admin confirmation. Your balance updates after approval.',
        amount: Number(depositAmount),
      });
      setDepositAmount('');
      setDepositReference('');
      setDepositMessage('Savings payment submitted. Your balance updates after admin confirmation.');
      await load();
    } catch (err) {
      setActionError(err.message);
    } finally {
      setDepositSubmitting(false);
    }
  };

  const panel = [styles.panel, { backgroundColor: colors.surface, borderColor: colors.border }];
  const input = [styles.input, { backgroundColor: colors.background, borderColor: colors.border, color: colors.text }];

  return (
    <ScreenState loading={loading} error={error} onRetry={load}>
      <KeyboardAvoidingView
        style={[styles.page, { backgroundColor: colors.background }]}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={0}
      >
      <ScrollView style={[styles.page, { backgroundColor: colors.background }]} contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} />}>
        <Text style={[styles.title, { color: colors.text }]}>My Savings</Text>

        <Rise still={still}><TiltCard balance={data?.balance} still={still} /></Rise>

        <Rise still={still} delay={100}>
          <View style={[panel, styles.between]}>
            <Text style={{ color: colors.muted }}>Total deposits</Text>
            <Text style={[styles.value, { color: colors.text }]}>{formatFCFA(data?.totalDeposits)}</Text>
          </View>
        </Rise>

        <Rise still={still} delay={150}>
          <View style={panel}>
            <Text style={[styles.section, { color: colors.text }]}>Record savings payment</Text>
            <Text style={{ color: colors.muted }}>Submit the amount you sent. It will be added to your balance after an admin verifies it.</Text>
            <TextInput value={depositAmount} onChangeText={(value) => setDepositAmount(value.replace(/\D/g, ''))} keyboardType="number-pad" placeholder="Amount in FCFA" accessibilityLabel="Savings payment amount" placeholderTextColor={colors.muted} style={input} />
            <TextInput value={depositReference} onChangeText={setDepositReference} placeholder="Payment reference (optional)" accessibilityLabel="Savings payment reference" placeholderTextColor={colors.muted} style={input} />
            {actionError ? <Text style={{ color: colors.danger }}>{actionError}</Text> : null}
            {depositMessage ? <Text style={[styles.value, { color: colors.success }]}>{depositMessage}</Text> : null}
            <Button3D label="Submit savings payment" onPress={submitDeposit} loading={depositSubmitting} disabled={!Number(depositAmount)} />
          </View>
        </Rise>

        <Rise still={still} delay={200}>
          <View style={panel}>
            <Text style={[styles.section, { color: colors.text }]}>Emergency assistance</Text>
            <TextInput value={amount} onChangeText={setAmount} keyboardType="number-pad" placeholder="Requested amount" accessibilityLabel="Requested amount" placeholderTextColor={colors.muted} style={input} />
            <TextInput value={reason} onChangeText={setReason} placeholder="Reason" accessibilityLabel="Reason" placeholderTextColor={colors.muted} style={input} />
            <TextInput value={explanation} onChangeText={setExplanation} placeholder="Supporting explanation" accessibilityLabel="Supporting explanation" placeholderTextColor={colors.muted} multiline style={[input, styles.textArea]} />
            {explanation.length > 0 && explanation.length < 10 ? <Text style={{ color: colors.muted }}>{10 - explanation.length} more characters needed</Text> : null}
            {actionError ? <Text style={{ color: colors.danger }}>{actionError}</Text> : null}
            {sent ? <Text style={[styles.value, { color: colors.text }]}>✓ Request submitted</Text> : null}
            <Button3D label="Submit assistance request" onPress={requestAssistance} loading={submitting} disabled={!amount || !reason || explanation.length < 10} />
          </View>
        </Rise>

        <Text style={[styles.section, { color: colors.text }]}>Recent transactions</Text>
        {data?.transactions?.length ? data.transactions.map((item, i) => (
          <Rise key={item._id} still={still} delay={300 + Math.min(i, 8) * 80}>
            <View style={[panel, styles.between]}>
              <View style={styles.badge}><Text style={styles.coinText}>{String(item.type || '?').charAt(0).toUpperCase()}</Text></View>
              <Text style={[styles.value, styles.type, { color: colors.text }]}>{item.type}</Text>
              <Text style={[styles.value, { color: colors.text }]}>{formatFCFA(item.amount)}</Text>
            </View>
            <View style={styles.transactionDetails}>
              <Text style={{ color: item.status === 'confirmed' ? colors.success : item.status === 'rejected' ? colors.danger : colors.accent }}>
                {item.status === 'pending' ? 'Awaiting admin confirmation' : item.status}
              </Text>
              {item.reference ? <Text style={{ color: colors.muted }}>Reference: {item.reference}</Text> : null}
              {item.reviewNote ? <Text style={{ color: colors.muted }}>{item.reviewNote}</Text> : null}
            </View>
          </Rise>
        )) : <Text style={{ color: colors.muted }}>No transactions</Text>}
      </ScrollView>
      </KeyboardAvoidingView>
    </ScreenState>
  );
}

const shadow = { shadowColor: '#000', shadowOpacity: 0.3, shadowRadius: 12, shadowOffset: { width: 0, height: 10 }, elevation: 8 };

const styles = StyleSheet.create({
  page: { flex: 1 },
  content: { padding: 20, gap: 16, paddingBottom: 100 },
  title: { fontSize: 34, fontWeight: '900', marginTop: 6 },
  heroWrap: { borderRadius: 28, backgroundColor: '#14040F', paddingBottom: 9, ...shadow, elevation: 14 },
  hero: { borderRadius: 28, padding: 24, minHeight: 190, justifyContent: 'flex-end', overflow: 'hidden' },
  ring: { position: 'absolute', right: -60, top: -70, width: 220, height: 220, borderRadius: 110, borderWidth: 24, borderColor: 'rgba(233,180,76,0.14)' },
  coin: { position: 'absolute', right: 24, top: 24, width: 62, height: 62, borderRadius: 31, backgroundColor: GOLD, borderWidth: 5, borderColor: EDGE, alignItems: 'center', justifyContent: 'center' },
  coinText: { color: '#3A2400', fontWeight: '900', fontSize: 18 },
  heroLabel: { color: '#F5E7EB' },
  heroAmount: { color: '#fff', fontSize: 38, fontWeight: '900', marginTop: 8, textShadowColor: '#000', textShadowOffset: { width: 0, height: 4 }, textShadowRadius: 2 },
  panel: { padding: 16, gap: 12, borderRadius: 20, borderWidth: 1, borderBottomWidth: 6, ...shadow },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  section: { fontSize: 19, fontWeight: '800' },
  value: { fontWeight: '800' },
  type: { flex: 1, textTransform: 'capitalize' },
  transactionDetails: { gap: 5, marginTop: 10 },
  badge: { width: 40, height: 40, borderRadius: 20, backgroundColor: GOLD, borderBottomWidth: 4, borderBottomColor: EDGE, alignItems: 'center', justifyContent: 'center' },
  input: { borderWidth: 1, borderTopWidth: 3, borderRadius: 16, padding: 16 },
  textArea: { minHeight: 96, textAlignVertical: 'top' },
  keyBase: { marginTop: 6, borderRadius: 18, backgroundColor: EDGE },
  key: { minHeight: 54, borderRadius: 18, backgroundColor: GOLD, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
  keyText: { color: '#1F0718', fontWeight: '900', textAlign: 'center' },
});