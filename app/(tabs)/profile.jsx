import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, Animated, Easing, Image, Platform, Pressable, ScrollView, StatusBar, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import * as LocalAuthentication from 'expo-local-authentication';
import * as ImagePicker from 'expo-image-picker';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api, clearSession, getSession, getStoredItem, saveSession, setStoredItem } from '../../src/api';
import { formatFCFA } from '../../src/components';
import { uploadProfileImage } from '../../src/cloudinary';

const NIGHT = '#0D0610', WINE = '#4A1238', GOLD = '#E9B44C', LIGHT = '#FFF4EA', SOFT = '#B8A6B6', RED = '#FF9A9A', GREEN = '#8CE6AC';

// Each card swings up into place, one after another.
function Rise({ index, still, style, children }) {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (still) { v.setValue(1); return; }
    Animated.spring(v, { toValue: 1, delay: 150 + index * 130, friction: 7, tension: 40, useNativeDriver: true }).start();
  }, [v, index, still]);
  return (
    <Animated.View style={[styles.card, style, {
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
  const off = disabled || loading;
  return (
    <Pressable onPress={onPress} disabled={off} accessibilityRole="button" accessibilityState={{ disabled: off, busy: loading }}
      style={({ pressed }) => [styles.button, outline && styles.outline, disabled && styles.off, pressed && styles.pressed]}>
      {loading ? <ActivityIndicator color={outline ? GOLD : NIGHT} />
        : <Text style={[styles.buttonText, outline && { color: GOLD }]}>{label}</Text>}
    </Pressable>
  );
}

function Heading({ icon, title, note }) {
  return (
    <View style={styles.row}>
      <View style={styles.icon}><Ionicons name={icon} size={22} color={GOLD} /></View>
      <View style={styles.flex}>
        <Text style={styles.heading}>{title}</Text>
        <Text style={styles.muted}>{note}</Text>
      </View>
    </View>
  );
}

function SecretField({ placeholder, ...props }) {
  const [hidden, setHidden] = useState(true);
  return (
    <View style={styles.field}>
      <TextInput {...props} secureTextEntry={hidden} autoCapitalize="none" placeholder={placeholder}
        placeholderTextColor="#8C7A8A" accessibilityLabel={placeholder} style={styles.input} />
      <Pressable onPress={() => setHidden((h) => !h)} hitSlop={10} accessibilityRole="button" accessibilityLabel={hidden ? 'Show password' : 'Hide password'}>
        <Ionicons name={hidden ? 'eye-outline' : 'eye-off-outline'} size={20} color={SOFT} />
      </Pressable>
    </View>
  );
}

export default function Profile() {
  const insets = useSafeAreaInsets();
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
    StatusBar.setBarStyle('light-content');
    return () => StatusBar.setBarStyle('dark-content');
  }, []));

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
    if (Platform.OS !== 'web') {
      getStoredItem('biometricEnabled').then((value) => setBiometricEnabled(value === 'true'));
      LocalAuthentication.hasHardwareAsync().then(setAvailable);
    }
    return () => { active = false; };
  }, []);

  const toggleBiometric = async (value) => {
    if (value) {
      const result = await LocalAuthentication.authenticateAsync({ promptMessage: 'Confirm biometric setup' });
      if (!result.success) return;
    }
    setBiometricEnabled(value);
    await setStoredItem('biometricEnabled', value ? 'true' : 'false');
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

  return (
    <ScrollView style={styles.page} contentContainerStyle={{ paddingBottom: 100 }} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
      <LinearGradient colors={[NIGHT, WINE, '#7A2450', NIGHT]} locations={[0, 0.45, 0.8, 1]} style={[styles.hero, { paddingTop: insets.top + 28 }]}>
        <View style={styles.stage}>
          {[[180, '68deg', '35deg', '0deg', '360deg'], [180, '68deg', '-35deg', '360deg', '0deg']].map(([size, x, y, from, to]) => (
            <Animated.View key={y} style={[styles.ring, { width: size, height: size, borderRadius: size / 2, transform: [{ perspective: 800 }, { rotateY: y }, { rotateX: x }, { rotate: turn(from, to) }] }]}>
              <View style={styles.moon} />
            </Animated.View>
          ))}
          <View style={styles.avatar}>
            {profilePicture ? <Image source={{ uri: profilePicture }} style={styles.avatarImage} /> : <Text style={styles.initials}>{initials}</Text>}
          </View>
        </View>
        <Text style={styles.name}>{name}</Text>
        <Text style={styles.muted}>{session?.user?.email}</Text>
        {isJangiAdmin ? <Text style={styles.badge}>Jangi administrator</Text> : null}
      </LinearGradient>

      <View style={styles.body}>
        <Rise index={0} still={still}>
          <Heading icon="person" title="Edit profile" note="Update your display name and profile picture." />
          <TextInput
            value={nameDraft}
            onChangeText={(value) => { setNameDraft(value); setProfileSaved(false); }}
            placeholder="Your name"
            placeholderTextColor="#8C7A8A"
            autoCapitalize="words"
            maxLength={100}
            accessibilityLabel="Profile name"
            style={styles.input}
          />
          <Button
            label={selectedPhoto || session?.user?.picture ? 'Change profile picture' : 'Choose profile picture'}
            onPress={chooseProfilePicture}
            disabled={profileSaving}
            outline
          />
          {selectedPhoto ? <Text style={styles.muted}>New photo selected. Save to upload and apply it.</Text> : null}
          {profileError ? <Text style={styles.error}>{profileError}</Text> : null}
          {profileSaved ? <Text style={styles.success}>Your profile was updated.</Text> : null}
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
                  style={({ pressed }) => [styles.plan, selected && styles.planOn, pressed && styles.pressed]}>
                  <View style={styles.flex}>
                    <Text style={styles.heading}>{plan.name}</Text>
                    <Text style={styles.amount}>{formatFCFA(plan.monthlyAmount)}</Text>
                    <Text style={styles.muted}>per month · {formatFCFA(total)} over {plan.durationMonths} months</Text>
                  </View>
                  <Ionicons name={selected ? 'checkmark-circle' : 'ellipse-outline'} size={30} color={selected ? GOLD : SOFT} />
                </Pressable>
              );
            })}
            {membership?.plan?.name ? <Text style={styles.muted}>Current plan: {membership.plan.name}</Text> : null}
            {planError ? <Text style={styles.error}>{planError}</Text> : null}
            {planSaved ? <Text style={styles.success}>Your Jangi plan was updated.</Text> : null}
            <Button label="Save Jangi plan" onPress={updateJangiPlan} loading={planLoading}
              disabled={!selectedPlanCode || selectedPlanCode === membership?.plan?.code} />
          </Rise>
        ) : null}

        <Rise index={2} still={still} style={styles.row}>
          <View style={styles.flex}>
            <Heading icon="finger-print" title="Biometric unlock" note={available ? 'Use your device security' : 'Not available on this device'} />
          </View>
          <Switch value={biometricEnabled} onValueChange={toggleBiometric} disabled={!available}
            trackColor={{ true: GOLD, false: '#3A2A40' }} thumbColor={LIGHT} accessibilityLabel="Biometric unlock" />
        </Rise>

        <Rise index={3} still={still}>
          <Heading icon="lock-closed" title={session?.user?.hasPassword ? 'Change email password' : 'Add email password'} note="Another way to sign in." />
          {session?.user?.hasPassword ? (
            <SecretField value={currentPassword} onChangeText={setCurrentPassword} autoComplete="current-password" textContentType="password" placeholder="Current password" />
          ) : null}
          <SecretField value={newPassword} onChangeText={setNewPassword} autoComplete="new-password" textContentType="newPassword" placeholder="New password" />
          <View style={styles.meter}>
            <View style={[styles.meterFill, { width: `${Math.min(100, (newPassword.length / 8) * 100)}%`, backgroundColor: newPassword.length >= 8 ? GREEN : GOLD }]} />
          </View>
          <Text style={styles.muted}>{newPassword.length >= 8 ? 'Length is good.' : 'At least 8 characters.'}</Text>
          {passwordError ? <Text style={styles.error}>{passwordError}</Text> : null}
          {passwordSaved ? <Text style={styles.success}>Email password saved.</Text> : null}
          <Button label={session?.user?.hasPassword ? 'Change password' : 'Add email password'} onPress={updatePassword} loading={passwordLoading}
            disabled={!session?.accessToken || newPassword.length < 8 || (session?.user?.hasPassword && !currentPassword)} />
        </Rise>

        <Button outline label="Sign out" onPress={signOut} />
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: NIGHT },
  flex: { flex: 1 },
  hero: { alignItems: 'center', paddingHorizontal: 24, paddingBottom: 30 },
  stage: { width: 200, height: 170, alignItems: 'center', justifyContent: 'center' },
  ring: { position: 'absolute', alignItems: 'center', borderWidth: 2, borderColor: 'rgba(233,180,76,0.55)' },
  moon: { width: 14, height: 14, borderRadius: 7, marginTop: -8, backgroundColor: LIGHT },
  avatar: { width: 92, height: 92, borderRadius: 46, alignItems: 'center', justifyContent: 'center', backgroundColor: GOLD, borderWidth: 5, borderColor: '#FFE3A8', borderBottomColor: '#9A6A18', elevation: 14, shadowColor: GOLD, shadowOpacity: 0.8, shadowRadius: 20 },
  avatarImage: { width: '100%', height: '100%', borderRadius: 46 },
  initials: { color: NIGHT, fontSize: 30, fontWeight: '900' },
  name: { color: LIGHT, fontSize: 32, fontWeight: '900', textAlign: 'center', marginTop: 10 },
  badge: { color: GOLD, fontWeight: '800', marginTop: 10, borderWidth: 1, borderColor: GOLD, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 5 },
  body: { paddingHorizontal: 20, gap: 16 },
  card: { padding: 18, borderRadius: 24, gap: 12, backgroundColor: '#1C0D20', borderWidth: 1, borderColor: 'rgba(233,180,76,0.25)' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  icon: { width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(233,180,76,0.14)' },
  heading: { color: LIGHT, fontSize: 17, fontWeight: '900' },
  muted: { color: SOFT, fontSize: 13, lineHeight: 19 },
  plan: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16, borderRadius: 18, borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.14)' },
  planOn: { borderColor: GOLD, backgroundColor: WINE },
  amount: { color: GOLD, fontSize: 28, fontWeight: '900', marginTop: 6 },
  input: { color: LIGHT, padding: 14, minHeight: 52, borderRadius: 16, backgroundColor: 'rgba(255,255,255,0.07)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.14)' },
  field: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, borderRadius: 16, backgroundColor: 'rgba(255,255,255,0.07)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.14)' },
  input: { flex: 1, color: LIGHT, minHeight: 54 },
  meter: { height: 6, borderRadius: 3, overflow: 'hidden', backgroundColor: 'rgba(255,255,255,0.12)' },
  meterFill: { height: '100%' },
  error: { color: RED },
  success: { color: GREEN, fontWeight: '700' },
  button: { minHeight: 54, borderRadius: 27, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16, backgroundColor: GOLD, borderWidth: 1, borderColor: GOLD, borderBottomWidth: 5, borderBottomColor: '#9A6A18' },
  outline: { backgroundColor: 'transparent', borderBottomWidth: 1, borderBottomColor: GOLD },
  buttonText: { color: NIGHT, fontSize: 16, fontWeight: '900' },
  off: { opacity: 0.45 },
  pressed: { transform: [{ scale: 0.97 }] },
});