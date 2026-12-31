import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import jwt from 'jsonwebtoken';
import { createApp } from '../src/app.js';
import {
  notifyChatCallMembers,
  notifyChatMembers,
  sendAppPushNotifications,
  sendExpoPushBatch,
} from '../src/services/expoPush.js';
import { loadEnv } from '../src/config/env.js';

const secret = 'p'.repeat(32);
const env = { NODE_ENV: 'test', CORS_ORIGIN: 'http://localhost:8081', JWT_ACCESS_SECRET: secret };
const memberId = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const authHeader = { Authorization: `Bearer ${jwt.sign({ sub: memberId, type: 'access' }, secret, { algorithm: 'HS256' })}` };

test('Expo Push access token remains optional when unset or blank', () => {
  const base = { MONGODB_URI: 'mongodb://localhost/jangi', JWT_ACCESS_SECRET: secret };
  assert.equal(loadEnv({ ...base }).EXPO_ACCESS_TOKEN, undefined);
  assert.equal(loadEnv({ ...base, EXPO_ACCESS_TOKEN: '' }).EXPO_ACCESS_TOKEN, undefined);
});

test('Expo push sends an authenticated ticket request and rejects invalid batch sizes', async () => {
  let request;
  const fetchImpl = async (url, options) => {
    request = { url, options };
    return {
      ok: true,
      status: 200,
      json: async () => ({ data: [{ status: 'ok', id: 'ticket-1' }] }),
    };
  };
  const messages = [{ to: 'ExpoPushToken[test-token]', title: 'Test' }];
  const tickets = await sendExpoPushBatch(messages, {
    env: { EXPO_ACCESS_TOKEN: 'server-token' },
    fetchImpl,
  });

  assert.equal(request.url, 'https://exp.host/--/api/v2/push/send');
  assert.equal(request.options.headers.Authorization, 'Bearer server-token');
  assert.deepEqual(JSON.parse(request.options.body), messages);
  assert.deepEqual(tickets, [{ status: 'ok', id: 'ticket-1' }]);
  await assert.rejects(() => sendExpoPushBatch([], { fetchImpl }), /between 1 and 100/);
});

test('Expo push chat fanout reaches active members, stores inbox items, and tracks accepted tickets', async () => {
  let userQuery;
  let inboxItems;
  let receiptItems;
  let updatedNotifications;
  const dependencies = {
    users: {
      find(query) {
        userQuery = query;
        return {
          select() { return this; },
          async lean() { return [{ _id: 'active-1' }]; },
        };
      },
    },
    notifications: {
      async insertMany(items) {
        inboxItems = items;
        return items.map((item, index) => ({ ...item, _id: `notification-${index}`, recipient: item.recipient }));
      },
      async updateMany(filter) { updatedNotifications = filter; },
    },
    pushDevices: {
      find() {
        return {
          select() { return this; },
          async lean() { return [{ user: 'active-1', token: 'ExpoPushToken[active-member]' }]; },
        };
      },
      async deleteOne() {},
    },
    receipts: {
      async insertMany(items) { receiptItems = items; },
    },
    fetchImpl: async (_url, options) => {
      const request = JSON.parse(options.body);
      assert.equal(request[0].body, 'Ada: Good morning');
      return {
        ok: true,
        status: 200,
        json: async () => ({ data: [{ status: 'ok', id: 'ticket-1' }] }),
      };
    },
  };

  await notifyChatMembers({
    message: { _id: 'message-1', type: 'text', text: 'Good morning', media: [] },
    sender: { id: 'sender-1', name: 'Ada' },
    suppressedUserIds: ['active-1'],
    env: {},
    dependencies,
  });

  assert.deepEqual(userQuery._id.$nin, ['sender-1']);
  assert.equal(inboxItems.length, 1);
  assert.equal(String(inboxItems[0].recipient), 'active-1');
  assert.deepEqual(inboxItems[0].data, { kind: 'chat_message', messageId: 'message-1', url: '/activities' });
  assert.deepEqual(updatedNotifications._id.$in, ['notification-0']);
  assert.deepEqual(receiptItems, [{ ticketId: 'ticket-1', token: 'ExpoPushToken[active-member]', user: 'active-1' }]);
});

