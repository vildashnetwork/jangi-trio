import { randomInt } from 'node:crypto';
import { AppError } from '../middleware/errors.js';

const idOf = (value) => String(value?._id || value);

function assertCanDraw(cycle, memberId) {
  if (cycle.status !== 'active') throw new AppError(409, 'The payout draw opens after the cycle is activated');
  if (!cycle.rosterLockedAt) throw new AppError(409, 'The admin must lock the roster before members can draw');
  if (!cycle.participants.some((member) => idOf(member) === String(memberId))) {
    throw new AppError(403, 'You are not in this Jangi roster');
  }
}

function drawState(cycle, result, values = {}) {
  return {
    position: result.position,
    drawnAt: result.drawnAt,
    attempts: result.attempts ?? 1,
    finalized: Boolean(result.finalized),
    cycleId: cycle._id,
    ...values,
  };
}

const rulesVersionOf = (cycle) => cycle.drawRulesVersion || 1;

export async function assignJangiDrawPosition({
  cycles,
  cycleId,
  memberId,
  reroll = false,
  randomIntValue = randomInt,
  now = () => new Date(),
}) {
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const cycle = await cycles.findById(cycleId);
    if (!cycle) throw new AppError(404, 'Cycle not found');
    assertCanDraw(cycle, memberId);

    const previousDraw = cycle.drawResults.find((result) => idOf(result.member) === String(memberId));
    if (previousDraw) {
      const attempts = previousDraw.attempts ?? 1;
      const finalized = rulesVersionOf(cycle) < 2 || Boolean(previousDraw.finalized) || attempts >= 2;
      if (!reroll || finalized) {
        return drawState(cycle, previousDraw, { alreadyDrawn: true, finalized });
      }

      const usedByOthers = new Set(cycle.drawResults
        .filter((result) => idOf(result.member) !== String(memberId))
        .map((result) => result.position));
      const availablePositions = Array.from({ length: cycle.participants.length }, (_, index) => index + 1)
        .filter((position) => position !== previousDraw.position && !usedByOthers.has(position));
      if (!availablePositions.length) {
        return drawState(cycle, previousDraw, { alreadyDrawn: true, finalized: false, noAlternate: true });
      }

      const position = availablePositions[randomIntValue(availablePositions.length)];
      const drawnAt = now();
      const updated = await cycles.findOneAndUpdate(
        {
          _id: cycle._id,
          __v: cycle.__v,
          status: 'active',
          drawRulesVersion: 2,
          rosterLockedAt: { $exists: true, $ne: null },
          participants: memberId,
          $and: [
            { drawResults: { $elemMatch: { member: memberId, attempts: 1, finalized: false } } },
            { 'drawResults.position': { $ne: position } },
          ],
        },
        {
          $set: {
            'drawResults.$[draw].position': position,
            'drawResults.$[draw].drawnAt': drawnAt,
            'drawResults.$[draw].attempts': 2,
            'drawResults.$[draw].finalized': true,
            'drawResults.$[draw].finalizedAt': drawnAt,
          },
          $inc: { __v: 1 },
        },
        { new: true, arrayFilters: [{ 'draw.member': memberId, 'draw.attempts': 1, 'draw.finalized': false }] },
      );
      if (updated) return drawState(updated, updated.drawResults.find((result) => idOf(result.member) === String(memberId)), { rerolled: true });
      continue;
    }

    if (rulesVersionOf(cycle) < 2 && cycle.drawResults.length) {
      throw new AppError(409, 'The admin must reset existing positions before this cycle can use two chances');
    }

    const usedPositions = new Set(cycle.drawResults.map((result) => result.position));
    const availablePositions = Array.from({ length: cycle.participants.length }, (_, index) => index + 1)
      .filter((position) => !usedPositions.has(position));
    if (!availablePositions.length) throw new AppError(409, 'Every payout position has already been drawn');

    const position = availablePositions[randomIntValue(availablePositions.length)];
    const drawnAt = now();
    const updated = await cycles.findOneAndUpdate(
      {
        _id: cycle._id,
        __v: cycle.__v,
        status: 'active',
        rosterLockedAt: { $exists: true, $ne: null },
        participants: memberId,
        'drawResults.member': { $ne: memberId },
      },
      {
        $push: { drawResults: { member: memberId, position, drawnAt, attempts: 1, finalized: false } },
        $set: { drawRulesVersion: 2 },
        $inc: { __v: 1 },
      },
      { new: true },
    );
    if (updated) {
      return drawState(updated, updated.drawResults.find((result) => idOf(result.member) === String(memberId)), { alreadyDrawn: false });
    }
  }

  throw new AppError(409, 'Another member draw is in progress. Please try again.');
}

export async function finalizeJangiDrawPosition({ cycles, cycleId, memberId, now = () => new Date() }) {
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const cycle = await cycles.findById(cycleId);
    if (!cycle) throw new AppError(404, 'Cycle not found');
    assertCanDraw(cycle, memberId);

    const draw = cycle.drawResults.find((result) => idOf(result.member) === String(memberId));
    if (!draw) throw new AppError(409, 'Shuffle once before keeping a position');
    const attempts = draw.attempts ?? 1;
    if (rulesVersionOf(cycle) < 2 || draw.finalized || attempts >= 2) {
      return drawState(cycle, draw, { alreadyFinalized: true });
    }

    const finalizedAt = now();
    const updated = await cycles.findOneAndUpdate(
      {
        _id: cycle._id,
        __v: cycle.__v,
        status: 'active',
        drawRulesVersion: 2,
        rosterLockedAt: { $exists: true, $ne: null },
        participants: memberId,
        drawResults: { $elemMatch: { member: memberId, attempts: 1, finalized: false } },
      },
      {
        $set: {
          'drawResults.$[draw].finalized': true,
          'drawResults.$[draw].finalizedAt': finalizedAt,
        },
        $inc: { __v: 1 },
      },
      { new: true, arrayFilters: [{ 'draw.member': memberId, 'draw.attempts': 1, 'draw.finalized': false }] },
    );
    if (updated) {
      return drawState(updated, updated.drawResults.find((result) => idOf(result.member) === String(memberId)), { alreadyFinalized: false });
    }
  }

  throw new AppError(409, 'Another draw update is in progress. Please try again.');
}
