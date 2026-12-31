import { useEffect, useState } from 'react';
import { ActivityIndicator, Modal, NativeModules, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

export default function ChatVideoCall(props) {
  const [CallScreen, setCallScreen] = useState(null);
  const [loadError, setLoadError] = useState('');
  const { visible, colors, onLeave } = props;

  useEffect(() => {
    let active = true;
    if (!visible || CallScreen) return () => { active = false; };
    if (!NativeModules.LKRNWebRTCModule) {
      setLoadError('Video calls need the Jangi development build. Chat remains available in Expo Go.');
      return () => { active = false; };
    }
    import('./ChatVideoCallRoom.native')
      .then(({ default: LoadedCallScreen }) => {
        if (active) setCallScreen(() => LoadedCallScreen);
      })
      .catch(() => {
        if (active) setLoadError('Video calling needs the Jangi development build with native WebRTC installed.');
      });
    return () => { active = false; };
  }, [visible, CallScreen]);

  if (CallScreen) return <CallScreen {...props} />;

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onLeave}>
      <View style={[styles.screen, { backgroundColor: colors.background }]}>
        {loadError ? (
          <>
            <Ionicons name="alert-circle-outline" size={46} color={colors.danger} />
            <Text style={[styles.message, { color: colors.text }]}>{loadError}</Text>
          </>
        ) : (
          <>
            <ActivityIndicator size="large" color={colors.accent} />
            <Text style={[styles.message, { color: colors.muted }]}>Preparing group video call…</Text>
          </>
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14, padding: 28 },
  message: { maxWidth: 340, fontSize: 14, lineHeight: 21, textAlign: 'center' },
});
