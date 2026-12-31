import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, Animated, Easing, Image, KeyboardAvoidingView, Platform, Pressable, ScrollView, StatusBar, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { VideoView, useVideoPlayer } from 'expo-video';
import * as LocalAuthentication from 'expo-local-authentication';
import * as ImagePicker from 'expo-image-picker';
import { api, clearSession, getSession, getStoredItem, saveSession, setStoredItem } from '../../src/api';
import { disableWebBiometric, isWebBiometricAvailable, registerWebBiometric } from '../../src/web-biometric';
import { formatFCFA } from '../../src/components';
import { uploadProfileImage } from '../../src/cloudinary';
import { useAppTheme } from '../../src/theme';

function ProfileBannerVideo({ uri }) {
  const player = useVideoPlayer(uri);
  useEffect(() => {
    player.muted = true;
    player.loop = true;
    player.play();
    return () => player.pause();
  }, [player]);
  return <VideoView player={player} style={StyleSheet.absoluteFill} nativeControls={false} contentFit="cover" playsInline />;
}

function ProfileGalleryCarousel() {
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
      .catch((error) => console.error('Unable to load Profile gallery carousel:', error));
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
                  ? <ProfileBannerVideo uri={item.mediaUrl} />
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

// Each card swings up into place, one after another.
function Rise({ index, still, style, children }) {
  const { colors } = useAppTheme();
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (still) { v.setValue(1); return; }
    Animated.spring(v, { toValue: 1, delay: 150 + index * 130, friction: 7, tension: 40, useNativeDriver: true }).start();
  }, [v, index, still]);
  return (
    <Animated.View style={[styles.card, {
      backgroundColor: colors.surface,
      borderColor: colors.border,
      shadowColor: colors.accent,
      shadowOpacity: colors.background === '#0D0610' ? 0.13 : 0.07,
    }, style, {
      opacity: v,
      transform: [
        { perspective: 1000 },
        { translateY: v.interpolate({ inputRange: [0, 1], outputRange: [70, 0] }) },
        { rotateX: v.interpolate({ inputRange: [0, 1], outputRange: ['-50deg', '0deg'] }) },
      ],
    }]}>
      {children}
    </Animated.View>
  );
}

function Button({ label, onPress, disabled, loading, outline }) {
  const { colors, mode } = useAppTheme();
  const off = disabled || loading;
  return (
    <Pressable onPress={onPress} disabled={off} accessibilityRole="button" accessibilityState={{ disabled: off, busy: loading }}
      style={({ pressed }) => [
        styles.button,
        outline && styles.outline,
        { backgroundColor: outline ? 'transparent' : colors.accent, borderColor: colors.accent, borderBottomColor: outline ? colors.border : colors.plum },
        disabled && styles.off,
        pressed && styles.pressed,
      ]}>
      {loading ? <ActivityIndicator color={outline ? colors.accent : mode === 'dark' ? colors.background : '#FFFFFF'} />
        : <Text style={[styles.buttonText, { color: outline ? colors.accent : mode === 'dark' ? colors.background : '#FFFFFF' }]}>{label}</Text>}
    </Pressable>
  );
}

function Heading({ icon, title, note }) {
  const { colors } = useAppTheme();
  return (
    <View style={styles.row}>
      <View style={[styles.icon, { backgroundColor: `${colors.accent}24` }]}><Ionicons name={icon} size={22} color={colors.accent} /></View>
      <View style={styles.flex}>
        <Text style={[styles.heading, { color: colors.text }]}>{title}</Text>
        <Text style={[styles.muted, { color: colors.muted }]}>{note}</Text>
      </View>
    </View>
  );
}

