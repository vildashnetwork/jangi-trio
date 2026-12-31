import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Modal, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter, useSegments } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { setAudioModeAsync, useAudioPlayer } from 'expo-audio';
import { io } from 'socket.io-client';
import { API_URL, api, getSession, getStoredItem } from './api';
import ChatVideoCall from './ChatVideoCall';
import { useAppTheme } from './theme';

const ChatCallContext = createContext(null);
const SOCKET_URL = API_URL.replace(/\/api\/?$/, '');
const ringtone = require('../assets/incoming-call.wav');

export function ChatCallProvider({ children, locked = false }) {
  const router = useRouter();
  const segments = useSegments();
  const { colors } = useAppTheme();
  const routeGroup = segments[0] || '';
  const [callState, setCallState] = useState(null);
  const [liveCall, setLiveCall] = useState(null);
  const [incomingCall, setIncomingCall] = useState(null);
  const [callJoining, setCallJoining] = useState(false);
  const [callConnected, setCallConnected] = useState(false);
  const [callError, setCallError] = useState('');
  const [currentUserId, setCurrentUserId] = useState('');
  const [appActive, setAppActive] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const socketRef = useRef(null);
  const sessionTokenRef = useRef('');
  const currentUserIdRef = useRef('');
  const lockedRef = useRef(locked);
  const refreshingSocketAuthRef = useRef(false);
  const declinedRoomRef = useRef(null);
  const notifiedRoomRef = useRef(null);
  const browserNotificationRef = useRef(null);
  const player = useAudioPlayer(ringtone);

  const publishCallActivity = useCallback(() => {
    const visible = AppState.currentState === 'active'
      && (Platform.OS !== 'web' || (typeof document !== 'undefined' && document.visibilityState === 'visible'))
      && !lockedRef.current;
    setAppActive(visible);
    socketRef.current?.emit('chat:call:activity', { active: visible });
  }, []);

  useEffect(() => {
    const appStateSubscription = AppState.addEventListener('change', publishCallActivity);
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', publishCallActivity);
    }
    return () => {
      appStateSubscription.remove();
      if (Platform.OS === 'web' && typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', publishCallActivity);
      }
    };
  }, [publishCallActivity]);

  useEffect(() => {
    lockedRef.current = locked;
    publishCallActivity();
  }, [locked, publishCallActivity]);

  const showBrowserCallNotification = useCallback(async (call) => {
    if (Platform.OS !== 'web') return;
    const BrowserNotification = globalThis.Notification;
    if (typeof BrowserNotification !== 'function' || BrowserNotification.permission !== 'granted') return;
    try {
      if (await getStoredItem('chatPushToken') !== 'web-browser') return;
      const callerName = call.participants.find((participant) => String(participant.id) === String(call.startedBy))?.name
        || 'A Jangi member';
      const notification = new BrowserNotification('Incoming Jangi group call', {
        body: `${callerName} is calling the Jangi group.`,
        icon: '/favicon.ico',
        tag: `jangi-call-${call.roomName}`,
        requireInteraction: true,
      });
      notification.onclick = () => {
        notification.close();
        window.focus();
        router.push('/(tabs)/activities');
      };
      browserNotificationRef.current = notification;
    } catch (error) {
      console.error('Unable to show the incoming browser call notification:', error);
    }
  }, [router]);

  const handleCallState = useCallback((call) => {
    setCallState(call);
    if (!call) {
      setIncomingCall(null);
      setLiveCall(null);
      setMinimized(false);
      setCallError('');
      declinedRoomRef.current = null;
      notifiedRoomRef.current = null;
      browserNotificationRef.current?.close();
      browserNotificationRef.current = null;
      return;
    }

    setLiveCall((current) => {
      if (!current) return current;
      return current.call.roomName === call.roomName ? { ...current, call } : null;
    });
    const memberId = currentUserIdRef.current;
    const isParticipant = call.participants?.some((participant) => String(participant.id) === memberId);
    if (isParticipant) {
      setIncomingCall(null);
      setCallError('');
      browserNotificationRef.current?.close();
      browserNotificationRef.current = null;
      return;
    }
    if (call.startedBy === memberId || declinedRoomRef.current === call.roomName) return;

    setIncomingCall(call);
    if (notifiedRoomRef.current !== call.roomName) {
      notifiedRoomRef.current = call.roomName;
      void showBrowserCallNotification(call);
    }
  }, [showBrowserCallNotification]);

  const synchronizeSession = useCallback((session) => {
    const accessToken = session.accessToken;
    const memberId = String(session.user?._id || session.user?.id || '');
    if (!accessToken) {
      if (!sessionTokenRef.current && !socketRef.current) return;
      socketRef.current?.disconnect();
      socketRef.current = null;
      sessionTokenRef.current = '';
      currentUserIdRef.current = '';
      setCurrentUserId('');
      setCallConnected(false);
      setCallState(null);
      setLiveCall(null);
      setIncomingCall(null);
      setMinimized(false);
      return;
    }
    if (sessionTokenRef.current === accessToken && socketRef.current) return;

    if (currentUserIdRef.current && currentUserIdRef.current !== memberId) {
      setCallState(null);
      setLiveCall(null);
      setIncomingCall(null);
      setMinimized(false);
    }
    socketRef.current?.disconnect();
    sessionTokenRef.current = accessToken;
    currentUserIdRef.current = memberId;
    setCurrentUserId(memberId);

    const socket = io(`${SOCKET_URL}/chat`, {
      autoConnect: false,
      auth: { token: accessToken },
      reconnection: true,
      reconnectionDelayMax: 5000,
    });
    socketRef.current = socket;
    socket.on('connect', () => {
      setCallConnected(true);
      publishCallActivity();
    });
    socket.on('disconnect', () => setCallConnected(false));
    socket.on('chat:call:state', handleCallState);
    socket.on('connect_error', (connectError) => {
      setCallConnected(false);
      if (connectError.message === 'Membership not approved') {
        setCallError('Your membership is not approved for group calls.');
        return;
      }
      if (connectError.message !== 'Authentication required' || refreshingSocketAuthRef.current) return;
      refreshingSocketAuthRef.current = true;
      api('/auth/me')
        .then(getSession)
        .then((freshSession) => {
          if (!freshSession.accessToken || socketRef.current !== socket) return;
          sessionTokenRef.current = freshSession.accessToken;
          socket.auth = { token: freshSession.accessToken };
          socket.connect();
        })
        .catch((error) => setCallError(error.message || 'Sign in again to receive group calls.'))
        .finally(() => { refreshingSocketAuthRef.current = false; });
    });
    socket.connect();
  }, [handleCallState, publishCallActivity]);

  useEffect(() => {
    let active = true;
    getSession()
      .then((session) => {
        if (active) synchronizeSession(session);
      })
      .catch((error) => {
        if (active) setCallError(error.message || 'Unable to connect to group calls.');
      });
    return () => { active = false; };
  }, [routeGroup, synchronizeSession]);

  useEffect(() => () => {
    socketRef.current?.disconnect();
    socketRef.current = null;
  }, []);

  const emitCallAction = useCallback((event, payload) => new Promise((resolve, reject) => {
    const socket = socketRef.current;
    if (!socket?.connected) {
      reject(new Error('The call connection is not ready. Please try again.'));
      return;
    }
    socket.timeout(10000).emit(event, payload, (timeoutError, response) => {
      if (timeoutError) reject(new Error('The call server did not respond. Please try again.'));
      else if (!response?.ok) reject(new Error(response?.error || 'That call action could not be completed.'));
      else resolve(response);
    });
  }), []);

  const openCall = useCallback(async () => {
    if (liveCall) return;
    if (!callConnected) throw new Error('The call connection is still starting. Please try again.');
    setCallJoining(true);
    setCallError('');
    let joinedRoomName = null;
    try {
      const memberId = currentUserIdRef.current;
      const alreadyJoined = callState?.participants?.some((participant) => String(participant.id) === memberId);
      const response = alreadyJoined
        ? { call: callState }
        : await emitCallAction(callState ? 'chat:call:join' : 'chat:call:start', callState ? { roomName: callState.roomName } : {});
      const call = response.call;
      if (!call?.roomName) throw new Error('The group call could not be started.');
      joinedRoomName = call.roomName;
      setCallState(call);
      const connection = await api('/chat/calls/token', {
        method: 'POST',
        body: JSON.stringify({ roomName: call.roomName }),
      });
      setLiveCall({ ...connection, call });
      setIncomingCall(null);
      setMinimized(false);
      declinedRoomRef.current = null;
      browserNotificationRef.current?.close();
      browserNotificationRef.current = null;
    } catch (error) {
      if (joinedRoomName) socketRef.current?.emit('chat:call:leave', { roomName: joinedRoomName });
      setCallError(error.message || 'Unable to join the group video call.');
      throw error;
    } finally {
      setCallJoining(false);
    }
  }, [callConnected, callState, emitCallAction, liveCall]);

  const acceptIncomingCall = useCallback(async () => {
    if (!incomingCall || callJoining) return;
    try {
      await openCall();
    } catch (error) {
      setCallError(error.message || 'Unable to answer the group call.');
    }
  }, [callJoining, incomingCall, openCall]);

  const declineIncomingCall = useCallback(() => {
    if (incomingCall) declinedRoomRef.current = incomingCall.roomName;
    setIncomingCall(null);
    setCallError('');
    browserNotificationRef.current?.close();
    browserNotificationRef.current = null;
  }, [incomingCall]);

  const closeCall = useCallback(async (endForEveryone = false) => {
    const call = liveCall?.call;
    if (!call) return;
    declinedRoomRef.current = call.roomName;
    setCallError('');
    try {
      await emitCallAction(endForEveryone ? 'chat:call:end' : 'chat:call:leave', { roomName: call.roomName });
      setLiveCall(null);
      setMinimized(false);
    } catch (error) {
      setCallError(error.message || 'Unable to leave the group call.');
    }
  }, [emitCallAction, liveCall]);

  const outgoingRinging = liveCall
    && callState?.roomName === liveCall.call.roomName
    && callState.startedBy === currentUserId
    && callState.participants.length === 1;
  const shouldRing = appActive && Boolean(incomingCall || outgoingRinging);

  useEffect(() => {
    if (!shouldRing) {
      player.pause();
      return undefined;
    }
    let active = true;
    setAudioModeAsync({ playsInSilentMode: true, interruptionMode: 'mixWithOthers' })
      .then(() => {
        if (!active) return;
        player.loop = true;
        player.volume = 0.45;
        return player.seekTo(0);
      })
      .then(() => {
        if (active) player.play();
      })
      .catch((error) => console.warn('Unable to play the group call ringtone:', error));
    return () => {
      active = false;
      player.pause();
    };
  }, [player, shouldRing]);

  const manager = useMemo(() => ({
    callState,
    callJoining,
    callConnected,
    liveCall,
    openCall,
    setCallState,
  }), [callConnected, callJoining, callState, liveCall, openCall]);

  const callerName = incomingCall?.participants
    ?.find((participant) => String(participant.id) === String(incomingCall.startedBy))?.name || 'A Jangi member';

  return (
    <ChatCallContext.Provider value={manager}>
      {children}
      {liveCall ? (
        <ChatVideoCall
          visible={!minimized && !locked}
          minimized={minimized}
          hidden={locked}
          serverUrl={liveCall.serverUrl}
          token={liveCall.token}
          call={callState?.roomName === liveCall.call.roomName ? callState : liveCall.call}
          currentUserId={currentUserId}
          colors={colors}
          managerError={callError}
          onMinimize={() => setMinimized(true)}
          onRestore={() => setMinimized(false)}
          onLeave={() => { void closeCall(false); }}
          onEnd={() => { void closeCall(true); }}
        />
      ) : null}
      <Modal
        visible={Boolean(incomingCall) && !locked && !liveCall}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={declineIncomingCall}
      >
        <View style={[styles.incomingBackdrop, { backgroundColor: colors.overlay }]}>
          <View style={[styles.incomingCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <View style={[styles.callerAvatar, { backgroundColor: `${colors.accent}20` }]}>
              <Ionicons name="people" size={34} color={colors.accent} />
            </View>
            <Text style={[styles.incomingTitle, { color: colors.text }]}>{callerName}</Text>
            <Text style={[styles.incomingSubtitle, { color: colors.muted }]}>Incoming Jangi group video call</Text>
            {callError ? <Text style={[styles.callError, { color: colors.danger }]}>{callError}</Text> : null}
            <View style={styles.incomingActions}>
              <Pressable
                onPress={declineIncomingCall}
                style={[styles.incomingAction, { backgroundColor: colors.danger }]}
                accessibilityRole="button"
                accessibilityLabel="Decline group call"
              >
                <Ionicons name="call" size={21} color="#FFFFFF" style={styles.declineIcon} />
                <Text style={styles.incomingActionText}>Decline</Text>
              </Pressable>
              <Pressable
                onPress={() => { void acceptIncomingCall(); }}
                disabled={callJoining}
                style={[styles.incomingAction, { backgroundColor: colors.accent }, callJoining && styles.disabledAction]}
                accessibilityRole="button"
                accessibilityLabel="Answer group call"
              >
                {callJoining
                  ? <ActivityIndicator size="small" color="#FFFFFF" />
                  : <Ionicons name="call" size={21} color="#FFFFFF" />}
                <Text style={styles.incomingActionText}>{callJoining ? 'Joining…' : 'Answer'}</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </ChatCallContext.Provider>
  );
}

export function useChatCallManager() {
  const context = useContext(ChatCallContext);
  if (!context) throw new Error('useChatCallManager must be used within ChatCallProvider');
  return context;
}

const styles = StyleSheet.create({
  incomingBackdrop: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 22 },
  incomingCard: { width: '100%', maxWidth: 380, alignItems: 'center', borderWidth: 1, borderRadius: 26, padding: 24, elevation: 18 },
  callerAvatar: { width: 76, height: 76, alignItems: 'center', justifyContent: 'center', borderRadius: 38 },
  incomingTitle: { marginTop: 15, fontSize: 21, fontWeight: '900', textAlign: 'center' },
  incomingSubtitle: { marginTop: 5, fontSize: 13, textAlign: 'center' },
  callError: { marginTop: 12, fontSize: 12, lineHeight: 18, textAlign: 'center' },
  incomingActions: { width: '100%', flexDirection: 'row', justifyContent: 'center', gap: 14, marginTop: 23 },
  incomingAction: { minWidth: 116, minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderRadius: 24, paddingHorizontal: 16 },
  incomingActionText: { color: '#FFFFFF', fontSize: 13, fontWeight: '900' },
  declineIcon: { transform: [{ rotate: '135deg' }] },
  disabledAction: { opacity: 0.7 },
});
