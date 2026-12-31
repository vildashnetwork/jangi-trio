import test from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import crypto from 'node:crypto';
import { createApp } from '../src/app.js';
import { requireAuth, requirePermission } from '../src/middleware/auth.js';
import JangiPlan from '../src/models/JangiPlan.js';
import { ensureInitialAdmin } from '../src/services/bootstrapAdmin.js';
import { DEFAULT_JANGI_PLANS, ensureJangiPlans } from '../src/services/jangiPlans.js';

const secret = 'x'.repeat(32);
const req = () => ({ headers: { authorization: `Bearer ${jwt.sign({ sub: '1' }, secret)}` } });

test('production trusts the Render proxy so rate limits use each client IP', () => {
  const app = createApp({
    NODE_ENV: 'production',
    CORS_ORIGIN: 'https://jangi-management-web.onrender.com',
    JWT_ACCESS_SECRET: secret,
  });
  assert.equal(app.get('trust proxy'), 1);
});

test('a Render deployment trusts its proxy even when NODE_ENV is unset', () => {
  const app = createApp({
    NODE_ENV: 'development',
    RENDER_EXTERNAL_URL: 'https://jangi-trio.onrender.com',
    CORS_ORIGIN: 'https://jangi-management-web.onrender.com',
    JWT_ACCESS_SECRET: secret,
  });
  assert.equal(app.get('trust proxy'), 1);
});

test('health and 404', async () => {
  const server = createApp({ NODE_ENV: 'test', CORS_ORIGIN: 'http://a' }).listen(0);
  const url = `http://localhost:${server.address().port}`;
  assert.equal((await fetch(`${url}/api/health`)).status, 200);
  assert.equal((await fetch(`${url}/nope`)).status, 404);
  server.close();
});

