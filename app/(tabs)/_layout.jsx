import React, { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Keyboard, Modal, Platform, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { router, Tabs } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api, getSession } from '../../src/api';
import { useAppTheme } from '../../src/theme';

const night = '#1B0710';
const gold = '#E9B44C';
const rose = '#C9A3AC';

const TABS = {
  home: { title: 'Home', icons: ['home', 'home-outline'] },
  jangi: { title: 'Jangi', icons: ['people', 'people-outline'] },
  savings: { title: 'Savings', icons: ['wallet', 'wallet-outline'] },
  activities: { title: 'Activities', icons: ['receipt', 'receipt-outline'] },
  profile: { title: 'Profile', icons: ['person-circle', 'person-circle-outline'] },
};

function TabItem({ tab, focused, badge, reduceMotion, colors, onPress, onLongPress }) {
  const progress = useRef(new Animated.Value(focused ? 1 : 0)).current;

  useEffect(() => {
    if (reduceMotion) {
      progress.setValue(focused ? 1 : 0);
      return;
    }
    Animated.spring(progress, { toValue: focused ? 1 : 0, friction: 6, tension: 90, useNativeDriver: true }).start();
  }, [focused, reduceMotion, progress]);

  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      style={styles.item}
      accessibilityRole="tab"
      accessibilityLabel={badge != null ? `${tab.title}, ${badge} new` : tab.title}
      accessibilityState={{ selected: focused }}
    >
      <Animated.View
        style={{
          transform: [
            { translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [0, -3] }) },
            { scale: progress.interpolate({ inputRange: [0, 1], outputRange: [1, 1.18] }) },
          ],
        }}
      >
        <Ionicons name={tab.icons[focused ? 0 : 1]} size={23} color={focused ? colors.accent : colors.muted} />
        {badge != null && (
          <View style={styles.badge}>
            <Text style={styles.badgeText} maxFontSizeMultiplier={1}>{badge}</Text>
          </View>
        )}
      </Animated.View>
      <Text style={[styles.label, { color: focused ? colors.accent : colors.muted }]} numberOfLines={1} maxFontSizeMultiplier={1.2}>
        {tab.title}
      </Text>
    </Pressable>
  );
}

function CinematicTabBar({ state, descriptors, emitter, navigateToTab, onMenuPress, colors }) {
  const insets = useSafeAreaInsets();
  const [width, setWidth] = useState(0);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [reduceMotion, setReduceMotion] = useState(false);
  const slide = useRef(new Animated.Value(0)).current;
  const placed = useRef(false);

  const routes = state.routes.filter((route) => TABS[route.name]);
  const activeKey = state.routes[state.index].key;
  const activeIndex = routes.findIndex((route) => route.key === activeKey);
  const itemWidth = routes.length ? width / routes.length : 0;

  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then(setReduceMotion);
    const show = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', () => setKeyboardOpen(true));
    const hide = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => setKeyboardOpen(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  // Glide the gold highlight to the selected tab.
  useEffect(() => {
    if (!itemWidth || activeIndex < 0) return;
    const toValue = activeIndex * itemWidth;
    if (reduceMotion || !placed.current) {
      slide.setValue(toValue);
      placed.current = true;
      return;
    }
    Animated.spring(slide, { toValue, friction: 8, tension: 70, useNativeDriver: true }).start();
  }, [activeIndex, itemWidth, reduceMotion, slide]);

  if (keyboardOpen) return null;

  return (
    <View style={[styles.wrap, { paddingBottom: Math.max(insets.bottom, 12), backgroundColor: colors.background }]}>
      <View style={[styles.bar, { backgroundColor: colors.tabBar, borderColor: colors.border }]}>
        <View style={styles.row}>
          <View style={styles.tabsRow} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
            {itemWidth > 0 && activeIndex >= 0 && (
              <Animated.View
                pointerEvents="none"
                style={[styles.indicator, { width: itemWidth, transform: [{ translateX: slide }] }]}
              >
                <View style={styles.beam} />
                <View style={styles.glow} />
              </Animated.View>
            )}
            {routes.map((route) => {
              const focused = route.key === activeKey;
              return (
                <TabItem
                  key={route.key}
                  tab={TABS[route.name]}
                  focused={focused}
                  badge={descriptors[route.key].options.tabBarBadge}
                  reduceMotion={reduceMotion}
                  colors={colors}
                  onPress={() => {
                    const event = emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
                    if (!focused && !event.defaultPrevented) navigateToTab(route.key);
                  }}
                  onLongPress={() => emitter.emit({ type: 'tabLongPress', target: route.key })}
                />
              );
            })}
          </View>
          <Pressable onPress={onMenuPress} style={styles.menuButton} accessibilityRole="button" accessibilityLabel="Open menu">
            <Ionicons name="menu" size={23} color={colors.accent} />
          </Pressable>
        </View>
      </View>
    </View>
  );
}

function SidebarLink({ icon, title, subtitle, colors, onPress }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.drawerLink, pressed && styles.drawerLinkPressed]}>
      <View style={[styles.drawerLinkIcon, { backgroundColor: `${colors.accent}1F` }]}><Ionicons name={icon} size={21} color={colors.accent} /></View>
      <View style={styles.drawerLinkCopy}>
        <Text style={[styles.drawerLinkTitle, { color: colors.text }]}>{title}</Text>
        <Text style={[styles.drawerLinkSubtitle, { color: colors.muted }]}>{subtitle}</Text>
      </View>
      <Ionicons name="chevron-forward" size={17} color={colors.muted} />
    </Pressable>
  );
}

