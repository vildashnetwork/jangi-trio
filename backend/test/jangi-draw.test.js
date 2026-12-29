import test from 'node:test';
import assert from 'node:assert/strict';
import { assignJangiDrawPosition } from '../src/services/jangiDraw.js';

function fakeCycles(participants) {
  const stored = {
    _id: 'cycle-id',
    __v: 0,
    status: 'active',
    rosterLockedAt: new Date('2026-01-01T00:00:00.000Z'),
    participants,
    drawResults: [],
  };
  const snapshot = () => ({ ...stored, participants: [...stored.participants], drawResults: stored.drawResults.map((item) => ({ ...item })) });

  return {
    stored,
    findById: async (id) => (id === stored._id ? snapshot() : null),
    findOneAndUpdate: async (filter, update) => {
      if (filter.__v !== stored.__v || filter.status !== stored.status || !stored.participants.includes(filter.participants)) return null;
      if (stored.drawResults.some((result) => result.member === filter.participants)) return null;
      if (stored.drawResults.some((result) => result.position === update.$push.drawResults.position)) return null;
      stored.drawResults.push(update.$push.drawResults);
      stored.__v += update.$inc.__v;
      return snapshot();
    },
  };
}

test('Jangi member draws are unique under concurrent taps and retries return the same position', async () => {
  const cycles = fakeCycles(['member-a', 'member-b']);
  const [first, second] = await Promise.all(['member-a', 'member-b'].map((memberId) => assignJangiDrawPosition({
    cycles,
    cycleId: 'cycle-id',
    memberId,
    randomIntValue: () => 0,
  })));

  assert.deepEqual([first.position, second.position].sort(), [1, 2]);
  const retry = await assignJangiDrawPosition({
    cycles,
    cycleId: 'cycle-id',
    memberId: 'member-a',
    randomIntValue: () => 0,
  });
  assert.equal(retry.position, first.position);
  assert.equal(retry.alreadyDrawn, true);
  assert.equal(cycles.stored.drawResults.length, 2);
});

test('Jangi draw refuses members outside a locked roster', async () => {
  const cycles = fakeCycles(['member-a']);
  await assert.rejects(
    assignJangiDrawPosition({ cycles, cycleId: 'cycle-id', memberId: 'outsider' }),
    /not in this Jangi roster/,
  );
});

test('Jangi draw remains closed until the cycle is active', async () => {
  const cycles = fakeCycles(['member-a']);
  cycles.stored.status = 'planned';
  await assert.rejects(
    assignJangiDrawPosition({ cycles, cycleId: 'cycle-id', memberId: 'member-a' }),
    /opens after the cycle is activated/,
  );
  assert.equal(cycles.stored.drawResults.length, 0);
});
