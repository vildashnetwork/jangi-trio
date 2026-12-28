import * as SecureStore from 'expo-secure-store';

export const API_URL = process.env.EXPO_PUBLIC_API_URL || 'http://localhost:4000/api';

export async function getSession() {
  const accessToken = await SecureStore.getItemAsync('accessToken');
  const refreshToken = await SecureStore.getItemAsync('refreshToken');
  const idToken = await SecureStore.getItemAsync('idToken');
  const user = await SecureStore.getItemAsync('user');
  return { accessToken, refreshToken, idToken, user: user ? JSON.parse(user) : null };
}

export async function saveSession(session) {
  await Promise.all([
    session.accessToken && SecureStore.setItemAsync('accessToken', session.accessToken),
    session.refreshToken && SecureStore.setItemAsync('refreshToken', session.refreshToken),
    session.idToken && SecureStore.setItemAsync('idToken', session.idToken),
    session.user && SecureStore.setItemAsync('user', JSON.stringify(session.user)),
  ]);
}

export async function clearSession() {
  await Promise.all(['accessToken', 'refreshToken', 'idToken', 'user'].map((key) => SecureStore.deleteItemAsync(key)));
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
