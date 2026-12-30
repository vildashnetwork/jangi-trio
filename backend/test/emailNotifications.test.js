import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmailNotifier, sendNotificationEmail } from '../src/services/emailNotifications.js';

const env = {
  BREVO_API_KEY: 'test-brevo-key',
  BREVO_SENDER_EMAIL: 'verified@example.com',
  BREVO_SENDER_NAME: 'Trio Jangi',
};

test('email notifier targets approved members and sends personalized escaped messages', async () => {
  let filter;
  const requests = [];
  const notify = createEmailNotifier(env, {
    users: {
      find(value) {
        filter = value;
        return {
          select: () => ({
            lean: async () => [{ email: 'member@example.com', name: '<Ada>' }],
          }),
        };
      },
    },
    fetchImpl: async (url, options) => {
      requests.push({ url, options });
      return { ok: true };
    },
  });

  const sent = await notify({
    recipientIds: ['member-id'],
    excludeIds: ['admin-id'],
    subject: 'Savings confirmed',
    title: 'Savings confirmed',
    message: 'Your savings are ready.',
  });

  assert.equal(sent, true);
  assert.deepEqual(filter, {
    status: 'approved',
    _id: { $in: ['member-id'], $nin: ['admin-id'] },
  });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, 'https://api.brevo.com/v3/smtp/email');
  const body = JSON.parse(requests[0].options.body);
  assert.deepEqual(body.to, [{ email: 'member@example.com', name: '<Ada>' }]);
  assert.match(body.htmlContent, /&lt;Ada&gt;/);
  assert.equal(requests[0].options.headers['api-key'], 'test-brevo-key');
});

test('Brevo email failures are surfaced to the caller', async () => {
  await assert.rejects(
    sendNotificationEmail(env, [{ email: 'member@example.com', name: 'Ada' }], {
      subject: 'Call started',
      title: 'Call started',
      message: 'A call is live.',
    }, async () => ({ ok: false, status: 503 })),
    /1 of 1 email notifications could not be sent: Brevo rejected an email notification \(HTTP 503\)/,
  );
});
