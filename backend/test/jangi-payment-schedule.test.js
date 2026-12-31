import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateLateFee,
  getMonthlyPaymentDueDate,
  reconcileJangiPaymentSchedule,
} from '../src/services/jangiPaymentSchedule.js';

test('monthly due dates clamp the configured day to the last day of the month', () => {
  assert.equal(getMonthlyPaymentDueDate('2027-02-01T00:00:00.000Z', 30).toISOString(), '2027-02-28T00:00:00.000Z');
  assert.equal(getMonthlyPaymentDueDate('2028-02-01T00:00:00.000Z', 30).toISOString(), '2028-02-29T00:00:00.000Z');
  assert.equal(getMonthlyPaymentDueDate('2027-04-01T00:00:00.000Z', 31).toISOString(), '2027-04-30T00:00:00.000Z');
});

test('late fees begin the day after the due date and accrue per Cameroon calendar day', () => {
  const dueDate = new Date('2027-01-30T00:00:00.000Z');
  assert.equal(calculateLateFee(dueDate, new Date('2027-01-30T22:00:00.000Z'), 500), 0);
  assert.equal(calculateLateFee(dueDate, new Date('2027-01-31T12:00:00.000Z'), 500), 500);
  assert.equal(calculateLateFee(dueDate, new Date('2027-02-02T12:00:00.000Z'), 500), 1500);
  assert.equal(calculateLateFee(dueDate, new Date('2027-02-02T12:00:00.000Z'), 500, 1), 1000);
});

test('reconciliation pre-creates each participant’s installments without a fake recorder', async () => {
  let createdOperations = [];
  const policy = { dueDay: 30, dailyLateFee: 500, graceDays: 0 };
  await reconcileJangiPaymentSchedule({
    cycles: {
      find: async () => [{
        _id: 'cycle-id',
        startDate: new Date('2027-01-15T00:00:00.000Z'),
        durationMonths: 6,
        participants: ['member-id'],
      }],
    },
    memberships: {
      find: () => ({
        populate: async () => [{ user: 'member-id', plan: { monthlyAmount: 7000 } }],
      }),
    },
    contributions: {
      bulkWrite: async (operations) => { createdOperations = operations; },
      find: async () => [],
    },
    settings: { findOne: async () => ({ value: policy }) },
    now: new Date('2027-01-01T12:00:00.000Z'),
  });

  assert.equal(createdOperations.length, 6);
  assert.equal(createdOperations[0].updateOne.update.$setOnInsert.expectedAmount, 7000);
  assert.equal(createdOperations[0].updateOne.update.$setOnInsert.dueDate.toISOString(), '2027-01-30T00:00:00.000Z');
  assert.equal('recordedBy' in createdOperations[0].updateOne.update.$setOnInsert, false);
});

test('Jangi sends each member an email and push reminder once on the monthly due date', async () => {
  const reminders = [];
  const pushReminders = [];
  const notifications = [];
  const reminderClaims = new Set();
  const contribution = {
    _id: 'contribution-id',
    member: 'member-id',
    month: new Date('2027-01-01T00:00:00.000Z'),
    dueDate: new Date('2027-01-30T00:00:00.000Z'),
    expectedAmount: 7000,
    status: 'pending',
  };
  const contributions = {
    bulkWrite: async () => {},
    find: async () => [contribution],
    updateOne: async (filter, update) => {
      if (update.$set?.dueReminderSentAt) {
        if (reminderClaims.has(filter._id)) return { matchedCount: 0 };
        reminderClaims.add(filter._id);
      }
      if (update.$unset?.dueReminderSentAt) reminderClaims.delete(filter._id);
      return { matchedCount: 1 };
    },
  };
  const options = {
    cycles: {
      find: async () => [{
        _id: 'cycle-id',
        name: 'Jangi Cycle',
        startDate: new Date('2027-01-01T00:00:00.000Z'),
        durationMonths: 1,
        participants: ['member-id'],
      }],
    },
    memberships: {
      find: () => ({ populate: async () => [{ user: 'member-id', plan: { monthlyAmount: 7000 } }] }),
    },
    contributions,
    settings: { findOne: async () => ({ value: { dueDay: 30, dailyLateFee: 500, graceDays: 0 } }) },
    notifyMemberEmail: async (notification) => { reminders.push(notification); },
    notifications: {
      async create(notification) {
        const saved = { ...notification, _id: `notification-${notifications.length}` };
        notifications.push(saved);
        return saved;
      },
    },
    notifyMemberPush: async (notification) => {
      pushReminders.push(notification);
      return { acceptedRecipientIds: new Set(['member-id']) };
    },
    now: new Date('2027-01-30T12:00:00.000Z'),
  };

  await reconcileJangiPaymentSchedule(options);
  await reconcileJangiPaymentSchedule(options);

  assert.equal(reminders.length, 1);
  assert.equal(pushReminders.length, 1);
  assert.equal(notifications.length, 1);
  assert.equal(notifications[0].type, 'jangi_contribution_due');
  assert.equal(notifications[0].data.url, '/jangi');
  assert.deepEqual(reminders[0].recipientIds, ['member-id']);
  assert.match(reminders[0].message, /7,000 FCFA is due today/);
});
