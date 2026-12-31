import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

export default function ChatVideoCall({ visible, colors, onLeave }) {
  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onLeave}>
      <View style={[styles.screen, { backgroundColor: colors.background }]}>
        <Ionicons name="phone-portrait-outline" size={48} color={colors.accent} />
        <Text style={[styles.title, { color: colors.text }]}>Video calls need the mobile app</Text>
        <Text style={[styles.description, { color: colors.muted }]}>
          Open this chat on an Android or iOS build to join the group video call.
        </Text>
        <Pressable onPress={onLeave} style={[styles.button, { backgroundColor: colors.accent }]}
          accessibilityRole="button" accessibilityLabel="Close video call message">
          <Text style={styles.buttonText}>Close</Text>
        </Pressable>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14, padding: 28 },
  title: { fontSize: 20, fontWeight: '800', textAlign: 'center' },
  description: { maxWidth: 340, fontSize: 14, lineHeight: 21, textAlign: 'center' },
  button: { minWidth: 110, alignItems: 'center', borderRadius: 22, paddingHorizontal: 18, paddingVertical: 11 },
  buttonText: { color: '#FFFFFF', fontSize: 14, fontWeight: '800' },
});
