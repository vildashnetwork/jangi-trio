import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Room, RoomEvent, Track } from 'livekit-client';

function mediaErrorMessage(error) {
  if (['NotAllowedError', 'PermissionDeniedError'].includes(error?.name)) {
    return 'Allow camera and microphone access in your browser, then rejoin the call.';
  }
  if (error?.name === 'NotFoundError') return 'A camera or microphone was not found on this device.';
  return error?.message || 'Unable to access call media.';
}

function VideoFeed({ track }) {
  const videoRef = useRef(null);

  useEffect(() => {
    const element = videoRef.current;
    if (!track || !element) return undefined;
    track.attach(element);
    return () => { track.detach(element); };
  }, [track]);

  return React.createElement('video', {
    ref: videoRef,
    autoPlay: true,
    playsInline: true,
    muted: true,
    style: videoElementStyle,
  });
}

function AudioFeed({ track, onPlaybackError }) {
  const audioRef = useRef(null);

  useEffect(() => {
    const element = audioRef.current;
    if (!track || !element) return undefined;
    track.attach(element);
    element.play().catch(onPlaybackError);
    return () => { track.detach(element); };
  }, [onPlaybackError, track]);

  return React.createElement('audio', {
    ref: audioRef,
    autoPlay: true,
    playsInline: true,
    style: hiddenAudioStyle,
  });
}

function ParticipantTile({ participant, colors, compact = false, onPress }) {
  const camera = participant.getTrackPublication(Track.Source.Camera);
  const cameraTrack = camera?.isMuted ? null : camera?.track;
  const name = participant.name || participant.identity;
  const content = (
    <>
      {cameraTrack ? (
        <VideoFeed track={cameraTrack} />
      ) : (
        <View style={styles.cameraOff}>
          <Ionicons name="person-circle-outline" size={compact ? 36 : 74} color={colors.muted} />
          <Text style={[styles.participantName, { color: colors.text }]} numberOfLines={1}>
            {name}{participant.isLocal ? ' · You' : ''}
          </Text>
          <Text style={[styles.cameraOffText, { color: colors.muted }]}>Camera off</Text>
        </View>
      )}
      {cameraTrack ? (
        <Text style={[styles.videoName, compact && styles.compactVideoName]} numberOfLines={1}>
          {name}{participant.isLocal ? ' · You' : ''}
        </Text>
      ) : null}
    </>
  );

  const tile = (
    <View style={[
      styles.tile,
      compact && styles.compactTile,
      { backgroundColor: colors.surface, borderColor: colors.border },
    ]}>
      {content}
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
      style={styles.selectableTile}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`Show ${name} in the main view`}
    >
      {tile}
    </Pressable>
  );
}

