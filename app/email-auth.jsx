import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo, ActivityIndicator, Animated, Easing, Image, KeyboardAvoidingView,
  Platform, Pressable, ScrollView, StatusBar, StyleSheet, Text, TextInput,
  useWindowDimensions, View,
} from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { VideoView, useVideoPlayer } from 'expo-video';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api, clearSession, saveSession } from '../src/api';

const night = '#1B0710';
const wine = '#4A0F24';
const gold = '#E9B44C';
const ivory = '#FFF6E6';
const rose = '#C9A3AC';
const serif = Platform.select({ ios: 'Georgia', default: 'serif' });

function EmailAuthBannerVideo({ uri }) {
  const player = useVideoPlayer(uri);
  useEffect(() => {
    player.muted = true;
    player.loop = true;
    player.play();
    return () => player.pause();
  }, [player]);
  return <VideoView player={player} style={StyleSheet.absoluteFill} nativeControls={false} contentFit="cover" playsInline />;
}

function EmailAuthGalleryCarousel() {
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
    api('/gallery/public-banners')
      .then((result) => { if (active) setPosts(result.posts || []); })
      .catch((error) => console.error('Unable to load public Email Auth gallery carousel:', error));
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
                  ? <EmailAuthBannerVideo uri={item.mediaUrl} />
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

const EMBERS = Array.from({ length: 16 }, (_, i) => ({
  x: ((i * 61) % 97) / 100,
  size: 2 + (i % 3) * 2,
  duration: 6000 + (i % 5) * 1400,
  delay: (i * 530) % 4200,
}));

function Ember({ x, size, duration, delay, width, height }) {
  const t = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(Animated.sequence([
      Animated.delay(delay),
      Animated.timing(t, { toValue: 1, duration, easing: Easing.linear, useNativeDriver: true }),
    ]));
    loop.start();
    return () => loop.stop();
  }, [t, delay, duration]);

  return (
    <Animated.View
      style={{
        position: 'absolute', left: x * width, top: height,
        width: size, height: size, borderRadius: size, backgroundColor: gold,
        opacity: t.interpolate({ inputRange: [0, 0.15, 0.7, 1], outputRange: [0, 0.9, 0.4, 0] }),
        transform: [{ translateY: t.interpolate({ inputRange: [0, 1], outputRange: [0, -height] }) }],
      }}
    />
  );
}

// Three orbiting rings, one for each member of the trio.
function Orbit({ size, spin, reverse }) {
  return (
    <Animated.View
      style={[styles.ring, {
        width: size, height: size, borderRadius: size / 2,
        transform: [{ rotate: spin.interpolate({ inputRange: [0, 1], outputRange: reverse ? ['360deg', '0deg'] : ['0deg', '360deg'] }) }],
      }]}
    >
      <View style={styles.orb} />
    </Animated.View>
  );
}

function Field({ label, trailing, ...props }) {
  const [focused, setFocused] = useState(false);
  return (
    <View style={[styles.field, focused && styles.fieldFocused]}>
      <Text style={styles.label}>{label}</Text>
      <View style={styles.inputRow}>
        <TextInput
          {...props}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          placeholderTextColor="#8E6B75"
          selectionColor={gold}
          accessibilityLabel={label}
          style={styles.input}
        />
        {trailing}
      </View>
    </View>
  );
}

