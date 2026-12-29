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
