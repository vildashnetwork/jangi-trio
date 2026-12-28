import test from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import crypto from 'node:crypto';
import { createApp } from '../src/app.js';
import { requireAuth, requirePermission } from '../src/middleware/auth.js';
import JangiPlan from '../src/models/JangiPlan.js';

const secret = 'x'.repeat(32);
const req = () => ({ headers: { authorization: `Bearer ${jwt.sign({ sub: '1' }, secret)}` } });

test('health and 404', async () => {
  const server = createApp({ NODE_ENV: 'test', CORS_ORIGIN: 'http://a' }).listen(0);
  const url = `http://localhost:${server.address().port}`;
  assert.equal((await fetch(`${url}/api/health`)).status, 200);
  assert.equal((await fetch(`${url}/nope`)).status, 404);
  server.close();
});

test('Google OAuth start uses the configured callback and signs a short-lived client state', async () => {
  const server = createApp({
    NODE_ENV: 'test',
    CORS_ORIGIN: 'http://a',
    JWT_ACCESS_SECRET: secret,
    GOOGLE_CLIENT_ID: 'web-client.apps.googleusercontent.com',
    GOOGLE_CLIENT_SECRET: 'test-secret',
    GOOGLE_CLIENT_IDS: 'web-client.apps.googleusercontent.com',
    GOOGLE_REDIRECT_URI: 'https://jangi-trio.onrender.com/api/google/callback',
    GOOGLE_APP_REDIRECT_URI: 'jangi://auth/callback',
  }).listen(0);
  const state = 'A'.repeat(40);
  const redirectUri = 'jangi://auth/callback';
  const response = await fetch(`http://localhost:${server.address().port}/api/auth/google/start?state=${state}&redirectUri=${encodeURIComponent(redirectUri)}`);
  const { authorizationUrl } = await response.json();
  const url = new URL(authorizationUrl);
  assert.equal(response.status, 200);
  assert.equal(url.searchParams.get('client_id'), 'web-client.apps.googleusercontent.com');
  assert.equal(url.searchParams.get('redirect_uri'), 'https://jangi-trio.onrender.com/api/google/callback');
  const signedState = jwt.verify(url.searchParams.get('state'), secret);
  assert.equal(signedState.type, 'google-oauth-state');
  assert.equal(signedState.nonce, state);
  assert.equal(signedState.redirectUri, redirectUri);
  assert.equal(url.searchParams.has('client_secret'), false);
  server.close();
});

test('Google OAuth start reports missing backend credentials', async () => {
  const server = createApp({ NODE_ENV: 'test', CORS_ORIGIN: 'http://a', JWT_ACCESS_SECRET: secret }).listen(0);
  const response = await fetch(`http://localhost:${server.address().port}/api/auth/google/start?state=${'A'.repeat(40)}`);
  assert.equal(response.status, 503);
  server.close();
});

test('Google OAuth start allows Expo Go callbacks but rejects arbitrary redirect URLs', async () => {
  const server = createApp({
    NODE_ENV: 'test',
    CORS_ORIGIN: 'http://a',
    JWT_ACCESS_SECRET: secret,
    GOOGLE_CLIENT_ID: 'web-client.apps.googleusercontent.com',
    GOOGLE_CLIENT_SECRET: 'test-secret',
    GOOGLE_REDIRECT_URI: 'https://jangi-trio.onrender.com/api/google/callback',
    GOOGLE_APP_REDIRECT_URI: 'jangi://auth/callback',
  }).listen(0);
  try {
    const base = `http://localhost:${server.address().port}/api/auth/google/start?state=${'A'.repeat(40)}&redirectUri=`;
    const expoGo = await fetch(`${base}${encodeURIComponent('exp://192.168.1.154:8081/--/auth/callback')}`);
    const malicious = await fetch(`${base}${encodeURIComponent('https://attacker.example/callback')}`);
    assert.equal(expoGo.status, 200);
    const { authorizationUrl } = await expoGo.json();
    const signedState = jwt.verify(new URL(authorizationUrl).searchParams.get('state'), secret);
    assert.equal(signedState.redirectUri, 'exp://192.168.1.154:8081/--/auth/callback');
    assert.equal(malicious.status, 400);
  } finally {
    server.close();
  }
});