test('app notifications reach registered native and web devices with their destination', async () => {
  let expoMessages;
  let webPayload;
  let receiptItems;
  const result = await sendAppPushNotifications([{
    recipient: 'member-1',
    type: 'jangi_contribution_due',
    title: 'Your Jangi contribution is due today',
    body: 'Your monthly contribution is due.',
    data: { url: '/jangi' },
  }], {
    env: {
      WEB_PUSH_VAPID_PUBLIC_KEY: 'public',
      WEB_PUSH_VAPID_PRIVATE_KEY: 'private',
    },
    dependencies: {
      pushDevices: {
        find() {
          return {
            select() { return this; },
            async lean() { return [{ user: 'member-1', token: 'ExpoPushToken[member]' }]; },
          };
        },
        async deleteOne() {},
      },
      webPushSubscriptions: {
        find() {
          return {
            async lean() { return [{ user: 'member-1', endpoint: 'https://push.example.test/member' }]; },
          };
        },
        async deleteOne() {},
      },
      receipts: {
        async insertMany(items) { receiptItems = items; },
      },
      sendExpoPushBatch: async (messages) => {
        expoMessages = messages;
        return [{ status: 'ok', id: 'reminder-ticket' }];
      },
      sendWebPushNotification: async (_subscription, payload) => { webPayload = payload; },
    },
  });

  assert.equal(expoMessages[0].data.kind, 'jangi_contribution_due');
  assert.equal(expoMessages[0].data.url, '/jangi');
  assert.deepEqual(webPayload, {
    kind: 'jangi_contribution_due',
    title: 'Your Jangi contribution is due today',
    body: 'Your monthly contribution is due.',
    url: '/jangi',
  });
  assert.equal(result.acceptedRecipientIds.has('member-1'), true);
  assert.deepEqual(receiptItems, [{
    ticketId: 'reminder-ticket',
    token: 'ExpoPushToken[member]',
    user: 'member-1',
  }]);
});

test('Expo call push fanout skips active app users and sends a high-priority incoming-call alert', async () => {
  let userQuery;
  let pushMessages;
  let receiptItems;
  const dependencies = {
    users: {
      find(query) {
        userQuery = query;
        return {
          select() { return this; },
          async lean() { return [{ _id: 'recipient-1' }]; },
        };
      },
    },
    pushDevices: {
      find() {
        return {
          select() { return this; },
          async lean() { return [{ user: 'recipient-1', token: 'ExpoPushToken[recipient]' }]; },
        };
      },
      async deleteOne() {},
    },
    receipts: {
      async insertMany(items) { receiptItems = items; },
    },
    sendExpoPushBatch: async (messages) => {
      pushMessages = messages;
      return [{ status: 'ok', id: 'call-ticket-1' }];
    },
  };

  await notifyChatCallMembers({
    caller: { id: 'caller-1', name: 'Ada' },
    call: { roomName: 'jangi-room-1' },
    suppressedUserIds: ['active-1'],
    env: {},
    dependencies,
  });

  assert.deepEqual(userQuery._id.$nin, ['caller-1']);
  assert.deepEqual(pushMessages, [{
    to: 'ExpoPushToken[recipient]',
    sound: 'default',
    title: 'Incoming Jangi group call',
    body: 'Ada is calling the Jangi group.',
    data: { kind: 'incoming_call', roomName: 'jangi-room-1' },
    channelId: 'chat-messages',
    priority: 'high',
  }]);
  assert.deepEqual(receiptItems, [{
    ticketId: 'call-ticket-1',
    token: 'ExpoPushToken[recipient]',
    user: 'recipient-1',
  }]);
});

test('incoming call Web Push reaches browser subscriptions even when native push is suppressed', async () => {
  let webPayload;
  const dependencies = {
    users: {
      find() {
        return {
          select() { return this; },
          async lean() { return [{ _id: 'active-1' }]; },
        };
      },
    },
    pushDevices: {
      find() {
        return {
          select() { return this; },
          async lean() { return []; },
        };
      },
    },
    webPushSubscriptions: {
      find() {
        return {
          async lean() { return [{ user: 'active-1', endpoint: 'https://push.example.test/device' }]; },
        };
      },
      async deleteOne() {},
    },
    sendWebPushNotification: async (_subscription, payload) => { webPayload = payload; },
  };

  await notifyChatCallMembers({
    caller: { id: 'caller-1', name: 'Ada' },
    call: { roomName: 'jangi-room-2' },
    suppressedUserIds: ['active-1'],
    env: { WEB_PUSH_VAPID_PUBLIC_KEY: 'public', WEB_PUSH_VAPID_PRIVATE_KEY: 'private' },
    dependencies,
  });

  assert.deepEqual(webPayload, {
    kind: 'incoming_call',
    title: 'Incoming Jangi group call',
    body: 'Ada is calling the Jangi group.',
    callerName: 'Ada',
    roomName: 'jangi-room-2',
  });
});

