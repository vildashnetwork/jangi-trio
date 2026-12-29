import test from 'node:test';
import assert from 'node:assert/strict';
import { assignJangiDrawPosition, finalizeJangiDrawPosition } from '../src/services/jangiDraw.js';

function fakeCycles(participants) {
  const stored = {
    _id: 'cycle-id',
    __v: 0,
    status: 'active',
    rosterLockedAt: new Date('2026-01-01T00:00:00.000Z'),
    participants,
    drawRulesVersion: 2,
    drawResults: [],
  };
  const snapshot = () => ({ ...stored, participants: [...stored.participants], drawResults: stored.drawResults.map((item) => ({ ...item })) });

  return {
    stored,
    findById: async (id) => (id === stored._id ? snapshot() : null),
    findOneAndUpdate: async (filter, update) => {
      if (filter.__v !== stored.__v || filter.status !== stored.status || !stored.participants.includes(filter.participants)) return null;
      if (update.$push) {
        if (stored.drawResults.some((result) => result.member === filter.participants)) return null;
        if (stored.drawResults.some((result) => result.position === update.$push.drawResults.position)) return null;
        stored.drawResults.push(update.$push.drawResults);
      } else {
        const result = stored.drawResults.find((item) => item.member === filter.participants);
        if (!result || result.attempts !== 1 || result.finalized) return null;
        if (update.$set['drawResults.$[draw].position'] !== undefined) {
          const position = update.$set['drawResults.$[draw].position'];
          if (stored.drawResults.some((item) => item.member !== result.member && item.position === position)) return null;
          result.position = position;
          result.drawnAt = update.$set['drawResults.$[draw].drawnAt'];
          result.attempts = update.$set['drawResults.$[draw].attempts'];
        }
        result.finalized = update.$set['drawResults.$[draw].finalized'];
        result.finalizedAt = update.$set['drawResults.$[draw].finalizedAt'];
      }
      if (update.$set?.drawRulesVersion) stored.drawRulesVersion = update.$set.drawRulesVersion;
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
  assert.equal(retry.finalized, false);
  assert.equal(cycles.stored.drawResults.length, 2);
});

test('Jangi member can reroll once to an unused position and the reroll is final', async () => {
  const cycles = fakeCycles(['member-a', 'member-b', 'member-c']);
  const first = await assignJangiDrawPosition({ cycles, cycleId: 'cycle-id', memberId: 'member-a', randomIntValue: () => 0 });
  const rerolled = await assignJangiDrawPosition({
    cycles,
    cycleId: 'cycle-id',
    memberId: 'member-a',
    reroll: true,
    randomIntValue: () => 0,
  });

  assert.equal(first.position, 1);
  assert.equal(rerolled.position, 2);
  assert.equal(rerolled.attempts, 2);
  assert.equal(rerolled.finalized, true);
  assert.equal(new Set(cycles.stored.drawResults.map((draw) => draw.position)).size, cycles.stored.drawResults.length);
  const retry = await assignJangiDrawPosition({
    cycles,
    cycleId: 'cycle-id',
    memberId: 'member-a',
    reroll: true,
  });
  assert.equal(retry.position, 2);
  assert.equal(retry.alreadyDrawn, true);
});

test('Jangi member can keep the first position and cannot reroll afterward', async () => {
  const cycles = fakeCycles(['member-a', 'member-b']);
  const first = await assignJangiDrawPosition({ cycles, cycleId: 'cycle-id', memberId: 'member-a', randomIntValue: () => 0 });
  const kept = await finalizeJangiDrawPosition({ cycles, cycleId: 'cycle-id', memberId: 'member-a' });
  const reroll = await assignJangiDrawPosition({
    cycles,
    cycleId: 'cycle-id',
    memberId: 'member-a',
    reroll: true,
  });

  assert.equal(kept.position, first.position);
  assert.equal(kept.finalized, true);
  assert.equal(reroll.position, first.position);
  assert.equal(reroll.finalized, true);
  assert.equal(cycles.stored.drawResults[0].attempts, 1);
});

test('Jangi member keeps the provisional position when no unused reroll position exists', async () => {
  const cycles = fakeCycles(['member-a']);
  await assignJangiDrawPosition({ cycles, cycleId: 'cycle-id', memberId: 'member-a', randomIntValue: () => 0 });
  const reroll = await assignJangiDrawPosition({
    cycles,
    cycleId: 'cycle-id',
    memberId: 'member-a',
    reroll: true,
  });

  assert.equal(reroll.noAlternate, true);
  assert.equal(reroll.position, 1);
  assert.equal(reroll.finalized, false);
  const kept = await finalizeJangiDrawPosition({ cycles, cycleId: 'cycle-id', memberId: 'member-a' });
  assert.equal(kept.position, 1);
  assert.equal(kept.finalized, true);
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
