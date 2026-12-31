import React, { useEffect, useRef, useState } from 'react';
import { Image, Modal, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAppTheme } from './theme';

const JANGI_ICON = require('../assets/pwa-install-icon.png');

function isStandaloneApp() {
  return window.matchMedia('(display-mode: standalone)').matches
    || window.matchMedia('(display-mode: fullscreen)').matches
    || navigator.standalone === true;
}

function isMobileBrowser() {
  const userAgent = navigator.userAgent || '';
  return /android|iphone|ipad|ipod|mobile/i.test(userAgent)
    || (/macintosh/i.test(userAgent) && navigator.maxTouchPoints > 1);
}

export default function PwaInstallPrompt() {
  const { colors } = useAppTheme();
  const [visible, setVisible] = useState(false);
  const [installAvailable, setInstallAvailable] = useState(false);
  const [installing, setInstalling] = useState(false);
  const installPromptRef = useRef(null);

  useEffect(() => {
    if (Platform.OS !== 'web' || !isMobileBrowser()) return undefined;

    let active = true;
    let standaloneQuery = window.matchMedia('(display-mode: standalone)');
    const refreshInstallationState = () => {
      if (!active) return;
      const installed = isStandaloneApp();
      setVisible(!installed);
      if (installed) installPromptRef.current = null;
    };
    const handleInstallPrompt = () => {
      const event = window.__jangiInstallPrompt;
      if (!event) return;
      installPromptRef.current = event;
      setInstallAvailable(true);
    };
    const handleAppInstalled = () => {
      installPromptRef.current = null;
      setInstallAvailable(false);
      setVisible(false);
    };
    const handleDisplayModeChange = () => refreshInstallationState();

    window.addEventListener('jangi-beforeinstallprompt', handleInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);
    standaloneQuery.addEventListener?.('change', handleDisplayModeChange);
    window.addEventListener('pageshow', refreshInstallationState);
    refreshInstallationState();
    handleInstallPrompt();
    navigator.serviceWorker?.register('/sw.js')
      .catch((error) => console.error('Unable to register the Jangi install service worker:', error));

    return () => {
      active = false;
      window.removeEventListener('jangi-beforeinstallprompt', handleInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
      standaloneQuery.removeEventListener?.('change', handleDisplayModeChange);
      window.removeEventListener('pageshow', refreshInstallationState);
    };
  }, []);

  if (Platform.OS !== 'web') return null;

  const installApp = async () => {
    const prompt = installPromptRef.current;
    if (!prompt) return;
    setInstalling(true);
    try {
      await prompt.prompt();
      const choice = await prompt.userChoice;
      installPromptRef.current = null;
      setInstallAvailable(false);
      if (choice.outcome === 'accepted' && isStandaloneApp()) setVisible(false);
    } catch (error) {
      console.error('Unable to start the Jangi app installation:', error);
    } finally {
      setInstalling(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={() => setVisible(false)}>
      <View style={[styles.backdrop, { backgroundColor: colors.overlay }]}>
        <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <View style={[styles.iconFrame, { backgroundColor: `${colors.accent}14` }]}>
            <Image source={JANGI_ICON} style={styles.appIcon} accessibilityLabel="Jangi Management app icon" />
          </View>
          <Text style={[styles.title, { color: colors.text }]}>Install Jangi on your phone</Text>
          <Text style={[styles.description, { color: colors.muted }]}>
            Add Jangi Management to your home screen for a full-screen app experience and quick access.
          </Text>

          {installAvailable ? (
            <Pressable
              onPress={() => { void installApp(); }}
              disabled={installing}
              style={[styles.installButton, { backgroundColor: colors.accent }, installing && styles.disabled]}
              accessibilityRole="button"
              accessibilityLabel="Install Jangi Management"
            >
              <Ionicons name="download-outline" size={21} color={colors.background} />
              <Text style={[styles.installText, { color: colors.background }]}>
                {installing ? 'Opening install prompt…' : 'Install app'}
              </Text>
            </Pressable>
          ) : (
            <View style={[styles.instructions, { backgroundColor: colors.background, borderColor: colors.border }]}>
              <Ionicons name="share-outline" size={21} color={colors.accent} />
              <Text style={[styles.instructionText, { color: colors.text }]}>
                {/iphone|ipad|ipod/i.test(navigator.userAgent || '')
                  ? 'In Safari, tap Share, then Add to Home Screen.'
                  : 'Open your browser menu and tap Install app or Add to Home screen.'}
              </Text>
            </View>
          )}

          <Pressable
            onPress={() => setVisible(false)}
            style={styles.laterButton}
            accessibilityRole="button"
            accessibilityLabel="Remind me next time"
          >
            <Text style={[styles.laterText, { color: colors.muted }]}>Maybe later</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 22 },
  card: { width: '100%', maxWidth: 390, alignItems: 'center', borderWidth: 1, borderRadius: 26, padding: 24 },
  iconFrame: { width: 82, height: 82, alignItems: 'center', justifyContent: 'center', borderRadius: 23, marginBottom: 17 },
  appIcon: { width: 72, height: 72, borderRadius: 18 },
  title: { fontSize: 21, fontWeight: '900', textAlign: 'center' },
  description: { marginTop: 9, fontSize: 14, lineHeight: 21, textAlign: 'center' },
  installButton: { width: '100%', minHeight: 50, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 9, borderRadius: 14, marginTop: 20 },
  installText: { fontSize: 14, fontWeight: '900' },
  disabled: { opacity: 0.7 },
  instructions: { width: '100%', flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1, borderRadius: 14, padding: 14, marginTop: 20 },
  instructionText: { flex: 1, fontSize: 13, lineHeight: 19, fontWeight: '700' },
  laterButton: { minHeight: 42, justifyContent: 'center', paddingHorizontal: 18, marginTop: 10 },
  laterText: { fontSize: 13, fontWeight: '700' },
});
