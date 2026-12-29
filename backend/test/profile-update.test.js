import test from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { createApp } from '../src/app.js';

const secret = 'x'.repeat(32);

test('authenticated members can update only their display name and Cloudinary profile picture', async () => {
  const user = {
    _id: 'member-id',
    name: 'Old name',
    email: 'member@example.com',
    status: 'approved',
    roles: ['president_admin'],
    permissions: ['*'],
    save: async () => {},
  };
  const server = createApp({
    NODE_ENV: 'test',
    CORS_ORIGIN: 'http://a',
    JWT_ACCESS_SECRET: secret,
  }, {
    users: {
      findById: (id) => ({ select: async () => (id === user._id ? user : null) }),
    },
  }).listen(0);

  try {
    const url = `http://localhost:${server.address().port}/api/auth/me`;
    const headers = {
      Authorization: `Bearer ${jwt.sign({ sub: user._id, type: 'access' }, secret)}`,
      'Content-Type': 'application/json',
    };
    const updated = await fetch(url, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({
        name: '  Che Fortune  ',
        picture: 'https://res.cloudinary.com/dbq5gkepx/image/upload/profile.jpg',
      }),
    });
    const updatedBody = await updated.json();
    assert.equal(updated.status, 200);
    assert.equal(updatedBody.user.name, 'Che Fortune');
    assert.equal(updatedBody.user.picture, 'https://res.cloudinary.com/dbq5gkepx/image/upload/profile.jpg');

    const invalid = await fetch(url, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ picture: 'https://example.com/avatar.jpg', permissions: ['*'] }),
    });
    assert.equal(invalid.status, 400);
    assert.deepEqual(user.permissions, ['*']);
    assert.equal(user.picture, 'https://res.cloudinary.com/dbq5gkepx/image/upload/profile.jpg');
  } finally {
    server.close();
  }
});
