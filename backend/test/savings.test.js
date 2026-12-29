import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canIssueSavingsPayout,
  isSavingsDepositReviewable,
} from '../src/routes/savings.js';

test('only pending savings deposits can be reviewed', () => {
  assert.equal(isSavingsDepositReviewable({ type: 'deposit', status: 'pending' }), true);
  assert.equal(isSavingsDepositReviewable({ type: 'deposit', status: 'confirmed' }), false);
  assert.equal(isSavingsDepositReviewable({ type: 'withdrawal', status: 'pending' }), false);
});

test('savings payouts must be positive whole FCFA and no greater than the balance', () => {
  assert.equal(canIssueSavingsPayout(42000, 42000), true);
  assert.equal(canIssueSavingsPayout(42000, 14000), true);
  assert.equal(canIssueSavingsPayout(42000, 42001), false);
  assert.equal(canIssueSavingsPayout(42000, 0), false);
  assert.equal(canIssueSavingsPayout(42000, 1.5), false);
  assert.equal(canIssueSavingsPayout(Number.MAX_SAFE_INTEGER + 1, Number.MAX_SAFE_INTEGER + 1), false);
});
