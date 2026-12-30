import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { createApp } from '../src/app.js';

const secret = 'password-reset-test-secret-0123456789';

function query(result) {
  return {
    select: () => query(result),
    then: (resolve, reject) => Promise.resolve(result).then(resolve, reject),
  };
}

test('email password reset sends a one-time Brevo link and invalidates old sessions', async () => {
  const usersByEmail = new Map();
  const usersById = new Map();
  const sentEmails = [];

  class FakeUser {
    constructor(values) {
      Object.assign(this, values);
    }

    async save() {
      usersByEmail.set(this.email, this);
      usersById.set(String(this._id), this);
    }

    static findOne(filter) {
      if (filter.email) return query(usersByEmail.get(filter.email) || null);
      const user = [...usersByEmail.values()].find((candidate) =>
        candidate.passwordResetTokenHash === filter.passwordResetTokenHash
        && candidate.passwordResetExpiresAt > filter.passwordResetExpiresAt.$gt);
      return query(user || null);
    }

    static findById(id) {
      return query(usersById.get(String(id)) || null);
    }
  }

  const member = new FakeUser({
    _id: 'member-1',
    email: 'member@example.com',
    name: 'Member',
    status: 'approved',
    authVersion: 0,
  });
  usersByEmail.set(member.email, member);
  usersById.set(String(member._id), member);

  const server = createApp({
    NODE_ENV: 'test',
    CORS_ORIGIN: 'http://a',
    JWT_ACCESS_SECRET: secret,
    BREVO_API_KEY: 'test-brevo-key',
    BREVO_SENDER_EMAIL: 'wicikimedia@gmail.com',
    BREVO_SENDER_NAME: 'Trio Jangi',
    PASSWORD_RESET_URL: 'jangi://password-reset',
  }, {
    users: FakeUser,
    fetchImpl: async (url, options) => {
      sentEmails.push({ url, options, body: JSON.parse(options.body) });
      return { ok: true, status: 201 };
    },
  }).listen(0);
  const baseUrl = `http://localhost:${server.address().port}/api/auth/email`;
  const post = (route, body) => fetch(`${baseUrl}/${route}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  try {
    const oldAccessToken = jwt.sign({ sub: member._id, type: 'access', ver: 0 }, secret, { expiresIn: '15m' });
    const oldRefreshToken = jwt.sign({ sub: member._id, type: 'refresh', ver: 0 }, secret, { expiresIn: '30d' });
    const request = await post('forgot-password', { email: 'MEMBER@example.com' });
    const requestBody = await request.json();
    assert.equal(request.status, 202);
    assert.match(requestBody.message, /If an account exists/);
    assert.equal(sentEmails.length, 1);
    assert.equal(sentEmails[0].url, 'https://api.brevo.com/v3/smtp/email');
    assert.equal(sentEmails[0].options.headers['api-key'], 'test-brevo-key');
    assert.equal(sentEmails[0].body.sender.email, 'wicikimedia@gmail.com');

    const resetLink = sentEmails[0].body.textContent.match(/jangi:\/\/password-reset\?token=([a-f0-9]{64})/);
    assert.ok(resetLink);
    const token = resetLink[1];
    assert.equal(member.passwordResetTokenHash, crypto.createHash('sha256').update(token).digest('hex'));

    const unknownRequest = await post('forgot-password', { email: 'unknown@example.com' });
    assert.equal(unknownRequest.status, 202);
    assert.deepEqual(await unknownRequest.json(), requestBody);
    assert.equal(sentEmails.length, 1);

    const reset = await post('reset-password', { token, newPassword: 'new-password-123' });
    assert.equal(reset.status, 200);
    assert.equal(member.authVersion, 1);
    assert.equal(member.passwordResetTokenHash, undefined);
    assert.equal(member.passwordResetExpiresAt, undefined);
    assert.notEqual(member.passwordHash, 'new-password-123');

    const login = await post('login', { email: member.email, password: 'new-password-123' });
    assert.equal(login.status, 200);

    const oldAccess = await fetch(`${baseUrl.replace('/email', '')}/me`, {
      headers: { Authorization: `Bearer ${oldAccessToken}` },
    });
    assert.equal(oldAccess.status, 401);

    const oldRefresh = await fetch(`${baseUrl.replace('/email', '')}/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: oldRefreshToken }),
    });
    assert.equal(oldRefresh.status, 401);

    const replay = await post('reset-password', { token, newPassword: 'another-new-password' });
    assert.equal(replay.status, 400);

    const expiredToken = 'c'.repeat(64);
    member.passwordResetTokenHash = crypto.createHash('sha256').update(expiredToken).digest('hex');
    member.passwordResetExpiresAt = new Date(Date.now() - 1000);
    await member.save();
    const expired = await post('reset-password', { token: expiredToken, newPassword: 'another-new-password' });
    assert.equal(expired.status, 400);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});
