import React, { useEffect, useRef, useState } from 'react';
import { Animated, Modal, PanResponder, Platform, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { VideoView, useVideoPlayer } from 'expo-video';
import { setAudioModeAsync, useAudioPlayer } from 'expo-audio';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

const nameOf = (post) => post.member?.name || 'Jangi member';
const mediaOf = (post) => Array.isArray(post.media) && post.media.length
  ? post.media
  : [{ mediaUrl: post.mediaUrl, mediaType: post.mediaType, thumbnailUrl: post.thumbnailUrl }];

function ZoomImage({ uri, width, height, onZoomChange, onSwipe }) {
  const scale = useRef(new Animated.Value(1)).current;
  const offsetX = useRef(new Animated.Value(0)).current;
  const offsetY = useRef(new Animated.Value(0)).current;
  const props = useRef({});
  props.current = { width, height, onZoomChange, onSwipe };
  const st = useRef({ s: 1, x: 0, y: 0, fingers: 0, dist: 0, px: 0, py: 0, pinched: false, lastTap: 0 }).current;

  const apply = (s, x, y) => {
    const { width: w, height: h } = props.current;
    const maxX = (w * (s - 1)) / 2;
    const maxY = (h * (s - 1)) / 2;
    st.s = s;
    st.x = Math.max(-maxX, Math.min(maxX, x));
    st.y = Math.max(-maxY, Math.min(maxY, y));
    scale.setValue(st.s);
    offsetX.setValue(st.x);
    offsetY.setValue(st.y);
    props.current.onZoomChange?.(s > 1.01);
  };

  const responder = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: () => { st.fingers = 0; st.pinched = false; },
    onPanResponderMove: (e) => {
      const [a, b] = e.nativeEvent.touches;
      if (!a) return;
      const fingers = b ? 2 : 1;
      const px = b ? (a.pageX + b.pageX) / 2 : a.pageX;
      const py = b ? (a.pageY + b.pageY) / 2 : a.pageY;
      const dist = b ? Math.hypot(a.pageX - b.pageX, a.pageY - b.pageY) : 0;
      if (b) st.pinched = true;
      if (fingers === st.fingers) {
        if (b && st.dist > 0) {
          const next = Math.max(1, Math.min(5, st.s * dist / st.dist));
          const r = next / st.s;
          const cx = props.current.width / 2;
          const cy = props.current.height / 2;
          apply(next, px - cx - r * (st.px - cx - st.x), py - cy - r * (st.py - cy - st.y));
        } else if (!b && st.s > 1.01) {
          apply(st.s, st.x + px - st.px, st.y + py - st.py);
        }
      }
      Object.assign(st, { fingers, px, py, dist });
    },
    onPanResponderRelease: (e, g) => {
      if (st.pinched) {
        if (st.s <= 1.01) apply(1, 0, 0);
        return;
      }
      if (Math.abs(g.dx) < 8 && Math.abs(g.dy) < 8) {
        const now = Date.now();
        if (now - st.lastTap < 300) apply(st.s > 1.01 ? 1 : 2.5, 0, 0);
        st.lastTap = now;
      } else if (st.s <= 1.01 && Math.abs(g.dx) > 60 && Math.abs(g.dx) > Math.abs(g.dy)) {
        props.current.onSwipe(g.dx < 0 ? 1 : -1);
      }
    },
  })).current;

  return (
    <View collapsable={false} {...responder.panHandlers}
      style={[{ width, height, overflow: 'hidden' }, Platform.OS === 'web' && { touchAction: 'none' }]}>
      <Animated.Image source={{ uri }} resizeMode="contain" pointerEvents="none"
        style={{ width, height, transform: [{ translateX: offsetX }, { translateY: offsetY }, { scale }] }} />
    </View>
  );
}

function Video({ uri, width, height }) {
  const player = useVideoPlayer(uri);
  return <VideoView player={player} style={{ width, height }} nativeControls contentFit="contain" playsInline />;
}

