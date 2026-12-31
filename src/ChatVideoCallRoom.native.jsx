import { useEffect, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  AudioSession,
  LiveKitRoom,
  VideoTrack,
  isTrackReference,
  registerGlobals,
  useParticipants,
  useRoomContext,
  useTracks,
} from '@livekit/react-native';
import { Track, VideoPresets } from 'livekit-client';

let webRTCGlobalsRegistered = false;

function ParticipantVideoTile({ participant, camera, colors, compact = false, onPress }) {
  const content = camera ? (
    <VideoTrack
      trackRef={camera}
      style={StyleSheet.absoluteFill}
      objectFit="cover"
      mirror={camera.participant.isLocal}
    />
  ) : (
    <View style={styles.cameraOff}>
      <Ionicons name="person-circle-outline" size={compact ? 36 : 74} color={colors.muted} />
      <Text style={[styles.cameraOffText, { color: colors.text }]} numberOfLines={1}>
        {participant.name || participant.identity}{participant.isLocal ? ' · You' : ''}
      </Text>
      <Text style={[styles.cameraOffHint, { color: colors.muted }]}>Camera off</Text>
    </View>
  );
  const tile = (
    <View style={[
      styles.videoTile,
      compact && styles.compactVideoTile,
      { backgroundColor: colors.background },
    ]}>
      {content}
      {camera ? (
        <Text style={[styles.videoName, compact && styles.compactVideoName]} numberOfLines={1}>
          {participant.name || participant.identity}{participant.isLocal ? ' · You' : ''}
        </Text>
      ) : null}
      {onPress ? (
        <View style={styles.swapBadge}>
          <Ionicons name="swap-vertical" size={14} color="#FFFFFF" />
        </View>
      ) : null}
    </View>
  );
  if (!onPress) return tile;
  return (
    <Pressable
      style={styles.selectableVideoTile}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`Show ${participant.name || participant.identity} in the main view`}
    >
      {tile}
    </Pressable>
  );
}

