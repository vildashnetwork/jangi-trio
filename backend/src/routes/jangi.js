import { Router } from 'express';
import { z } from 'zod';
import JangiPlan from '../models/JangiPlan.js';
import JangiCycle from '../models/JangiCycle.js';
import Contribution from '../models/Contribution.js';
import Membership from '../models/Membership.js';
import Ballot from '../models/Ballot.js';
import Payout from '../models/Payout.js';
import AppSettings from '../models/AppSettings.js';
import AuditLog from '../models/AuditLog.js';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import { AppError } from '../middleware/errors.js';
import { assignJangiDrawPosition, finalizeJangiDrawPosition } from '../services/jangiDraw.js';
import { getCurrentJangiCycle } from '../services/currentJangiCycle.js';
import { ensureJangiPlans } from '../services/jangiPlans.js';

function addCalendarMonths(date, months) {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + months;
  const day = date.getUTCDate();
  const target = new Date(Date.UTC(year, month, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(day, lastDay));
  target.setUTCHours(date.getUTCHours(), date.getUTCMinutes(), date.getUTCSeconds(), date.getUTCMilliseconds());
  return target;
}

function serializeCycle(cycle, userId, currentCycleId) {
  const data = cycle.toObject();
  const memberId = (member) => String(member?._id || member);
  data.drawRulesVersion = data.drawRulesVersion || 1;
  data.drawResults = data.drawResults.map((result) => ({
    ...result,
    attempts: data.drawRulesVersion < 2 ? 2 : (result.attempts || 1),
    finalized: data.drawRulesVersion < 2 ? true : Boolean(result.finalized),
  }));
  data.isParticipant = data.participants.some((member) => memberId(member) === String(userId));
  data.myDraw = data.drawResults.find((result) => memberId(result.member) === String(userId)) || null;
  data.isCurrent = String(data._id) === String(currentCycleId);
  data.isCreator = String(data.createdBy?._id || data.createdBy) === String(userId);
  data.drawResetCount = data.drawHistory?.length || 0;
  delete data.drawHistory;
  return data;
}

async function hasCycleRecords(cycleId) {
  const [contribution, payout, ballot] = await Promise.all([
    Contribution.exists({ cycle: cycleId }),
    Payout.exists({ cycle: cycleId }),
    Ballot.exists({ cycle: cycleId }),
  ]);
  return Boolean(contribution || payout || ballot);
}

export function createJangiRouter(env) {
  const router = Router();
  const auth = requireAuth(env.JWT_ACCESS_SECRET, (id) => import('../models/User.js').then(({ default: User }) => User.findById(id)));

  router.use(auth);
  router.get('/plans', async (_req, res) => {
    await ensureJangiPlans();
    res.json(await JangiPlan.find().sort({ code: 1 }));
  });

  router.get('/cycles/current', async (_req, res) => {
    const cycle = await getCurrentJangiCycle({ settings: AppSettings, cycles: JangiCycle });
    res.json(cycle);
  });

  router.get('/cycles', async (req, res) => {
    const [cycles, currentCycle] = await Promise.all([
      JangiCycle.find({ status: { $ne: 'cancelled' } })
      .sort({ startDate: -1 })
      .limit(50)
      .populate('participants', 'name')
      .populate('drawResults.member', 'name'),
      getCurrentJangiCycle({ settings: AppSettings, cycles: JangiCycle }),
    ]);
    res.json(cycles.map((cycle) => serializeCycle(cycle, req.user._id, currentCycle?._id)));
  });

  router.get('/eligible-members', requirePermission('*'), async (_req, res) => {
    const memberships = await Membership.find({
      status: 'approved',
      plan: { $ne: null },
    })
      .populate({ path: 'user', match: { status: 'approved' }, select: 'name email' })
      .populate('plan', 'name monthlyAmount')
      .sort({ createdAt: 1 });
    res.json(memberships.filter((membership) => membership.user).map((membership) => ({
      _id: membership.user._id,
      name: membership.user.name,
      email: membership.user.email,
      plan: membership.plan,
    })));
  });

  router.get('/dashboard', async (req, res) => {
    const membership = await Membership.findOne({ user: req.user._id }).populate('plan');
    const cycle = await getCurrentJangiCycle({ settings: AppSettings, cycles: JangiCycle });
    if (!cycle) return res.json({ cycle: null, membership, contribution: null, payout: null });
    const [cycleDetails, contribution] = await Promise.all([
      JangiCycle.findById(cycle._id)
        .populate('participants', 'name')
        .populate('drawResults.member', 'name'),
      Contribution.find({ member: req.user._id, cycle: cycle._id }).sort({ month: 1 }),
    ]);
    const paid = contribution.filter((item) => item.status === 'confirmed').reduce((sum, item) => sum + item.amountPaid, 0);
    const payout = await Payout.findOne({ member: req.user._id, cycle: cycle._id });
    res.json({
      cycle: cycleDetails,
      membership,
      paid,
      outstanding: Math.max(0, membership?.plan?.totalContribution - paid),
      contribution,
      payout,
    });
  });

  router.put('/me/plan', requirePermission('*'), async (req, res) => {
    const parsed = z.object({ planCode: z.enum(['FULL', 'HALF']) }).safeParse(req.body);
    if (!parsed.success) throw new AppError(400, parsed.error.issues[0].message);

    await ensureJangiPlans();
    const plan = await JangiPlan.findOne({ code: parsed.data.planCode });
    if (!plan) throw new AppError(503, 'Jangi plan catalog is unavailable');

    const cycle = await getCurrentJangiCycle({ settings: AppSettings, cycles: JangiCycle });
    if (cycle?.status === 'active') {
      const submittedPayment = await Contribution.exists({
        member: req.user._id,
        cycle: cycle._id,
        status: { $in: ['submitted', 'confirmed', 'rejected'] },
      });
      if (submittedPayment) {
        throw new AppError(409, 'Your Jangi plan cannot be changed after you submit a payment in the active cycle');
      }
      await Contribution.updateMany(
        { member: req.user._id, cycle: cycle._id, status: { $in: ['pending', 'overdue'] } },
        { $set: { expectedAmount: plan.monthlyAmount } },
      );
    }

    const before = await Membership.findOne({ user: req.user._id });
    const membership = await Membership.findOneAndUpdate(
      { user: req.user._id },
      {
        $set: { plan: plan._id },
        $setOnInsert: {
          user: req.user._id,
          status: 'approved',
          approvedBy: req.user._id,
          approvedAt: new Date(),
        },
      },
      { new: true, upsert: true, runValidators: true },
    ).populate('plan');
    await AuditLog.create({
      actor: req.user._id,
      action: 'membership.plan.update',
      entityType: 'Membership',
      entityId: membership._id,
      before: before?.toObject(),
      after: membership.toObject(),
      ip: req.ip,
    });
    res.json({ membership });
  });

  router.post('/cycles', requirePermission('*'), async (req, res) => {
    const parsed = z.object({
      name: z.string().min(2),
      startDate: z.coerce.date(),
      endDate: z.coerce.date().optional(),
      durationMonths: z.coerce.number().int().refine((months) => months === 6, 'Jangi cycles must last 6 months').default(6),
    }).safeParse(req.body);
    if (!parsed.success) throw new AppError(400, parsed.error.issues[0].message);
    if (typeof req.body.startDate === 'string'
      && /^\d{4}-\d{2}-\d{2}/.test(req.body.startDate)
      && parsed.data.startDate.toISOString().slice(0, 10) !== req.body.startDate.slice(0, 10)) {
      throw new AppError(400, 'Enter a valid cycle start date');
    }
    const endDate = addCalendarMonths(parsed.data.startDate, 6);
    if (parsed.data.endDate && parsed.data.endDate.getTime() !== endDate.getTime()) {
      throw new AppError(400, 'The cycle end date must be exactly 6 months after its start date');
    }
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    if (parsed.data.startDate < today) throw new AppError(400, 'A scheduled cycle cannot start in the past');
    const overlappingCycle = await JangiCycle.findOne({
      status: { $in: ['planned', 'active'] },
      startDate: { $lt: endDate },
      endDate: { $gt: parsed.data.startDate },
    });
    if (overlappingCycle) throw new AppError(409, 'Another planned or active Jangi cycle overlaps these dates');
    const cycle = await JangiCycle.create({
      name: parsed.data.name,
      startDate: parsed.data.startDate,
      endDate,
      durationMonths: 6,
      status: 'planned',
      participants: [req.user._id],
      drawRulesVersion: 2,
      createdBy: req.user._id,
    });
    await AuditLog.create({ actor: req.user._id, action: 'cycle.create', entityType: 'JangiCycle', entityId: cycle._id, after: cycle.toObject(), ip: req.ip });
    res.status(201).json(cycle);
  });

  router.put('/cycles/:id/select', requirePermission('*'), async (req, res) => {
    const cycle = await JangiCycle.findById(req.params.id);
    if (!cycle) throw new AppError(404, 'Cycle not found');
    if (!['planned', 'active'].includes(cycle.status)) {
      throw new AppError(409, 'Only a planned or active cycle can be shown to members');
    }
    await AppSettings.findOneAndUpdate(
      { key: 'currentJangiCycleId' },
      { $set: { value: String(cycle._id), updatedBy: req.user._id } },
      { new: true, upsert: true, setDefaultsOnInsert: true },
    );
    await AuditLog.create({
      actor: req.user._id,
      action: 'cycle.select_current',
      entityType: 'JangiCycle',
      entityId: cycle._id,
      after: { currentJangiCycleId: String(cycle._id), name: cycle.name, status: cycle.status },
      ip: req.ip,
    });
    res.json({ cycleId: cycle._id, name: cycle.name, status: cycle.status });
  });

  router.patch('/cycles/:id', requirePermission('*'), async (req, res) => {
    const parsed = z.object({
      name: z.string().trim().min(2).optional(),
      startDate: z.coerce.date().optional(),
    }).refine((value) => value.name !== undefined || value.startDate !== undefined, 'Provide a cycle name or start date').safeParse(req.body);
    if (!parsed.success) throw new AppError(400, parsed.error.issues[0].message);

    if (typeof req.body.startDate === 'string'
      && /^\d{4}-\d{2}-\d{2}/.test(req.body.startDate)
      && parsed.data.startDate?.toISOString().slice(0, 10) !== req.body.startDate.slice(0, 10)) {
      throw new AppError(400, 'Enter a valid cycle start date');
    }

    const cycle = await JangiCycle.findById(req.params.id);
    if (!cycle) throw new AppError(404, 'Cycle not found');
    if (!['planned', 'active'].includes(cycle.status)) {
      throw new AppError(409, 'Only planned or active cycles can be edited');
    }

    const before = cycle.toObject();
    if (parsed.data.name !== undefined) cycle.name = parsed.data.name;
    if (parsed.data.startDate && parsed.data.startDate.getTime() !== cycle.startDate.getTime()) {
      if (cycle.drawResults.length || cycle.drawHistory.length || await hasCycleRecords(cycle._id)) {
        throw new AppError(409, 'Cycle dates cannot be changed after draws, payments, payouts, or ballots exist');
      }
      const startDate = parsed.data.startDate;
      const endDate = addCalendarMonths(startDate, 6);
      if (cycle.status === 'planned') {
        const today = new Date();
        today.setUTCHours(0, 0, 0, 0);
        if (startDate < today) throw new AppError(400, 'A planned cycle cannot start in the past');
      } else {
        const now = new Date();
        if (startDate > now || endDate <= now) {
          throw new AppError(400, 'An active cycle must include today within its six-month dates');
        }
      }
      const overlappingCycle = await JangiCycle.findOne({
        _id: { $ne: cycle._id },
        status: { $in: ['planned', 'active'] },
        startDate: { $lt: endDate },
        endDate: { $gt: startDate },
      });
      if (overlappingCycle) throw new AppError(409, 'Another planned or active Jangi cycle overlaps these dates');
      cycle.startDate = startDate;
      cycle.endDate = endDate;
    }

    await cycle.save();
    await AuditLog.create({
      actor: req.user._id,
      action: 'cycle.update',
      entityType: 'JangiCycle',
      entityId: cycle._id,
      before,
      after: cycle.toObject(),
      ip: req.ip,
    });
    res.json(cycle);
  });

  router.delete('/cycles/:id', requirePermission('*'), async (req, res) => {
    const cycle = await JangiCycle.findById(req.params.id);
    if (!cycle) throw new AppError(404, 'Cycle not found');
    if (!['planned', 'active'].includes(cycle.status)) {
      throw new AppError(409, 'Only planned or active cycles can be deleted');
    }
    if (cycle.drawResults.length || cycle.drawHistory.length || await hasCycleRecords(cycle._id)) {
      throw new AppError(409, 'Cycles with draws, payments, payouts, or ballots cannot be deleted');
    }

    const before = cycle.toObject();
    const deleted = await JangiCycle.deleteOne({
      _id: cycle._id,
      status: cycle.status,
      drawResults: { $size: 0 },
      $or: [{ drawHistory: { $exists: false } }, { drawHistory: { $size: 0 } }],
    });
    if (!deleted.deletedCount) throw new AppError(409, 'The cycle changed before it could be deleted');

    await AppSettings.deleteOne({ key: 'currentJangiCycleId', value: String(cycle._id) });
    await AuditLog.create({
      actor: req.user._id,
      action: 'cycle.delete',
      entityType: 'JangiCycle',
      entityId: cycle._id,
      before,
      ip: req.ip,
    });
    res.status(204).end();
  });

  router.put('/cycles/:id/participants', requirePermission('*'), async (req, res) => {
    const parsed = z.object({
      memberIds: z.array(z.string().regex(/^[\da-f]{24}$/i)).min(1),
    }).safeParse(req.body);
    if (!parsed.success) throw new AppError(400, parsed.error.issues[0].message);
    if (new Set(parsed.data.memberIds).size !== parsed.data.memberIds.length) {
      throw new AppError(400, 'Members must be selected only once');
    }
    const cycle = await JangiCycle.findById(req.params.id);
    if (!cycle) throw new AppError(404, 'Cycle not found');
    if (cycle.status !== 'planned' || cycle.rosterLockedAt) throw new AppError(409, 'Members can only be added before the roster is locked');
    const memberships = await Membership.find({
      user: { $in: parsed.data.memberIds },
      status: 'approved',
      plan: { $ne: null },
    }).populate({ path: 'user', match: { status: 'approved' }, select: '_id' });
    const eligibleIds = memberships.filter((membership) => membership.user).map((membership) => String(membership.user._id));
    if (eligibleIds.length !== parsed.data.memberIds.length) {
      throw new AppError(400, 'Every selected member must have approved membership and a Jangi plan');
    }
    const existingIds = new Set(cycle.participants.map((member) => String(member)));
    const newIds = eligibleIds.filter((memberId) => !existingIds.has(memberId));
    if (newIds.length) {
      const updated = await JangiCycle.findOneAndUpdate(
        { _id: cycle._id, status: 'planned', rosterLockedAt: { $exists: false } },
        { $addToSet: { participants: { $each: newIds } }, $inc: { __v: 1 } },
        { new: true },
      ).populate('participants', 'name');
      if (!updated) throw new AppError(409, 'The roster was locked before the members could be added');
      await AuditLog.create({
        actor: req.user._id,
        action: 'cycle.participants.add',
        entityType: 'JangiCycle',
        entityId: cycle._id,
        after: { participantIds: updated.participants.map((member) => member._id) },
        ip: req.ip,
      });
      return res.json(updated);
    }
    res.json(await JangiCycle.findById(cycle._id).populate('participants', 'name'));
  });

  router.post('/cycles/:id/lock-roster', requirePermission('*'), async (req, res) => {
    const cycle = await JangiCycle.findById(req.params.id);
    if (!cycle) throw new AppError(404, 'Cycle not found');
    if (cycle.status !== 'planned') throw new AppError(409, 'Only a planned cycle can lock its roster');
    if (!cycle.participants.length) throw new AppError(400, 'Add at least one member before locking the roster');
    if (cycle.rosterLockedAt) throw new AppError(409, 'The roster is already locked');
    cycle.rosterLockedAt = new Date();
    await cycle.save();
    await AuditLog.create({
      actor: req.user._id,
      action: 'cycle.roster.lock',
      entityType: 'JangiCycle',
      entityId: cycle._id,
      after: { participantIds: cycle.participants, rosterLockedAt: cycle.rosterLockedAt },
      ip: req.ip,
    });
    res.json(cycle);
  });

  router.post('/cycles/:id/reset-draws', requirePermission('*'), async (req, res) => {
    const cycle = await JangiCycle.findById(req.params.id);
    if (!cycle) throw new AppError(404, 'Cycle not found');
    if (cycle.status !== 'active' || !cycle.rosterLockedAt) {
      throw new AppError(409, 'Only the active cycle with a locked roster can reset its draws');
    }
    const currentCycle = await getCurrentJangiCycle({ settings: AppSettings, cycles: JangiCycle });
    if (!currentCycle || String(currentCycle._id) !== String(cycle._id)) {
      throw new AppError(409, 'Only the admin-selected Jangi can reset its draws');
    }
    if ((cycle.drawRulesVersion || 1) >= 2 || cycle.drawHistory.length) {
      throw new AppError(409, 'This cycle has already started its two-chance draw round');
    }
    if (await Payout.exists({ cycle: cycle._id }) || await Ballot.exists({ cycle: cycle._id })) {
      throw new AppError(409, 'Draws cannot be reset after a ballot or payout has been created');
    }

    const before = cycle.drawResults.map((result) => result.toObject());
    const resetAt = new Date();
    if (before.length) cycle.drawHistory.push({ resetAt, resetBy: req.user._id, results: before });
    cycle.drawResults = [];
    cycle.drawRulesVersion = 2;
    await cycle.save();
    await AuditLog.create({
      actor: req.user._id,
      action: 'cycle.payout.draw.reset',
      entityType: 'JangiCycle',
      entityId: cycle._id,
      before: { drawResults: before },
      after: { drawResults: [], drawRulesVersion: 2, resetAt },
      ip: req.ip,
    });
    res.json(cycle);
  });

  router.post('/cycles/:id/join-as-creator', requirePermission('*'), async (req, res) => {
    const cycle = await JangiCycle.findById(req.params.id);
    if (!cycle) throw new AppError(404, 'Cycle not found');
    if (String(cycle.createdBy) !== String(req.user._id)) {
      throw new AppError(403, 'Only the administrator who created this cycle can add themselves');
    }
    if (!['planned', 'active'].includes(cycle.status)) {
      throw new AppError(409, 'Only a planned or active cycle can accept its creator');
    }
    if (cycle.participants.some((member) => String(member?._id || member) === String(req.user._id))) {
      return res.json(cycle);
    }
    if (cycle.drawResults.length || cycle.drawHistory.length || await Payout.exists({ cycle: cycle._id }) || await Ballot.exists({ cycle: cycle._id })) {
      throw new AppError(409, 'The creator must join before draws or payouts begin');
    }

    const updated = await JangiCycle.findOneAndUpdate(
      {
        _id: cycle._id,
        createdBy: req.user._id,
        status: { $in: ['planned', 'active'] },
        participants: { $ne: req.user._id },
        drawResults: { $size: 0 },
        $or: [{ drawHistory: { $exists: false } }, { drawHistory: { $size: 0 } }],
      },
      { $addToSet: { participants: req.user._id }, $inc: { __v: 1 } },
      { new: true },
    );
    if (!updated) throw new AppError(409, 'The roster changed before the creator could be added');
    await AuditLog.create({
      actor: req.user._id,
      action: 'cycle.creator.join',
      entityType: 'JangiCycle',
      entityId: cycle._id,
      after: { participant: req.user._id },
      ip: req.ip,
    });
    res.json(updated);
  });

  const requireCurrentDrawCycle = async (req) => {
    const currentCycle = await getCurrentJangiCycle({ settings: AppSettings, cycles: JangiCycle });
    if (!currentCycle || String(currentCycle._id) !== String(req.params.id)) {
      throw new AppError(409, 'Draws are only open for the admin-selected Jangi');
    }
  };

  const auditDraw = async (req, result, action) => {
    await AuditLog.create({
      actor: req.user._id,
      action,
      entityType: 'JangiCycle',
      entityId: result.cycleId,
      after: {
        member: req.user._id,
        position: result.position,
        attempts: result.attempts,
        finalized: result.finalized,
        drawnAt: result.drawnAt,
      },
      ip: req.ip,
    });
  };

  router.post('/cycles/:id/draw', async (req, res) => {
    await requireCurrentDrawCycle(req);
    const result = await assignJangiDrawPosition({
      cycles: JangiCycle,
      cycleId: req.params.id,
      memberId: req.user._id,
    });
    if (!result.alreadyDrawn) await auditDraw(req, result, 'cycle.payout.draw');
    res.json(result);
  });

  router.post('/cycles/:id/draw/reroll', async (req, res) => {
    await requireCurrentDrawCycle(req);
    const result = await assignJangiDrawPosition({
      cycles: JangiCycle,
      cycleId: req.params.id,
      memberId: req.user._id,
      reroll: true,
    });
    if (result.rerolled) await auditDraw(req, result, 'cycle.payout.draw.reroll');
    res.json(result);
  });

  router.post('/cycles/:id/draw/keep', async (req, res) => {
    await requireCurrentDrawCycle(req);
    const result = await finalizeJangiDrawPosition({
      cycles: JangiCycle,
      cycleId: req.params.id,
      memberId: req.user._id,
    });
    if (!result.alreadyFinalized) await auditDraw(req, result, 'cycle.payout.draw.keep');
    res.json(result);
  });

  router.post('/cycles/:id/activate', requirePermission('*'), async (req, res) => {
    const cycle = await JangiCycle.findById(req.params.id);
    if (!cycle) throw new AppError(404, 'Cycle not found');
    if (cycle.status !== 'planned') throw new AppError(409, 'Only a planned cycle can be activated');
    if (!cycle.rosterLockedAt) throw new AppError(409, 'Lock the member roster before activating this cycle');
    if (cycle.startDate > new Date()) throw new AppError(409, 'This cycle is scheduled to start in the future');
    await JangiCycle.updateMany({ status: 'active', _id: { $ne: cycle._id } }, { status: 'completed' });
    cycle.status = 'active';
    await cycle.save();
    await AuditLog.create({ actor: req.user._id, action: 'cycle.activate', entityType: 'JangiCycle', entityId: cycle._id, after: { status: 'active' } });
    const nextStartDate = cycle.endDate;
    const nextEndDate = addCalendarMonths(nextStartDate, 6);
    const nextCycleExists = await JangiCycle.findOne({
      status: { $in: ['planned', 'active'] },
      startDate: { $lt: nextEndDate },
      endDate: { $gt: nextStartDate },
    });
    if (!nextCycleExists) {
      const nextCycle = await JangiCycle.create({
        name: `Jangi cycle beginning ${nextStartDate.toISOString().slice(0, 10)}`,
        startDate: nextStartDate,
        endDate: nextEndDate,
        durationMonths: 6,
        status: 'planned',
        participants: [req.user._id],
        drawRulesVersion: 2,
        createdBy: req.user._id,
      });
      await AuditLog.create({
        actor: req.user._id,
        action: 'cycle.schedule_next',
        entityType: 'JangiCycle',
        entityId: nextCycle._id,
        after: nextCycle.toObject(),
        ip: req.ip,
      });
    }
    res.json(cycle);
  });

  return router;
}
