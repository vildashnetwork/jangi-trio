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

test('Google OAuth start uses the configured Render callback and stores the one-time state', async () => {
  const createdAttempts = [];
  const server = createApp({
    NODE_ENV: 'test',
    CORS_ORIGIN: 'http://a',
    JWT_ACCESS_SECRET: secret,
    GOOGLE_CLIENT_ID: 'web-client.apps.googleusercontent.com',
    GOOGLE_CLIENT_SECRET: 'test-secret',
    GOOGLE_CLIENT_IDS: 'web-client.apps.googleusercontent.com',
    GOOGLE_REDIRECT_URI: 'https://jangi-trio.onrender.com/api/google/callback',
    GOOGLE_APP_REDIRECT_URI: 'jangi://auth/callback',
  }, { oauthAttempts: { create: async (attempt) => createdAttempts.push(attempt) } }).listen(0);
  const state = 'A'.repeat(40);
  const response = await fetch(`http://localhost:${server.address().port}/api/auth/google/start?state=${state}`);
  const { authorizationUrl } = await response.json();
  const url = new URL(authorizationUrl);
  assert.equal(response.status, 200);
  assert.equal(url.searchParams.get('client_id'), 'web-client.apps.googleusercontent.com');
  assert.equal(url.searchParams.get('redirect_uri'), 'https://jangi-trio.onrender.com/api/google/callback');
  assert.ok(url.searchParams.get('state'));
  assert.equal(url.searchParams.has('client_secret'), false);
  assert.equal(createdAttempts.length, 1);
  assert.ok(createdAttempts[0].stateHash);
  assert.ok(createdAttempts[0].nonceHash);
  server.close();
});

test('Google OAuth start reports missing backend credentials', async () => {
  const server = createApp({ NODE_ENV: 'test', CORS_ORIGIN: 'http://a', JWT_ACCESS_SECRET: secret }).listen(0);
  const response = await fetch(`http://localhost:${server.address().port}/api/auth/google/start?state=${'A'.repeat(40)}`);
  assert.equal(response.status, 503);
  server.close();
});

test('Google callback route uses the registered app deep link for cancellation', async () => {
  const server = createApp({
    NODE_ENV: 'test',
    CORS_ORIGIN: 'http://a',
    JWT_ACCESS_SECRET: secret,
    GOOGLE_CLIENT_ID: 'web-client.apps.googleusercontent.com',
    GOOGLE_CLIENT_SECRET: 'test-secret',
    GOOGLE_REDIRECT_URI: 'https://jangi-trio.onrender.com/api/google/callback',
    GOOGLE_APP_REDIRECT_URI: 'jangi://auth/callback',
  }).listen(0);
  const response = await fetch(`http://localhost:${server.address().port}/api/google/callback?error=access_denied`, { redirect: 'manual' });
  assert.equal(response.status, 302);
  assert.match(response.headers.get('location'), /^jangi:\/\/auth\/callback\?error=cancelled$/);
  server.close();
});

test('Google callback returns the original app state and stores a one-time login code', async () => {
  const nonce = 'A'.repeat(40);
  const savedCodes = [];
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
    oauthAttempts: {
      findOneAndDelete: async (filter) => ({
        nonce,
        nonceHash: crypto.createHash('sha256').update(nonce).digest('hex'),
      }),
    },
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

  const response = await fetch(`http://localhost:${server.address().port}/api/google/callback?code=mock-authorization-code&state=mock-provider-state`, { redirect: 'manual' });
  const callback = new URL(response.headers.get('location'));
  assert.equal(response.status, 302);
  assert.equal(callback.protocol, 'jangi:');
  assert.equal(callback.searchParams.get('state'), nonce);
  assert.ok(callback.searchParams.get('code'));
  assert.equal(savedCodes.length, 1);
  assert.equal(savedCodes[0].stateHash, crypto.createHash('sha256').update(nonce).digest('hex'));
  server.close();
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