export default function TabLayout() {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const { colors } = useAppTheme();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const session = await getSession();
        if (!active) return;
        if (!session.accessToken) {
          setIsAdmin(false);
          return;
        }
        setIsAdmin(Boolean(session.user?.roles?.includes('president_admin') || session.user?.permissions?.includes('*')));
        const user = await api('/auth/me');
        if (active) setIsAdmin(Boolean(user?.roles?.includes('president_admin') || user?.permissions?.includes('*')));
      } catch (error) {
        if (!active) return;
        setIsAdmin(false);
        if (error.message === 'Session expired. Please sign in again.') {
          router.replace('/');
          return;
        }
        console.error('Unable to load sidebar permissions:', error);
      }
    })();
    return () => { active = false; };
  }, []);

  const openRoute = (path) => {
    setDrawerOpen(false);
    router.push(path);
  };

  return (
    <View style={[styles.layout, { backgroundColor: colors.background }]}>
      <Tabs
        tabBar={(props) => <CinematicTabBar {...props} colors={colors} onMenuPress={() => setDrawerOpen(true)} />}
        screenOptions={{ headerShown: false }}
      >
        {Object.entries(TABS).map(([name, { title }]) => (
          <Tabs.Screen key={name} name={name} options={{ title }} />
        ))}
      </Tabs>
      <Modal visible={drawerOpen} transparent animationType="fade" onRequestClose={() => setDrawerOpen(false)} statusBarTranslucent>
        <View style={[styles.drawerStage, { backgroundColor: colors.overlay }]}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setDrawerOpen(false)} accessibilityLabel="Close menu" />
          <View style={[styles.drawerPanel, { width: Math.min(width * 0.86, 360), paddingTop: insets.top + 22, paddingBottom: insets.bottom + 18, backgroundColor: colors.surface, borderColor: colors.border }]}>
            <View style={styles.drawerHeader}>
              <View style={styles.drawerBrand}>
                <View style={[styles.drawerBrandIcon, { backgroundColor: colors.accent }]}><Ionicons name="people" size={22} color={colors.background} /></View>
                <View>
                  <Text style={[styles.drawerBrandTitle, { color: colors.text }]}>Trio Jangi</Text>
                  <Text style={[styles.drawerBrandSubtitle, { color: colors.muted }]}>Member menu</Text>
                </View>
              </View>
              <Pressable onPress={() => setDrawerOpen(false)} accessibilityRole="button" accessibilityLabel="Close menu" hitSlop={12}>
                <Ionicons name="close" size={25} color={colors.muted} />
              </Pressable>
            </View>
            <View style={styles.drawerRule} />
            <SidebarLink
              icon="document-text"
              colors={colors}
              title="Minutes"
              subtitle="Write, polish, and review your minutes"
              onPress={() => openRoute('/minutes')}
            />
            <SidebarLink
              icon="images"
              colors={colors}
              title="Gallery"
              subtitle="Share photos and videos"
              onPress={() => openRoute('/gallery')}
            />
            <SidebarLink
              icon="shuffle"
              colors={colors}
              title="Jangi draw"
              subtitle="Draw and view payout order"
              onPress={() => openRoute('/jangi-draw')}
            />
            {isAdmin && (
              <SidebarLink
                icon="settings"
                colors={colors}
                title="Jangi settings"
                subtitle="Schedule cycles and verify payments"
                onPress={() => openRoute('/jangi-admin')}
              />
            )}
            <View style={styles.drawerFooter}>
              <Ionicons name="shield-checkmark-outline" size={16} color={colors.muted} />
              <Text style={[styles.drawerFooterText, { color: colors.muted }]}>{isAdmin ? 'Administrator access' : 'Member access'}</Text>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  layout: { flex: 1 },
  wrap: { backgroundColor: '#FBF7F2', paddingHorizontal: 12, paddingTop: 8 },
  bar: {
    backgroundColor: night, borderRadius: 28, borderWidth: 1, borderColor: 'rgba(233,180,76,0.45)', paddingHorizontal: 6,
    shadowColor: night, shadowOpacity: 0.35, shadowRadius: 16, shadowOffset: { width: 0, height: 8 }, elevation: 12,
  },
  row: { flexDirection: 'row', height: 70, alignItems: 'stretch' },
  tabsRow: { flex: 1, flexDirection: 'row' },
  menuButton: { width: 46, alignItems: 'center', justifyContent: 'center' },
  indicator: { position: 'absolute', top: 0, bottom: 0, left: 0, alignItems: 'center' },
  beam: { width: 30, height: 4, borderBottomLeftRadius: 4, borderBottomRightRadius: 4, backgroundColor: gold },
  glow: { position: 'absolute', top: 9, width: 52, height: 52, borderRadius: 26, backgroundColor: 'rgba(233,180,76,0.14)' },
  item: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 4 },
  label: { color: rose, fontSize: 11, fontWeight: '700' },
  labelActive: { color: gold },
  badge: {
    position: 'absolute', top: -5, right: -10, minWidth: 17, height: 17, borderRadius: 9, paddingHorizontal: 4,
    backgroundColor: '#D9483B', alignItems: 'center', justifyContent: 'center',
  },
  badgeText: { color: '#FFF', fontSize: 10, fontWeight: '800' },
  drawerStage: { flex: 1, flexDirection: 'row' },
  drawerPanel: { height: '100%', backgroundColor: night, paddingHorizontal: 22, borderRightWidth: 1, borderColor: 'rgba(233,180,76,0.35)' },
  drawerHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 22 },
  drawerBrand: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  drawerBrandIcon: { width: 42, height: 42, borderRadius: 21, backgroundColor: gold, alignItems: 'center', justifyContent: 'center' },
  drawerBrandTitle: { color: '#FFF6E6', fontSize: 18, fontWeight: '900' },
  drawerBrandSubtitle: { color: rose, fontSize: 12, marginTop: 2 },
  drawerRule: { height: 1, backgroundColor: 'rgba(233,180,76,0.26)', marginBottom: 16 },
  drawerLink: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 15, paddingHorizontal: 10, borderRadius: 16 },
  drawerLinkPressed: { backgroundColor: 'rgba(233,180,76,0.12)' },
  drawerLinkIcon: { width: 38, height: 38, borderRadius: 12, backgroundColor: 'rgba(233,180,76,0.12)', alignItems: 'center', justifyContent: 'center' },
  drawerLinkCopy: { flex: 1 },
  drawerLinkTitle: { color: '#FFF6E6', fontSize: 15, fontWeight: '800' },
  drawerLinkSubtitle: { color: rose, fontSize: 11, marginTop: 4 },
  drawerFooter: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 'auto', paddingTop: 18, borderTopWidth: 1, borderTopColor: 'rgba(233,180,76,0.18)' },
  drawerFooterText: { color: rose, fontSize: 12, fontWeight: '700' },
});