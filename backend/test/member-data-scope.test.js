import test from 'node:test';
import assert from 'node:assert/strict';
import { getMemberDataFilter } from '../src/services/memberDataScope.js';
import { ensureAdminJangiMemberships } from '../src/services/bootstrapAdmin.js';

test('admin member screens stay personal unless they explicitly request the admin-wide scope', () => {
  const admin = { _id: 'admin-id', permissions: ['*'] };
  assert.deepEqual(getMemberDataFilter(admin, undefined, 'payments:verify'), { member: 'admin-id' });
  assert.deepEqual(getMemberDataFilter(admin, 'all', 'payments:verify'), {});
  assert.deepEqual(getMemberDataFilter(
    { _id: 'keeper-id', permissions: ['payments:verify'] },
    'all',
    'payments:verify',
  ), {});
  assert.throws(
    () => getMemberDataFilter({ _id: 'member-id', permissions: [] }, 'all', 'payments:verify'),
    /not allowed to view other members/,
  );
});

test('admin Jangi membership defaults to Full Name and preserves an existing plan choice', async () => {
  const adminWithoutPlan = { _id: 'admin-full' };
  const adminWithPlan = {
    _id: 'admin-existing',
    plan: 'half-plan',
    status: 'pending',
    save: async () => {},
  };
  const created = [];
  await ensureAdminJangiMemberships({
    users: { find: async () => [adminWithoutPlan, adminWithPlan] },
    plans: { findOne: async () => ({ _id: 'full-plan' }) },
    memberships: {
      findOne: async ({ user }) => user === adminWithPlan._id ? adminWithPlan : null,
      create: async (membership) => { created.push(membership); },
    },
  });

  assert.equal(created[0].plan, 'full-plan');
  assert.equal(created[0].status, 'approved');
  assert.equal(adminWithPlan.plan, 'half-plan');
  assert.equal(adminWithPlan.status, 'approved');
});
