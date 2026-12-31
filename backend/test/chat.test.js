import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import jwt from 'jsonwebtoken';
import { Server as SocketServer } from 'socket.io';
import { io as connectSocket } from 'socket.io-client';
import { createApp } from '../src/app.js';
import { attachChatRealtime } from '../src/realtime/chat.js';
import { chatMessageInputSchema } from '../src/schemas/chat.js';
import { serializeChatMessage } from '../src/chat/serialize.js';
import { getLinkPreview, LinkPreviewError, parseMetadata } from '../src/chat/linkPreview.js';
import { createChatCallSessions } from '../src/chat/callSessions.js';
import { createLiveKitParticipantToken } from '../src/chat/livekitToken.js';
import { loadEnv } from '../src/config/env.js';

const secret = 'c'.repeat(32);
const env = { NODE_ENV: 'test', CORS_ORIGIN: 'http://localhost:8081', JWT_ACCESS_SECRET: secret };
const tokenFor = (id, type = 'access') => jwt.sign({ sub: id, type }, secret, { algorithm: 'HS256' });

test('LiveKit environment settings are optional but must be configured as a complete set', () => {
  const base = { MONGODB_URI: 'mongodb://localhost/jangi', JWT_ACCESS_SECRET: secret };
  assert.equal(loadEnv(base).LIVEKIT_URL, undefined);
  assert.throws(() => loadEnv({
    ...base,
    LIVEKIT_URL: 'https://livekit.example.com',
    LIVEKIT_API_KEY: 'test-key',
    LIVEKIT_API_SECRET: 's'.repeat(32),
  }), /LIVEKIT_URL must use ws:\/\/ or wss:\/\//);
  assert.throws(() => loadEnv({ ...base, LIVEKIT_URL: 'wss://livekit.example.com' }), /must be configured together/);
  const configured = loadEnv({
    ...base,
    LIVEKIT_URL: 'wss://livekit.example.com',
    LIVEKIT_API_KEY: 'test-key',
    LIVEKIT_API_SECRET: 's'.repeat(32),
  });
  assert.equal(configured.LIVEKIT_URL, 'wss://livekit.example.com');
});

test('link preview metadata decodes Open Graph text and resolves relative images', () => {
  const preview = parseMetadata(
    '<meta property="og:title" content="Jangi &amp; friends"><meta property="og:description" content="A shared page"><meta property="og:image" content="/cover.jpg"><meta property="og:site_name" content="Jangi">',
    new URL('https://example.com/posts/1'),
  );
  assert.deepEqual(preview, {
    url: 'https://example.com/posts/1',
    title: 'Jangi & friends',
    description: 'A shared page',
    image: 'https://example.com/cover.jpg',
    siteName: 'Jangi',
  });
});

test('link previews reject loopback targets without making a request', async () => {
  await assert.rejects(getLinkPreview('http://127.0.0.1:8080/private'), LinkPreviewError);
});

test('link preview endpoint rejects malformed URLs', async () => {
  const memberId = 'aaaaaaaaaaaaaaaaaaaaaaaa';
  const server = createApp(env, {
    loadChatUser: async (id) => ({ _id: id, status: 'approved' }),
  }).listen(0);

  try {
    const response = await fetch(`http://localhost:${server.address().port}/api/chat/link-preview`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenFor(memberId)}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ url: 'not a URL' }),
    });
    assert.equal(response.status, 400);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test('group video call sessions enforce the three-member limit and hand off ownership', () => {
  const calls = createChatCallSessions();
  const first = { id: 'one', name: 'One' };
  const second = { id: 'two', name: 'Two' };
  const third = { id: 'three', name: 'Three' };
  const fourth = { id: 'four', name: 'Four' };
  const call = calls.start(first, 'socket-one');
  calls.join(call.roomName, second, 'socket-two');
  calls.join(call.roomName, third, 'socket-three');
  assert.equal(calls.getActive().participants.length, 3);
  assert.throws(() => calls.join(call.roomName, fourth, 'socket-four'), /maximum 3 participants/);
  assert.equal(calls.getForMember(call.roomName, fourth.id), null);
  const afterLeave = calls.leave(call.roomName, first.id, 'socket-one');
  assert.equal(afterLeave.startedBy, second.id);
  assert.equal(calls.end(call.roomName, second.id), null);
});

