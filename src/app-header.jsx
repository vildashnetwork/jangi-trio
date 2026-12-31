import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Modal, Pressable, ScrollView, StatusBar, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from './api';
import { useCelebration } from './celebration';
import { useAppTheme } from './theme';

export default function AppHeader({ visible }) {
  const { colors, mode, toggleTheme } = useAppTheme();
  const { showCelebration } = useCelebration();
  const insets = useSafeAreaInsets();
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [notifications, setNotifications] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const seenNotificationIds = useRef(new Set());
  const notificationsInitialized = useRef(false);
  const initialLoadStartedAt = useRef(null);

  const markRead = useCallback(async (item) => {
    if (item.readAt) return;
    setError('');
    try {
      const updated = await api(`/notifications/${item._id}/read`, { method: 'POST' });
      setNotifications((current) => current.map((notification) => notification._id === item._id ? updated : notification));
    } catch (requestError) {
      setError(requestError.message || 'Unable to mark this notification as read.');
    }
  }, []);

  const loadNotifications = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setLoading(true);
    if (!notificationsInitialized.current && initialLoadStartedAt.current === null) {
      initialLoadStartedAt.current = Date.now();
    }
    setError('');
    try {
      const items = await api('/notifications');
      setNotifications(items);
      if (!notificationsInitialized.current) {
        items.forEach((item) => {
          seenNotificationIds.current.add(item._id);
        });
        const recentCelebration = items.find((item) => (
          !item.readAt
          && item.data?.celebration
          && new Date(item.createdAt).getTime() >= initialLoadStartedAt.current
        ));
        if (recentCelebration) {
          showCelebration(recentCelebration.data.celebration);
          void markRead(recentCelebration);
        }
        notificationsInitialized.current = true;
      } else {
        items.slice().reverse().forEach((item) => {
          if (seenNotificationIds.current.has(item._id)) return;
          seenNotificationIds.current.add(item._id);
          if (item.data?.celebration) {
            showCelebration(item.data.celebration);
            void markRead(item);
          }
        });
      }
    } catch (requestError) {
      setError(requestError.message || 'Unable to load notifications.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [markRead, showCelebration]);

  useEffect(() => {
    if (!visible) return undefined;
    loadNotifications();
    const interval = setInterval(() => loadNotifications({ silent: true }), 15000);
    return () => clearInterval(interval);
  }, [loadNotifications, visible]);

  if (!visible) return null;
  const unreadCount = notifications.filter((item) => !item.readAt).length;

  return (
    <>
      <StatusBar barStyle={mode === 'dark' ? 'light-content' : 'dark-content'} backgroundColor={colors.header} />
      <View style={[styles.header, { paddingTop: insets.top + 8, backgroundColor: colors.header, borderBottomColor: colors.border }]}>
        <View style={styles.brand}>
          <View style={[styles.mark, { backgroundColor: colors.accent }]}>
            <Ionicons name="people" size={18} color={mode === 'dark' ? '#1B0710' : '#FFFFFF'} />
          </View>
          <View>
            <Text style={[styles.title, { color: colors.headerText }]}>Trio Jangi</Text>
            <Text style={[styles.subtitle, { color: colors.muted }]}>Savings together</Text>
          </View>
        </View>
        <View style={styles.actions}>
          <Pressable
            onPress={() => toggleTheme().catch((themeError) => Alert.alert('Theme preference', themeError.message || 'Unable to save the selected theme.'))}
            style={[styles.action, { backgroundColor: colors.background, borderColor: colors.border }]}
            accessibilityRole="button"
            accessibilityLabel={`Switch to ${mode === 'dark' ? 'light' : 'dark'} theme`}
          >
            <Ionicons name={mode === 'dark' ? 'sunny' : 'moon'} size={18} color={colors.accent} />
            <Text style={[styles.actionText, { color: colors.text }]}>{mode === 'dark' ? 'Light' : 'Dark'}</Text>
          </Pressable>
          <Pressable
            onPress={() => { setNotificationsOpen(true); loadNotifications(); }}
            style={[styles.action, styles.notificationButton, { backgroundColor: colors.background, borderColor: colors.border }]}
            accessibilityRole="button"
            accessibilityLabel={unreadCount ? `Notifications, ${unreadCount} unread` : 'Notifications'}
          >
            <Ionicons name="notifications-outline" size={20} color={colors.text} />
            {unreadCount > 0 && (
              <View style={styles.badge}>
                <Text style={styles.badgeText}>{unreadCount > 9 ? '9+' : unreadCount}</Text>
              </View>
            )}
          </Pressable>
        </View>
      </View>
      <Modal visible={notificationsOpen} transparent animationType="slide" onRequestClose={() => setNotificationsOpen(false)} statusBarTranslucent>
        <View style={[styles.stage, { backgroundColor: colors.overlay }]}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setNotificationsOpen(false)} accessibilityLabel="Close notifications" />
          <View style={[styles.panel, { backgroundColor: colors.surface, borderColor: colors.border, paddingBottom: insets.bottom + 18 }]}>
            <View style={styles.heading}>
              <View>
                <Text style={[styles.panelTitle, { color: colors.text }]}>Notifications</Text>
                <Text style={[styles.panelSubtitle, { color: colors.muted }]}>{unreadCount ? `${unreadCount} unread` : 'You are all caught up'}</Text>
              </View>
              <Pressable onPress={() => setNotificationsOpen(false)} accessibilityRole="button" accessibilityLabel="Close notifications" hitSlop={12}>
                <Ionicons name="close" size={24} color={colors.muted} />
              </Pressable>
            </View>
            {error ? <Text style={[styles.error, { color: colors.danger }]}>{error}</Text> : null}
            {loading && notifications.length === 0 ? (
              <ActivityIndicator color={colors.accent} style={styles.loading} />
            ) : notifications.length ? (
              <ScrollView contentContainerStyle={styles.list}>
                {notifications.map((item) => (
                  <Pressable
                    key={item._id}
                    onPress={() => markRead(item)}
                    style={[styles.item, { backgroundColor: item.readAt ? colors.background : `${colors.accent}12`, borderColor: colors.border }]}
                    accessibilityRole="button"
                    accessibilityLabel={`${item.title}${item.readAt ? '' : ', unread'}`}
                  >
                    <View style={styles.itemHeading}>
                      <Text style={[styles.itemTitle, { color: colors.text }]}>{item.title}</Text>
                      {!item.readAt && <View style={[styles.unreadDot, { backgroundColor: colors.accent }]} />}
                    </View>
                    <Text style={[styles.body, { color: colors.muted }]}>{item.body}</Text>
                    <Text style={[styles.date, { color: colors.muted }]}>{new Date(item.createdAt).toLocaleString()}</Text>
                  </Pressable>
                ))}
              </ScrollView>
            ) : !error ? (
              <Text style={[styles.empty, { color: colors.muted }]}>No notifications yet.</Text>
            ) : null}
          </View>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  header: { minHeight: 66, paddingHorizontal: 16, paddingBottom: 10, borderBottomWidth: StyleSheet.hairlineWidth, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  mark: { width: 36, height: 36, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 16, fontWeight: '900' },
  subtitle: { fontSize: 10, fontWeight: '600', marginTop: 1 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  action: { height: 38, minWidth: 40, paddingHorizontal: 10, borderWidth: 1, borderRadius: 13, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5 },
  actionText: { fontSize: 11, fontWeight: '800' },
  notificationButton: { width: 40, paddingHorizontal: 0 },
  badge: { position: 'absolute', top: -5, right: -5, minWidth: 17, height: 17, paddingHorizontal: 4, borderRadius: 9, backgroundColor: '#D9483B', alignItems: 'center', justifyContent: 'center' },
  badgeText: { color: '#FFFFFF', fontSize: 9, fontWeight: '900' },
  stage: { flex: 1, justifyContent: 'flex-end' },
  panel: { maxHeight: '82%', borderTopLeftRadius: 26, borderTopRightRadius: 26, borderWidth: 1, paddingTop: 22, paddingHorizontal: 20 },
  heading: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingBottom: 16 },
  panelTitle: { fontSize: 22, fontWeight: '900' },
  panelSubtitle: { fontSize: 12, marginTop: 3 },
  error: { fontSize: 13, fontWeight: '700', marginBottom: 12 },
  loading: { paddingVertical: 28 },
  list: { gap: 10, paddingBottom: 18 },
  item: { borderWidth: 1, borderRadius: 16, padding: 14, gap: 7 },
  itemHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  itemTitle: { flex: 1, fontSize: 14, fontWeight: '800' },
  body: { fontSize: 13, lineHeight: 19 },
  date: { fontSize: 10, marginTop: 2 },
  unreadDot: { width: 8, height: 8, borderRadius: 4 },
  empty: { textAlign: 'center', paddingVertical: 32, fontSize: 14 },
});