export default function EmailAuth() {
  const [mode, setMode] = useState('login');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [motion, setMotion] = useState(false);
  const isRegistering = mode === 'register';
  const isForgotPassword = mode === 'forgot';
  const disabled = !email.trim() || (!isForgotPassword && !password) || (isRegistering && (!name.trim() || password.length < 8));

  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const curtain = useRef(new Animated.Value(0)).current;
  const hero = useRef(new Animated.Value(0)).current;
  const title = useRef(new Animated.Value(0)).current;
  const sheet = useRef(new Animated.Value(0)).current;
  const spin = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    let alive = true;
    let orbit;
    AccessibilityInfo.isReduceMotionEnabled().then((reduce) => {
      if (!alive) return;
      if (reduce) {
        [curtain, hero, title, sheet].forEach((v) => v.setValue(1));
        return;
      }
      setMotion(true);
      const run = (value, duration) => Animated.timing(value, {
        toValue: 1, duration, easing: Easing.out(Easing.cubic), useNativeDriver: true,
      });
      // Opening shot: bars part, logo pushes in, title rises, form arrives.
      Animated.sequence([
        Animated.delay(300),
        run(curtain, 900),
        Animated.stagger(350, [run(hero, 1100), run(title, 800), run(sheet, 800)]),
      ]).start();
      orbit = Animated.loop(Animated.timing(spin, {
        toValue: 1, duration: 18000, easing: Easing.linear, useNativeDriver: true,
      }));
      orbit.start();
    });
    return () => {
      alive = false;
      orbit?.stop();
    };
  }, [curtain, hero, title, sheet, spin]);

  const submit = async () => {
    if (disabled || loading) return;
    setLoading(true);
    setError('');
    setSuccess('');
    try {
      if (isForgotPassword) {
        const result = await api('/auth/email/forgot-password', {
          method: 'POST',
          body: JSON.stringify({ email }),
        });
        setSuccess(result.message || 'If an account exists for that email, password reset instructions will be sent.');
        return;
      }
      const session = await api(isRegistering ? '/auth/email/register' : '/auth/email/login', {
        method: 'POST',
        body: JSON.stringify(isRegistering ? { email, name, password } : { email, password }),
      });
      await clearSession();
      await saveSession({
        accessToken: session.accessToken,
        refreshToken: session.refreshToken,
        registrationToken: session.registrationToken,
        user: session.user,
      });
      if (session.needsRegistration) router.replace('/register');
      else if (session.membershipStatus === 'pending') router.replace('/pending');
      else router.replace('/home');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const rise = (value, distance) => ({
    opacity: value,
    transform: [{ translateY: value.interpolate({ inputRange: [0, 1], outputRange: [distance, 0] }) }],
  });
  const stage = Math.min(width * 0.82, height * 0.38, 380);
  const titleSize = Math.min(width * 0.17, 76);
  const bar = (direction) => ({
    height: height / 2,
    transform: [{ translateY: curtain.interpolate({ inputRange: [0, 1], outputRange: [0, direction * height / 2] }) }],
  });

  return (
    <View style={styles.screen}>
      <StatusBar barStyle="light-content" />

      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        {[1.7, 1.3, 0.95, 0.65].map((s) => (
          <View
            key={s}
            style={{
              position: 'absolute', width: width * s, height: width * s, borderRadius: width * s,
              left: (width - width * s) / 2, top: insets.top + stage / 2 + 40 - (width * s) / 2,
              backgroundColor: wine, opacity: 0.32,
            }}
          />
        ))}
        {motion && EMBERS.map((e, i) => <Ember key={i} {...e} width={width} height={height} />)}
      </View>

      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <ScrollView
          contentContainerStyle={[styles.page, { paddingTop: insets.top + 8 }]}
          keyboardShouldPersistTaps="handled"
          bounces={false}
        >
          <Pressable onPress={() => router.back()} accessibilityRole="button" hitSlop={12} style={styles.backWrap}>
            <Text style={styles.back}>Back</Text>
          </Pressable>

          <Animated.View
            style={[styles.stage, {
              height: stage,
              opacity: hero,
              transform: [{ scale: hero.interpolate({ inputRange: [0, 1], outputRange: [1.6, 1] }) }],
            }]}
          >
            <EmailAuthGalleryCarousel />
            <Orbit size={stage} spin={spin} />
            <Orbit size={stage * 0.84} spin={spin} reverse />
            <Orbit size={stage * 0.68} spin={spin} />
            <View style={[styles.medallion, { width: stage * 0.54, height: stage * 0.54, borderRadius: stage }]}>
              <Image
                source={require('../assets/trio-jangi-logo.png')}
                style={{ width: '78%', height: '78%' }}
                resizeMode="contain"
                accessibilityLabel="Trio Jangi logo"
              />
            </View>
          </Animated.View>

          <Animated.View style={[styles.copy, rise(title, 60)]}>
            <Text
              style={[styles.title, { fontSize: titleSize, lineHeight: titleSize * 1.05 }]}
              numberOfLines={2}
              adjustsFontSizeToFit
              maxFontSizeMultiplier={1.2}
            >
              {isForgotPassword ? 'Reset your\npassword' : isRegistering ? 'Join the\ncircle' : 'Welcome\nback'}
            </Text>
            <Text style={styles.subtitle}>
              {isForgotPassword
                ? 'Enter your account email and we will send a secure reset link if it is registered.'
                : isRegistering
                ? 'The first account becomes administrator. Later accounts submit a phone number and Jangi plan for approval.'
                : 'Sign in with the email and password you registered with.'}
            </Text>
          </Animated.View>

          <Animated.View style={[styles.sheet, { paddingBottom: insets.bottom + 24 }, rise(sheet, 120)]}>
            {isRegistering && (
              <Field label="Name" value={name} onChangeText={setName} autoCapitalize="words"
                autoComplete="name" textContentType="name" placeholder="Your name" />
            )}
            <Field label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" autoCorrect={false}
              autoComplete="email" keyboardType="email-address" textContentType="emailAddress" placeholder="you@example.com" />
            {!isForgotPassword ? (
              <Field label="Password" value={password} onChangeText={setPassword} autoCapitalize="none" secureTextEntry={!passwordVisible}
                autoComplete={isRegistering ? 'new-password' : 'current-password'}
                textContentType={isRegistering ? 'newPassword' : 'password'}
                placeholder={isRegistering ? 'At least 8 characters' : 'Your password'}
                returnKeyType="go" onSubmitEditing={submit}
                trailing={(
                  <Pressable
                    onPress={() => setPasswordVisible((visible) => !visible)}
                    accessibilityRole="button"
                    accessibilityLabel={passwordVisible ? 'Hide password' : 'Show password'}
                    accessibilityState={{ expanded: passwordVisible }}
                    hitSlop={10}
                    style={styles.visibilityToggle}
                  >
                    <Ionicons name={passwordVisible ? 'eye-off-outline' : 'eye-outline'} size={21} color={rose} />
                  </Pressable>
                )} />
            ) : null}

            {mode === 'login' ? (
              <Pressable
                onPress={() => { setMode('forgot'); setPasswordVisible(false); setError(''); setSuccess(''); }}
                accessibilityRole="button"
                hitSlop={10}
                style={styles.forgotLink}
              >
                <Text style={styles.switchLink}>Forgot password?</Text>
              </Pressable>
            ) : null}

            {error ? <Text style={styles.error} accessibilityLiveRegion="polite">{error}</Text> : null}
            {success ? <Text style={styles.success} accessibilityLiveRegion="polite">{success}</Text> : null}

            <Pressable
              onPress={submit}
              disabled={disabled || loading}
              accessibilityRole="button"
              accessibilityState={{ disabled: disabled || loading, busy: loading }}
              style={({ pressed }) => [styles.button, disabled && styles.buttonOff, pressed && styles.buttonPressed]}
            >
              {loading
                ? <ActivityIndicator color={night} />
                : <Text style={styles.buttonText}>{isForgotPassword ? 'Send reset link' : isRegistering ? 'Create email account' : 'Sign in with email'}</Text>}
            </Pressable>

            <View style={styles.switchRow}>
              <Text style={styles.switchText}>
                {isForgotPassword ? 'Remembered your password?' : isRegistering ? 'Already have an account?' : 'New to Trio Jangi?'}
              </Text>
              <Pressable
                onPress={() => {
                  setMode(isForgotPassword || isRegistering ? 'login' : 'register');
                  setPasswordVisible(false);
                  setError('');
                  setSuccess('');
                }}
                accessibilityRole="button"
                hitSlop={12}
              >
                <Text style={styles.switchLink}>{isForgotPassword || isRegistering ? 'Sign in' : 'Create account'}</Text>
              </Pressable>
            </View>
          </Animated.View>
        </ScrollView>
      </KeyboardAvoidingView>

      <Animated.View pointerEvents="none" style={[styles.bar, { top: 0 }, bar(-1)]} />
      <Animated.View pointerEvents="none" style={[styles.bar, { bottom: 0 }, bar(1)]} />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: night, overflow: 'hidden' },
  flex: { flex: 1 },
  page: { flexGrow: 1 },
  backWrap: { alignSelf: 'flex-start', paddingHorizontal: 24, paddingVertical: 8, zIndex: 1 },
  back: { color: ivory, fontWeight: '700', fontSize: 16 },
  stage: { position: 'relative', overflow: 'hidden', borderRadius: 28, alignItems: 'center', justifyContent: 'center', marginTop: 4 },
  ring: { position: 'absolute', borderWidth: 1, borderColor: 'rgba(233,180,76,0.35)', alignItems: 'center' },
  orb: { width: 12, height: 12, borderRadius: 6, backgroundColor: gold, marginTop: -6 },
  medallion: {
    backgroundColor: ivory, alignItems: 'center', justifyContent: 'center', borderWidth: 3, borderColor: gold,
    shadowColor: gold, shadowOpacity: 0.8, shadowRadius: 30, shadowOffset: { width: 0, height: 0 }, elevation: 20,
  },
  copy: { alignItems: 'center', paddingHorizontal: 24, paddingVertical: 24 },
  title: { color: ivory, fontFamily: serif, fontWeight: '700', textAlign: 'center' },
  subtitle: { color: rose, fontSize: 15, lineHeight: 22, textAlign: 'center', marginTop: 12, maxWidth: 340 },
  sheet: {
    flexGrow: 1, width: '100%', maxWidth: 520, alignSelf: 'center', paddingHorizontal: 24, paddingTop: 24, gap: 14,
    backgroundColor: 'rgba(12,2,7,0.72)', borderTopLeftRadius: 36, borderTopRightRadius: 36,
    borderTopWidth: 1, borderColor: 'rgba(233,180,76,0.5)',
  },
  field: { borderBottomWidth: 1.5, borderBottomColor: '#6B3545', paddingTop: 4 },
  fieldFocused: { borderBottomColor: gold },
  label: { color: gold, fontSize: 13, fontWeight: '700' },
  inputRow: { flexDirection: 'row', alignItems: 'center' },
  input: { flex: 1, color: ivory, fontSize: 20, paddingVertical: 10, paddingHorizontal: 0 },
  visibilityToggle: { paddingLeft: 10, paddingVertical: 8 },
  forgotLink: { alignSelf: 'flex-end', paddingVertical: 5 },
  success: { color: '#8BE2AE', textAlign: 'center', fontSize: 14, lineHeight: 20 },
  error: { color: '#FF9C8F', textAlign: 'center' },
  button: { backgroundColor: gold, borderRadius: 999, minHeight: 64, alignItems: 'center', justifyContent: 'center', marginTop: 12 },
  buttonOff: { opacity: 0.4 },
  buttonPressed: { transform: [{ scale: 0.97 }] },
  buttonText: { color: night, fontSize: 18, fontWeight: '800' },
  switchRow: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 6, marginTop: 8 },
  switchText: { color: rose },
  switchLink: { color: gold, fontWeight: '800' },
  bar: { position: 'absolute', left: 0, right: 0, backgroundColor: '#000' },
});