test('LiveKit participant tokens grant access only to their assigned room', async () => {
  const token = await createLiveKitParticipantToken({
    apiKey: 'test-key',
    apiSecret: 's'.repeat(32),
    roomName: 'jangi-test-room',
    memberId: 'approved-member',
    memberName: 'Ada',
  });
  const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
  assert.equal(claims.sub, 'approved-member');
  assert.equal(claims.name, 'Ada');
  assert.equal(claims.video.room, 'jangi-test-room');
  assert.equal(claims.video.roomJoin, true);
  assert.equal(claims.video.canPublish, true);
  assert.equal(claims.video.canSubscribe, true);
});

test('LiveKit token endpoint only issues tokens to active call participants', async () => {
  const memberId = 'aaaaaaaaaaaaaaaaaaaaaaaa';
  const callSessions = createChatCallSessions();
  const call = callSessions.start({ id: memberId, name: 'Ada' }, 'socket-one');
  const server = createApp({
    ...env,
    LIVEKIT_URL: 'wss://livekit.example.com',
    LIVEKIT_API_KEY: 'test-key',
    LIVEKIT_API_SECRET: 's'.repeat(32),
  }, {
    loadChatUser: async (id) => ({ _id: id, name: 'Ada', status: 'approved' }),
    chatCallSessions: callSessions,
    createLiveKitToken: async ({ memberId: id, roomName }) => `${id}:${roomName}`,
  }).listen(0);

  try {
    const url = `http://localhost:${server.address().port}/api/chat/calls/token`;
    const response = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenFor(memberId)}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ roomName: call.roomName }),
    });
    const result = await response.json();
    assert.equal(response.status, 200);
    assert.equal(result.serverUrl, 'wss://livekit.example.com');
    assert.equal(result.token, `${memberId}:${call.roomName}`);

    const outsiderResponse = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenFor('bbbbbbbbbbbbbbbbbbbbbbbb')}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ roomName: call.roomName }),
    });
    assert.equal(outsiderResponse.status, 403);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test('chat messages require text or Cloudinary-hosted image/video media', () => {
  const parsed = chatMessageInputSchema.parse({
    text: '  Hello everyone  ',
    media: [{ mediaUrl: 'https://res.cloudinary.com/demo/image/upload/one.jpg', mediaType: 'image' }],
  });
  assert.equal(parsed.text, 'Hello everyone');
  assert.equal(parsed.media.length, 1);
  assert.equal(chatMessageInputSchema.safeParse({ text: '  ' }).success, false);
  assert.equal(chatMessageInputSchema.safeParse({ text: 'hello', media: [{ mediaUrl: 'https://example.com/image.jpg', mediaType: 'image' }] }).success, false);
  assert.equal(chatMessageInputSchema.safeParse({
    media: Array.from({ length: 6 }, (_, index) => ({
      mediaUrl: `https://res.cloudinary.com/demo/image/upload/${index}.jpg`,
      mediaType: 'image',
    })),
  }).success, false);
  assert.equal(chatMessageInputSchema.safeParse({ text: 'x'.repeat(2001) }).success, false);
  assert.equal(chatMessageInputSchema.safeParse({
    type: 'poll',
    poll: { question: 'Choose a time', options: ['Morning', 'Evening'], allowMultiple: false },
  }).success, true);
  assert.equal(chatMessageInputSchema.safeParse({
    type: 'poll',
    poll: { question: 'Choose a time', options: ['Morning', 'morning'] },
  }).success, false);
});