test('Google callback route uses the registered app deep link for cancellation', async () => {
  const signedState = jwt.sign({
    type: 'google-oauth-state',
    nonce: 'A'.repeat(40),
    redirectUri: 'jangi://auth/callback',
  }, secret, { expiresIn: '5m' });
  const server = createApp({
    NODE_ENV: 'test',
    CORS_ORIGIN: 'http://a',
    JWT_ACCESS_SECRET: secret,
    GOOGLE_CLIENT_ID: 'web-client.apps.googleusercontent.com',
    GOOGLE_CLIENT_SECRET: 'test-secret',
    GOOGLE_REDIRECT_URI: 'https://jangi-trio.onrender.com/api/google/callback',
    GOOGLE_APP_REDIRECT_URI: 'jangi://auth/callback',
  }).listen(0);
  try {
    const response = await fetch(`http://localhost:${server.address().port}/api/google/callback?error=access_denied&state=${encodeURIComponent(signedState)}`, { redirect: 'manual' });
    assert.equal(response.status, 302);
    assert.match(response.headers.get('location'), /^jangi:\/\/auth\/callback\?error=cancelled&state=/);
  } finally {
    server.close();
  }
});

test('Google callback returns the original app state and stores a one-time login code', async () => {
  const nonce = 'A'.repeat(40);
  const savedCodes = [];
  const providerState = jwt.sign({
    type: 'google-oauth-state',
    nonce,
    redirectUri: 'exp://192.168.1.154:8081/--/auth/callback',
  }, secret, { expiresIn: '5m' });
  const user = { _id: 'member-id', status: 'pending', phone: undefined, name: 'Member', email: 'member@example.com', save: async () => {} };
  class FakeUser {
    constructor(values) { Object.assign(this, values, user); }
    static async findOne() { return null; }
  }
  const server = createApp({
    NODE_ENV: 'test',
    CORS_ORIGIN: 'http://a',
    JWT_ACCESS_SECRET: secret,
    GOOGLE_CLIENT_ID: 'web-client.apps.googleusercontent.com',
    GOOGLE_CLIENT_SECRET: 'test-secret',
    GOOGLE_REDIRECT_URI: 'https://jangi-trio.onrender.com/api/google/callback',
    GOOGLE_APP_REDIRECT_URI: 'jangi://auth/callback',
  }, {
    googleClient: {
      getToken: async () => ({ tokens: { id_token: 'verified-id-token' } }),
      verifyIdToken: async () => ({ getPayload: () => ({
        sub: 'google-subject',
        email: 'member@example.com',
        email_verified: true,
        name: 'Member',
      }) }),
    },
    users: FakeUser,
    memberships: { findOneAndUpdate: async () => ({}) },
    loginCodes: { create: async (record) => savedCodes.push(record) },
  }).listen(0);

  try {
    const response = await fetch(`http://localhost:${server.address().port}/api/google/callback?code=mock-authorization-code&state=${encodeURIComponent(providerState)}`, { redirect: 'manual' });
    const callback = new URL(response.headers.get('location'));
    assert.equal(response.status, 302);
    assert.equal(callback.protocol, 'exp:');
    assert.equal(callback.pathname, '/--/auth/callback');
    assert.equal(callback.searchParams.get('state'), nonce);
    assert.ok(callback.searchParams.get('code'));
    assert.equal(savedCodes.length, 1);
    assert.equal(savedCodes[0].stateHash, crypto.createHash('sha256').update(nonce).digest('hex'));
  } finally {
    server.close();
  }
});

test('auth rejects missing token and unapproved members', async () => {
  const pending = requireAuth(secret, async () => ({ status: 'pending' }));
  await assert.rejects(pending({ headers: {} }, {}, () => {}), { status: 401 });
  await assert.rejects(pending(req(), {}, () => {}), { status: 403 });
});

test('permission is enforced', () => {
  assert.throws(() => requirePermission('payments:verify')({ user: { permissions: [] } }, {}, () => {}), { status: 403 });
});

test('plan totals and whole FCFA', () => {
  const base = { code: 'FULL', name: 'Full name', durationMonths: 6, payoutEveryMonths: 3 };
  assert.equal(new JangiPlan({ ...base, monthlyAmount: 14000 }).totalContribution, 84000);
  assert.ok(new JangiPlan({ ...base, monthlyAmount: 0.5 }).validateSync());
});