export function GalleryViewer({ post, onClose, canEdit, onEdit }) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [index, setIndex] = useState(0);
  const [zoomed, setZoomed] = useState(false);
  const [musicPlaying, setMusicPlaying] = useState(false);
  const [musicError, setMusicError] = useState('');
  const media = mediaOf(post);
  const item = media[index];
  const player = useAudioPlayer();
  const failed = (error) => setMusicError(error.message || 'The album soundtrack could not be played.');

  const startMusic = async () => {
    await setAudioModeAsync({ playsInSilentMode: true, interruptionMode: 'mixWithOthers' });
    player.play();
    setMusicPlaying(true);
  };

  useEffect(() => {
    setMusicError('');
    setMusicPlaying(false);
    if (!post.audioUrl) return undefined;
    try {
      player.replace(post.audioUrl);
      player.loop = true;
      startMusic().catch(failed);
    } catch (error) {
      failed(error);
    }
    return () => { try { player.pause(); } catch { /* player already released */ } };
  }, [player, post.audioUrl]);

  const toggleMusic = () => {
    setMusicError('');
    if (musicPlaying) {
      player.pause();
      setMusicPlaying(false);
    } else {
      startMusic().catch(failed);
    }
  };

  const go = (step) => {
    setIndex((i) => Math.max(0, Math.min(media.length - 1, i + step)));
    setZoomed(false);
  };

  return (
    <Modal visible animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={s.viewer}>
        {item?.mediaType === 'video'
          ? <Video key={item.mediaUrl} uri={item.mediaUrl} width={width} height={height} />
          : item && <ZoomImage key={`${index}-${item.mediaUrl}`} uri={item.mediaUrl}
              width={width} height={height} onZoomChange={setZoomed} onSwipe={go} />}
        {!zoomed && [-1, 1].map((step) => (media[index + step] ? (
          <Pressable key={step} onPress={() => go(step)} accessibilityRole="button" accessibilityLabel={step < 0 ? 'Previous' : 'Next'}
            style={[s.round, { position: 'absolute', top: height / 2 - 21 }, step < 0 ? { left: 8 } : { right: 8 }]}>
            <Ionicons name={step < 0 ? 'chevron-back' : 'chevron-forward'} size={24} color="#FFF" />
          </Pressable>
        ) : null))}
        <View style={[s.actions, { top: insets.top + 10 }]}>
          {post.audioUrl ? (
            <Pressable onPress={toggleMusic} style={s.music} accessibilityRole="button"
              accessibilityLabel={musicPlaying ? 'Pause album soundtrack' : 'Play album soundtrack'}>
              <Ionicons name={musicPlaying ? 'pause' : 'play'} size={18} color="#FFF" />
              <Text style={s.musicText} numberOfLines={1}>{post.audioTitle || 'Album music'}</Text>
            </Pressable>
          ) : <View />}
          <View style={s.right}>
            {canEdit ? (
              <Pressable onPress={onEdit} style={s.round} accessibilityRole="button" accessibilityLabel="Edit album">
                <Ionicons name="create-outline" size={21} color="#FFF" />
              </Pressable>
            ) : null}
            <Pressable onPress={onClose} style={s.round} accessibilityRole="button" accessibilityLabel="Close">
              <Ionicons name="close" size={24} color="#FFF" />
            </Pressable>
          </View>
        </View>
        {musicError ? <Text style={[s.error, { top: insets.top + 60 }]}>{musicError}</Text> : null}
        {item && !zoomed && item.mediaType !== 'video' ? (
          <View style={[s.info, { paddingBottom: insets.bottom + 16 }]} pointerEvents="none">
            <Text style={s.name}>{nameOf(post)}</Text>
            {post.caption ? <Text style={s.caption}>{post.caption}</Text> : null}
            <Text style={s.meta}>{index + 1} of {media.length} · {new Date(post.createdAt).toLocaleDateString()}</Text>
          </View>
        ) : null}
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  viewer: { flex: 1, backgroundColor: '#000' },
  actions: { position: 'absolute', left: 14, right: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  right: { flexDirection: 'row', gap: 10 },
  round: { width: 42, height: 42, borderRadius: 21, backgroundColor: 'rgba(0,0,0,0.6)', alignItems: 'center', justifyContent: 'center' },
  music: { height: 42, maxWidth: '60%', flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 21, paddingHorizontal: 13, backgroundColor: 'rgba(0,0,0,0.65)' },
  musicText: { color: '#FFF', fontSize: 12, fontWeight: '700', flexShrink: 1 },
  error: { position: 'absolute', left: 14, right: 14, color: '#FFF', fontSize: 12, backgroundColor: 'rgba(130,20,30,0.85)', padding: 8, borderRadius: 8 },
  info: { position: 'absolute', left: 0, right: 0, bottom: 0, padding: 16, backgroundColor: 'rgba(0,0,0,0.5)' },
  name: { color: '#FFF', fontSize: 18, fontWeight: '800' },
  caption: { color: '#FFF', fontSize: 13, lineHeight: 19, marginTop: 4 },
  meta: { color: '#F6D6B2', fontSize: 12, marginTop: 4 },
});
