import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo, ActivityIndicator, Animated, Easing, Image, KeyboardAvoidingView, Platform,
  Pressable, ScrollView, StatusBar, StyleSheet, Text, TextInput, useWindowDimensions, View,
} from 'react-native';
import { router } from 'expo-router';
import { useFocusEffect } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { VideoView, useVideoPlayer } from 'expo-video';
import * as AuthSession from 'expo-auth-session';
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import { FontAwesome } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api, clearSession, saveSession } from '../src/api';

WebBrowser.maybeCompleteAuthSession();

const night = '#1B0710';
const wine = '#4A0F24';
const gold = '#E9B44C';
const ivory = '#FFF6E6';
const rose = '#C9A3AC';
const serif = Platform.select({ ios: 'Georgia', default: 'serif' });

function IndexBannerVideo({ uri }) {
  const player = useVideoPlayer(uri);
  useEffect(() => {
    player.muted = true;
    player.loop = true;
    player.play();
    return () => player.pause();
  }, [player]);
  return <VideoView player={player} style={StyleSheet.absoluteFill} nativeControls={false} contentFit="cover" playsInline />;
}

function IndexGalleryCarousel() {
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
      .catch((error) => console.error('Unable to load public Home gallery carousel:', error));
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
                  ? <IndexBannerVideo uri={item.mediaUrl} />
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

export default function Onboarding() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [motion, setMotion] = useState(false);

  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const curtain = useRef(new Animated.Value(0)).current;
  const hero = useRef(new Animated.Value(0)).current;
  const title = useRef(new Animated.Value(0)).current;
  const actions = useRef(new Animated.Value(0)).current;
  const spin = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    let alive = true;
    let orbit;
    AccessibilityInfo.isReduceMotionEnabled().then((reduce) => {
      if (!alive) return;
      if (reduce) {
        [curtain, hero, title, actions].forEach((v) => v.setValue(1));
        return;
      }
      setMotion(true);
      const run = (value, duration) => Animated.timing(value, {
        toValue: 1, duration, easing: Easing.out(Easing.cubic), useNativeDriver: true,
      });
      Animated.sequence([
        Animated.delay(300),
        run(curtain, 900),
        Animated.stagger(400, [run(hero, 1100), run(title, 900), run(actions, 800)]),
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
  }, [curtain, hero, title, actions, spin]);

  const signIn = async () => {
    setLoading(true);
    setError('');
    try {
      const redirectUri = AuthSession.makeRedirectUri({ path: 'auth/callback' });
      const stateRequestConfig = {
        clientId: 'jangi-mobile',
        redirectUri,
        responseType: AuthSession.ResponseType.Code,
        scopes: [],
        usePKCE: false,
      };
      const state = Array.from({ length: 4 }, () => new AuthSession.AuthRequest(stateRequestConfig).state).join('');
      const start = await api(`/auth/google/start?state=${encodeURIComponent(state)}&redirectUri=${encodeURIComponent(redirectUri)}`);
      if (Platform.OS === 'web') {
        window.sessionStorage.setItem('googleOAuthState', state);
        window.location.assign(start.authorizationUrl);
        return;
      }

      const result = await WebBrowser.openAuthSessionAsync(start.authorizationUrl, redirectUri);
      if (result.type !== 'success' || !result.url) return;

      const callback = Linking.parse(result.url);
      const params = callback.queryParams || {};
      if (params.state !== state) throw new Error('Google sign-in state did not match');
      if (params.error === 'email_signin_required') throw new Error('This account uses email and password. Choose Continue with email.');
      if (params.error) throw new Error(`Google sign-in failed: ${params.error}`);
      if (typeof params.code !== 'string') throw new Error('Google did not return a login code');

      const session = await api('/auth/google/exchange', {
        method: 'POST',
        body: JSON.stringify({ code: params.code, state }),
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

  const signInWithEmail = async () => {
    if (!email.trim() || !password || loading) return;
    setLoading(true);
    setError('');
    try {
      const session = await api('/auth/email/login', {
        method: 'POST',
        body: JSON.stringify({ email: email.trim(), password }),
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
    } catch (authError) {
      setError(authError.message || 'Unable to sign in with email.');
    } finally {
      setLoading(false);
    }
  };

  const rise = (value, distance) => ({
    opacity: value,
    transform: [{ translateY: value.interpolate({ inputRange: [0, 1], outputRange: [distance, 0] }) }],
  });
  const stage = Math.min(width * 0.9, height * 0.42, 420);
  const titleSize = Math.min(width * 0.14, 64);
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
              left: (width - width * s) / 2, top: insets.top + stage / 2 + 24 - (width * s) / 2,
              backgroundColor: wine, opacity: 0.32,
            }}
          />
        ))}
        {motion && EMBERS.map((e, i) => <Ember key={i} {...e} width={width} height={height} />)}
      </View>

      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <ScrollView
          contentContainerStyle={[styles.page, { paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24 }]}
          keyboardShouldPersistTaps="handled"
          bounces={false}
        >
        <Animated.View
          style={[styles.stage, {
            height: stage,
            opacity: hero,
            transform: [{ scale: hero.interpolate({ inputRange: [0, 1], outputRange: [1.7, 1] }) }],
          }]}
        >
          <IndexGalleryCarousel />
          <Orbit size={stage} spin={spin} />
          <Orbit size={stage * 0.84} spin={spin} reverse />
          <Orbit size={stage * 0.68} spin={spin} />
          <View style={[styles.medallion, { width: stage * 0.56, height: stage * 0.56, borderRadius: stage }]}>
            <Image
              source={require('../assets/trio-jangi-logo.png')}
              style={{ width: '78%', height: '78%' }}
              resizeMode="contain"
              accessibilityLabel="Trio Jangi logo"
            />
          </View>
        </Animated.View>

        <Animated.View style={[styles.copy, rise(title, 70)]}>
          <Text style={styles.kicker}>Private member circle</Text>
          <Text
            style={[styles.title, { fontSize: titleSize, lineHeight: titleSize * 1.1 }]}
            numberOfLines={3}
            adjustsFontSizeToFit
            maxFontSizeMultiplier={1.2}
          >
            {'Grow together,\nwith clarity.'}
          </Text>
          <Text style={styles.subtitle}>Jangi and savings records in one secure, beautifully simple place.</Text>
        </Animated.View>

        <Animated.View style={[styles.actions, rise(actions, 100)]}>
          {error ? <Text style={styles.error} accessibilityLiveRegion="polite">{error}</Text> : null}

          <TextInput
            value={email}
            onChangeText={setEmail}
            placeholder="Email address"
            placeholderTextColor="#8E6B75"
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            textContentType="emailAddress"
            accessibilityLabel="Email address"
            style={styles.emailInput}
          />
          <TextInput
            value={password}
            onChangeText={setPassword}
            placeholder="Password"
            placeholderTextColor="#8E6B75"
            autoCapitalize="none"
            secureTextEntry
            textContentType="password"
            accessibilityLabel="Password"
            onSubmitEditing={signInWithEmail}
            returnKeyType="go"
            style={styles.emailInput}
          />
          <Pressable
            onPress={signInWithEmail}
            disabled={loading || !email.trim() || !password}
            accessibilityRole="button"
            accessibilityLabel="Sign in with email"
            style={({ pressed }) => [
              styles.button,
              (loading || !email.trim() || !password) && styles.buttonDisabled,
              pressed && styles.pressed,
            ]}
          >
            {loading ? <ActivityIndicator color={night} /> : <Text style={styles.buttonText}>Sign in with email</Text>}
          </Pressable>
          <Pressable onPress={() => router.push('/email-auth')} accessibilityRole="button" style={styles.accountLink}>
            <Text style={styles.accountLinkText}>Create an account or reset your password</Text>
          </Pressable>

          <View style={styles.separator}>
            <View style={styles.separatorLine} />
            <Text style={styles.separatorText}>OR</Text>
            <View style={styles.separatorLine} />
          </View>

          <Pressable
            onPress={signIn}
            disabled={loading}
            accessibilityRole="button"
            accessibilityLabel="Continue with Google"
            accessibilityState={{ disabled: loading, busy: loading }}
            style={({ pressed }) => [styles.button, styles.googleButton, pressed && styles.pressed]}
          >
            {loading ? <ActivityIndicator color="#1F1F1F" /> : (
              <View style={styles.googleContent}>
                <FontAwesome name="google" size={20} color="#1F1F1F" />
                <Text style={styles.googleText}>Continue with Google</Text>
              </View>
            )}
          </Pressable>

          <Text style={styles.note}>
            Initial setup: the first account becomes administrator. Later member accounts need registration and approval.
          </Text>
        </Animated.View>
      </ScrollView>
      </KeyboardAvoidingView>

      <Animated.View pointerEvents="none" style={[styles.bar, { top: 0 }, bar(-1)]} />
      <Animated.View pointerEvents="none" style={[styles.bar, { bottom: 0 }, bar(1)]} />
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  screen: { flex: 1, backgroundColor: night, overflow: 'hidden' },
  page: { flexGrow: 1, justifyContent: 'space-between', paddingHorizontal: 24, gap: 24 },
  stage: { position: 'relative', overflow: 'hidden', borderRadius: 28, alignItems: 'center', justifyContent: 'center' },
  ring: { position: 'absolute', borderWidth: 1, borderColor: 'rgba(233,180,76,0.35)', alignItems: 'center' },
  orb: { width: 12, height: 12, borderRadius: 6, backgroundColor: gold, marginTop: -6 },
  medallion: {
    backgroundColor: ivory, alignItems: 'center', justifyContent: 'center', borderWidth: 3, borderColor: gold,
    shadowColor: gold, shadowOpacity: 0.8, shadowRadius: 30, shadowOffset: { width: 0, height: 0 }, elevation: 20,
  },
  copy: { alignItems: 'center' },
  kicker: { color: gold, fontWeight: '700', fontSize: 14, marginBottom: 10 },
  title: { color: ivory, fontFamily: serif, fontWeight: '700', textAlign: 'center' },
  subtitle: { color: rose, fontSize: 16, lineHeight: 24, textAlign: 'center', marginTop: 14, maxWidth: 340 },
  actions: { gap: 14, width: '100%', maxWidth: 520, alignSelf: 'center' },
  error: { color: '#FF9C8F', textAlign: 'center' },
  emailInput: {
    minHeight: 56, borderWidth: 1, borderColor: 'rgba(233,180,76,0.55)', borderRadius: 16,
    paddingHorizontal: 18, backgroundColor: 'rgba(255,246,230,0.08)', color: ivory, fontSize: 16,
  },
  button: { backgroundColor: gold, borderRadius: 999, minHeight: 62, alignItems: 'center', justifyContent: 'center' },
  buttonDisabled: { opacity: 0.55 },
  googleButton: { backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#747775' },
  googleContent: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16 },
  googleText: { color: '#1F1F1F', fontSize: 18, fontWeight: '500' },
  pressed: { transform: [{ scale: 0.97 }] },
  buttonText: { color: night, fontSize: 18, fontWeight: '800' },
  accountLink: { alignSelf: 'center', padding: 6 },
  accountLinkText: { color: gold, fontSize: 13, fontWeight: '700', textAlign: 'center' },
  separator: { flexDirection: 'row', alignItems: 'center', gap: 12, marginVertical: 2 },
  separatorLine: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: 'rgba(233,180,76,0.45)' },
  separatorText: { color: rose, fontSize: 12, fontWeight: '800' },
  note: { color: rose, fontSize: 13, lineHeight: 19, textAlign: 'center' },
  bar: { position: 'absolute', left: 0, right: 0, backgroundColor: '#000' },
});