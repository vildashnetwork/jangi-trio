import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Image, KeyboardAvoidingView, Modal, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { api, getSession } from '../src/api';
import { PrimaryButton, ScreenState } from '../src/components';
import { uploadGalleryAudio, uploadGalleryMedia } from '../src/cloudinary';
import { useAppTheme } from '../src/theme';
import { GalleryViewer } from '../src/GalleryViewer';

const nameOf = (post) => post.member?.name || 'Jangi member';
const mediaOf = (post) => Array.isArray(post.media) && post.media.length
  ? post.media
  : [{ mediaUrl: post.mediaUrl, mediaType: post.mediaType, thumbnailUrl: post.thumbnailUrl }];
const thumbOf = (post) => {
  const first = mediaOf(post)[0];
  return first.thumbnailUrl || (first.mediaType === 'image' ? first.mediaUrl : null);
};

async function pickGalleryMedia(limit = 10) {
  if (Platform.OS !== 'web') {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) throw new Error('Allow photo library access to choose media');
  }
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images', 'videos'],
    allowsMultipleSelection: limit > 1,
    allowsEditing: false,
    selectionLimit: limit,
    quality: 0.9,
  });
  if (result.canceled) return [];
  const assets = result.assets || [];
  if (!assets.length) throw new Error('No media was selected');
  if (assets.length > limit) throw new Error(`Choose no more than ${limit} items`);
  if (assets.some((asset) => asset.fileSize > 100 * 1024 * 1024)) {
    throw new Error('Each photo or video must be smaller than 100 MB');
  }
  return assets;
}

function Cover({ post }) {
  const uri = thumbOf(post);
  return (
    <>
      {uri
        ? <Image source={{ uri }} style={StyleSheet.absoluteFill} resizeMode="cover" />
        : <View style={[StyleSheet.absoluteFill, { backgroundColor: '#321126' }]} />}
      <LinearGradient colors={['transparent', 'rgba(10,3,8,0.78)']} style={s.shade} />
      {mediaOf(post)[0].mediaType === 'video' ? <Ionicons name="play-circle" size={44} color="#FFF" style={s.play} /> : null}
    </>
  );
}

function GalleryTile({ post, onPress, canEdit, onEdit, canManageBanners, onToggleBanner, bannerUpdating }) {
  const count = mediaOf(post).length;
  return (
    <View style={s.tile}>
      <Pressable onPress={onPress} style={s.tileHit} accessibilityRole="button" accessibilityLabel={`Open album from ${nameOf(post)}`}>
        <Cover post={post} />
        <Text style={s.tileName} numberOfLines={1}>{nameOf(post)}</Text>
        {count > 1 ? <Text style={[s.albumCount, canManageBanners && s.albumCountBelow]}>{count} items</Text> : null}
      </Pressable>
      {canEdit ? (
        <Pressable onPress={onEdit} style={s.editTile} accessibilityRole="button" accessibilityLabel="Edit your album">
          <Ionicons name="create-outline" size={17} color="#FFF" />
        </Pressable>
      ) : null}
      {canManageBanners ? (
        <Pressable onPress={onToggleBanner} disabled={bannerUpdating}
          style={[s.bannerToggle, post.isPublicBanner && s.bannerToggleActive]}
          accessibilityRole="button"
          accessibilityLabel={post.isPublicBanner ? 'Remove album from public banners' : 'Feature album on public banners'}>
          {bannerUpdating
            ? <ActivityIndicator size="small" color="#FFF" />
            : <Ionicons name={post.isPublicBanner ? 'megaphone' : 'megaphone-outline'} size={16} color="#FFF" />}
        </Pressable>
      ) : null}
    </View>
  );
}

function GalleryBanner({ posts, onOpen }) {
  const slides = posts.slice(0, 5);
  const [width, setWidth] = useState(0);
  const [page, setPage] = useState(0);
  const ref = useRef(null);

  useEffect(() => {
    if (!width || slides.length < 2) return undefined;
    const timer = setTimeout(() => {
      const next = (page + 1) % slides.length;
      ref.current?.scrollTo({ x: next * width, animated: true });
      setPage(next);
    }, 4500);
    return () => clearTimeout(timer);
  }, [page, width, slides.length]);

  if (!slides.length) return null;
  return (
    <View style={s.banner} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      <ScrollView ref={ref} horizontal pagingEnabled showsHorizontalScrollIndicator={false} scrollEventThrottle={32}
        onScroll={(e) => width && setPage(Math.round(e.nativeEvent.contentOffset.x / width))}>
        {slides.map((post) => (
          <Pressable key={post._id} onPress={() => onOpen(post)} style={{ width, height: '100%' }}>
            <Cover post={post} />
            <View style={s.bannerCopy}>
              <Text style={s.bannerTitle} numberOfLines={2}>{post.caption || 'Moments we share'}</Text>
              <Text style={s.bannerName}>{nameOf(post)}</Text>
            </View>
          </Pressable>
        ))}
      </ScrollView>
      <View style={s.dots} pointerEvents="none">
        {slides.map((post, i) => <View key={post._id} style={[s.dot, i === page && s.dotOn]} />)}
      </View>
    </View>
  );
}

