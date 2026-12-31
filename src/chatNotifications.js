import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { api, deleteStoredItem, getStoredItem, setStoredItem } from './api';

export async function enableChatNotifications() {
  if (Platform.OS === 'web') {
    throw new Error('Chat push notifications are available in the Android and iOS app.');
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
  await api('/notifications/push-token', {
    method: 'DELETE',
    body: JSON.stringify({ token }),
  });
  await deleteStoredItem('chatPushToken');
}

export async function sendChatNotificationTest() {
  return api('/notifications/push-test', { method: 'POST', body: JSON.stringify({}) });
}