test('chat history is paged newest-first by cursor and returned chronologically', async () => {
  const memberId = 'aaaaaaaaaaaaaaaaaaaaaaaa';
  const entries = Array.from({ length: 52 }, (_, index) => ({
    _id: String(index + 1).padStart(24, '0'),
    member: { _id: memberId, name: 'Member', picture: null },
    text: `Message ${index + 1}`,
    media: [],
    createdAt: new Date(index * 1000).toISOString(),
  }));
  const server = createApp(env, {
    loadChatUser: async (id) => ({ _id: id, status: 'approved' }),
    chatMessages: {
      find(filter) {
        let found = entries.filter((entry) => !filter._id || entry._id < filter._id.$lt);
        let limit = found.length;
        return {
          sort() { found = found.sort((a, b) => b._id.localeCompare(a._id)); return this; },
          limit(value) { limit = value; return this; },
          populate() { return this; },
          lean: async () => found.slice(0, limit),
        };
      },
    },
  }).listen(0);

  try {
    const url = `http://localhost:${server.address().port}/api/chat/messages`;
    const headers = { Authorization: `Bearer ${tokenFor(memberId)}` };
    const first = await fetch(url, { headers });
    const firstPage = await first.json();
    assert.equal(first.status, 200);
    assert.equal(firstPage.messages.length, 50);
    assert.equal(firstPage.messages[0].text, 'Message 3');
    assert.equal(firstPage.messages[49].text, 'Message 52');
    assert.equal(firstPage.hasMore, true);

    const second = await fetch(`${url}?before=${firstPage.nextCursor}`, { headers });
    const secondPage = await second.json();
    assert.equal(secondPage.messages.length, 2);
    assert.equal(secondPage.messages[0].text, 'Message 1');
    assert.equal(secondPage.messages[1].text, 'Message 2');
    assert.equal(secondPage.hasMore, false);

    const invalidCursor = await fetch(`${url}?before=invalid`, { headers });
    assert.equal(invalidCursor.status, 400);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test('chat member directory exposes approved members without private account data', async () => {
  const memberId = 'aaaaaaaaaaaaaaaaaaaaaaaa';
  const lastSeenAt = new Date('2025-02-01T10:00:00.000Z');
  const server = createApp(env, {
    loadChatUser: async (id) => ({ _id: id, status: 'approved' }),
    loadChatMembers: async () => [{ _id: memberId, name: 'Ada', picture: 'https://example.com/ada.jpg', email: 'ada@example.com', lastSeenAt }],
  }).listen(0);

  try {
    const response = await fetch(`http://localhost:${server.address().port}/api/chat/members`, {
      headers: { Authorization: `Bearer ${tokenFor(memberId)}` },
    });
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.deepEqual(body.members, [{
      id: memberId,
      name: 'Ada',
      picture: 'https://example.com/ada.jpg',
      lastSeenAt: lastSeenAt.toISOString(),
    }]);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test('Jangi chat summaries only expose contribution, payout, and savings data to authorized viewers', async () => {
  const viewerId = 'aaaaaaaaaaaaaaaaaaaaaaaa';
  const financeId = 'bbbbbbbbbbbbbbbbbbbbbbbb';
  const memberId = 'cccccccccccccccccccccccc';
  const cycleId = 'dddddddddddddddddddddddd';
  const cycle = {
    _id: cycleId,
    name: 'Jangi Cycle 4',
    status: 'active',
    startDate: new Date('2025-01-01T00:00:00.000Z'),
    endDate: new Date('2025-12-31T00:00:00.000Z'),
    durationMonths: 12,
    participants: [memberId],
    drawResults: [{ member: memberId, position: 2, drawnAt: new Date('2025-01-03T00:00:00.000Z'), finalized: true }],
  };
  const server = createApp(env, {
    loadChatUser: async (id) => ({
      _id: id,
      status: 'approved',
      permissions: id === financeId ? ['payments:verify', 'payouts:manage', 'savings:manage'] : [],
    }),
    loadChatSummaryMember: async (id) => id === memberId ? { _id: memberId, name: 'Bea', picture: null } : null,
    loadSelectedJangiCycle: async () => cycle,
    loadChatCycleContributions: async () => [{
      month: new Date('2025-02-01T00:00:00.000Z'),
      expectedAmount: 10000,
      amountPaid: 9000,
      status: 'submitted',
      paymentReference: 'must-not-leak',
    }],
    loadChatCyclePayouts: async () => [{ position: 2, amount: 120000, status: 'scheduled' }],
    loadChatSavingsBalance: async () => 45000,
  }).listen(0);

  try {
    const url = `http://localhost:${server.address().port}/api/chat/members/${memberId}/jangi-summary`;
    const privateResponse = await fetch(url, { headers: { Authorization: `Bearer ${tokenFor(viewerId)}` } });
    const privateSummary = await privateResponse.json();
    assert.equal(privateResponse.status, 200);
    assert.equal(privateSummary.draw.position, 2);
    assert.equal(privateSummary.contributions, null);
    assert.equal(privateSummary.payouts, null);
    assert.equal(privateSummary.savings, null);
    assert.deepEqual(privateSummary.visibility, { contributions: false, payouts: false, savings: false });

    const authorizedResponse = await fetch(url, { headers: { Authorization: `Bearer ${tokenFor(financeId)}` } });
    const authorizedSummary = await authorizedResponse.json();
    assert.equal(authorizedResponse.status, 200);
    assert.equal(authorizedSummary.contributions[0].amountPaid, 9000);
    assert.equal(Object.hasOwn(authorizedSummary.contributions[0], 'paymentReference'), false);
    assert.equal(authorizedSummary.payouts[0].position, 2);
    assert.deepEqual(authorizedSummary.savings, { balance: 45000 });
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test('only Jangi administrators can change the shared chat appearance', async () => {
  const memberId = 'aaaaaaaaaaaaaaaaaaaaaaaa';
  const adminId = 'bbbbbbbbbbbbbbbbbbbbbbbb';
  let savedAppearance = { preset: 'classic', backgroundImage: null };
  let broadcastAppearance = null;
  const server = createApp(env, {
    loadChatUser: async (id) => ({
      _id: id,
      status: 'approved',
      roles: id === adminId ? ['president_admin'] : ['ordinary_member'],
      permissions: id === adminId ? ['*'] : [],
    }),
    loadChatAppearance: async () => savedAppearance,
    saveChatAppearance: async (appearance) => {
      savedAppearance = appearance;
      return appearance;
    },
    broadcastChatAppearance: (appearance) => { broadcastAppearance = appearance; },
  }).listen(0);

  try {
    const url = `http://localhost:${server.address().port}/api/chat/appearance`;
    const ordinaryResponse = await fetch(url, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${tokenFor(memberId)}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ preset: 'violet', backgroundImage: null }),
    });
    assert.equal(ordinaryResponse.status, 403);

    const adminResponse = await fetch(url, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${tokenFor(adminId)}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        preset: 'lagoon',
        backgroundImage: 'https://res.cloudinary.com/demo/image/upload/chat-wallpaper.jpg',
      }),
    });
    const appearance = await adminResponse.json();
    assert.equal(adminResponse.status, 200);
    assert.deepEqual(appearance, savedAppearance);
    assert.deepEqual(broadcastAppearance, appearance);

    const invalidImageResponse = await fetch(url, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${tokenFor(adminId)}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ preset: 'classic', backgroundImage: 'https://example.com/image.jpg' }),
    });
    assert.equal(invalidImageResponse.status, 400);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test('chat media endpoint pages visible media with sender and message date', async () => {
  const memberId = 'aaaaaaaaaaaaaaaaaaaaaaaa';
  const entries = Array.from({ length: 52 }, (_, index) => ({
    _id: String(index + 1).padStart(24, '0'),
    member: { _id: memberId, name: 'Ada', picture: 'https://example.com/ada.jpg' },
    media: [{ mediaUrl: `https://res.cloudinary.com/demo/image/upload/${index}.jpg`, mediaType: 'image' }],
    hiddenFor: [],
    deletedAt: null,
    createdAt: new Date(index * 1000).toISOString(),
  }));
  entries.push(
    { _id: '000000000000000000000053', member: { _id: memberId }, media: [{ mediaUrl: 'hidden.jpg' }], hiddenFor: [memberId], deletedAt: null },
    { _id: '000000000000000000000054', member: { _id: memberId }, media: [{ mediaUrl: 'deleted.jpg' }], hiddenFor: [], deletedAt: new Date() },
  );
  const server = createApp(env, {
    loadChatUser: async (id) => ({ _id: id, status: 'approved' }),
    chatMessages: {
      find(filter) {
        let found = entries.filter((entry) => (
          entry.media.length > 0
          && !entry.hiddenFor.includes(filter.hiddenFor.$ne)
          && (entry.deletedAt == null || filter.deletedAt !== null)
          && (!filter._id || entry._id < filter._id.$lt)
        ));
        let limit = found.length;
        return {
          sort() { found = found.sort((first, second) => second._id.localeCompare(first._id)); return this; },
          limit(value) { limit = value; return this; },
          populate() { return this; },
          lean: async () => found.slice(0, limit),
        };
      },
    },
  }).listen(0);

  try {
    const url = `http://localhost:${server.address().port}/api/chat/media`;
    const headers = { Authorization: `Bearer ${tokenFor(memberId)}` };
    const first = await fetch(url, { headers });
    const firstPage = await first.json();
    assert.equal(first.status, 200);
    assert.equal(firstPage.media.length, 50);
    assert.equal(firstPage.media[0].member.name, 'Ada');
    assert.equal(firstPage.media[0].createdAt, entries[51].createdAt);
    assert.equal(firstPage.hasMore, true);

    const second = await fetch(`${url}?before=${firstPage.nextCursor}`, { headers });
    const secondPage = await second.json();
    assert.equal(secondPage.media.length, 2);
    assert.equal(secondPage.hasMore, false);
    assert.equal(secondPage.media.some((item) => item.mediaUrl === 'hidden.jpg' || item.mediaUrl === 'deleted.jpg'), false);

    const invalidCursor = await fetch(`${url}?before=invalid`, { headers });
    assert.equal(invalidCursor.status, 400);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test('chat message serialization preserves read timestamps when available', () => {
  const serialized = serializeChatMessage({
    _id: '000000000000000000000001',
    member: { _id: 'aaaaaaaaaaaaaaaaaaaaaaaa', name: 'Ada' },
    readBy: ['bbbbbbbbbbbbbbbbbbbbbbbb'],
    readReceipts: [{
      memberId: 'bbbbbbbbbbbbbbbbbbbbbbbb',
      readAt: new Date('2026-12-30T05:30:00.000Z'),
    }],
  });
  assert.deepEqual(serialized.readBy, ['bbbbbbbbbbbbbbbbbbbbbbbb']);
  assert.deepEqual(serialized.readReceipts, [{
    memberId: 'bbbbbbbbbbbbbbbbbbbbbbbb',
    readAt: new Date('2026-12-30T05:30:00.000Z'),
  }]);
});

test('Socket.IO chat requires approved access tokens and broadcasts messages and presence', async () => {
  const users = new Map([
    ['aaaaaaaaaaaaaaaaaaaaaaaa', { _id: 'aaaaaaaaaaaaaaaaaaaaaaaa', name: 'Ada', email: 'ada@example.com', status: 'approved' }],
    ['bbbbbbbbbbbbbbbbbbbbbbbb', { _id: 'bbbbbbbbbbbbbbbbbbbbbbbb', name: 'Bea', email: 'bea@example.com', status: 'approved' }],
    ['cccccccccccccccccccccccc', { _id: 'cccccccccccccccccccccccc', name: 'Pending', status: 'pending' }],
  ]);
  let messageNumber = 0;
  const storedMessages = new Map();
  const parentForPath = (record, parts) => parts.reduce((target, key) => (
    target instanceof Map ? target.get(key) : target?.[key]
  ), record);
  const applyUpdate = (record, update) => {
    for (const [path, value] of Object.entries(update.$set || {})) {
      const parts = path.split('.');
      const key = parts.pop();
      const target = parentForPath(record, parts);
      if (target instanceof Map) target.set(key, value);
      else target[key] = value;
    }
    for (const path of Object.keys(update.$unset || {})) {
      const parts = path.split('.');
      const key = parts.pop();
      const target = parentForPath(record, parts);
      if (target instanceof Map) target.delete(key);
      else if (target) delete target[key];
    }
    for (const [path, value] of Object.entries(update.$addToSet || {})) {
      const list = path.split('.').reduce((target, key) => target[key], record);
      if (!list.includes(value)) list.push(value);
    }
    for (const [path, value] of Object.entries(update.$push || {})) {
      const list = path.split('.').reduce((target, key) => target[key], record);
      list.push(value);
    }
  };
  const matches = (record, filter) => {
    const ids = filter._id?.$in;
    const matchesId = !filter._id || (Array.isArray(ids) ? ids.includes(record._id) : record._id === filter._id);
    const memberFilter = filter.member;
    const matchesMember = !memberFilter
      || (typeof memberFilter === 'object' && memberFilter.$ne
        ? record.member._id !== memberFilter.$ne
        : record.member._id === memberFilter);
    return Boolean(record)
    && matchesId
    && (!filter.type || record.type === filter.type)
    && matchesMember
    && (!filter['poll.closedAt'] || !record.poll?.closedAt)
    && (!filter.deletedAt || !record.deletedAt)
    && (!filter.hiddenFor || !record.hiddenFor.includes(filter.hiddenFor.$ne))
    && (!filter.readBy || !record.readBy.includes(filter.readBy.$ne));
  };
  const fakeChatMessages = {
    async create(input) {
      const member = users.get(input.member);
      const record = {
        ...input,
        _id: String(++messageNumber).padStart(24, '0'),
        member: { _id: member._id, name: member.name, picture: null },
        poll: input.poll ? { ...input.poll, votes: new Map() } : undefined,
        reactions: new Map(),
        readBy: input.readBy || [],
        readReceipts: input.readReceipts || [],
        hiddenFor: [],
        media: input.media || [],
        createdAt: new Date().toISOString(),
        toObject() { return { ...this }; },
        async populate() { return this; },
        async save() { return this; },
      };
      storedMessages.set(record._id, record);
      return record;
    },
    async findOne(filter) {
      return [...storedMessages.values()].find((record) => matches(record, filter)) || null;
    },
    async findById(id) { return storedMessages.get(id) || null; },
    async updateOne(filter, update) {
      const record = [...storedMessages.values()].find((item) => matches(item, filter));
      if (!record) return { matchedCount: 0 };
      applyUpdate(record, update);
      return { matchedCount: 1 };
    },
    async updateMany(filter, update) {
      for (const record of storedMessages.values()) if (matches(record, filter)) applyUpdate(record, update);
    },
    findOneAndUpdate(filter, update) {
      const record = [...storedMessages.values()].find((item) => matches(item, filter));
      return {
        async populate() {
          if (record) applyUpdate(record, update);
          return record || null;
        },
      };
    },
  };
  const httpServer = createServer();
  const io = new SocketServer(httpServer);
  const chatCallSessions = createChatCallSessions();
  const emailNotifications = [];
  const callNotifications = [];
  attachChatRealtime(io, {
    ...env,
    LIVEKIT_URL: 'wss://livekit.example.com',
    LIVEKIT_API_KEY: 'test-key',
    LIVEKIT_API_SECRET: 's'.repeat(32),
  }, {
    loadChatUser: async (id) => users.get(id),
    updateChatLastSeen: async () => {},
    notifyChat: async () => {},
    notifyCall: async (notification) => { callNotifications.push(notification); },
    notifyMemberEmail: async (notification) => { emailNotifications.push(notification); },
    chatMessages: fakeChatMessages,
    chatCallSessions,
  });
  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${httpServer.address().port}/chat`;
  const clients = [];

  function makeClient(token) {
    const client = connectSocket(url, { autoConnect: false, auth: { token }, transports: ['websocket'], reconnection: false });
    clients.push(client);
    return client;
  }

  function eventOnce(client, event) {
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error(`Timed out waiting for ${event}`)), 3000);
      client.once(event, (value) => { clearTimeout(timeout); resolve(value); });
    });
  }

  try {
    const pending = makeClient(tokenFor('cccccccccccccccccccccccc'));
    const rejected = eventOnce(pending, 'connect_error');
    pending.connect();
    assert.match((await rejected).message, /Membership not approved/);
    pending.disconnect();

    const invalid = makeClient(tokenFor('aaaaaaaaaaaaaaaaaaaaaaaa', 'refresh'));
    const invalidRejected = eventOnce(invalid, 'connect_error');
    invalid.connect();
    assert.match((await invalidRejected).message, /Authentication required/);
    invalid.disconnect();

    const ada = makeClient(tokenFor('aaaaaaaaaaaaaaaaaaaaaaaa'));
    const adaConnect = eventOnce(ada, 'connect');
    const adaPresence = eventOnce(ada, 'chat:presence');
    ada.connect();
    await Promise.all([adaConnect, adaPresence]);

    const bea = makeClient(tokenFor('bbbbbbbbbbbbbbbbbbbbbbbb'));
    const beaConnect = eventOnce(bea, 'connect');
    const beaPresence = eventOnce(bea, 'chat:presence');
    const adaPresenceUpdate = eventOnce(ada, 'chat:presence');
    bea.connect();
    const [, beaMembers, adaMembers] = await Promise.all([beaConnect, beaPresence, adaPresenceUpdate]);
    assert.deepEqual(beaMembers.map((member) => member.name).sort(), ['Ada', 'Bea']);
    assert.deepEqual(adaMembers.map((member) => member.name).sort(), ['Ada', 'Bea']);
    assert.equal(Object.hasOwn(beaMembers[0], 'email'), false);
    assert.deepEqual(emailNotifications.slice(0, 2).map(({ excludeIds }) => excludeIds), [
      ['aaaaaaaaaaaaaaaaaaaaaaaa'],
      ['bbbbbbbbbbbbbbbbbbbbbbbb'],
    ]);

    const beaCallActivity = new Promise((resolve) => bea.emit('chat:call:activity', { active: true }, resolve));
    assert.deepEqual(await beaCallActivity, { ok: true });
    const callStartedForBea = eventOnce(bea, 'chat:call:state');
    const startCallResponse = new Promise((resolve) => ada.emit('chat:call:start', {}, resolve));
    const [activeCall, startAck] = await Promise.all([callStartedForBea, startCallResponse]);
    assert.equal(startAck.ok, true);
    assert.equal(activeCall.roomName, startAck.call.roomName);
    assert.equal(activeCall.participants.length, 1);
    assert.equal(emailNotifications[2].subject, 'Ada started a Jangi video call');
    assert.deepEqual(emailNotifications[2].excludeIds, ['aaaaaaaaaaaaaaaaaaaaaaaa']);
    const callPush = callNotifications[0];
    assert.equal(callPush.caller.id, 'aaaaaaaaaaaaaaaaaaaaaaaa');
    assert.deepEqual(callPush.suppressedUserIds, ['bbbbbbbbbbbbbbbbbbbbbbbb']);
    assert.equal(callPush.call.roomName, activeCall.roomName);
    const callJoinedForAda = eventOnce(ada, 'chat:call:state');
    const callJoinedForBea = eventOnce(bea, 'chat:call:state');
    const joinCallResponse = new Promise((resolve) => bea.emit('chat:call:join', { roomName: activeCall.roomName }, resolve));
    const [joinedCall, updatedCall, joinAck] = await Promise.all([callJoinedForAda, callJoinedForBea, joinCallResponse]);
    assert.equal(joinAck.ok, true);
    assert.equal(joinedCall.participants.length, 2);
    assert.equal(updatedCall.participants.length, 2);
    const callEndedForBea = eventOnce(bea, 'chat:call:state');
    const endCallResponse = new Promise((resolve) => ada.emit('chat:call:end', { roomName: activeCall.roomName }, resolve));
    assert.equal((await endCallResponse).ok, true);
    assert.equal(await callEndedForBea, null);

    const typing = eventOnce(bea, 'chat:typing:update');
    ada.emit('chat:typing', { typing: true });
    assert.equal((await typing).name, 'Ada');

    const broadcast = eventOnce(bea, 'chat:message:new');
    const acknowledgement = new Promise((resolve) => {
      ada.emit('chat:message', {
        text: 'Good morning, everyone!',
        media: [{ mediaUrl: 'https://res.cloudinary.com/demo/image/upload/photo.jpg', mediaType: 'image' }],
      }, resolve);
    });
    const [message, ack] = await Promise.all([broadcast, acknowledgement]);
    assert.equal(ack.ok, true);
    assert.equal(message.text, 'Good morning, everyone!');
    assert.equal(message.member.name, 'Ada');
    assert.equal(message.media[0].mediaType, 'image');
    assert.equal(Object.hasOwn(message.member, 'email'), false);

    const pollBroadcast = eventOnce(bea, 'chat:message:new');
    const pollAck = new Promise((resolve) => {
      ada.emit('chat:message', {
        type: 'poll',
        poll: { question: 'When should we meet?', options: ['Saturday', 'Sunday'], allowMultiple: false },
      }, resolve);
    });
    const [pollMessage, pollResponse] = await Promise.all([pollBroadcast, pollAck]);
    assert.equal(pollResponse.ok, true);
    assert.equal(pollMessage.type, 'poll');
    assert.equal(pollMessage.poll.options.length, 2);

    const voteUpdate = eventOnce(ada, 'chat:message:update');
    const voteResponse = new Promise((resolve) => {
      bea.emit('chat:poll:vote', { messageId: pollMessage._id, optionIds: [pollMessage.poll.options[0].id] }, resolve);
    });
    const [updatedPoll, voteAck] = await Promise.all([voteUpdate, voteResponse]);
    assert.equal(voteAck.ok, true);
    assert.deepEqual(updatedPoll.poll.votes['bbbbbbbbbbbbbbbbbbbbbbbb'], [pollMessage.poll.options[0].id]);

    const readUpdate = eventOnce(ada, 'chat:read:update');
    bea.emit('chat:read', { messageIds: [message._id] });
    const readReceipt = await readUpdate;
    assert.equal(readReceipt.memberId, 'bbbbbbbbbbbbbbbbbbbbbbbb');
    assert.deepEqual(readReceipt.messageIds, [message._id]);
    assert.ok(Date.parse(readReceipt.readAt));
    const storedReceipt = storedMessages.get(message._id).readReceipts[0];
    assert.equal(storedReceipt.memberId, 'bbbbbbbbbbbbbbbbbbbbbbbb');
    assert.equal(storedReceipt.readAt.toISOString(), readReceipt.readAt);
    const repeatedReadUpdate = eventOnce(ada, 'chat:read:update');
    bea.emit('chat:read', { messageIds: [message._id] });
    await repeatedReadUpdate;
    assert.equal(storedMessages.get(message._id).readReceipts.length, 1);

    const forbiddenDeletion = await new Promise((resolve) => {
      bea.emit('chat:delete-for-everyone', { messageId: pollMessage._id }, resolve);
    });
    assert.equal(forbiddenDeletion.ok, false);
    assert.match(forbiddenDeletion.error, /sender or a Jangi administrator/);

    const lastSeenUpdate = eventOnce(ada, 'chat:last-seen:update');
    bea.disconnect();
    const disconnectedMember = await lastSeenUpdate;
    assert.equal(disconnectedMember.memberId, 'bbbbbbbbbbbbbbbbbbbbbbbb');
    assert.ok(Date.parse(disconnectedMember.lastSeenAt));
  } finally {
    clients.forEach((client) => client.disconnect());
    await new Promise((resolve) => io.close(resolve));
  }
});
