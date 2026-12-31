import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Image, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { setAudioModeAsync, useAudioPlayer } from 'expo-audio';
import { useAppTheme } from './theme';

const CelebrationContext = createContext(null);
const jingle = require('../assets/celebration-jingle.wav');
const portrait = require('../assets/glossy-burgundy-trio-portrait.png');

export function CelebrationProvider({ children }) {
  const { colors, mode } = useAppTheme();
  const [celebration, setCelebration] = useState(null);
  const [muted, setMuted] = useState(false);
  const [audioError, setAudioError] = useState('');
  const [musicAttempt, setMusicAttempt] = useState(0);
  const player = useAudioPlayer(jingle);

  const showCelebration = useCallback((details) => {
    setAudioError('');
    setCelebration(details);
  }, []);

  const closeCelebration = useCallback(() => setCelebration(null), []);

  useEffect(() => {
    if (!celebration || muted) {
      player.pause();
      return undefined;
    }

    let active = true;
    setAudioModeAsync({ playsInSilentMode: true, interruptionMode: 'mixWithOthers' })
      .then(() => {
        if (active) {
          player.volume = 0.35;
          player.play();
        }
      })
      .catch(() => {
        if (active) setAudioError('Music could not start. Tap the music button to try again.');
      });

    return () => {
      active = false;
      player.pause();
    };
  }, [celebration, muted, musicAttempt, player]);

  const toggleMusic = () => {
    if (audioError) {
      setAudioError('');
      setMuted(false);
      setMusicAttempt((attempt) => attempt + 1);
      return;
    }
    if (muted) {
      setMuted(false);
      setAudioError('');
      return;
    }
    setMuted(true);
    setAudioError('');
  };

  const value = useMemo(() => ({ showCelebration }), [showCelebration]);
  const amount = Number(celebration?.amount);

  return (
    <CelebrationContext.Provider value={value}>
      {children}
      <Modal visible={Boolean(celebration)} transparent animationType="fade" onRequestClose={closeCelebration} statusBarTranslucent>
        <View style={[styles.stage, { backgroundColor: colors.overlay }]}>
          <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.champagne }]}>
            <View style={styles.flowers} accessibilityElementsHidden importantForAccessibility="no">
              <Text style={styles.flower}>🌸</Text>
              <Text style={styles.flower}>🌺</Text>
              <Text style={styles.flower}>✨</Text>
              <Text style={styles.flower}>🌼</Text>
              <Text style={styles.flower}>🌹</Text>
            </View>
            <Image source={portrait} style={styles.portrait} resizeMode="cover" accessibilityLabel="Celebration portrait" />
            <Text style={styles.confetti} accessibilityElementsHidden importantForAccessibility="no">🌷  ✨  💐  ✨  🌷</Text>
            <Text style={[styles.title, { color: colors.text }]}>{celebration?.title || 'Payment confirmed!'}</Text>
            <Text style={[styles.message, { color: colors.muted }]}>{celebration?.message || 'Your transaction has been confirmed.'}</Text>
            {Number.isFinite(amount) && amount > 0 ? (
              <Text style={[styles.amount, { color: colors.accent }]}>{amount.toLocaleString()} FCFA</Text>
            ) : null}
            {audioError ? <Text style={[styles.audioError, { color: colors.danger }]}>{audioError}</Text> : null}
            <View style={styles.actions}>
              <Pressable onPress={toggleMusic} style={[styles.action, { borderColor: colors.border }]} accessibilityRole="button" accessibilityLabel={audioError ? 'Retry celebration music' : muted ? 'Play celebration music' : 'Mute celebration music'}>
                <Ionicons name={audioError ? 'refresh-outline' : muted ? 'volume-mute-outline' : 'musical-notes-outline'} size={18} color={colors.accent} />
                <Text style={[styles.actionText, { color: colors.text }]}>{audioError ? 'Retry music' : muted ? 'Play music' : 'Music on'}</Text>
              </Pressable>
              <Pressable onPress={closeCelebration} style={[styles.action, styles.closeAction, { backgroundColor: colors.accent }]} accessibilityRole="button" accessibilityLabel="Close celebration">
                <Text style={[styles.closeText, { color: mode === 'dark' ? '#1B0710' : '#FFFFFF' }]}>Celebrate</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </CelebrationContext.Provider>
  );
}

export function useCelebration() {
  const context = useContext(CelebrationContext);
  if (!context) throw new Error('useCelebration must be used within CelebrationProvider');
  return context;
}

const styles = StyleSheet.create({
  stage: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 18 },
  card: { width: '100%', maxWidth: 410, alignItems: 'center', borderWidth: 1, borderRadius: 28, padding: 20, elevation: 18 },
  flowers: { width: '100%', flexDirection: 'row', justifyContent: 'space-around', marginBottom: 10 },
  flower: { fontSize: 24 },
  portrait: { width: '100%', height: 230, borderRadius: 20, backgroundColor: '#651D32' },
  confetti: { fontSize: 22, marginTop: 10 },
  title: { fontSize: 23, fontWeight: '900', textAlign: 'center', marginTop: 6 },
  message: { fontSize: 14, lineHeight: 20, textAlign: 'center', marginTop: 6 },
  amount: { fontSize: 22, fontWeight: '900', marginTop: 10 },
  audioError: { fontSize: 11, textAlign: 'center', marginTop: 8 },
  actions: { flexDirection: 'row', gap: 10, marginTop: 16 },
  action: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, borderWidth: 1, borderRadius: 14, paddingHorizontal: 14 },
  actionText: { fontSize: 12, fontWeight: '800' },
  closeAction: { borderWidth: 0 },
  closeText: { color: '#FFFFFF', fontSize: 12, fontWeight: '900' },
});
