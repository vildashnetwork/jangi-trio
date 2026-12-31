import { deleteStoredItem, setStoredItem } from './api';

const credentialStorageKey = 'webBiometricCredentialId';

function requireWebAuthn() {
  if (typeof window === 'undefined' || !window.isSecureContext) {
    throw new Error('Device passkeys require a secure HTTPS connection.');
  }
  if (!window.PublicKeyCredential || typeof navigator === 'undefined' || !navigator.credentials || !window.crypto?.subtle) {
    throw new Error('This browser does not support device passkeys.');
  }
}

function createChallenge() {
  const challenge = new Uint8Array(32);
  window.crypto.getRandomValues(challenge);
  return challenge;
}

function toBase64Url(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return window.btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(value) {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
  const binary = window.atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function equalBytes(left, right) {
  return left.length === right.length && left.every((byte, index) => byte === right[index]);
}

function assertClientData(response, type, challenge) {
  let clientData;
  try {
    clientData = JSON.parse(new TextDecoder().decode(response.clientDataJSON));
  } catch {
    throw new Error('The browser returned an invalid passkey response.');
  }

  if (
    clientData.type !== type
    || clientData.challenge !== toBase64Url(challenge)
    || clientData.origin !== window.location.origin
    || clientData.crossOrigin === true
  ) {
    throw new Error('The passkey response could not be verified for this website.');
  }
}

export async function isWebBiometricAvailable() {
  if (
    typeof window === 'undefined'
    || !window.isSecureContext
    || !window.PublicKeyCredential
    || !window.crypto?.subtle
    || typeof window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable !== 'function'
  ) {
    return false;
  }
  return window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
}

export async function registerWebBiometric(user) {
  requireWebAuthn();

  const accountId = user?._id || user?.id || user?.email;
  if (!accountId) throw new Error('Your account could not be identified for passkey setup.');

  const challenge = createChallenge();
  const userId = new TextEncoder().encode(String(accountId)).slice(0, 64);
  let credential;
  try {
    credential = await navigator.credentials.create({
      publicKey: {
        challenge,
        rp: { id: window.location.hostname, name: 'Jangi Management' },
        user: {
          id: userId,
          name: String(user.email || accountId),
          displayName: String(user.name || user.email || 'Jangi member'),
        },
        pubKeyCredParams: [
          { type: 'public-key', alg: -7 },
          { type: 'public-key', alg: -257 },
        ],
        authenticatorSelection: {
          authenticatorAttachment: 'platform',
          residentKey: 'discouraged',
          userVerification: 'required',
        },
        timeout: 60000,
        attestation: 'none',
      },
    });
  } catch (error) {
    if (error.name === 'NotAllowedError') {
      throw new Error('Device passkey setup was cancelled or timed out.');
    }
    throw error;
  }

  if (!credential || credential.type !== 'public-key' || !credential.id) {
    throw new Error('The browser did not create a device passkey.');
  }
  await setStoredItem(credentialStorageKey, credential.id);
}

export async function disableWebBiometric() {
  await deleteStoredItem(credentialStorageKey);
}

export async function authenticateWebBiometric() {
  requireWebAuthn();
  const credentialId = window.localStorage.getItem(credentialStorageKey);
  if (!credentialId) throw new Error('No passkey is registered for this browser. Sign out and set it up again.');

  const challenge = createChallenge();
  let assertion;
  try {
    assertion = await navigator.credentials.get({
      publicKey: {
        challenge,
        rpId: window.location.hostname,
        allowCredentials: [{ type: 'public-key', id: fromBase64Url(credentialId) }],
        userVerification: 'required',
        timeout: 60000,
      },
    });
  } catch (error) {
    if (error.name === 'NotAllowedError') {
      throw new Error('Device verification was cancelled, timed out, or no matching passkey is available.');
    }
    throw error;
  }

  if (!assertion || assertion.type !== 'public-key' || assertion.id !== credentialId) {
    throw new Error('The browser did not verify the registered device passkey.');
  }

  assertClientData(assertion.response, 'webauthn.get', challenge);
  const authenticatorData = new Uint8Array(assertion.response.authenticatorData);
  if (authenticatorData.length < 37 || !(authenticatorData[32] & 0x04)) {
    throw new Error('The device did not confirm user verification.');
  }

  const expectedRpIdHash = new Uint8Array(
    await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(window.location.hostname)),
  );
  if (!equalBytes(authenticatorData.subarray(0, 32), expectedRpIdHash)) {
    throw new Error('The passkey response is for a different website.');
  }
  return true;
}
