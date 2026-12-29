import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import Payout from '../src/models/Payout.js';
import {
  isPayoutDateReached,
  matchesFinalizedJangiDraw,
  buildAutomaticJangiPayoutSchedule,
  nextJangiPayoutPosition,
} from '../src/routes/payouts.js';

test('Jangi payout scheduling follows only the member’s finalized draw position', () => {
  const memberId = new mongoose.Types.ObjectId().toString();
  const cycle = {
    drawRulesVersion: 2,
    drawResults: [{ member: new mongoose.Types.ObjectId(memberId), position: 1, attempts: 1, finalized: false }],
  };

  assert.equal(matchesFinalizedJangiDraw(cycle, memberId, 1), false);
  cycle.drawResults[0].finalized = true;
  assert.equal(matchesFinalizedJangiDraw(cycle, memberId, 1), true);
  assert.equal(matchesFinalizedJangiDraw(cycle, memberId, 2), false);
  assert.equal(matchesFinalizedJangiDraw({
    drawRulesVersion: 1,
    drawResults: [{ member: memberId, position: 1 }],
  }, memberId, 1), true);
});

test('payout confirmation is unavailable until its scheduled date', () => {
  const now = new Date('2026-12-29T10:00:00.000Z');

  assert.equal(isPayoutDateReached({ scheduledDate: new Date('2026-12-30T00:00:00.000Z') }, now), false);
  assert.equal(isPayoutDateReached({ scheduledDate: new Date('2026-12-29T09:00:00.000Z') }, now), true);
  assert.equal(isPayoutDateReached({}, now), true);
});

test('Jangi payouts advance in position order only after the prior payout is disbursed', () => {
  const memberIds = Array.from({ length: 3 }, () => new mongoose.Types.ObjectId());
  const cycle = {
    participants: memberIds,
    drawResults: [
      { member: memberIds[1], position: 2 },
      { member: memberIds[2], position: 3 },
    ],
  };

  assert.equal(nextJangiPayoutPosition(cycle), 1);
  cycle.drawResults.push({ member: memberIds[0], position: 1 });
  assert.equal(nextJangiPayoutPosition(cycle), 1);
  assert.equal(nextJangiPayoutPosition(cycle, [{ member: memberIds[0], status: 'scheduled' }]), 1);
  assert.equal(nextJangiPayoutPosition(cycle, [{ member: memberIds[0], status: 'disbursed' }]), 2);
  assert.equal(nextJangiPayoutPosition(cycle, [
    { member: memberIds[0], status: 'disbursed' },
    { member: memberIds[1], status: 'disbursed' },
  ]), 3);
  assert.equal(nextJangiPayoutPosition(cycle, memberIds.map((member) => ({ member, status: 'disbursed' }))), null);
});

test('automatic Jangi payouts use plan totals and space each plan group by draw position', () => {
  const memberIds = Array.from({ length: 4 }, () => new mongoose.Types.ObjectId());
  const cycle = {
    startDate: new Date('2026-01-31T00:00:00.000Z'),
    durationMonths: 6,
    drawResults: memberIds.map((member, index) => ({ member, position: index + 1 })),
  };
  const planByMember = new Map([
    [String(memberIds[0]), { code: 'FULL', monthlyAmount: 14000 }],
    [String(memberIds[1]), { code: 'HALF', monthlyAmount: 7000 }],
    [String(memberIds[2]), { code: 'FULL', monthlyAmount: 14000 }],
    [String(memberIds[3]), { code: 'HALF', monthlyAmount: 7000 }],
  ]);

  assert.deepEqual(buildAutomaticJangiPayoutSchedule(cycle, planByMember).map((item) => ({
    member: item.member,
    position: item.position,
    amount: item.amount,
    scheduledDate: item.scheduledDate.toISOString(),
  })), [
    { member: String(memberIds[0]), position: 1, amount: 84000, scheduledDate: '2026-04-30T00:00:00.000Z' },
    { member: String(memberIds[1]), position: 2, amount: 42000, scheduledDate: '2026-04-30T00:00:00.000Z' },
    { member: String(memberIds[2]), position: 3, amount: 84000, scheduledDate: '2026-07-31T00:00:00.000Z' },
    { member: String(memberIds[3]), position: 4, amount: 42000, scheduledDate: '2026-07-31T00:00:00.000Z' },
  ]);
});

test('Jangi draw payouts can be stored without a ballot while legacy ballot payouts remain valid', () => {
  const ids = { member: new mongoose.Types.ObjectId(), cycle: new mongoose.Types.ObjectId() };
  const drawPayout = new Payout({ ...ids, position: 1, amount: 1000, scheduledDate: new Date() });
  const ballotPayout = new Payout({
    ...ids,
    ballot: new mongoose.Types.ObjectId(),
    position: 1,
    amount: 1000,
  });

  assert.equal(drawPayout.validateSync(), undefined);
  assert.equal(ballotPayout.validateSync(), undefined);
});