function GalleryEditor({ post, colors, onClose, onSave, onDelete }) {
  const insets = useSafeAreaInsets();
  const [caption, setCaption] = useState(post.caption || '');
  const [media, setMedia] = useState(mediaOf(post));
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);

  const run = async (task) => {
    setBusy(true);
    setError('');
    setProgress(0);
    try {
      await task();
    } catch (taskError) {
      setError(taskError.message);
    } finally {
      setBusy(false);
    }
  };

  const replaceItem = (index) => run(async () => {
    const assets = await pickGalleryMedia(1);
    if (!assets.length) return;
    const replacement = await uploadGalleryMedia(assets[0], setProgress);
    setMedia((current) => current.map((item, i) => (i === index ? replacement : item)));
  });

  const addItems = () => run(async () => {
    const assets = await pickGalleryMedia(10 - media.length);
    const uploaded = [];
    for (let index = 0; index < assets.length; index += 1) {
      uploaded.push(await uploadGalleryMedia(assets[index], (percent) => {
        setProgress(Math.round(((index + percent / 100) / assets.length) * 100));
      }));
    }
    setMedia((current) => [...current, ...uploaded]);
  });

  const moveItem = (index, direction) => {
    setMedia((current) => {
      const target = index + direction;
      if (target < 0 || target >= current.length) return current;
      const next = [...current];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };

  const action = (icon, label, onPress, disabled, color) => (
    <Pressable onPress={onPress} disabled={busy || disabled} style={screenStyles.editAction}
      accessibilityRole="button" accessibilityLabel={label}>
      <Ionicons name={icon} size={17} color={disabled ? colors.muted : color} />
    </Pressable>
  );

  return (
    <Modal visible animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <KeyboardAvoidingView style={[screenStyles.page, { backgroundColor: colors.background }]}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={[screenStyles.editorHeader, { borderColor: colors.border, paddingTop: insets.top + 8 }]}>
          <View style={screenStyles.flex}>
            <Text style={[screenStyles.title, { color: colors.text }]}>Edit album</Text>
            <Text style={[screenStyles.subtitle, { color: colors.muted }]}>{media.length} of 10 items</Text>
          </View>
          <Pressable onPress={onClose} disabled={busy} accessibilityRole="button" accessibilityLabel="Close album editor">
            <Ionicons name="close" size={25} color={colors.muted} />
          </Pressable>
        </View>
        <ScrollView contentContainerStyle={screenStyles.editorContent} keyboardShouldPersistTaps="handled">
          <Text style={[screenStyles.sectionTitle, { color: colors.text }]}>Caption</Text>
          <TextInput value={caption} onChangeText={setCaption} placeholder="Add a caption" placeholderTextColor={colors.muted}
            maxLength={500} editable={!busy} multiline
            style={[screenStyles.caption, screenStyles.editorCaption, { color: colors.text, borderColor: colors.border, backgroundColor: colors.surface }]} />
          <Text style={[screenStyles.sectionTitle, { color: colors.text }]}>Album items</Text>
          {media.map((item, index) => {
            const preview = item.thumbnailUrl || (item.mediaType === 'image' ? item.mediaUrl : '');
            return (
              <View key={`${item.mediaUrl}-${index}`} style={[screenStyles.editItem, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                {preview
                  ? <Image source={{ uri: preview }} style={screenStyles.editPreview} resizeMode="cover" />
                  : <View style={[screenStyles.editPreview, screenStyles.center]}><Ionicons name="videocam" size={22} color={colors.accent} /></View>}
                <View style={screenStyles.editItemBody}>
                  <Text style={[screenStyles.pickerText, { color: colors.text }]}>{item.mediaType === 'video' ? 'Video' : 'Photo'} {index + 1}</Text>
                  <View style={screenStyles.editActions}>
                    {action('swap-horizontal', 'Replace item', () => replaceItem(index), false, colors.accent)}
                    {action('arrow-up', 'Move item earlier', () => moveItem(index, -1), index === 0, colors.accent)}
                    {action('arrow-down', 'Move item later', () => moveItem(index, 1), index === media.length - 1, colors.accent)}
                    {action('trash-outline', 'Remove item', () => setMedia((current) => current.filter((_, i) => i !== index)), media.length === 1, colors.danger)}
                  </View>
                </View>
              </View>
            );
          })}
          {media.length < 10 ? (
            <Pressable onPress={addItems} disabled={busy} style={[screenStyles.addItemButton, { borderColor: colors.border }]}>
              <Ionicons name="add-circle-outline" size={21} color={colors.accent} />
              <Text style={[screenStyles.pickerText, { color: colors.accent }]}>Add photos or videos</Text>
            </Pressable>
          ) : null}
          {busy ? <Text style={[screenStyles.pickerHint, { color: colors.muted }]}>{progress ? `Uploading: ${progress}%` : 'Working…'}</Text> : null}
          {error ? <Text style={[screenStyles.error, { color: colors.danger }]}>{error}</Text> : null}
          {confirmDelete ? (
            <View style={[screenStyles.confirmBox, { borderColor: colors.danger }]}>
              <Text style={[screenStyles.pickerText, { color: colors.text }]}>Delete this album and all its media?</Text>
              <View style={screenStyles.editActions}>
                <Pressable onPress={() => setConfirmDelete(false)} disabled={busy} style={screenStyles.confirmButton}>
                  <Text style={{ color: colors.text, fontWeight: '700' }}>Cancel</Text>
                </Pressable>
                <Pressable onPress={() => run(() => onDelete(post))} disabled={busy} style={[screenStyles.confirmButton, { backgroundColor: colors.danger }]}>
                  <Text style={{ color: '#FFF', fontWeight: '800' }}>Delete album</Text>
                </Pressable>
              </View>
            </View>
          ) : (
            <Pressable onPress={() => setConfirmDelete(true)} disabled={busy} style={screenStyles.addItemButton}>
              <Ionicons name="trash-outline" size={18} color={colors.danger} />
              <Text style={{ color: colors.danger, fontWeight: '800' }}>Delete entire album</Text>
            </Pressable>
          )}
        </ScrollView>
        <View style={[screenStyles.editorFooter, { borderColor: colors.border, paddingBottom: insets.bottom + 12 }]}>
          <PrimaryButton label={busy ? 'Working…' : 'Save changes'} disabled={busy} loading={busy}
            onPress={() => run(() => onSave(post, { caption: caption.trim(), media }))} />
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export default function Gallery() {
  const { colors } = useAppTheme();
  const { width } = useWindowDimensions();
  const [posts, setPosts] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [shareError, setShareError] = useState('');
  const [selectedAssets, setSelectedAssets] = useState([]);
  const [selectedAudio, setSelectedAudio] = useState(null);
  const [caption, setCaption] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [viewerPost, setViewerPost] = useState(null);
  const [editingPost, setEditingPost] = useState(null);
  const [memberId, setMemberId] = useState(null);
  const [canManageBanners, setCanManageBanners] = useState(false);
  const [bannerUpdatingId, setBannerUpdatingId] = useState(null);
  const loadingMoreRef = useRef(false);

  const load = async (before, append = false) => {
    if (append) {
      if (loadingMoreRef.current) return;
      loadingMoreRef.current = true;
      setLoadingMore(true);
      setShareError('');
    } else {
      setError('');
    }
    try {
      const session = await getSession();
      const currentMemberId = session.user?._id || session.user?.id;
      setMemberId(currentMemberId ? String(currentMemberId) : null);
      setCanManageBanners(Boolean(session.user?.permissions?.includes('*')
        || session.user?.roles?.includes('president_admin')));
      const query = before ? `?before=${encodeURIComponent(before)}` : '';
      const result = await api(`/gallery${query}`);
      setPosts((current) => (append ? [...current, ...result.posts] : result.posts));
      setCursor(result.nextCursor);
    } catch (loadError) {
      if (append) setShareError(`Could not load more gallery posts: ${loadError.message}`);
      else setError(loadError.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
      setLoadingMore(false);
      loadingMoreRef.current = false;
    }
  };

  useEffect(() => { load(); }, []);

  const chooseMedia = async () => {
    setShareError('');
    try {
      const assets = await pickGalleryMedia(10);
      if (assets.length) setSelectedAssets(assets);
    } catch (pickerError) {
      setShareError(pickerError.message);
    }
  };

  const chooseAudio = async () => {
    setShareError('');
    try {
      const result = await DocumentPicker.getDocumentAsync({ type: 'audio/*', copyToCacheDirectory: true });
      if (result.canceled) return;
      const audio = result.assets?.[0];
      if (!audio) throw new Error('No soundtrack was selected');
      if (audio.size > 20 * 1024 * 1024) throw new Error('Choose a soundtrack smaller than 20 MB');
      setSelectedAudio(audio);
    } catch (pickerError) {
      setShareError(pickerError.message);
    }
  };

  const sharePost = async () => {
    if (!selectedAssets.length) return;
    setUploading(true);
    setShareError('');
    setUploadProgress(0);
    try {
      const total = selectedAssets.length + (selectedAudio ? 1 : 0);
      const progressFrom = (done) => (percent) => setUploadProgress(Math.round(((done + percent / 100) / total) * 100));
      const media = [];
      for (let index = 0; index < selectedAssets.length; index += 1) {
        media.push(await uploadGalleryMedia(selectedAssets[index], progressFrom(index)));
      }
      const soundtrack = selectedAudio
        ? await uploadGalleryAudio(selectedAudio, progressFrom(selectedAssets.length))
        : {};
      const post = await api('/gallery', {
        method: 'POST',
        body: JSON.stringify({ media, ...soundtrack, caption: caption.trim() }),
      });
      setPosts((current) => [post, ...current]);
      setSelectedAssets([]);
      setSelectedAudio(null);
      setCaption('');
    } catch (uploadError) {
      setShareError(uploadError.message);
    } finally {
      setUploading(false);
    }
  };

  const loadNextPage = () => {
    if (cursor && !loadingMoreRef.current) load(cursor, true);
  };
  const saveAlbum = async (post, changes) => {
    const updated = await api(`/gallery/${post._id}`, { method: 'PATCH', body: JSON.stringify(changes) });
    setPosts((current) => current.map((item) => (item._id === post._id ? updated : item)));
    setEditingPost(null);
  };
  const deleteAlbum = async (post) => {
    await api(`/gallery/${post._id}`, { method: 'DELETE' });
    setPosts((current) => current.filter((item) => item._id !== post._id));
    setEditingPost(null);
  };
  const togglePublicBanner = async (post) => {
    setShareError('');
    setBannerUpdatingId(post._id);
    try {
      const updated = await api(`/gallery/${post._id}/public-banner`, {
        method: 'PATCH',
        body: JSON.stringify({ isPublicBanner: !post.isPublicBanner }),
      });
      setPosts((current) => current.map((item) => item._id === post._id
        ? { ...item, isPublicBanner: updated.isPublicBanner }
        : item));
    } catch (updateError) {
      setShareError(updateError.message || 'Unable to update public banner selection.');
    } finally {
      setBannerUpdatingId(null);
    }
  };
  const ownsPost = (post) => Boolean(memberId) && String(post.member?._id || post.member) === memberId;
  const columns = width >= 720 ? 3 : 2;
  const fieldColors = { borderColor: colors.border, backgroundColor: colors.background };

  const header = (
    <View style={screenStyles.content}>
      <Text style={[screenStyles.title, { color: colors.text }]}>Gallery</Text>
      <Text style={[screenStyles.subtitle, { color: colors.muted }]}>Moments and memories shared by Jangi members.</Text>

      <View style={[screenStyles.compose, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <Text style={[screenStyles.sectionTitle, { color: colors.text }]}>Create a slider album</Text>
        <Pressable onPress={chooseMedia} disabled={uploading} style={[screenStyles.mediaPicker, fieldColors]}>
          <Ionicons name="images-outline" size={25} color={colors.accent} />
          <Text style={[screenStyles.pickerText, { color: colors.text }]}>Choose photos and videos</Text>
          <Text style={[screenStyles.pickerHint, { color: colors.muted }]}>
            {selectedAssets.length ? `${selectedAssets.length} of 10 selected` : 'Select up to 10 items · 100 MB each'}
          </Text>
        </Pressable>
        {selectedAssets.length ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={screenStyles.selectedRow}>
            {selectedAssets.map((asset, index) => (
              <View key={`${asset.assetId || asset.uri}-${index}`}>
                {asset.type === 'video' || asset.mimeType?.startsWith('video/')
                  ? <View style={[screenStyles.preview, screenStyles.center]}><Ionicons name="videocam" size={22} color={colors.accent} /></View>
                  : <Image source={{ uri: asset.uri }} style={screenStyles.preview} resizeMode="cover" />}
                <Pressable onPress={() => setSelectedAssets((current) => current.filter((_, i) => i !== index))}
                  style={screenStyles.removeMedia} accessibilityRole="button" accessibilityLabel={`Remove item ${index + 1}`}>
                  <Ionicons name="close" size={14} color="#FFF" />
                </Pressable>
              </View>
            ))}
          </ScrollView>
        ) : null}
        <View style={[screenStyles.audioPicker, fieldColors]}>
          <Pressable onPress={chooseAudio} disabled={uploading} style={screenStyles.audioPickContent}>
            <Ionicons name="musical-notes-outline" size={20} color={colors.accent} />
            <View style={screenStyles.flex}>
              <Text style={[screenStyles.pickerText, { color: colors.text }]} numberOfLines={1}>
                {selectedAudio?.name || 'Add background music (optional)'}
              </Text>
              <Text style={[screenStyles.pickerHint, { color: colors.muted }]}>Audio file up to 20 MB</Text>
            </View>
          </Pressable>
          {selectedAudio ? (
            <Pressable onPress={() => setSelectedAudio(null)} accessibilityRole="button" accessibilityLabel="Remove soundtrack">
              <Ionicons name="close-circle" size={22} color={colors.muted} />
            </Pressable>
          ) : null}
        </View>
        <TextInput value={caption} onChangeText={setCaption} placeholder="Add a caption (optional)"
          placeholderTextColor={colors.muted} maxLength={500} editable={!uploading}
          style={[screenStyles.caption, fieldColors, { color: colors.text }]} />
        {shareError ? <Text style={[screenStyles.error, { color: colors.danger }]}>{shareError}</Text> : null}
        {uploading ? <Text style={[screenStyles.pickerHint, { color: colors.muted }]}>Uploading: {uploadProgress}%</Text> : null}
        <PrimaryButton label={uploading ? 'Uploading album…' : 'Share album'} onPress={sharePost}
          disabled={!selectedAssets.length || uploading} loading={uploading} />
      </View>

      {posts.length ? (
        <>
          <Text style={[screenStyles.sectionTitle, { color: colors.text }]}>Featured moments</Text>
          <GalleryBanner posts={posts} onOpen={setViewerPost} />
          <Text style={[screenStyles.sectionTitle, { color: colors.text }]}>Latest posts</Text>
        </>
      ) : null}
      {!posts.length && !loading ? (
        <Text style={[screenStyles.empty, { color: colors.muted }]}>Be the first to share a photo or video.</Text>
      ) : null}
    </View>
  );

  return (
    <KeyboardAvoidingView style={[screenStyles.page, { backgroundColor: colors.background }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScreenState loading={loading} error={error} onRetry={() => load()}>
        <FlatList
          key={columns}
          data={posts}
          numColumns={columns}
          keyExtractor={(item) => item._id}
          ListHeaderComponent={header}
          ListFooterComponent={cursor ? (
            <Pressable onPress={loadNextPage} disabled={loadingMore} style={screenStyles.more}>
              {loadingMore ? <ActivityIndicator color={colors.accent} /> : <Text style={{ color: colors.accent, fontWeight: '700' }}>Load more</Text>}
            </Pressable>
          ) : null}
          columnWrapperStyle={screenStyles.row}
          contentContainerStyle={screenStyles.list}
          keyboardShouldPersistTaps="handled"
          refreshControl={<RefreshControl refreshing={refreshing} tintColor={colors.accent} colors={[colors.accent]}
            onRefresh={() => { setRefreshing(true); load(); }} />}
          onEndReached={loadNextPage}
          onEndReachedThreshold={0.5}
          renderItem={({ item }) => (
            <View style={{ width: `${100 / columns}%`, paddingHorizontal: 5 }}>
              <GalleryTile post={item} onPress={() => setViewerPost(item)}
                canEdit={ownsPost(item)} onEdit={() => setEditingPost(item)}
                canManageBanners={canManageBanners}
                onToggleBanner={() => togglePublicBanner(item)}
                bannerUpdating={bannerUpdatingId === item._id} />
            </View>
          )}
        />
      </ScreenState>
      {viewerPost ? (
        <GalleryViewer
          post={viewerPost}
          canEdit={ownsPost(viewerPost)}
          onEdit={() => { setEditingPost(viewerPost); setViewerPost(null); }}
          onClose={() => setViewerPost(null)}
        />
      ) : null}
      {editingPost ? (
        <GalleryEditor post={editingPost} colors={colors} onClose={() => setEditingPost(null)}
          onSave={saveAlbum} onDelete={deleteAlbum} />
      ) : null}
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  tile: { width: '100%', aspectRatio: 0.8, borderRadius: 14, overflow: 'hidden', marginBottom: 8 },
  tileHit: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  editTile: { position: 'absolute', top: 8, left: 8, width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.65)' },
  bannerToggle: { position: 'absolute', top: 8, right: 8, width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.72)' },
  shade: { position: 'absolute', left: 0, right: 0, bottom: 0, height: '50%' },
  play: { position: 'absolute', alignSelf: 'center', top: '40%' },
  tileName: { position: 'absolute', left: 10, right: 10, bottom: 9, color: '#FFF', fontSize: 12, fontWeight: '700' },
  albumCount: { position: 'absolute', right: 8, top: 8, overflow: 'hidden', borderRadius: 10, backgroundColor: 'rgba(0,0,0,0.65)', color: '#FFF', fontSize: 10, fontWeight: '800', paddingHorizontal: 8, paddingVertical: 5 },
  albumCountBelow: { top: 48 },
  bannerToggleActive: { backgroundColor: 'rgba(0,128,105,0.92)' },
  banner: { height: 300, borderRadius: 22, overflow: 'hidden' },
  bannerCopy: { position: 'absolute', left: 16, right: 16, bottom: 28 },
  bannerTitle: { color: '#FFF', fontSize: 18, fontWeight: '800' },
  bannerName: { color: '#F6D6B2', fontSize: 12, marginTop: 4 },
  dots: { position: 'absolute', bottom: 12, alignSelf: 'center', flexDirection: 'row', gap: 5 },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.45)' },
  dotOn: { width: 18, backgroundColor: '#FFF' },
});

const screenStyles = StyleSheet.create({
  page: { flex: 1 },
  flex: { flex: 1, gap: 3 },
  center: { alignItems: 'center', justifyContent: 'center' },
  list: { paddingBottom: 30 },
  content: { paddingHorizontal: 18, paddingTop: 20, paddingBottom: 12, gap: 12 },
  title: { fontSize: 30, fontWeight: '900' },
  subtitle: { fontSize: 14, lineHeight: 20 },
  compose: { borderWidth: 1, borderRadius: 20, padding: 16, gap: 12, marginVertical: 8 },
  sectionTitle: { fontSize: 18, fontWeight: '800', marginTop: 8 },
  mediaPicker: { minHeight: 112, borderWidth: 1, borderRadius: 15, alignItems: 'center', justifyContent: 'center', gap: 5, padding: 10 },
  preview: { width: 52, height: 52, borderRadius: 9 },
  selectedRow: { gap: 10, paddingTop: 6, paddingRight: 6 },
  removeMedia: { position: 'absolute', top: -5, right: -5, width: 20, height: 20, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: '#651D32' },
  audioPicker: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderRadius: 13, paddingHorizontal: 12, paddingVertical: 8 },
  audioPickContent: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 },
  pickerText: { fontSize: 14, fontWeight: '700' },
  pickerHint: { fontSize: 12 },
  editorHeader: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, paddingBottom: 12, borderBottomWidth: 1 },
  editorContent: { padding: 18, gap: 12 },
  editorCaption: { minHeight: 88, textAlignVertical: 'top' },
  editItem: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 10, borderWidth: 1, borderRadius: 14 },
  editPreview: { width: 58, height: 58, borderRadius: 10 },
  editItemBody: { flex: 1, gap: 6 },
  editActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  editAction: { width: 34, height: 34, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(120,80,100,0.1)' },
  addItemButton: { minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderWidth: 1, borderColor: 'transparent', borderRadius: 13 },
  confirmBox: { borderWidth: 1, borderRadius: 14, padding: 14, gap: 12 },
  confirmButton: { minHeight: 38, flex: 1, alignItems: 'center', justifyContent: 'center', borderRadius: 10 },
  editorFooter: { paddingHorizontal: 18, paddingTop: 10, borderTopWidth: 1 },
  caption: { minHeight: 48, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10 },
  error: { fontSize: 13 },
  empty: { textAlign: 'center', padding: 24 },
  row: { paddingHorizontal: 13 },
  more: { minHeight: 48, alignItems: 'center', justifyContent: 'center' },
});