test('permanent Expo API errors are not retried', async () => {
  let calls = 0;
  await assert.rejects(() => sendExpoPushBatch([{ to: 'ExpoPushToken[test]' }], {
    env: {},
    fetchImpl: async () => {
      calls += 1;
      return {
        ok: false,
        status: 401,
        json: async () => ({ errors: [{ message: 'Invalid access token' }] }),
      };
    },
  }), /Invalid access token/);
  assert.equal(calls, 1);
});

test('authenticated members can register, test, and remove their Expo push token', async () => {
  let registeredDevice;
  const pushDevices = {
    async findOneAndUpdate(filter, update) {
      registeredDevice = { ...update.$set, token: filter.token };
    },
    find() {
      return {
        select() { return this; },
        async lean() { return registeredDevice ? [{ token: registeredDevice.token }] : []; },
      };
    },
    async deleteOne(filter) {
      if (registeredDevice?.token === filter.token) registeredDevice = null;
    },
  };
  const server = createApp(env, {
    loadOperationsUser: async (id) => ({ _id: id, status: 'approved' }),
    pushDevices,
    sendExpoPushBatch: async (messages) => messages.map((_message, index) => ({ status: 'ok', id: `ticket-${index}` })),
  }).listen(0);

  try {
    const url = `http://localhost:${server.address().port}/api/notifications/push-token`;
    const register = await fetch(url, {
      method: 'PUT',
      headers: { ...authHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'ExpoPushToken[test-device]', platform: 'android' }),
    });

    test('authenticated members can register, test, and remove a browser push subscription', async () => {
      let storedSubscription;
      const webPushSubscriptions = {
        async findOneAndUpdate(filter, update) {
          storedSubscription = {
            endpoint: filter.endpoint,
            ...update.$set,
          };
        },
        find() {
          return {
            async lean() { return storedSubscription ? [storedSubscription] : []; },
          };
        },
        async deleteOne(filter) {
          if (storedSubscription?.endpoint === filter.endpoint
            && storedSubscription.user === filter.user) storedSubscription = null;
        },
      };
      let sentPayload;
      const server = createApp({
        ...env,
        WEB_PUSH_VAPID_PUBLIC_KEY: 'p'.repeat(87),
        WEB_PUSH_VAPID_PRIVATE_KEY: 's'.repeat(43),
        WEB_PUSH_SUBJECT: 'mailto:alerts@example.test',
      }, {
        loadOperationsUser: async (id) => ({ _id: id, status: 'approved' }),
        webPushSubscriptions,
        sendWebPushNotification: async (_subscription, payload) => { sentPayload = payload; },
      }).listen(0);

      try {
        const baseUrl = `http://localhost:${server.address().port}/api/notifications`;
        const headers = { ...authHeader, 'Content-Type': 'application/json' };
        const keyResponse = await fetch(`${baseUrl}/web-push-key`, { headers });
        assert.equal(keyResponse.status, 200);
        assert.deepEqual(await keyResponse.json(), { publicKey: 'p'.repeat(87) });

        const subscription = {
          endpoint: 'https://push.example.test/device-token',
          expirationTime: null,
          keys: { p256dh: 'p'.repeat(30), auth: 'a'.repeat(20) },
        };
        const register = await fetch(`${baseUrl}/web-push-subscription`, {
          method: 'PUT',
          headers,
          body: JSON.stringify(subscription),
        });
        assert.equal(register.status, 200);
        assert.deepEqual(await register.json(), { registered: true });

        const testPush = await fetch(`${baseUrl}/web-push-test`, {
          method: 'POST',
          headers,
          body: '{}',
        });
        assert.equal(testPush.status, 200);
        assert.deepEqual(await testPush.json(), { accepted: 1, failures: [] });
        assert.equal(sentPayload.kind, 'push_test');

        const remove = await fetch(`${baseUrl}/web-push-subscription`, {
          method: 'DELETE',
          headers,
          body: JSON.stringify({ endpoint: subscription.endpoint }),
        });
        assert.equal(remove.status, 204);
        assert.equal(storedSubscription, null);
      } finally {
        await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
      }
    });
    assert.equal(register.status, 200);
    assert.deepEqual(await register.json(), { registered: true });

    const testPush = await fetch(`http://localhost:${server.address().port}/api/notifications/push-test`, {
      method: 'POST',
      headers: { ...authHeader, 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(testPush.status, 200);
    assert.deepEqual(await testPush.json(), { accepted: 1, failures: [] });

    const remove = await fetch(url, {
      method: 'DELETE',
      headers: { ...authHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'ExpoPushToken[test-device]' }),
    });
    assert.equal(remove.status, 204);
    assert.equal(registeredDevice, null);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
