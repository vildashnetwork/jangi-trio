import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { appConfig } from './config';

export const API_URL = appConfig.apiBaseUrl;

function webStorage() {
  if (!globalThis.localStorage) throw new Error('Browser storage is unavailable');
  return globalThis.localStorage;
}

export async function getStoredItem(key) {
  return Platform.OS === 'web' ? webStorage().getItem(key) : SecureStore.getItemAsync(key);
}

export async function setStoredItem(key, value) {
  if (Platform.OS === 'web') webStorage().setItem(key, value);
  else await SecureStore.setItemAsync(key, value);
}

export async function deleteStoredItem(key) {
  if (Platform.OS === 'web') webStorage().removeItem(key);
  else await SecureStore.deleteItemAsync(key);
}

export async function getSession() {
  const [accessToken, refreshToken, idToken, registrationToken, user] = await Promise.all([
    getStoredItem('accessToken'),
    getStoredItem('refreshToken'),
    getStoredItem('idToken'),
    getStoredItem('registrationToken'),
    getStoredItem('user'),
  ]);
  return { accessToken, refreshToken, idToken, registrationToken, user: user ? JSON.parse(user) : null };
}

export async function saveSession(session) {
  const values = [
    ['accessToken', session.accessToken],
    ['refreshToken', session.refreshToken],
    ['idToken', session.idToken],
    ['registrationToken', session.registrationToken],
    ['user', session.user ? JSON.stringify(session.user) : undefined],
  ].filter(([, value]) => value != null);
  await Promise.all(values.map(([key, value]) => setStoredItem(key, String(value))));
}

export async function clearSession() {
  await Promise.all(['accessToken', 'refreshToken', 'idToken', 'registrationToken', 'user'].map(deleteStoredItem));
}

const publicAuthPaths = new Set([
  '/auth/google',
  '/auth/google/start',
  '/auth/google/exchange',
  '/auth/email/login',
  '/auth/email/register',
  '/auth/email/forgot-password',
  '/auth/email/reset-password',
  '/auth/register',
  '/auth/refresh',
]);

function sendNativeFormDataRequest(url, options, headers) {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open(options.method || 'GET', url);
    Object.entries(headers).forEach(([name, value]) => request.setRequestHeader(name, value));
    request.onload = () => {
      const body = request.responseText;
      resolve({
        status: request.status,
        ok: request.status >= 200 && request.status < 300,
        json: async () => {
          try {
            return JSON.parse(body);
          } catch {
            return null;
          }
        },
      });
    };
    request.onerror = () => reject(new Error('Network request failed'));
    request.ontimeout = () => reject(new Error('Network request timed out'));
    request.send(options.body);
  });
}

async function sendRequest(path, options, accessToken) {
  const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;
  const headers = {
    ...(!isFormData ? { 'Content-Type': 'application/json' } : {}),
    ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    ...(options.headers || {}),
  };
  const url = `${API_URL}${path}`;
  if (isFormData && Platform.OS !== 'web') {
    return sendNativeFormDataRequest(url, options, headers);
  }
  return fetch(url, { ...options, headers });
}

async function responseData(response) {
  return response.json().catch(() => null);
}

export async function api(path, options = {}) {
  let session = await getSession();
  let response = await sendRequest(path, options, session.accessToken);
  let data = await responseData(response);

  if (response.status === 401 && session.accessToken && !publicAuthPaths.has(path.split('?')[0])) {
    if (!session.refreshToken) {
      await clearSession();
      throw new Error('Session expired. Please sign in again.');
    }

    const refreshResponse = await fetch(`${API_URL}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: session.refreshToken }),
    });
    const refreshed = await responseData(refreshResponse);
    if (!refreshResponse.ok || typeof refreshed?.accessToken !== 'string' || typeof refreshed?.refreshToken !== 'string') {
      await clearSession();
      throw new Error('Session expired. Please sign in again.');
    }

    session = { ...session, accessToken: refreshed.accessToken, refreshToken: refreshed.refreshToken };
    await saveSession({ accessToken: session.accessToken, refreshToken: session.refreshToken });
    response = await sendRequest(path, options, session.accessToken);
    data = await responseData(response);
    if (response.status === 401) {
      await clearSession();
      throw new Error('Session expired. Please sign in again.');
    }
  }

  if (!response.ok) throw new Error(data?.error || `Request failed (${response.status})`);
  return data;
}