test('membership registration provisions a missing plan without needing a Jangi cycle', async () => {
  const user = { _id: 'member-id', status: 'pending', save: async () => {} };
  const savedPlans = new Map();
  const planModel = {
    findOne: async ({ code }) => savedPlans.get(code) || null,
    bulkWrite: async (operations) => {
      for (const { updateOne } of operations) {
        const { code } = updateOne.filter;
        if (!savedPlans.has(code)) {
          savedPlans.set(code, { ...updateOne.update.$setOnInsert, _id: `plan-${code}` });
        }
      }
    },
  };
  let savedMembership;
  const server = createApp({
    NODE_ENV: 'test',
    CORS_ORIGIN: 'http://a',
    JWT_ACCESS_SECRET: secret,
  }, {
    users: { findOne: async () => user },
    memberships: {
      findOneAndUpdate: async (_filter, update) => {
        savedMembership = update;
        return { user: user._id, ...update };
      },
    },
    plans: planModel,
  }).listen(0);

  try {
    const response = await fetch(`http://localhost:${server.address().port}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        phone: '65222222222',
        planCode: 'HALF',
        registrationToken: jwt.sign({ sub: user._id, type: 'registration' }, secret, { expiresIn: '5m' }),
      }),
    });
    const body = await response.json();
    assert.equal(response.status, 202);
    assert.equal(savedMembership.plan, 'plan-HALF');
    assert.equal(body.membership.status, 'pending');
    assert.equal(savedPlans.get('HALF').monthlyAmount, 7000);
    assert.deepEqual(DEFAULT_JANGI_PLANS.map((plan) => plan.code), ['FULL', 'HALF']);
  } finally {
    server.close();
  }
});

test('default Jangi plan provisioning preserves admin-edited rates', async () => {
  const plans = new Map([
    ['FULL', { code: 'FULL', monthlyAmount: 16000 }],
  ]);
  const model = {
    bulkWrite: async (operations) => {
      for (const { updateOne } of operations) {
        assert.ok(updateOne.update.$setOnInsert);
        assert.equal(updateOne.update.$set, undefined);
        if (!plans.has(updateOne.filter.code)) {
          plans.set(updateOne.filter.code, updateOne.update.$setOnInsert);
        }
      }
    },
  };

  await ensureJangiPlans(model);

  assert.equal(plans.get('FULL').monthlyAmount, 16000);
  assert.equal(plans.get('HALF').monthlyAmount, 7000);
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

test('Google OAuth start allows web callbacks on configured origins and native callbacks', async () => {
  const server = createApp({
    NODE_ENV: 'test',
    CORS_ORIGIN: 'https://jangi-management-web.onrender.com',
    JWT_ACCESS_SECRET: secret,
    GOOGLE_CLIENT_ID: 'web-client.apps.googleusercontent.com',
    GOOGLE_CLIENT_SECRET: 'test-secret',
    GOOGLE_REDIRECT_URI: 'https://jangi-trio.onrender.com/api/google/callback',
    GOOGLE_APP_REDIRECT_URI: 'jangi://auth/callback',
  }).listen(0);
  try {
    const base = `http://localhost:${server.address().port}/api/auth/google/start?state=${'A'.repeat(40)}&redirectUri=`;
    const webUri = 'https://jangi-management-web.onrender.com/auth/callback';
    const web = await fetch(`${base}${encodeURIComponent(webUri)}`);
    const native = await fetch(`${base}${encodeURIComponent('jangi://auth/callback')}`);
    const unapproved = await fetch(`${base}${encodeURIComponent('https://attacker.example/callback')}`);

    assert.equal(web.status, 200);
    assert.equal(native.status, 200);
    assert.equal(unapproved.status, 400);
    const { authorizationUrl } = await web.json();
    const signedState = jwt.verify(new URL(authorizationUrl).searchParams.get('state'), secret);
    assert.equal(signedState.redirectUri, webUri);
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
    static findOne() {
      return {
        select: async () => null,
        then: (resolve) => resolve(null),
      };
    }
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
    bootstrapAdmins: {
      findById: async () => null,
      findOneAndUpdate: async (_filter, update) => ({ user: update.$setOnInsert.user }),
    },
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

test('first email signup becomes admin and later email signups remain pending', async () => {
  const usersByEmail = new Map();
  const usersById = new Map();
  let nextId = 0;
  let bootstrapUserId;
  const query = (result) => ({
    select: async () => result,
    then: (resolve, reject) => Promise.resolve(result).then(resolve, reject),
  });
  class FakeUser {
    constructor(values) {
      Object.assign(this, { _id: `email-member-${++nextId}`, status: 'pending' }, values);
    }
    async save() {
      usersByEmail.set(this.email, this);
      usersById.set(this._id, this);
    }
    static findOne(filter) { return query(usersByEmail.get(filter.email) || null); }
    static findById(id) { return query(usersById.get(String(id)) || null); }
  }
  const bootstrapAdmins = {
    findById: async () => bootstrapUserId ? { user: bootstrapUserId } : null,
    findOneAndUpdate: async (_filter, update) => {
      if (!bootstrapUserId) bootstrapUserId = update.$setOnInsert.user;
      return { user: bootstrapUserId };
    },
  };
  const server = createApp({
    NODE_ENV: 'test',
    CORS_ORIGIN: 'http://a',
    JWT_ACCESS_SECRET: secret,
  }, {
    users: FakeUser,
    bootstrapAdmins,
    memberships: { findOneAndUpdate: async () => ({}) },
  }).listen(0);
  const baseUrl = `http://localhost:${server.address().port}/api/auth/email`;
  try {
    const registration = await fetch(`${baseUrl}/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: ' MEMBER@example.com ', name: 'Email Member', password: 'strong-password-123' }),
    });
    const registrationBody = await registration.json();
    const firstUser = usersByEmail.get('member@example.com');
    assert.equal(registration.status, 201);
    assert.notEqual(firstUser.passwordHash, 'strong-password-123');
    assert.match(firstUser.passwordHash, /^scrypt\$16384\$/);
    assert.equal(firstUser.status, 'approved');
    assert.deepEqual(firstUser.roles, ['president_admin']);
    assert.deepEqual(firstUser.permissions, ['*']);
    assert.equal(registrationBody.needsRegistration, false);
    assert.equal(registrationBody.user.hasPassword, true);
    assert.deepEqual(registrationBody.user.roles, ['president_admin']);
    assert.deepEqual(registrationBody.user.permissions, ['*']);
    assert.equal('passwordHash' in registrationBody.user, false);
    assert.equal(jwt.verify(registrationBody.accessToken, secret).type, 'access');
    const currentUser = await fetch(`${baseUrl.replace('/email', '')}/me`, {
      headers: { Authorization: `Bearer ${registrationBody.accessToken}` },
    });
    const currentUserBody = await currentUser.json();
    assert.equal(currentUser.status, 200);
    assert.deepEqual(currentUserBody.roles, ['president_admin']);
    assert.deepEqual(currentUserBody.permissions, ['*']);

    const secondRegistration = await fetch(`${baseUrl}/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'second@example.com', name: 'Second Member', password: 'strong-password-456' }),
    });
    const secondRegistrationBody = await secondRegistration.json();
    assert.equal(secondRegistration.status, 202);
    assert.equal(usersByEmail.get('second@example.com').status, 'pending');
    assert.equal(secondRegistrationBody.needsRegistration, true);
    assert.equal(jwt.verify(secondRegistrationBody.registrationToken, secret).type, 'registration');

    const login = await fetch(`${baseUrl}/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'MEMBER@example.com', password: 'strong-password-123' }),
    });
    const loginBody = await login.json();
    assert.equal(login.status, 200);
    assert.equal(jwt.verify(loginBody.accessToken, secret).type, 'access');
    assert.equal(loginBody.user.hasPassword, true);
    assert.equal('passwordHash' in loginBody.user, false);

    const unauthenticatedPasswordChange = await fetch(`${baseUrl}/password`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ newPassword: 'another-strong-password' }),
    });
    assert.equal(unauthenticatedPasswordChange.status, 401);

    const invalidPasswordChange = await fetch(`${baseUrl}/password`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${loginBody.accessToken}`,
      },
      body: JSON.stringify({ currentPassword: 'wrong-password', newPassword: 'another-strong-password' }),
    });
    assert.equal(invalidPasswordChange.status, 401);

    const updatePassword = await fetch(`${baseUrl}/password`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${loginBody.accessToken}`,
      },
      body: JSON.stringify({ currentPassword: 'strong-password-123', newPassword: 'another-strong-password' }),
    });
    assert.equal(updatePassword.status, 200);

    const updatedLogin = await fetch(`${baseUrl}/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'member@example.com', password: 'another-strong-password' }),
    });
    assert.equal(updatedLogin.status, 200);

    const invalidLogin = await fetch(`${baseUrl}/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'member@example.com', password: 'wrong-password' }),
    });
    assert.equal(invalidLogin.status, 401);
    assert.deepEqual(await invalidLogin.json(), { error: 'Invalid email or password' });
  } finally {
    server.close();
  }
});

test('startup promotes the oldest existing account when no bootstrap admin exists', async () => {
  const firstUser = {
    _id: 'oldest-user',
    status: 'pending',
    save: async () => {},
  };
  let bootstrapUserId;
  const users = {
    findOne(filter) {
      return {
        sort: async () => (filter.roles ? null : firstUser),
      };
    },
  };
  const bootstrapAdmins = {
    createCollection: async () => {},
    findById: async () => (bootstrapUserId ? { user: bootstrapUserId } : null),
    findOneAndUpdate: async (_filter, update) => {
      if (!bootstrapUserId) bootstrapUserId = update.$setOnInsert.user;
      return { user: bootstrapUserId };
    },
  };

  await ensureInitialAdmin({ users, bootstrapAdmins });
  assert.equal(bootstrapUserId, firstUser._id);
  assert.equal(firstUser.status, 'approved');
  assert.deepEqual(firstUser.roles, ['president_admin']);
  assert.deepEqual(firstUser.permissions, ['*']);
});

test('Google OAuth does not link an existing email-password account automatically', async () => {
  const nonce = 'B'.repeat(40);
  const providerState = jwt.sign({
    type: 'google-oauth-state',
    nonce,
    redirectUri: 'jangi://auth/callback',
  }, secret, { expiresIn: '5m' });
  const query = (result) => ({
    select: async () => result,
    then: (resolve, reject) => Promise.resolve(result).then(resolve, reject),
  });
  class FakeUser {
    static findOne(filter) {
      return query(filter.googleSubject ? null : { passwordHash: 'stored-hash' });
    }
  }
  let membershipUpdated = false;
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
    memberships: { findOneAndUpdate: async () => { membershipUpdated = true; } },
    loginCodes: { create: async () => assert.fail('Email-password account must not receive a Google login code') },
  }).listen(0);
  try {
    const response = await fetch(`http://localhost:${server.address().port}/api/google/callback?code=mock-authorization-code&state=${encodeURIComponent(providerState)}`, { redirect: 'manual' });
    const redirect = new URL(response.headers.get('location'));
    assert.equal(response.status, 302);
    assert.equal(redirect.searchParams.get('error'), 'email_signin_required');
    assert.equal(redirect.searchParams.get('state'), nonce);
    assert.equal(membershipUpdated, false);
  } finally {
    server.close();
  }
});

test('an approved Google member can add a password and then sign in with email', async () => {
  const member = {
    _id: 'google-member-id',
    googleSubject: 'google-subject',
    email: 'google-member@example.com',
    name: 'Google Member',
    status: 'approved',
    save: async () => {},
  };
  const query = {
    select: async () => member,
    then: (resolve, reject) => Promise.resolve(member).then(resolve, reject),
  };
  class FakeUser {
    static findById() { return query; }
    static findOne() { return query; }
  }
  const server = createApp({
    NODE_ENV: 'test',
    CORS_ORIGIN: 'http://a',
    JWT_ACCESS_SECRET: secret,
  }, { users: FakeUser }).listen(0);
  const baseUrl = `http://localhost:${server.address().port}/api/auth`;
  const accessToken = jwt.sign({ sub: member._id, type: 'access' }, secret, { expiresIn: '15m' });
  try {
    const addPassword = await fetch(`${baseUrl}/email/password`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ newPassword: 'new-google-member-password' }),
    });
    assert.equal(addPassword.status, 200);
    assert.match(member.passwordHash, /^scrypt\$16384\$/);

    const login = await fetch(`${baseUrl}/email/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: member.email, password: 'new-google-member-password' }),
    });
    assert.equal(login.status, 200);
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