function SecretField({ placeholder, ...props }) {
  const { colors } = useAppTheme();
  const [hidden, setHidden] = useState(true);
  return (
    <View style={[styles.field, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      <TextInput {...props} secureTextEntry={hidden} autoCapitalize="none" placeholder={placeholder}
        placeholderTextColor={colors.muted} accessibilityLabel={placeholder} style={[styles.secretInput, { color: colors.text }]} />
      <Pressable onPress={() => setHidden((h) => !h)} hitSlop={10} accessibilityRole="button" accessibilityLabel={hidden ? 'Show password' : 'Hide password'}>
        <Ionicons name={hidden ? 'eye-outline' : 'eye-off-outline'} size={20} color={colors.muted} />
      </Pressable>
    </View>
  );
}

export default function Profile() {
  const { colors, mode } = useAppTheme();
  const [session, setSession] = useState(null);
  const [nameDraft, setNameDraft] = useState('');
  const [selectedPhoto, setSelectedPhoto] = useState(null);
  const [pendingPictureUrl, setPendingPictureUrl] = useState('');
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileError, setProfileError] = useState('');
  const [profileSaved, setProfileSaved] = useState(false);
  const [membership, setMembership] = useState(null);
  const [plans, setPlans] = useState([]);
  const [selectedPlanCode, setSelectedPlanCode] = useState('');
  const [planLoading, setPlanLoading] = useState(false);
  const [planError, setPlanError] = useState('');
  const [planSaved, setPlanSaved] = useState(false);
  const [biometricEnabled, setBiometricEnabled] = useState(false);
  const [available, setAvailable] = useState(false);
  const [biometricError, setBiometricError] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [passwordLoading, setPasswordLoading] = useState(false);
  const [passwordError, setPasswordError] = useState('');
  const [passwordSaved, setPasswordSaved] = useState(false);
  const [still, setStill] = useState(false);
  const spin = useRef(new Animated.Value(0)).current;
  const isJangiAdmin = session?.user?.permissions?.includes('*')
    || session?.user?.roles?.includes('president_admin');

  useFocusEffect(useCallback(() => {
    StatusBar.setBarStyle(mode === 'dark' ? 'light-content' : 'dark-content');
    return () => StatusBar.setBarStyle(mode === 'dark' ? 'light-content' : 'dark-content');
  }, [mode]));

  useEffect(() => {
    let loop;
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled().then((reduce) => {
      if (!alive) return;
      setStill(reduce);
      if (reduce) return;
      loop = Animated.loop(Animated.timing(spin, { toValue: 1, duration: 9000, easing: Easing.linear, useNativeDriver: true }));
      loop.start();
    });
    return () => { alive = false; loop?.stop(); };
  }, [spin]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const currentSession = await getSession();
        if (!active) return;
        setSession(currentSession);
        setNameDraft(currentSession.user?.name || '');
        const isAdmin = currentSession.user?.permissions?.includes('*')
          || currentSession.user?.roles?.includes('president_admin');
        if (!isAdmin) return;
        setPlanLoading(true);
        const [dashboard, planList] = await Promise.all([api('/jangi/dashboard'), api('/jangi/plans')]);
        if (!active) return;
        setMembership(dashboard.membership);
        setPlans(planList);
        setSelectedPlanCode(dashboard.membership?.plan?.code || 'FULL');
      } catch (error) {
        if (active) setPlanError(error.message);
      } finally {
        if (active) setPlanLoading(false);
      }
    })();
    if (Platform.OS === 'web') {
      Promise.all([
        getStoredItem('biometricEnabled'),
        getStoredItem('webBiometricCredentialId'),
        isWebBiometricAvailable(),
      ]).then(([enabled, credentialId, supported]) => {
        if (!active) return;
        setBiometricEnabled(enabled === 'true' && Boolean(credentialId));
        setAvailable(supported);
      }).catch((error) => {
        if (active) setBiometricError(error.message || 'Unable to check device passkey support.');
      });
    } else {
      Promise.all([getStoredItem('biometricEnabled'), LocalAuthentication.hasHardwareAsync()])
        .then(([value, hardwareAvailable]) => {
          if (!active) return;
          setBiometricEnabled(value === 'true');
          setAvailable(hardwareAvailable);
        })
        .catch((error) => {
          if (active) setBiometricError(error.message || 'Unable to check biometric support.');
        });
    }
    return () => { active = false; };
  }, []);

  const toggleBiometric = async (value) => {
    setBiometricError('');
    try {
      if (Platform.OS === 'web') {
        if (value) await registerWebBiometric(session?.user);
        else await disableWebBiometric();
      } else if (value) {
        const result = await LocalAuthentication.authenticateAsync({ promptMessage: 'Confirm biometric setup' });
        if (!result.success) return;
      }
      await setStoredItem('biometricEnabled', value ? 'true' : 'false');
      setBiometricEnabled(value);
    } catch (error) {
      setBiometricError(error.message || 'Unable to update biometric unlock.');
    }
  };

  const signOut = async () => {
    await clearSession();
    router.replace('/');
  };

  const updatePassword = async () => {
    setPasswordLoading(true);
    setPasswordError('');
    setPasswordSaved(false);
    try {
      await api('/auth/email/password', {
        method: 'PUT',
        body: JSON.stringify({ currentPassword: session?.user?.hasPassword ? currentPassword : undefined, newPassword }),
      });
      const user = { ...session.user, hasPassword: true };
      await saveSession({ user });
      setSession({ ...session, user });
      setCurrentPassword('');
      setNewPassword('');
      setPasswordSaved(true);
    } catch (error) {
      setPasswordError(error.message);
    } finally {
      setPasswordLoading(false);
    }
  };

  const chooseProfilePicture = async () => {
    setProfileError('');
    setProfileSaved(false);
    try {
      if (Platform.OS !== 'web') {
        const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (!permission.granted) throw new Error('Allow photo library access to choose a profile picture');
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.85,
      });
      if (result.canceled) return;
      const asset = result.assets?.[0];
      if (!asset) throw new Error('No profile picture was selected');
      if (asset.mimeType && !asset.mimeType.startsWith('image/')) {
        throw new Error('Choose an image file for your profile picture');
      }
      if (asset.fileSize && asset.fileSize > 5 * 1024 * 1024) {
        throw new Error('Choose a profile picture smaller than 5 MB');
      }
      setSelectedPhoto(asset);
      setPendingPictureUrl('');
    } catch (error) {
      setProfileError(error.message);
    }
  };

  const updateProfile = async () => {
    const updatedName = nameDraft.trim();
    if (updatedName.length < 2 || updatedName.length > 100) {
      setProfileError('Your name must be between 2 and 100 characters');
      return;
    }
    setProfileSaving(true);
    setProfileError('');
    setProfileSaved(false);
    try {
      let picture = pendingPictureUrl;
      if (selectedPhoto) {
        picture = await uploadProfileImage(selectedPhoto);
        setPendingPictureUrl(picture);
        setSelectedPhoto(null);
      }
      const profile = { name: updatedName };
      if (picture) profile.picture = picture;
      const response = await api('/auth/me', {
        method: 'PATCH',
        body: JSON.stringify(profile),
      });
      const user = { ...session.user, ...response.user };
      await saveSession({ user });
      setSession({ ...session, user });
      setNameDraft(user.name);
      setPendingPictureUrl('');
      setProfileSaved(true);
    } catch (error) {
      setProfileError(error.message);
    } finally {
      setProfileSaving(false);
    }
  };

  const updateJangiPlan = async () => {
    setPlanLoading(true);
    setPlanError('');
    setPlanSaved(false);
    try {
      const response = await api('/jangi/me/plan', { method: 'PUT', body: JSON.stringify({ planCode: selectedPlanCode }) });
      setMembership(response.membership);
      setSelectedPlanCode(response.membership?.plan?.code || selectedPlanCode);
      setPlanSaved(true);
    } catch (error) {
      setPlanError(error.message);
    } finally {
      setPlanLoading(false);
    }
  };

  const name = nameDraft.trim() || session?.user?.name || 'Member';
  const initials = name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  const profilePicture = selectedPhoto?.uri || pendingPictureUrl || session?.user?.picture;
  const profileChanged = nameDraft.trim() !== (session?.user?.name || '')
    || Boolean(selectedPhoto || pendingPictureUrl);
  const turn = (from, to) => spin.interpolate({ inputRange: [0, 1], outputRange: [from, to] });
  const heroColors = mode === 'dark'
    ? ['#170D1D', colors.burgundy, '#612041']
    : ['#4C1835', '#702448', '#A64D63'];

  return (
    <KeyboardAvoidingView
      style={[styles.page, { backgroundColor: colors.background }]}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      keyboardVerticalOffset={0}
    >
      <ScrollView style={[styles.page, { backgroundColor: colors.background }]} contentContainerStyle={{ paddingBottom: 100 }} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
      <LinearGradient colors={heroColors} locations={[0, 0.58, 1]} style={[styles.hero, { paddingTop: 24 }]}>
        <ProfileGalleryCarousel />
        <View style={styles.heroEyebrow}>
          <Ionicons name="sparkles" size={14} color={colors.champagne} />
          <Text style={[styles.heroEyebrowText, { color: colors.champagne }]}>YOUR ACCOUNT</Text>
        </View>
        <View style={styles.stage}>
          {[[180, '68deg', '35deg', '0deg', '360deg'], [180, '68deg', '-35deg', '360deg', '0deg']].map(([size, x, y, from, to]) => (
            <Animated.View key={y} style={[styles.ring, { width: size, height: size, borderRadius: size / 2, borderColor: `${colors.champagne}88`, transform: [{ perspective: 800 }, { rotateY: y }, { rotateX: x }, { rotate: turn(from, to) }] }]}>
              <View style={[styles.moon, { backgroundColor: colors.champagne }]} />
            </Animated.View>
          ))}
          <View style={[styles.avatar, { backgroundColor: colors.accent, borderColor: colors.surface, shadowColor: colors.champagne }]}>
            {profilePicture ? <Image source={{ uri: profilePicture }} style={styles.avatarImage} /> : <Text style={[styles.initials, { color: mode === 'dark' ? colors.background : '#FFF4EA' }]}>{initials}</Text>}
          </View>
        </View>
        <Text style={[styles.name, { color: colors.text }]}>{name}</Text>
        <View style={styles.emailLine}>
          <Ionicons name="mail-outline" size={15} color={colors.rose} />
          <Text style={[styles.heroEmail, { color: colors.rose }]} numberOfLines={1}>{session?.user?.email || 'Member account'}</Text>
        </View>
        <View style={[styles.badge, { borderColor: `${colors.champagne}88`, backgroundColor: `${colors.champagne}1A` }]}>
          <Ionicons name={isJangiAdmin ? 'shield-checkmark' : 'people'} size={13} color={colors.champagne} />
          <Text style={[styles.badgeText, { color: colors.champagne }]}>{isJangiAdmin ? 'Jangi administrator' : 'Jangi member'}</Text>
        </View>
      </LinearGradient>

      <View style={styles.body}>
        <View style={styles.sectionIntro}>
          <Text style={[styles.sectionKicker, { color: colors.accent }]}>ACCOUNT & SECURITY</Text>
          <Text style={[styles.sectionTitle, { color: colors.text }]}>Personal settings</Text>
        </View>
        <Rise index={0} still={still}>
          <Heading icon="person" title="Edit profile" note="Update your display name and profile picture." />
          <TextInput
            value={nameDraft}
            onChangeText={(value) => { setNameDraft(value); setProfileSaved(false); }}
            placeholder="Your name"
            placeholderTextColor={colors.muted}
            autoCapitalize="words"
            maxLength={100}
            accessibilityLabel="Profile name"
            style={[styles.profileInput, { color: colors.text, backgroundColor: colors.surface, borderColor: colors.border }]}
          />
          <Button
            label={selectedPhoto || session?.user?.picture ? 'Change profile picture' : 'Choose profile picture'}
            onPress={chooseProfilePicture}
            disabled={profileSaving}
            outline
          />
          {selectedPhoto ? <Text style={[styles.muted, { color: colors.muted }]}>New photo selected. Save to upload and apply it.</Text> : null}
          {profileError ? <Text style={[styles.error, { color: colors.danger }]}>{profileError}</Text> : null}
          {profileSaved ? <Text style={[styles.success, { color: colors.success }]}>Your profile was updated.</Text> : null}
          <Button
            label="Save profile"
            onPress={updateProfile}
            loading={profileSaving}
            disabled={!profileChanged || nameDraft.trim().length < 2}
          />
        </Rise>

        {isJangiAdmin ? (
          <Rise index={1} still={still}>
            <Heading icon="people" title="My Jangi plan" note="Choose your Full Name or Half Name plan." />
            {plans.map((plan) => {
              const selected = plan.code === selectedPlanCode;
              const total = Number(plan.monthlyAmount) * Number(plan.durationMonths);
              return (
                <Pressable key={plan.code} onPress={() => { setSelectedPlanCode(plan.code); setPlanSaved(false); }}
                  accessibilityRole="radio" accessibilityState={{ checked: selected }}
                  style={({ pressed }) => [
                    styles.plan,
                    { borderColor: colors.border },
                    selected && { borderColor: colors.accent, backgroundColor: `${colors.accent}14` },
                    pressed && styles.pressed,
                  ]}>
                  <View style={styles.flex}>
                    <Text style={[styles.heading, { color: colors.text }]}>{plan.name}</Text>
                    <Text style={[styles.amount, { color: colors.accent }]}>{formatFCFA(plan.monthlyAmount)}</Text>
                    <Text style={[styles.muted, { color: colors.muted }]}>per month · {formatFCFA(total)} over {plan.durationMonths} months</Text>
                  </View>
                  <Ionicons name={selected ? 'checkmark-circle' : 'ellipse-outline'} size={30} color={selected ? colors.accent : colors.muted} />
                </Pressable>
              );
            })}
            {membership?.plan?.name ? <Text style={[styles.muted, { color: colors.muted }]}>Current plan: {membership.plan.name}</Text> : null}
            {planError ? <Text style={[styles.error, { color: colors.danger }]}>{planError}</Text> : null}
            {planSaved ? <Text style={[styles.success, { color: colors.success }]}>Your Jangi plan was updated.</Text> : null}
            <Button label="Save Jangi plan" onPress={updateJangiPlan} loading={planLoading}
              disabled={!selectedPlanCode || selectedPlanCode === membership?.plan?.code} />
          </Rise>
        ) : null}

        <Rise index={2} still={still} style={styles.row}>
          <View style={styles.flex}>
            <Heading
              icon={Platform.OS === 'web' ? 'scan-outline' : 'finger-print'}
              title={Platform.OS === 'web' ? 'Face ID / device passkey' : 'Biometric unlock'}
              note={available
                ? Platform.OS === 'web'
                  ? 'Uses Face ID, Windows Hello, or the device check offered by your browser (a PIN may be offered). Face data stays on your device.'
                  : 'Use your device security'
                : Platform.OS === 'web'
                  ? 'Requires HTTPS and a browser with device passkey support'
                  : 'Not available on this device'}
            />
            {biometricError ? <Text style={[styles.error, { color: colors.danger }]}>{biometricError}</Text> : null}
          </View>
          <Switch value={biometricEnabled} onValueChange={toggleBiometric} disabled={!available}
            trackColor={{ true: colors.accent, false: colors.border }} thumbColor={mode === 'dark' ? colors.text : '#FFFFFF'}
            accessibilityLabel={Platform.OS === 'web' ? 'Face ID or device passkey unlock' : 'Biometric unlock'} />
        </Rise>

        <Rise index={3} still={still}>
          <Heading icon="lock-closed" title={session?.user?.hasPassword ? 'Change email password' : 'Add email password'} note="Another way to sign in." />
          {session?.user?.hasPassword ? (
            <SecretField value={currentPassword} onChangeText={setCurrentPassword} autoComplete="current-password" textContentType="password" placeholder="Current password" />
          ) : null}
          <SecretField value={newPassword} onChangeText={setNewPassword} autoComplete="new-password" textContentType="newPassword" placeholder="New password" />
          <View style={[styles.meter, { backgroundColor: colors.border }]}>
            <View style={[styles.meterFill, { width: `${Math.min(100, (newPassword.length / 8) * 100)}%`, backgroundColor: newPassword.length >= 8 ? colors.success : colors.accent }]} />
          </View>
          <Text style={[styles.muted, { color: colors.muted }]}>{newPassword.length >= 8 ? 'Length is good.' : 'At least 8 characters.'}</Text>
          {passwordError ? <Text style={[styles.error, { color: colors.danger }]}>{passwordError}</Text> : null}
          {passwordSaved ? <Text style={[styles.success, { color: colors.success }]}>Email password saved.</Text> : null}
          <Button label={session?.user?.hasPassword ? 'Change password' : 'Add email password'} onPress={updatePassword} loading={passwordLoading}
            disabled={!session?.accessToken || newPassword.length < 8 || (session?.user?.hasPassword && !currentPassword)} />
        </Rise>

        <Button outline label="Sign out" onPress={signOut} />
      </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  flex: { flex: 1 },
  hero: { alignItems: 'center', paddingHorizontal: 24, paddingBottom: 30, overflow: 'hidden' },
  heroEyebrow: { flexDirection: 'row', alignItems: 'center', gap: 7, marginBottom: -4 },
  heroEyebrowText: { fontSize: 11, fontWeight: '800', letterSpacing: 1.7 },
  stage: { width: 200, height: 170, alignItems: 'center', justifyContent: 'center' },
  ring: { position: 'absolute', alignItems: 'center', borderWidth: 1.5 },
  moon: { width: 14, height: 14, borderRadius: 7, marginTop: -8 },
  avatar: { width: 100, height: 100, borderRadius: 50, alignItems: 'center', justifyContent: 'center', borderWidth: 4, elevation: 12, shadowOpacity: 0.55, shadowRadius: 20 },
  avatarImage: { width: '100%', height: '100%', borderRadius: 46 },
  initials: { fontSize: 30, fontWeight: '900' },
  name: { fontSize: 30, fontWeight: '900', textAlign: 'center', marginTop: 8, maxWidth: '100%' },
  emailLine: { maxWidth: '100%', flexDirection: 'row', alignItems: 'center', gap: 7, marginTop: 5 },
  heroEmail: { fontSize: 14, fontWeight: '500', flexShrink: 1 },
  badge: { flexDirection: 'row', alignItems: 'center', gap: 7, marginTop: 12, borderWidth: 1, borderRadius: 999, paddingHorizontal: 13, paddingVertical: 6 },
  badgeText: { fontSize: 12, fontWeight: '800' },
  body: { paddingHorizontal: 20, paddingTop: 24, paddingBottom: 14, gap: 16 },
  sectionIntro: { gap: 4, marginBottom: 2 },
  sectionKicker: { fontSize: 11, fontWeight: '800', letterSpacing: 1.5 },
  sectionTitle: { fontSize: 24, fontWeight: '900' },
  card: { padding: 18, borderRadius: 24, gap: 12, borderWidth: 1, shadowOffset: { width: 0, height: 8 }, shadowRadius: 18, elevation: 3 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  icon: { width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  heading: { fontSize: 17, fontWeight: '900' },
  muted: { fontSize: 13, lineHeight: 19 },
  plan: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16, borderRadius: 18, borderWidth: 1.5 },
  amount: { fontSize: 27, fontWeight: '900', marginTop: 6 },
  profileInput: { padding: 14, minHeight: 52, borderRadius: 16, borderWidth: 1 },
  field: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, borderRadius: 16, borderWidth: 1 },
  secretInput: { flex: 1, minHeight: 54 },
  meter: { height: 6, borderRadius: 3, overflow: 'hidden' },
  meterFill: { height: '100%' },
  error: { fontWeight: '600' },
  success: { fontWeight: '700' },
  button: { minHeight: 54, borderRadius: 27, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16, borderWidth: 1, borderBottomWidth: 4 },
  outline: { backgroundColor: 'transparent', borderBottomWidth: 1 },
  buttonText: { fontSize: 16, fontWeight: '900' },
  off: { opacity: 0.45 },
  pressed: { transform: [{ scale: 0.97 }] },
});