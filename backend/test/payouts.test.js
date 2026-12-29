import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import Payout from '../src/models/Payout.js';
import { isPayoutDateReached, matchesFinalizedJangiDraw } from '../src/routes/payouts.js';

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
