import * as SecureStore from 'expo-secure-store';
import { appConfig } from './config';

export const API_URL = appConfig.apiBaseUrl;

export async function getSession() {
  const accessToken = await SecureStore.getItemAsync('accessToken');
  const refreshToken = await SecureStore.getItemAsync('refreshToken');
  const idToken = await SecureStore.getItemAsync('idToken');
  const registrationToken = await SecureStore.getItemAsync('registrationToken');
  const user = await SecureStore.getItemAsync('user');
  return { accessToken, refreshToken, idToken, registrationToken, user: user ? JSON.parse(user) : null };
}

export async function saveSession(session) {
  await Promise.all([
    session.accessToken && SecureStore.setItemAsync('accessToken', session.accessToken),
    session.refreshToken && SecureStore.setItemAsync('refreshToken', session.refreshToken),
    session.idToken && SecureStore.setItemAsync('idToken', session.idToken),
    session.registrationToken && SecureStore.setItemAsync('registrationToken', session.registrationToken),
    session.user && SecureStore.setItemAsync('user', JSON.stringify(session.user)),
  ]);
}

export async function clearSession() {
  await Promise.all(['accessToken', 'refreshToken', 'idToken', 'registrationToken', 'user'].map((key) => SecureStore.deleteItemAsync(key)));
}

export async function api(path, options = {}) {
  const { accessToken } = await getSession();
  const response = await fetch(`${API_URL}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      ...(options.headers || {}),
    },
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error || `Request failed (${response.status})`);
  return data;
}