function ParticipantStage({ colors }) {
  const tracks = useTracks([Track.Source.Camera]);
  const participants = useParticipants();
  const { width, height } = useWindowDimensions();
  const [featuredIdentity, setFeaturedIdentity] = useState(null);
  const landscape = width > height && width >= 600;
  const cameras = new Map(
    tracks.filter(isTrackReference).map((reference) => [reference.participant.identity, reference]),
  );
  const featuredParticipant = participants.find((participant) => participant.identity === featuredIdentity)
    || participants.find((participant) => !participant.isLocal)
    || participants[0];
  const sideParticipants = participants.filter((participant) => participant !== featuredParticipant);

  return (
    <View style={[styles.stageLayout, landscape && styles.landscapeStage]}>
      <View style={styles.featuredStage}>
        {featuredParticipant ? (
          <ParticipantVideoTile
            participant={featuredParticipant}
            camera={cameras.get(featuredParticipant.identity)}
            colors={colors}
          />
        ) : (
          <View style={[styles.emptyStage, { backgroundColor: colors.background }]}>
            <ActivityIndicator color={colors.accent} />
            <Text style={[styles.cameraOffHint, { color: colors.muted }]}>Connecting to the group call…</Text>
          </View>
        )}
      </View>
      {sideParticipants.length ? (
        <View style={[styles.sideRail, landscape && styles.landscapeSideRail]}>
          {sideParticipants.map((participant) => (
            <View key={participant.identity} style={[styles.sideTileWrap, landscape && styles.landscapeSideTileWrap]}>
              <ParticipantVideoTile
                participant={participant}
                camera={cameras.get(participant.identity)}
                colors={colors}
                compact
                onPress={() => setFeaturedIdentity(participant.identity)}
              />
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

function CallControls({ colors, call, currentUserId, onLeave, onEnd }) {
  const room = useRoomContext();
  const [microphoneEnabled, setMicrophoneEnabled] = useState(true);
  const [cameraEnabled, setCameraEnabled] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const canEndCall = call.startedBy === currentUserId;

  const toggleDevice = async (device) => {
    setBusy(true);
    setError('');
    try {
      if (device === 'microphone') {
        const nextEnabled = !room.localParticipant.isMicrophoneEnabled;
        await room.localParticipant.setMicrophoneEnabled(nextEnabled);
        setMicrophoneEnabled(nextEnabled);
      } else {
        const nextEnabled = !room.localParticipant.isCameraEnabled;
        await room.localParticipant.setCameraEnabled(nextEnabled);
        setCameraEnabled(nextEnabled);
      }
    } catch (deviceError) {
      setError(deviceError.message || `Unable to change ${device} settings.`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={[styles.controlsPanel, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      {error ? <Text style={[styles.controlError, { color: colors.danger }]}>{error}</Text> : null}
      <View style={styles.controls}>
        <Pressable onPress={() => { void toggleDevice('microphone'); }} disabled={busy}
          style={[styles.controlButton, { backgroundColor: microphoneEnabled ? colors.background : colors.danger }]}
          accessibilityRole="button" accessibilityLabel={microphoneEnabled ? 'Mute microphone' : 'Unmute microphone'}>
          <Ionicons name={microphoneEnabled ? 'mic' : 'mic-off'} size={22} color={microphoneEnabled ? colors.text : '#FFFFFF'} />
        </Pressable>
        <Pressable onPress={() => { void toggleDevice('camera'); }} disabled={busy}
          style={[styles.controlButton, { backgroundColor: cameraEnabled ? colors.background : colors.danger }]}
          accessibilityRole="button" accessibilityLabel={cameraEnabled ? 'Turn camera off' : 'Turn camera on'}>
          <Ionicons name={cameraEnabled ? 'videocam' : 'videocam-off'} size={22} color={cameraEnabled ? colors.text : '#FFFFFF'} />
        </Pressable>
        <Pressable onPress={onLeave} style={[styles.leaveButton, { backgroundColor: colors.danger }]}
          accessibilityRole="button" accessibilityLabel="Leave group video call">
          <Ionicons name="call" size={20} color="#FFFFFF" />
          <Text style={styles.leaveText}>Leave</Text>
        </Pressable>
      </View>
      {canEndCall ? (
        <Pressable onPress={onEnd} style={[styles.endCallButton, { borderColor: colors.danger }]}
          accessibilityRole="button" accessibilityLabel="End group call for everyone">
          <Text style={[styles.endCallText, { color: colors.danger }]}>End call for everyone</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function MiniCallBar({ call, colors, hidden, onRestore, onLeave }) {
  if (hidden) return null;
  return (
    <View style={[styles.miniCall, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      <Pressable onPress={onRestore} style={styles.miniCallMain} accessibilityRole="button" accessibilityLabel="Restore group call">
        <Ionicons name="videocam" size={19} color={colors.accent} />
        <View style={styles.miniCallCopy}>
          <Text style={[styles.miniCallTitle, { color: colors.text }]}>Jangi group call</Text>
          <Text style={[styles.miniCallSubtitle, { color: colors.muted }]}>{call.participants.length} of 3 participants</Text>
        </View>
        <Ionicons name="chevron-up" size={20} color={colors.muted} />
      </Pressable>
      <Pressable onPress={onLeave} style={styles.miniLeave} accessibilityRole="button" accessibilityLabel="Leave group call">
        <Ionicons name="call" size={18} color="#FFFFFF" />
      </Pressable>
    </View>
  );
}

function CallRoomView({ visible, minimized, call, currentUserId, colors, managerError, onMinimize, onLeave, onEnd }) {
  return (
    <Modal visible={visible && !minimized} animationType="slide" onRequestClose={onLeave}>
      <View style={[styles.screen, { backgroundColor: colors.background }]}>
        <View style={[styles.header, { backgroundColor: colors.header }]}>
          <View style={styles.headerCopy}>
            <Text style={[styles.headerTitle, { color: colors.headerText }]}>Jangi group call</Text>
            <Text style={[styles.headerSubtitle, { color: colors.muted }]}>{call.participants.length} of 3 participants</Text>
          </View>
          <Pressable onPress={onMinimize} style={styles.closeButton} accessibilityRole="button" accessibilityLabel="Minimize group call">
            <Ionicons name="chevron-down" size={25} color={colors.headerText} />
          </Pressable>
          <Pressable onPress={onLeave} style={styles.closeButton} accessibilityRole="button" accessibilityLabel="Leave group call">
            <Ionicons name="close" size={24} color={colors.headerText} />
          </Pressable>
        </View>
        {managerError ? <Text style={[styles.connectionError, { color: colors.danger }]}>{managerError}</Text> : null}
        <ParticipantStage colors={colors} />
        <CallControls colors={colors} call={call} currentUserId={currentUserId} onLeave={onLeave} onEnd={onEnd} />
      </View>
    </Modal>
  );
}

export default function ChatVideoCallRoom({
  visible,
  minimized,
  hidden,
  serverUrl,
  token,
  call,
  currentUserId,
  colors,
  managerError,
  onMinimize,
  onRestore,
  onLeave,
  onEnd,
}) {
  const [webRTCReady, setWebRTCReady] = useState(false);
  const [connectionError, setConnectionError] = useState('');

  useEffect(() => {
    if (webRTCReady) return;
    try {
      if (!webRTCGlobalsRegistered) {
        registerGlobals();
        webRTCGlobalsRegistered = true;
      }
      setWebRTCReady(true);
    } catch (error) {
      setConnectionError(error.message || 'Install the native development build to use video calls.');
    }
  }, [webRTCReady]);

  useEffect(() => {
    if (!webRTCReady) return undefined;
    let active = true;
    AudioSession.startAudioSession().catch((error) => {
      if (active) setConnectionError(error.message || 'Unable to start the call audio session.');
    });
    return () => {
      active = false;
      AudioSession.stopAudioSession().catch((error) => {
        console.warn('Unable to stop the group call audio session:', error);
      });
    };
  }, [webRTCReady]);

  if (!webRTCReady) {
    return (
      <>
        <Modal visible={visible && !minimized} animationType="slide" onRequestClose={onLeave}>
          <View style={[styles.screen, { backgroundColor: colors.background }]}>
            <View style={[styles.header, { backgroundColor: colors.header }]}>
              <View style={styles.headerCopy}>
                <Text style={[styles.headerTitle, { color: colors.headerText }]}>Jangi group call</Text>
                <Text style={[styles.headerSubtitle, { color: colors.muted }]}>{call.participants.length} of 3 participants</Text>
              </View>
              <Pressable onPress={onMinimize} style={styles.closeButton} accessibilityRole="button" accessibilityLabel="Minimize group call">
                <Ionicons name="chevron-down" size={25} color={colors.headerText} />
              </Pressable>
              <Pressable onPress={onLeave} style={styles.closeButton} accessibilityRole="button" accessibilityLabel="Leave group call">
                <Ionicons name="close" size={24} color={colors.headerText} />
              </Pressable>
            </View>
            {connectionError || managerError
              ? <Text style={[styles.connectionError, { color: colors.danger }]}>{managerError || connectionError}</Text>
              : <ActivityIndicator color={colors.accent} />}
          </View>
        </Modal>
        {minimized ? <MiniCallBar call={call} colors={colors} hidden={hidden} onRestore={onRestore} onLeave={onLeave} /> : null}
      </>
    );
  }

  return (
    <LiveKitRoom
      serverUrl={serverUrl}
      token={token}
      connect
      audio
      video={{ resolution: VideoPresets.h720.resolution }}
      options={{
        adaptiveStream: { pixelDensity: 'screen' },
        dynacast: true,
      }}
      onError={(error) => setConnectionError(error.message || 'Unable to connect to the call server.')}
      onMediaDeviceFailure={() => setConnectionError('Camera or microphone permission was denied. Check app permissions and try again.')}
    >
      <CallRoomView
        visible={visible}
        minimized={minimized}
        call={call}
        currentUserId={currentUserId}
        colors={colors}
        managerError={connectionError || managerError}
        onMinimize={onMinimize}
        onLeave={onLeave}
        onEnd={onEnd}
      />
      {minimized ? <MiniCallBar call={call} colors={colors} hidden={hidden} onRestore={onRestore} onLeave={onLeave} /> : null}
    </LiveKitRoom>
  );
}

const styles = StyleSheet.create({
  miniCall: { position: 'absolute', zIndex: 1000, elevation: 24, right: 14, bottom: 86, width: 290, minHeight: 62, flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 17, padding: 7, shadowColor: '#000000', shadowOpacity: 0.24, shadowRadius: 14, shadowOffset: { width: 0, height: 6 } },
  miniCallMain: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 9, paddingHorizontal: 8, paddingVertical: 6 },
  miniCallCopy: { flex: 1, minWidth: 0 },
  miniCallTitle: { fontSize: 12, fontWeight: '900' },
  miniCallSubtitle: { fontSize: 10, marginTop: 2 },
  miniLeave: { width: 43, height: 43, alignItems: 'center', justifyContent: 'center', borderRadius: 23, backgroundColor: '#D73A49' },
  screen: { flex: 1 },
  header: { minHeight: 72, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, paddingTop: 16, paddingBottom: 10 },
  headerCopy: { flex: 1, gap: 3 },
  headerTitle: { fontSize: 17, fontWeight: '800' },
  headerSubtitle: { fontSize: 12 },
  closeButton: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center', borderRadius: 22 },
  connectionError: { paddingHorizontal: 16, paddingVertical: 8, fontSize: 12 },
  stageLayout: { flex: 1, minHeight: 0, position: 'relative', padding: 10 },
  landscapeStage: { flexDirection: 'row', gap: 10 },
  featuredStage: { flex: 1, minWidth: 0, minHeight: 0 },
  emptyStage: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, borderRadius: 18 },
  sideRail: { position: 'absolute', top: 20, right: 20, width: 108, gap: 8 },
  landscapeSideRail: { position: 'relative', top: 0, right: 0, width: 140, justifyContent: 'center' },
  sideTileWrap: { width: '100%', height: 140 },
  landscapeSideTileWrap: { height: 180 },
  selectableVideoTile: { flex: 1, minHeight: 0 },
  videoTile: { flex: 1, minHeight: 0, position: 'relative', borderRadius: 18, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  compactVideoTile: { borderWidth: 2, borderRadius: 14 },
  swapBadge: { position: 'absolute', top: 7, right: 7, width: 25, height: 25, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.64)' },
  cameraOff: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 4, padding: 12 },
  cameraOffText: { maxWidth: '90%', fontSize: 14, fontWeight: '700', textAlign: 'center' },
  cameraOffHint: { fontSize: 12, textAlign: 'center' },
  videoName: { position: 'absolute', left: 8, bottom: 8, maxWidth: '90%', overflow: 'hidden', borderRadius: 99, backgroundColor: 'rgba(0,0,0,0.6)', color: '#FFFFFF', paddingHorizontal: 9, paddingVertical: 5, fontSize: 11, fontWeight: '700' },
  compactVideoName: { left: 4, bottom: 4, fontSize: 9, paddingHorizontal: 6, paddingVertical: 3 },
  connecting: { flex: 1, minHeight: 180, alignItems: 'center', justifyContent: 'center', gap: 12 },
  controlsPanel: { gap: 10, borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: 16, paddingTop: 12, paddingBottom: 22 },
  controls: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 14 },
  controlButton: { width: 52, height: 52, alignItems: 'center', justifyContent: 'center', borderRadius: 26 },
  leaveButton: { minWidth: 98, height: 50, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, borderRadius: 25, paddingHorizontal: 14 },
  leaveText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },
  endCallButton: { alignSelf: 'center', borderWidth: 1, borderRadius: 99, paddingHorizontal: 16, paddingVertical: 8 },
  endCallText: { fontSize: 12, fontWeight: '800' },
  controlError: { fontSize: 12, textAlign: 'center' },
});
