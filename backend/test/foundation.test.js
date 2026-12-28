import test from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { createApp } from '../src/app.js';
import { requireAuth, requirePermission } from '../src/middleware/auth.js';
import JangiPlan from '../src/models/JangiPlan.js';

const secret = 'x'.repeat(32);
const req = () => ({ headers: { authorization: `Bearer ${jwt.sign({ sub: '1' }, secret)}` } });

test('health and 404', async () => {
  const server = createApp({ NODE_ENV: 'test', CORS_ORIGIN: 'http://a' }).listen(0);
  const url = `http://localhost:${server.address().port}`;
  assert.equal((await fetch(`${url}/api/health`)).status, 200);
  assert.equal((await fetch(`${url}/nope`)).status, 404);
  server.close();
});

test('auth rejects missing token and unapproved members', async () => {
  const pending = requireAuth(secret, async () => ({ status: 'pending' }));
  await assert.rejects(pending({ headers: {} }, {}, () => {}), { status: 401 });
  await assert.rejects(pending(req(), {}, () => {}), { status: 403 });
});

test('permission is enforced', () => {
  assert.throws(() => requirePermission('payments:verify')({ user: { permissions: [] } }, {}, () => {}), { status: 403 });
});

test('plan totals and whole FCFA', () => {
  const base = { code: 'FULL', name: 'Full name', durationMonths: 6, payoutEveryMonths: 3 };
  assert.equal(new JangiPlan({ ...base, monthlyAmount: 14000 }).totalContribution, 84000);
  assert.ok(new JangiPlan({ ...base, monthlyAmount: 0.5 }).validateSync());
});
