import test from 'node:test';
import assert from 'node:assert/strict';
import { notifyChatMembers, sendExpoPushBatch } from '../src/services/expoPush.js';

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

test('Expo push chat fanout excludes active members, stores inbox items, and tracks accepted tickets', async () => {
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
          async lean() { return [{ _id: 'recipient-1' }]; },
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
          async lean() { return [{ user: 'recipient-1', token: 'ExpoPushToken[recipient]' }]; },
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

  assert.deepEqual(userQuery._id.$nin.sort(), ['active-1', 'sender-1']);
  assert.equal(inboxItems.length, 1);
  assert.deepEqual(inboxItems[0].data, { kind: 'chat_message', messageId: 'message-1' });
  assert.deepEqual(updatedNotifications._id.$in, ['notification-0']);
  assert.deepEqual(receiptItems, [{ ticketId: 'ticket-1', token: 'ExpoPushToken[recipient]', user: 'recipient-1' }]);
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
