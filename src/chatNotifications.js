import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { api, deleteStoredItem, getStoredItem, setStoredItem } from './api';

export async function enableChatNotifications() {
  if (Platform.OS === 'web') {
    if (typeof globalThis.Notification !== 'function') {
      throw new Error('This browser does not support system notifications.');
    }
    let permission = globalThis.Notification.permission;
    if (permission === 'default') permission = await globalThis.Notification.requestPermission();
    if (permission !== 'granted') {
      throw new Error('Browser notification permission was not granted. Allow notifications for Jangi Management and try again.');
    }
    await setStoredItem('chatPushToken', 'web-browser');
    return 'web-browser';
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
  if (!projectId) throw new Error('Expo project ID is missing. Configure EAS before enabling chat notifications.');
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
    if (await getStoredItem('chatPushToken') !== 'web-browser'
      || globalThis.Notification?.permission !== 'granted') {
      throw new Error('Enable browser notifications before sending a test alert.');
    }
    const notification = new globalThis.Notification('Jangi notifications are working', {
      body: 'This browser can show incoming group-call alerts.',
      tag: 'jangi-notification-test',
    });
    notification.onclick = () => {
      notification.close();
      window.focus();
    };
    return { browser: true };
  }
  return api('/notifications/push-test', { method: 'POST', body: JSON.stringify({}) });
}