function ParticipantStage({ participants, colors, featuredIdentity, onFeature, landscape }) {
  const featuredParticipant = participants.find((participant) => participant.identity === featuredIdentity)
    || participants.find((participant) => !participant.isLocal)
    || participants[0];
  const sideParticipants = participants.filter((participant) => participant !== featuredParticipant);

  return (
    <View style={[styles.stageLayout, landscape && styles.landscapeStage]}>
      <View style={styles.featuredStage}>
        {featuredParticipant ? (
          <ParticipantTile participant={featuredParticipant} colors={colors} />
        ) : (
          <View style={[styles.emptyStage, { backgroundColor: colors.surface }]}>
            <ActivityIndicator color={colors.accent} />
            <Text style={[styles.statusText, { color: colors.muted }]}>Connecting to the group call…</Text>
          </View>
        )}
      </View>
      {sideParticipants.length ? (
        <View style={[styles.sideRail, landscape && styles.landscapeSideRail]}>
          {sideParticipants.map((participant) => (
            <View key={participant.identity} style={[styles.sideTileWrap, landscape && styles.landscapeSideTileWrap]}>
              <ParticipantTile
                participant={participant}
                colors={colors}
                compact
                onPress={() => onFeature(participant.identity)}
              />
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

function MiniCallBar({ call, colors, onRestore, onLeave }) {
  return (
    <View style={[styles.miniCall, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      <Pressable onPress={onRestore} style={styles.miniCallMain} accessibilityRole="button" accessibilityLabel="Restore group call">
        <Ionicons name="videocam" size={19} color={colors.accent} />
        <View style={styles.miniCallCopy}>
          <Text style={[styles.miniCallTitle, { color: colors.text }]}>Jangi group call</Text>
          <Text style={[styles.miniCallSubtitle, { color: colors.muted }]}>{call?.participants?.length || 1} of 3 participants</Text>
        </View>
        <Ionicons name="chevron-up" size={20} color={colors.muted} />
      </Pressable>
      <Pressable onPress={onLeave} style={styles.miniLeave} accessibilityRole="button" accessibilityLabel="Leave group call">
        <Ionicons name="call" size={18} color="#FFFFFF" />
      </Pressable>
    </View>
  );
}

export default function ChatVideoCall({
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
  const { width, height } = useWindowDimensions();
  const roomRef = useRef(null);
  const [participants, setParticipants] = useState([]);
  const [connectionState, setConnectionState] = useState('connecting');
  const [connecting, setConnecting] = useState(true);
  const [microphoneEnabled, setMicrophoneEnabled] = useState(false);
  const [cameraEnabled, setCameraEnabled] = useState(false);
  const [mediaBusy, setMediaBusy] = useState(false);
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [error, setError] = useState('');
  const [featuredIdentity, setFeaturedIdentity] = useState(null);

  useEffect(() => {
    let active = true;
    const room = new Room({ adaptiveStream: true, dynacast: true });
    roomRef.current = room;

    const refreshParticipants = () => {
      if (active) setParticipants([room.localParticipant, ...room.remoteParticipants.values()]);
    };
    [
      RoomEvent.ParticipantConnected,
      RoomEvent.ParticipantDisconnected,
      RoomEvent.TrackPublished,
      RoomEvent.TrackSubscribed,
      RoomEvent.TrackUnpublished,
      RoomEvent.TrackUnsubscribed,
      RoomEvent.TrackMuted,
      RoomEvent.TrackUnmuted,
      RoomEvent.LocalTrackPublished,
      RoomEvent.LocalTrackUnpublished,
    ].forEach((event) => room.on(event, refreshParticipants));
    room.on(RoomEvent.ConnectionStateChanged, (state) => {
      if (active) setConnectionState(state);
    });
    room.on(RoomEvent.Reconnecting, () => {
      if (active) setConnectionState('reconnecting');
    });
    room.on(RoomEvent.Reconnected, () => {
      if (active) setConnectionState('connected');
    });
    room.on(RoomEvent.Disconnected, () => {
      if (active) setConnectionState('disconnected');
    });

    const connect = async () => {
      try {
        await room.connect(serverUrl, token);
        if (!active) return;
        refreshParticipants();
        const mediaResults = await Promise.allSettled([
          room.localParticipant.setMicrophoneEnabled(true),
          room.localParticipant.setCameraEnabled(true),
        ]);
        if (!active) return;
        setMicrophoneEnabled(mediaResults[0].status === 'fulfilled');
        setCameraEnabled(mediaResults[1].status === 'fulfilled');
        const mediaFailure = mediaResults.find((result) => result.status === 'rejected');
        if (mediaFailure?.status === 'rejected') setError(mediaErrorMessage(mediaFailure.reason));
      } catch (connectError) {
        if (active) setError(connectError.message || 'Unable to connect to the group call.');
      } finally {
        if (active) setConnecting(false);
      }
    };

    connect();
    return () => {
      active = false;
      roomRef.current = null;
      room.dispose().catch((disposeError) => {
        console.warn('Unable to close the web group call:', disposeError);
      });
    };
  }, [serverUrl, token]);

  const handleAudioPlaybackError = useCallback((playbackError) => {
    if (playbackError?.name === 'NotAllowedError') setAudioBlocked(true);
    else if (playbackError?.name !== 'AbortError') {
      setError(playbackError.message || 'Unable to play call audio.');
    }
  }, []);

  const enableAudio = async () => {
    setError('');
    try {
      await roomRef.current?.startAudio();
      setAudioBlocked(false);
    } catch (audioError) {
      setError(audioError.message || 'Unable to enable call audio.');
    }
  };

  const toggleMicrophone = async () => {
    const room = roomRef.current;
    if (!room) return;
    setMediaBusy(true);
    setError('');
    try {
      const nextEnabled = !microphoneEnabled;
      await room.localParticipant.setMicrophoneEnabled(nextEnabled);
      setMicrophoneEnabled(nextEnabled);
    } catch (mediaError) {
      setError(mediaErrorMessage(mediaError));
    } finally {
      setMediaBusy(false);
    }
  };

  const toggleCamera = async () => {
    const room = roomRef.current;
    if (!room) return;
    setMediaBusy(true);
    setError('');
    try {
      const nextEnabled = !cameraEnabled;
      await room.localParticipant.setCameraEnabled(nextEnabled);
      setCameraEnabled(nextEnabled);
    } catch (mediaError) {
      setError(mediaErrorMessage(mediaError));
    } finally {
      setMediaBusy(false);
    }
  };

  const canEndCall = call?.startedBy === currentUserId;
  const landscape = width > height && width >= 600;
  const connectionLabel = connectionState === 'connected'
    ? 'Connected'
    : connectionState === 'reconnecting'
      ? 'Reconnecting'
      : connectionState === 'connecting'
        ? 'Connecting'
        : 'Disconnected';
  const remoteAudioTracks = participants
    .filter((participant) => !participant.isLocal)
    .map((participant) => participant.getTrackPublication(Track.Source.Microphone))
    .filter((publication) => publication && !publication.isMuted && publication.track)
    .map((publication) => publication.track);

  return (
    <>
      <View style={styles.audioLayer} pointerEvents="none">
        {remoteAudioTracks.map((track) => (
          <AudioFeed key={track.sid} track={track} onPlaybackError={handleAudioPlaybackError} />
        ))}
      </View>
      <Modal visible={visible && !minimized} animationType="slide" onRequestClose={onLeave}>
        <View style={[styles.screen, { backgroundColor: colors.background }]}>
          <View style={[styles.header, { backgroundColor: colors.header }]}>
            <View style={styles.headerCopy}>
              <Text style={[styles.headerTitle, { color: colors.headerText }]}>Jangi group call</Text>
              <Text style={[styles.headerSubtitle, { color: colors.muted }]}>
                {call?.participants?.length || participants.length} of 3 participants · {connectionLabel}
              </Text>
            </View>
            <Pressable onPress={onMinimize} style={styles.closeButton} accessibilityRole="button" accessibilityLabel="Minimize group call">
              <Ionicons name="chevron-down" size={25} color={colors.headerText} />
            </Pressable>
            <Pressable onPress={onLeave} style={styles.closeButton} accessibilityRole="button" accessibilityLabel="Leave group call">
              <Ionicons name="close" size={24} color={colors.headerText} />
            </Pressable>
          </View>

          {managerError || error ? <Text style={[styles.error, { color: colors.danger }]} accessibilityLiveRegion="polite">{managerError || error}</Text> : null}
          {audioBlocked ? (
            <Pressable onPress={enableAudio} style={[styles.audioButton, { backgroundColor: colors.accent }]} accessibilityRole="button">
              <Text style={styles.audioButtonText}>Enable call audio</Text>
            </Pressable>
          ) : null}

          <View style={styles.participantGrid}>
            <ParticipantStage
              participants={participants}
              colors={colors}
              featuredIdentity={featuredIdentity}
              onFeature={setFeaturedIdentity}
              landscape={landscape}
            />
            {connecting ? (
              <View style={styles.connecting}>
                <ActivityIndicator color={colors.accent} />
                <Text style={[styles.statusText, { color: colors.muted }]}>Joining the group call…</Text>
              </View>
            ) : null}
          </View>

          <View style={[styles.controlsPanel, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <View style={styles.controls}>
              <Pressable onPress={toggleMicrophone} disabled={mediaBusy || connecting}
                style={[styles.controlButton, { backgroundColor: microphoneEnabled ? colors.background : colors.danger }]}
                accessibilityRole="button" accessibilityLabel={microphoneEnabled ? 'Mute microphone' : 'Unmute microphone'}>
                <Ionicons name={microphoneEnabled ? 'mic' : 'mic-off'} size={22} color={microphoneEnabled ? colors.text : '#FFFFFF'} />
              </Pressable>
              <Pressable onPress={toggleCamera} disabled={mediaBusy || connecting}
                style={[styles.controlButton, { backgroundColor: cameraEnabled ? colors.background : colors.danger }]}
                accessibilityRole="button" accessibilityLabel={cameraEnabled ? 'Turn camera off' : 'Turn camera on'}>
                <Ionicons name={cameraEnabled ? 'videocam' : 'videocam-off'} size={22} color={cameraEnabled ? colors.text : '#FFFFFF'} />
              </Pressable>
              <Pressable onPress={onLeave} style={[styles.leaveButton, { backgroundColor: colors.danger }]}
                accessibilityRole="button" accessibilityLabel="Leave group call">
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
        </View>
      </Modal>
      {minimized && !hidden ? <MiniCallBar call={call} colors={colors} onRestore={onRestore} onLeave={onLeave} /> : null}
    </>
  );
}

const videoElementStyle = {
  width: '100%',
  height: '100%',
  objectFit: 'cover',
  backgroundColor: '#111111',
};
const hiddenAudioStyle = { display: 'none' };

const styles = StyleSheet.create({
  audioLayer: { position: 'absolute', top: 0, left: 0, width: 1, height: 1, overflow: 'hidden', opacity: 0 },
  miniCall: {
    position: 'absolute',
    zIndex: 1000,
    elevation: 24,
    right: 14,
    bottom: 18,
    width: 290,
    minHeight: 62,
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 17,
    borderWidth: 1,
    padding: 7,
    shadowColor: '#000000',
    shadowOpacity: 0.24,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
  },
  miniCallMain: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 9, paddingHorizontal: 8, paddingVertical: 6 },
  miniCallCopy: { flex: 1, minWidth: 0 },
  miniCallTitle: { fontSize: 12, fontWeight: '900' },
  miniCallSubtitle: { fontSize: 10, marginTop: 2 },
  miniLeave: { width: 43, height: 43, alignItems: 'center', justifyContent: 'center', borderRadius: 23, backgroundColor: '#D73A49' },
  screen: { flex: 1, minHeight: '100vh' },
  header: { minHeight: 72, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, paddingTop: 12, paddingBottom: 10 },
  headerCopy: { flex: 1, gap: 3 },
  headerTitle: { fontSize: 17, fontWeight: '800' },
  headerSubtitle: { fontSize: 12 },
  closeButton: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center', borderRadius: 22 },
  error: { paddingHorizontal: 16, paddingVertical: 8, textAlign: 'center', fontSize: 13 },
  audioButton: { alignSelf: 'center', borderRadius: 99, paddingHorizontal: 18, paddingVertical: 10 },
  audioButtonText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },
  participantGrid: { flex: 1, minHeight: 0, width: '100%', maxWidth: 1400, alignSelf: 'center', padding: 10 },
  stageLayout: { flex: 1, minHeight: 0, position: 'relative' },
  landscapeStage: { flexDirection: 'row', gap: 10 },
  featuredStage: { flex: 1, minWidth: 0, minHeight: 0 },
  emptyStage: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, borderRadius: 18 },
  sideRail: { position: 'absolute', top: 12, right: 12, width: 112, gap: 8 },
  landscapeSideRail: { position: 'relative', top: 0, right: 0, width: 150, justifyContent: 'center' },
  sideTileWrap: { width: '100%', height: 142 },
  landscapeSideTileWrap: { height: 185 },
  selectableTile: { flex: 1, minHeight: 0 },
  tile: { flex: 1, minHeight: 0, position: 'relative', overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  compactTile: { borderRadius: 14, borderWidth: 2 },
  swapBadge: { position: 'absolute', top: 7, right: 7, width: 25, height: 25, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.64)' },
  cameraOff: { flex: 1, width: '100%', alignItems: 'center', justifyContent: 'center', gap: 5, padding: 12 },
  participantName: { maxWidth: '90%', fontSize: 14, fontWeight: '700', textAlign: 'center' },
  cameraOffText: { fontSize: 12, textAlign: 'center' },
  videoName: { position: 'absolute', left: 8, bottom: 8, maxWidth: '90%', overflow: 'hidden', borderRadius: 99, backgroundColor: 'rgba(0,0,0,0.6)', color: '#FFFFFF', paddingHorizontal: 9, paddingVertical: 5, fontSize: 11, fontWeight: '700' },
  compactVideoName: { left: 4, bottom: 4, fontSize: 9, paddingHorizontal: 6, paddingVertical: 3 },
  connecting: { position: 'absolute', alignSelf: 'center', bottom: 8, flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 99, backgroundColor: 'rgba(0,0,0,0.55)', paddingHorizontal: 12, paddingVertical: 7 },
  statusText: { fontSize: 13, textAlign: 'center' },
  controlsPanel: { gap: 10, borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: 16, paddingTop: 12, paddingBottom: 22 },
  controls: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 14 },
  controlButton: { width: 52, height: 52, alignItems: 'center', justifyContent: 'center', borderRadius: 26 },
  leaveButton: { minWidth: 98, height: 50, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, borderRadius: 25, paddingHorizontal: 14 },
  leaveText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },
  endCallButton: { alignSelf: 'center', borderWidth: 1, borderRadius: 99, paddingHorizontal: 16, paddingVertical: 8 },
  endCallText: { fontSize: 12, fontWeight: '800' },
});
