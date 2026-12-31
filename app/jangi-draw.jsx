import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, PanResponder, Pressable, RefreshControl, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from '../src/api';
import { useAppTheme } from '../src/theme';

const NIGHT = '#0D0610', WINE = '#4A1238', GOLD = '#E9B44C', LIGHT = '#FFF4EA', SOFT = '#B8A6B6';
const TURN = Math.PI * 2;
const memberId = (m) => String(m?._id || m);

// A ring of face-down cards in perspective. The server picks the number; the front card reveals it.
function Arena({ cards, mode, value, onLanded }) {
  const { colors, mode: themeMode } = useAppTheme();
  const { width } = useWindowDimensions();
  const angle = useRef(0);
  const velocity = useRef(0);
  const flip = useRef(0);
  const landed = useRef(onLanded);
  const reduce = useRef(false);
  const modeRef = useRef(mode);
  const [, setTick] = useState(0);
  landed.current = onLanded;
  modeRef.current = mode;

  useEffect(() => { AccessibilityInfo.isReduceMotionEnabled().then((r) => { reduce.current = r; }); }, []);

  useEffect(() => {
    let frame, last, start, from, to, done = false;
    const step = (now) => {
      const dt = last ? Math.min(0.05, (now - last) / 1000) : 0;
      last = now;
      start = start ?? now;
      if (mode === 'spinning') {
        flip.current = 0;
        angle.current += (reduce.current ? 1 : 8) * dt;
      } else if (mode === 'landing') {
        from = from ?? angle.current;
        to = to ?? Math.ceil((from + (reduce.current ? 0 : TURN * 2)) / TURN) * TURN;
        const time = reduce.current ? 400 : 3600;
        const t = Math.min(1, (now - start) / time);
        angle.current = from + (to - from) * (1 - Math.pow(1 - t, 3));
        flip.current = Math.max(0, Math.min(1, (now - start - time) / 700));
        if (flip.current === 1 && !done) { done = true; landed.current(); }
      } else if (mode === 'revealed') {
        angle.current = Math.round(angle.current / TURN) * TURN;
        flip.current = 1;
      } else {
        flip.current = 0;
        angle.current += (velocity.current + (reduce.current ? 0 : 0.35)) * dt;
        velocity.current *= 0.95;
      }
      setTick((n) => n + 1);
      if (mode !== 'revealed') frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [mode]);

  // Swipe sideways to spin the ring while waiting.
  const pan = useRef(PanResponder.create({
    onMoveShouldSetPanResponder: (_e, g) => modeRef.current === 'idle' && Math.abs(g.dx) > 8 && Math.abs(g.dx) > Math.abs(g.dy),
    onPanResponderMove: (_e, g) => { velocity.current = g.vx * 6; },
  })).current;

  const radius = Math.min(width * 0.34, 170);

  return (
    <View {...pan.panHandlers} style={styles.arena} accessible accessibilityLabel={mode === 'revealed' ? `Your payout position is ${value}` : 'Draw cards'}>
      {[1.35, 1.05, 0.7].map((k) => (
        <View key={k} style={[styles.floor, { width: radius * 2 * k, height: radius * 2 * k, borderRadius: radius * k, marginLeft: -radius * k, top: 215 - radius * k }]} />
      ))}
      {Array.from({ length: cards }, (_, i) => {
        const a = angle.current + (i / cards) * TURN;
        const depth = (Math.cos(a) + 1) / 2;
        const front = i === 0 && flip.current > 0;
        const face = front && flip.current > 0.5;
        const turn = front ? (flip.current < 0.5 ? flip.current : flip.current - 1) * Math.PI : Math.sin(a) * 1.1;
        return (
          <View key={i} style={[styles.cardSlot, {
            zIndex: Math.round(depth * 100),
            opacity: 0.25 + depth * 0.75,
            transform: [
              { perspective: 700 },
              { translateX: Math.sin(a) * radius },
              { translateY: depth * 55 - 25 },
              { scale: 0.55 + depth * 0.55 + (face ? 0.15 : 0) },
              { rotateY: `${turn}rad` },
            ],
          }]}>
            <LinearGradient colors={face ? [colors.surface, colors.accent] : ['#7A2450', WINE, NIGHT]} style={[styles.card, { borderColor: colors.accent }]}>
              {face
                ? <Text style={[styles.cardNumber, { color: themeMode === 'dark' ? NIGHT : colors.text }]} adjustsFontSizeToFit numberOfLines={1}>{value}</Text>
                : <Ionicons name="diamond" size={34} color={GOLD} />}
            </LinearGradient>
          </View>
        );
      })}
    </View>
  );
}

function Button({ label, onPress, disabled, outline }) {
  const { colors, mode } = useAppTheme();
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityState={{ disabled }}
      style={({ pressed }) => [styles.button, outline && styles.outline, { backgroundColor: outline ? 'transparent' : colors.accent, borderColor: colors.accent }, disabled && styles.disabled, pressed && styles.pressed]}>
      <Text style={[styles.buttonText, { color: outline ? colors.accent : mode === 'dark' ? colors.background : '#FFFFFF' }]}>{label}</Text>
    </Pressable>
  );
}

export default function JangiDraw() {
  const { colors, mode } = useAppTheme();
  const insets = useSafeAreaInsets();
  const [cycles, setCycles] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [phase, setPhase] = useState('idle');
  const [target, setTarget] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      const result = await api('/jangi/cycles');
      setCycles(result);
      setSelectedId((current) => result.find((c) => c.isCurrent)?._id
        || (result.some((c) => c._id === current) ? current : null)
        || result.find((c) => c.status === 'active')?._id
        || result[0]?._id || null);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const cycle = cycles.find((c) => c._id === selectedId);
  const results = [...(cycle?.drawResults || [])].sort((a, b) => a.position - b.position);
  const count = cycle?.participants?.length || 0;
  const mine = cycle?.myDraw;
  // Second try only when the server says the first pick is not final yet.
  const held = mine?.finalized === false && mine?.attempts === 1;
  const locked = Boolean(mine) && !held;
  const playing = phase !== 'idle';
  const canDraw = Boolean(cycle?.isCurrent && cycle?.isParticipant && cycle?.rosterLockedAt && cycle.status === 'active'
    && count > 0 && !locked && results.length < count);
  const canJoin = Boolean(cycle?.isCreator && !cycle?.isParticipant && ['planned', 'active'].includes(cycle.status)
    && !cycle.drawResults?.length && !cycle.drawResetCount);
  const blocker = !cycle?.isCurrent ? 'Only the Jangi selected by the admin can accept draws.'
    : !cycle.isParticipant ? (cycle.isCreator && results.length ? 'Draws have started; the locked roster cannot be changed.' : 'You are not on this cycle’s roster. Ask the admin if you are ready to join.')
      : !cycle.rosterLockedAt ? 'The admin must lock the roster before draws open.'
        : cycle.status !== 'active' ? 'This cycle is not active yet. The admin can activate it after its start date.'
          : 'All payout positions for this cycle have been drawn.';

  const draw = async () => {
    if (!canDraw || playing || busy) return;
    setError('');
    setNotice('');
    setTarget(null);
    setPhase('spinning');
    try {
      const [result] = await Promise.all([
        api(`/jangi/cycles/${cycle._id}/draw${held ? '/reroll' : ''}`, { method: 'POST' }),
        new Promise((resolve) => setTimeout(resolve, 1500)),
      ]);
      if (result.noAlternate) {
        setPhase('idle');
        setNotice('No unused payout spot remains. Keep your first spot to lock it in.');
        await load();
        return;
      }
      setTarget(result.position);
      setPhase('landing');
    } catch (err) {
      setPhase('idle');
      setError(err.message);
    }
  };

  const onLanded = async () => {
    await load();
    setTarget(null);
    setPhase('idle');
  };

  const post = async (path) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api(`/jangi/cycles/${cycle._id}/${path}`, { method: 'POST' });
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const headline = phase === 'spinning' ? 'Shuffling…' : phase === 'landing' ? 'Here it comes…'
    : locked ? `Spot ${mine.position} is yours` : held ? `Spot ${mine.position}. Keep it?` : 'Draw your spot';

  return (
    <LinearGradient colors={mode === 'dark' ? [NIGHT, '#2A0A22', NIGHT] : [colors.background, colors.background, colors.background]} style={[styles.page, { backgroundColor: colors.background }]}>
      <ScrollView
        contentContainerStyle={[styles.content, { paddingTop: 10, paddingBottom: insets.bottom + 28 }]}
        refreshControl={<RefreshControl enabled={!playing} refreshing={refreshing} tintColor={colors.accent} onRefresh={() => { setRefreshing(true); load(); }} />}
      >
        <Pressable onPress={() => router.back()} style={styles.back} accessibilityRole="button" accessibilityLabel="Go back">
          <Ionicons name="arrow-back" size={22} color={colors.text} />
        </Pressable>

        {cycles.length > 1 && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 9 }}>
            {cycles.map((c) => (
              <Pressable key={c._id} disabled={playing} onPress={() => setSelectedId(c._id)} style={[styles.chip, c._id === selectedId && styles.chipOn]}>
                <Text style={[styles.chipText, { color: colors.text }, c._id === selectedId && { color: mode === 'dark' ? NIGHT : '#FFFFFF' }]}>{c.name}</Text>
              </Pressable>
            ))}
          </ScrollView>
        )}

        {loading ? <ActivityIndicator color={colors.accent} size="large" /> : null}
        {error ? <Text style={[styles.error, { color: colors.danger }]}>{error}</Text> : null}
        {notice ? <Text style={[styles.notice, { color: colors.accent }]}>{notice}</Text> : null}
        {!loading && !cycles.length ? <Text style={[styles.muted, { color: colors.muted }]}>No Jangi cycles yet. The admin will schedule one and add members.</Text> : null}

        {cycle && (
          <>
            <Text style={[styles.title, { color: colors.text }]} accessibilityLiveRegion="polite">{headline}</Text>
            <Text style={[styles.muted, { color: colors.muted }]}>{cycle.name} · {results.length} of {count} have drawn</Text>

            <Arena key={cycle._id} cards={Math.max(5, Math.min(10, count))}
              mode={phase === 'idle' ? (mine ? 'revealed' : 'idle') : phase}
              value={target ?? mine?.position} onLanded={onLanded} />

            {!locked && (
              <View style={styles.lives} accessible accessibilityLabel={`${held ? 1 : 2} tries left`}>
                {[0, 1].map((i) => <Ionicons key={i} name={held && i === 0 ? 'diamond-outline' : 'diamond'} size={22} color={colors.accent} />)}
                <Text style={[styles.chipText, { color: colors.text }]}>{held ? '1 try left' : '2 tries'}</Text>
              </View>
            )}

            {!playing && (
              <>
                {held ? (
                  <>
                    <Button label={`Keep spot ${mine.position}`} disabled={busy} onPress={() => post('draw/keep')} />
                    <Button outline label="Shuffle once more" disabled={busy || !canDraw} onPress={draw} />
                    <Text style={[styles.muted, { color: colors.muted }]}>{canDraw
                      ? `Your second draw is final. You cannot go back to spot ${mine.position}.`
                      : 'No unassigned payout spot remains. Keep your first spot to lock it in.'}</Text>
                  </>
                ) : locked ? (
                  <Text style={[styles.muted, { color: colors.muted }]}>This position is locked for this cycle.</Text>
                ) : (
                  <>
                    <Button label="Draw my spot" disabled={!canDraw} onPress={draw} />
                    {!canDraw && <Text style={[styles.muted, { color: colors.muted }]}>{blocker}</Text>}
                  </>
                )}
                {canJoin && <Button outline label="Add me to this cycle" disabled={busy} onPress={() => post('join-as-creator')} />}
                {cycle.isCreator && (!cycle.isCurrent || !cycle.rosterLockedAt || cycle.status !== 'active') && (
                  <Button outline label="Open Jangi settings" onPress={() => router.push('/jangi-admin')} />
                )}
              </>
            )}

            <Text style={[styles.section, { color: colors.text }]}>Payout order</Text>
            {results.length ? results.map((item) => (
              <View key={`${item.position}-${memberId(item.member)}`} style={styles.row}>
                <Text style={[styles.rowNumber, { color: colors.accent }]}>{item.position}</Text>
                <Text style={[styles.rowName, { color: colors.text }]}>{item.member?.name || 'Member'}</Text>
                <Text style={[styles.rowState, { color: colors.muted }]}>{item.finalized ? 'Locked' : 'Deciding'}</Text>
              </View>
            )) : <Text style={[styles.muted, { color: colors.muted }]}>The order appears here as members draw.</Text>}
          </>
        )}
      </ScrollView>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  content: { paddingHorizontal: 22, gap: 14 },
  back: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.1)' },
  title: { color: LIGHT, fontSize: 34, fontWeight: '900', textAlign: 'center' },
  muted: { color: SOFT, fontSize: 13, lineHeight: 19, textAlign: 'center' },
  error: { color: '#FF9A9A', fontWeight: '700', textAlign: 'center' },
  notice: { color: GOLD, fontWeight: '700', textAlign: 'center' },
  arena: { height: 300, alignItems: 'center', justifyContent: 'center' },
  floor: { position: 'absolute', left: '50%', borderWidth: 1.5, borderColor: 'rgba(233,180,76,0.3)', transform: [{ perspective: 600 }, { rotateX: '72deg' }] },
  cardSlot: { position: 'absolute' },
  card: { width: 110, height: 160, borderRadius: 18, borderWidth: 2, borderColor: GOLD, alignItems: 'center', justifyContent: 'center' },
  cardNumber: { color: NIGHT, fontSize: 68, fontWeight: '900', paddingHorizontal: 6 },
  lives: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 8 },
  button: { minHeight: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16, backgroundColor: GOLD, borderWidth: 1, borderColor: GOLD },
  outline: { backgroundColor: 'transparent' },
  buttonText: { color: NIGHT, fontSize: 16, fontWeight: '900', textAlign: 'center' },
  disabled: { opacity: 0.45 },
  pressed: { transform: [{ scale: 0.97 }] },
  chip: { borderWidth: 1, borderColor: 'rgba(233,180,76,0.4)', borderRadius: 999, paddingHorizontal: 14, paddingVertical: 10 },
  chipOn: { backgroundColor: GOLD },
  chipText: { color: LIGHT, fontWeight: '700', fontSize: 13 },
  section: { color: LIGHT, fontSize: 20, fontWeight: '900', marginTop: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.1)' },
  rowNumber: { color: GOLD, fontSize: 20, fontWeight: '900', minWidth: 30 },
  rowName: { flex: 1, color: LIGHT, fontWeight: '700' },
  rowState: { color: SOFT, fontSize: 12 },
});