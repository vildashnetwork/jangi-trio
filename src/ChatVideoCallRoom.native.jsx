import { useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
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

function ParticipantGrid({ colors }) {
  const tracks = useTracks([Track.Source.Camera]);
  const participants = useParticipants();
  const cameras = new Map(
    tracks.filter(isTrackReference).map((reference) => [reference.participant.identity, reference]),
  );

  return (
    <FlatList
      key={participants.length > 1 ? 'two-video-columns' : 'one-video-column'}
      data={participants}
      style={styles.participantList}
      keyExtractor={(participant) => participant.identity}
      numColumns={participants.length > 1 ? 2 : 1}
      contentContainerStyle={styles.videoGrid}
      columnWrapperStyle={participants.length > 1 ? styles.videoRow : undefined}
      renderItem={({ item: participant }) => {
        const camera = cameras.get(participant.identity);
        return (
          <View style={[styles.videoTile, { backgroundColor: colors.background }]}>
            {camera ? (
              <VideoTrack trackRef={camera} style={StyleSheet.absoluteFill} objectFit="cover"
                mirror={camera.participant.isLocal} />
            ) : (
              <View style={styles.cameraOff}>
                <Ionicons name="person-circle-outline" size={54} color={colors.muted} />
                <Text style={[styles.cameraOffText, { color: colors.text }]}>{participant.name || participant.identity}</Text>
                <Text style={[styles.cameraOffHint, { color: colors.muted }]}>Camera off</Text>
              </View>
            )}
            {camera ? (
              <Text style={styles.videoName} numberOfLines={1}>
                {participant.name || participant.identity}{participant.isLocal ? ' · You' : ''}
              </Text>
            ) : null}
          </View>
        );
      }}
      ListEmptyComponent={(
        <View style={styles.connecting}>
          <ActivityIndicator color={colors.accent} />
          <Text style={[styles.cameraOffHint, { color: colors.muted }]}>Connecting to the group call…</Text>
        </View>
      )}
    />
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

export default function ChatVideoCallRoom({ visible, serverUrl, token, call, currentUserId, colors, onLeave, onEnd }) {
  const [webRTCReady, setWebRTCReady] = useState(false);
  const [connectionError, setConnectionError] = useState('');

  useEffect(() => {
    if (!visible || webRTCReady) return;
    try {
      if (!webRTCGlobalsRegistered) {
        registerGlobals();
        webRTCGlobalsRegistered = true;
      }
      setWebRTCReady(true);
    } catch (error) {
      setConnectionError(error.message || 'Install the native development build to use video calls.');
    }
  }, [visible, webRTCReady]);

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

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onLeave}>
      <View style={[styles.screen, { backgroundColor: colors.background }]}>
        <View style={[styles.header, { backgroundColor: colors.header }]}>
          <View style={styles.headerCopy}>
            <Text style={styles.headerTitle}>Jangi group call</Text>
            <Text style={styles.headerSubtitle}>{call.participants.length} of 3 participants</Text>
          </View>
          <Pressable onPress={onLeave} style={styles.closeButton} accessibilityRole="button" accessibilityLabel="Leave group call">
            <Ionicons name="close" size={24} color="#FFFFFF" />
          </Pressable>
        </View>
        {connectionError ? <Text style={[styles.connectionError, { color: colors.danger }]}>{connectionError}</Text> : null}
        {webRTCReady ? (
          <LiveKitRoom
            serverUrl={serverUrl}
            token={token}
            connect={visible}
            audio
            video={{ resolution: VideoPresets.h720.resolution }}
            options={{
              adaptiveStream: { pixelDensity: 'screen' },
              dynacast: true,
            }}
            onError={(error) => setConnectionError(error.message || 'Unable to connect to the call server.')}
            onMediaDeviceFailure={() => setConnectionError('Camera or microphone permission was denied. Check app permissions and try again.')}
          >
            <ParticipantGrid colors={colors} />
            <CallControls colors={colors} call={call} currentUserId={currentUserId} onLeave={onLeave} onEnd={onEnd} />
          </LiveKitRoom>
        ) : (
          <View style={styles.connecting}>
            {connectionError ? <Text style={[styles.controlError, { color: colors.danger }]}>{connectionError}</Text> : <ActivityIndicator color={colors.accent} />}
          </View>
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  header: { minHeight: 72, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, paddingTop: 16, paddingBottom: 10 },
  headerCopy: { flex: 1, gap: 3 },
  headerTitle: { color: '#FFFFFF', fontSize: 17, fontWeight: '800' },
  headerSubtitle: { color: '#E1F2EE', fontSize: 12 },
  closeButton: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center', borderRadius: 22 },
  connectionError: { paddingHorizontal: 16, paddingVertical: 8, fontSize: 12 },
  participantList: { flex: 1 },
  videoGrid: { flexGrow: 1, justifyContent: 'center', gap: 8, padding: 10 },
  videoRow: { gap: 8 },
  videoTile: { flex: 1, aspectRatio: 0.78, minHeight: 190, borderRadius: 14, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  cameraOff: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 4, padding: 12 },
  cameraOffText: { maxWidth: '90%', fontSize: 14, fontWeight: '700', textAlign: 'center' },
  cameraOffHint: { fontSize: 12, textAlign: 'center' },
  videoName: { position: 'absolute', left: 8, bottom: 8, maxWidth: '90%', overflow: 'hidden', borderRadius: 99, backgroundColor: 'rgba(0,0,0,0.6)', color: '#FFFFFF', paddingHorizontal: 9, paddingVertical: 5, fontSize: 11, fontWeight: '700' },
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
