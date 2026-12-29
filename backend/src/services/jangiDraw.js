import { randomInt } from 'node:crypto';
import { AppError } from '../middleware/errors.js';

const idOf = (value) => String(value?._id || value);

export async function assignJangiDrawPosition({ cycles, cycleId, memberId, randomIntValue = randomInt, now = () => new Date() }) {
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const cycle = await cycles.findById(cycleId);
    if (!cycle) throw new AppError(404, 'Cycle not found');
    if (!['planned', 'active'].includes(cycle.status)) throw new AppError(409, 'The payout draw is closed');
    if (!cycle.rosterLockedAt) throw new AppError(409, 'The admin must lock the roster before members can draw');
    if (!cycle.participants.some((member) => idOf(member) === String(memberId))) {
      throw new AppError(403, 'You are not in this Jangi roster');
    }

    const previousDraw = cycle.drawResults.find((result) => idOf(result.member) === String(memberId));
    if (previousDraw) return { position: previousDraw.position, drawnAt: previousDraw.drawnAt, cycleId: cycle._id, alreadyDrawn: true };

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
        status: { $in: ['planned', 'active'] },
        rosterLockedAt: { $exists: true, $ne: null },
        participants: memberId,
        'drawResults.member': { $ne: memberId },
      },
      { $push: { drawResults: { member: memberId, position, drawnAt } }, $inc: { __v: 1 } },
      { new: true },
    );
    if (updated) return { position, drawnAt, cycleId: cycle._id, alreadyDrawn: false };
  }

  throw new AppError(409, 'Another member draw is in progress. Please try again.');
}
