import test from 'node:test';
import assert from 'node:assert/strict';
import { getCurrentJangiCycle } from '../src/services/currentJangiCycle.js';

test('the admin-selected planned cycle is returned for member viewing', async () => {
  const planned = { _id: 'planned-id', status: 'planned' };
  const result = await getCurrentJangiCycle({
    settings: { findOne: async () => ({ value: 'planned-id' }) },
    cycles: {
      findById: async (id) => (id === planned._id ? planned : null),
      findOne: () => { throw new Error('Should not fall back when a valid cycle is selected'); },
    },
  });
  assert.equal(result, planned);
});

test('an invalid saved selection falls back to the latest active cycle', async () => {
  const active = { _id: 'active-id', status: 'active' };
  const result = await getCurrentJangiCycle({
    settings: { findOne: async () => ({ value: 'missing-id' }) },
    cycles: {
      findById: async () => null,
      findOne: (filter) => ({
        sort: (sort) => {
          assert.deepEqual(filter, { status: 'active' });
          assert.deepEqual(sort, { startDate: -1 });
          return active;
        },
      }),
    },
  });
  assert.equal(result, active);
});
