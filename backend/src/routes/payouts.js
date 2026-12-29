import { Router } from 'express';
import { z } from 'zod';
import Payout from '../models/Payout.js';
import Ballot from '../models/Ballot.js';
import JangiCycle from '../models/JangiCycle.js';
import Membership from '../models/Membership.js';
import AuditLog from '../models/AuditLog.js';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import { AppError } from '../middleware/errors.js';

export function matchesFinalizedJangiDraw(cycle, memberId, position) {
  const draw = cycle?.drawResults?.find((item) => String(item.member?._id || item.member) === String(memberId));
  if (!draw || draw.position !== position) return false;
  return (cycle.drawRulesVersion || 1) < 2 || Boolean(draw.finalized) || (draw.attempts || 1) >= 2;
}

export function isPayoutDateReached(payout, now = new Date()) {
  return !payout.scheduledDate || new Date(payout.scheduledDate) <= now;
}

export function nextJangiPayoutPosition(cycle, payouts = []) {
  const payoutByMember = new Map(payouts.map((payout) => [
    String(payout.member?._id || payout.member),
    payout,
  ]));
  const drawByPosition = new Map((cycle?.drawResults || []).map((draw) => [draw.position, draw]));

  for (let position = 1; position <= (cycle?.participants?.length || 0); position += 1) {
    const draw = drawByPosition.get(position);
    if (!draw) return position;
    const payout = payoutByMember.get(String(draw.member?._id || draw.member));
    if (payout?.status !== 'disbursed') return position;
  }
  return null;
}

function addCalendarMonths(date, months) {
  const result = new Date(date);
  const day = result.getUTCDate();
  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() + months);
  const daysInMonth = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate();
  result.setUTCDate(Math.min(day, daysInMonth));
  return result;
}

function addFractionalMonths(date, months) {
  const wholeMonths = Math.floor(months);
  const fraction = months - wholeMonths;
  const wholeDate = addCalendarMonths(date, wholeMonths);
  if (!fraction) return wholeDate;
  const nextDate = addCalendarMonths(date, wholeMonths + 1);
  return new Date(wholeDate.getTime() + Math.round((nextDate.getTime() - wholeDate.getTime()) * fraction));
}

export function buildAutomaticJangiPayoutSchedule(cycle, planByMember) {
  const startDate = new Date(cycle.startDate);
  const durationMonths = cycle.durationMonths;
  if (!Number.isFinite(startDate.getTime()) || !Number.isInteger(durationMonths) || durationMonths < 1) {
    throw new AppError(400, 'Cycle dates and duration are required to generate a payout schedule');
  }

  const draws = [...cycle.drawResults].sort((a, b) => a.position - b.position);
  const groups = new Map();
  for (const draw of draws) {
    const memberId = String(draw.member?._id || draw.member);
    const plan = planByMember.get(memberId);
    if (!plan) throw new AppError(400, 'Every cycle member must have a Jangi plan before payouts can be scheduled');
    if (!['FULL', 'HALF'].includes(plan.code)) {
      throw new AppError(400, `Unsupported Jangi plan for payout member at position ${draw.position}`);
    }
    if (!Number.isSafeInteger(plan.monthlyAmount) || plan.monthlyAmount <= 0) {
      throw new AppError(400, `Invalid monthly amount for payout member at position ${draw.position}`);
    }
    const group = groups.get(plan.code) || [];
    group.push({ draw, memberId, plan });
    groups.set(plan.code, group);
  }

  return [...groups.values()].flatMap((group) => group.map(({ draw, memberId, plan }, index) => {
    const amount = plan.monthlyAmount * durationMonths;
    if (!Number.isSafeInteger(amount) || amount <= 0) {
      throw new AppError(400, `Invalid payout amount for member at position ${draw.position}`);
    }
    return {
      member: memberId,
      position: draw.position,
      amount,
      scheduledDate: addFractionalMonths(startDate, (durationMonths * (index + 1)) / group.length),
    };
  })).sort((a, b) => a.position - b.position);
}

function matchesAutomaticSchedule(payouts, schedule) {
  const expectedByMember = new Map(schedule.map((item) => [item.member, item]));
  return payouts.length <= schedule.length && payouts.every((payout) => {
    const expected = expectedByMember.get(String(payout.member?._id || payout.member));
    return expected
      && !payout.ballot
      && payout.position === expected.position
      && payout.amount === expected.amount
      && new Date(payout.scheduledDate).getTime() === expected.scheduledDate.getTime();
  });
}

