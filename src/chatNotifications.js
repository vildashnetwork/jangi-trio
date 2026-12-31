import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { api, deleteStoredItem, getStoredItem, setStoredItem } from './api';

function decodeVapidKey(value) {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=');
  return Uint8Array.from(atob(padded), (character) => character.charCodeAt(0));
}

function sameKey(first, second) {
  return first?.byteLength === second.byteLength
    && first.every((byte, index) => byte === second[index]);
}

function storedWebEndpoint(value) {
  try {
    const stored = JSON.parse(value);
    return stored.kind === 'web-push' ? stored.endpoint : null;
  } catch {
    return null;
  }
}

async function enableWebPushNotifications() {
  if (typeof globalThis.Notification !== 'function') {
    throw new Error('This browser does not support system notifications.');
  }
  if (!('serviceWorker' in navigator) || !('PushManager' in globalThis)) {
    throw new Error('This browser does not support persistent push notifications. Install Jangi as a home-screen app on iPhone or use a supported Android browser.');
  }
  const isAppleMobile = /iphone|ipad|ipod/i.test(navigator.userAgent || '')
    || (/macintosh/i.test(navigator.userAgent || '') && navigator.maxTouchPoints > 1);
  if (isAppleMobile && !navigator.standalone && !window.matchMedia('(display-mode: standalone)').matches) {
    throw new Error('On iPhone or iPad, first install Jangi with Safari’s Share → Add to Home Screen, then enable app notifications from the installed app.');
  }

  let permission = globalThis.Notification.permission;
  if (permission === 'default') permission = await globalThis.Notification.requestPermission();
  if (permission !== 'granted') {
    throw new Error('Browser notification permission was not granted. Allow notifications for Jangi Management and try again.');
  }

  const { publicKey } = await api('/notifications/web-push-key');
  const registration = await navigator.serviceWorker.register('/sw.js');
  await navigator.serviceWorker.ready;
  const applicationServerKey = decodeVapidKey(publicKey);
  let subscription = await registration.pushManager.getSubscription();
  const existingKey = subscription?.options.applicationServerKey;
  if (subscription && existingKey && !sameKey(new Uint8Array(existingKey), applicationServerKey)) {
    await api('/notifications/web-push-subscription', {
      method: 'DELETE',
      body: JSON.stringify({ endpoint: subscription.endpoint }),
    });
    await subscription.unsubscribe();
    subscription = null;
  }
  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey,
    });
  }
  await api('/notifications/web-push-subscription', {
    method: 'PUT',
    body: JSON.stringify(subscription.toJSON()),
  });
  await setStoredItem('chatPushToken', JSON.stringify({
    kind: 'web-push',
    endpoint: subscription.endpoint,
  }));
  return subscription.endpoint;
}

export async function enableChatNotifications() {
  if (Platform.OS === 'web') {
    return enableWebPushNotifications();
  }
  if (Constants.appOwnership === 'expo') {
    throw new Error('Remote push notifications require a Jangi development or production build; Expo Go does not support them.');
  }

  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('chat-messages', {
      name: 'Chat messages',
    });
  }

  let permission = await Notifications.getPermissionsAsync();
  if (permission.status !== 'granted') permission = await Notifications.requestPermissionsAsync();
  if (permission.status !== 'granted') {
    throw new Error('Notification permission was not granted. Enable notifications in device settings and try again.');
  }

  const projectId = Constants.easConfig?.projectId || Constants.expoConfig?.extra?.eas?.projectId;
  if (!projectId) throw new Error('Expo project ID is missing. Configure EAS before enabling Jangi notifications.');
  const token = (await Notifications.getExpoPushTokenAsync({ projectId })).data;
  const platform = Platform.OS === 'ios' ? 'ios' : 'android';
  await api('/notifications/push-token', {
    method: 'PUT',
    body: JSON.stringify({ token, platform }),
  });
  await setStoredItem('chatPushToken', token);
  return token;
}

export async function disableChatNotifications() {
  const token = await getStoredItem('chatPushToken');
  if (!token) return;
  if (Platform.OS === 'web') {
    const endpoint = storedWebEndpoint(token);
    if (endpoint) {
      await api('/notifications/web-push-subscription', {
        method: 'DELETE',
        body: JSON.stringify({ endpoint }),
      });
      const registration = await navigator.serviceWorker.getRegistration('/');
      const subscription = await registration?.pushManager.getSubscription();
      if (subscription?.endpoint === endpoint) await subscription.unsubscribe();
    }
    await deleteStoredItem('chatPushToken');
    return;
  }
  await api('/notifications/push-token', {
    method: 'DELETE',
    body: JSON.stringify({ token }),
  });
  await deleteStoredItem('chatPushToken');
}

export async function sendChatNotificationTest() {
  if (Platform.OS === 'web') {
    const token = await getStoredItem('chatPushToken');
    if (!storedWebEndpoint(token || '')
      || globalThis.Notification?.permission !== 'granted') {
      throw new Error('Enable browser notifications before sending a test alert.');
    }
    return api('/notifications/web-push-test', { method: 'POST', body: JSON.stringify({}) });
  }
  return api('/notifications/push-test', { method: 'POST', body: JSON.stringify({}) });
}