export function createPayoutRouter(env) {
  const router = Router();
  const auth = requireAuth(env.JWT_ACCESS_SECRET, (id) => import('../models/User.js').then(({ default: User }) => User.findById(id)));
  router.use(auth);

  router.get('/', async (req, res) => {
    const filter = req.user.permissions.includes('payouts:manage') || req.user.permissions.includes('*')
      ? {}
      : { member: req.user._id };
    if (req.query.cycleId !== undefined) {
      const parsed = z.string().regex(/^[\da-f]{24}$/i, 'Invalid cycle ID').safeParse(req.query.cycleId);
      if (!parsed.success) throw new AppError(400, parsed.error.issues[0].message);
      filter.cycle = parsed.data;
    }
    res.json(await Payout.find(filter)
      .sort({ scheduledDate: 1, position: 1 })
      .populate('member', 'name email')
      .populate('cycle', 'name status')
      .populate('ballot', 'name status')
      .populate('approvedBy disbursedBy', 'name email'));
  });

  router.post('/', requirePermission('payouts:manage'), async (req, res) => {
    const parsed = z.object({
      ballotId: z.string().optional(),
      memberId: z.string(),
      cycleId: z.string(),
      position: z.number().int().positive(),
      amount: z.number().int().positive(),
      scheduledDate: z.coerce.date().optional(),
    }).safeParse(req.body);
    if (!parsed.success) throw new AppError(400, parsed.error.issues[0].message);
    if (!parsed.data.ballotId && !parsed.data.scheduledDate) {
      throw new AppError(400, 'A scheduled date is required for Jangi draw payouts');
    }
    const cycle = await JangiCycle.findById(parsed.data.cycleId);
    if (!cycle) throw new AppError(404, 'Cycle not found');
    if (!['active', 'completed'].includes(cycle.status)) throw new AppError(409, 'Payouts can only be scheduled for an active or completed cycle');
    if (await Payout.exists({ cycle: cycle._id, member: parsed.data.memberId })) {
      throw new AppError(409, 'A payout is already scheduled for this member in this cycle');
    }

    let ballotId;
    if (parsed.data.ballotId) {
      const ballot = await Ballot.findById(parsed.data.ballotId);
      if (!ballot || ballot.status !== 'locked' || String(ballot.cycle) !== String(cycle._id)) {
        throw new AppError(409, 'Payout requires a locked ballot for this cycle');
      }
      const result = ballot.results.find((item) => String(item.member) === parsed.data.memberId);
      if (!result || result.position !== parsed.data.position) {
        throw new AppError(400, 'Payout position does not match the locked ballot');
      }
      ballotId = ballot._id;
    } else {
      if (!matchesFinalizedJangiDraw(cycle, parsed.data.memberId, parsed.data.position)) {
        throw new AppError(409, 'Payout position must match the member’s finalized Jangi draw');
      }
      const existingPayouts = await Payout.find({ cycle: cycle._id }).select('member status').lean();
      const nextPosition = nextJangiPayoutPosition(cycle, existingPayouts);
      if (parsed.data.position !== nextPosition) {
        throw new AppError(409, `Complete payout position ${nextPosition || '1'} before scheduling another member`);
      }
    }

    let payout;
    try {
      payout = await Payout.create({
        member: parsed.data.memberId,
        cycle: parsed.data.cycleId,
        ...(ballotId ? { ballot: ballotId } : {}),
        position: parsed.data.position,
        amount: parsed.data.amount,
        scheduledDate: parsed.data.scheduledDate,
      });
    } catch (error) {
      if (error?.code === 11000) throw new AppError(409, 'A payout is already scheduled for this member in this cycle');
      throw error;
    }
    await AuditLog.create({ actor: req.user._id, action: 'payout.schedule', entityType: 'Payout', entityId: payout._id, after: payout.toObject(), ip: req.ip });
    res.status(201).json(payout);
  });

  router.post('/auto-schedule', requirePermission('payouts:manage'), async (req, res) => {
    const parsed = z.object({ cycleId: z.string().regex(/^[\da-f]{24}$/i, 'Invalid cycle ID') }).safeParse(req.body);
    if (!parsed.success) throw new AppError(400, parsed.error.issues[0].message);
    const cycle = await JangiCycle.findById(parsed.data.cycleId);
    if (!cycle) throw new AppError(404, 'Cycle not found');
    if (!['active', 'completed'].includes(cycle.status)) {
      throw new AppError(409, 'Payouts can only be scheduled for an active or completed cycle');
    }
    const participantIds = new Set(cycle.participants.map((member) => String(member)));
    const drawnMemberIds = new Set(cycle.drawResults.map((draw) => String(draw.member?._id || draw.member)));
    const drawnPositions = new Set(cycle.drawResults.map((draw) => draw.position));
    if (cycle.drawResults.length !== cycle.participants.length
      || participantIds.size !== cycle.participants.length
      || drawnMemberIds.size !== cycle.participants.length
      || [...drawnMemberIds].some((memberId) => !participantIds.has(memberId))
      || [...drawnPositions].some((position) => position < 1 || position > cycle.participants.length)
      || cycle.drawResults.some((draw) => !matchesFinalizedJangiDraw(cycle, draw.member, draw.position))
      || drawnPositions.size !== cycle.participants.length) {
      throw new AppError(409, 'Every cycle member must have a finalized draw position before payouts can be scheduled');
    }

    const memberships = await Membership.find({ user: { $in: cycle.participants } }).populate('plan');
    const planByMember = new Map(memberships
      .filter((membership) => membership.plan)
      .map((membership) => [String(membership.user), membership.plan]));
    const schedule = buildAutomaticJangiPayoutSchedule(cycle, planByMember);
    const existing = await Payout.find({ cycle: cycle._id });
    if (!matchesAutomaticSchedule(existing, schedule)) {
      throw new AppError(409, 'An existing payout differs from the automatic plan schedule; resolve it before generating this schedule');
    }

    const existingMembers = new Set(existing.map((payout) => String(payout.member)));
    const newPayouts = schedule.filter((item) => !existingMembers.has(item.member));
    let created = [];
    try {
      if (newPayouts.length) {
        created = await Payout.insertMany(newPayouts.map((item) => ({
          ...item,
          cycle: cycle._id,
        })));
      }
    } catch (error) {
      if (error?.code !== 11000) throw error;
      const current = await Payout.find({ cycle: cycle._id });
      if (!matchesAutomaticSchedule(current, schedule) || current.length !== schedule.length) {
        throw new AppError(409, 'The payout schedule changed while it was being generated; refresh and try again');
      }
    }

    if (created.length) {
      await AuditLog.insertMany(created.map((payout) => ({
        actor: req.user._id,
        action: 'payout.schedule',
        entityType: 'Payout',
        entityId: payout._id,
        after: payout.toObject(),
        ip: req.ip,
      })));
    }
    res.status(201).json(await Payout.find({ cycle: cycle._id })
      .sort({ position: 1 })
      .populate('member', 'name email')
      .populate('cycle', 'name status'));
  });

  router.post('/:id/disburse', requirePermission('payouts:manage'), async (req, res) => {
    const parsed = z.object({ disbursementReference: z.string().trim().min(1) }).safeParse(req.body);
    if (!parsed.success) throw new AppError(400, parsed.error.issues[0].message);
    const before = await Payout.findById(req.params.id);
    if (!before) throw new AppError(404, 'Payout not found');
    if (before.status !== 'scheduled' && before.status !== 'approved') throw new AppError(409, 'Payout cannot be disbursed');
    const disbursedAt = new Date();
    if (!isPayoutDateReached(before, disbursedAt)) {
      throw new AppError(409, 'This payout cannot be confirmed before its scheduled date');
    }
    if (!before.ballot) {
      const cycle = await JangiCycle.findById(before.cycle);
      if (!cycle) throw new AppError(404, 'Cycle not found');
      const cyclePayouts = await Payout.find({ cycle: cycle._id }).select('member status').lean();
      const nextPosition = nextJangiPayoutPosition(cycle, cyclePayouts);
      if (before.position !== nextPosition) {
        throw new AppError(409, `Complete payout position ${nextPosition || '1'} before confirming another member`);
      }
    }
    const payout = await Payout.findOneAndUpdate(
      {
        _id: before._id,
        status: { $in: ['scheduled', 'approved'] },
        $or: [
          { scheduledDate: { $exists: false } },
          { scheduledDate: null },
          { scheduledDate: { $lte: disbursedAt } },
        ],
      },
      {
        $set: {
          status: 'disbursed',
          disbursedBy: req.user._id,
          disbursedAt,
          disbursementReference: parsed.data.disbursementReference,
        },
      },
      { new: true },
    );
    if (!payout) throw new AppError(409, 'Payout changed before it could be confirmed');
    await AuditLog.create({
      actor: req.user._id,
      action: 'payout.disburse',
      entityType: 'Payout',
      entityId: payout._id,
      before: before.toObject(),
      after: payout.toObject(),
      ip: req.ip,
    });
    res.json(payout);
  });

  return router;
}
