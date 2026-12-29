import { Router } from 'express';
import { z } from 'zod';
import Contribution from '../models/Contribution.js';
import JangiCycle from '../models/JangiCycle.js';
import Membership from '../models/Membership.js';
import AppSettings from '../models/AppSettings.js';
import AuditLog from '../models/AuditLog.js';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import { AppError } from '../middleware/errors.js';
import { getCurrentJangiCycle } from '../services/currentJangiCycle.js';

export function createContributionRouter(env) {
  const router = Router();
  const auth = requireAuth(env.JWT_ACCESS_SECRET, (id) => import('../models/User.js').then(({ default: User }) => User.findById(id)));
  router.use(auth);

  router.get('/', async (req, res) => {
    const filter = {};
    if (!req.user.permissions.includes('payments:verify') && !req.user.permissions.includes('*')) filter.member = req.user._id;
    if (req.query.cycleId !== undefined) {
      const parsed = z.string().regex(/^[\da-f]{24}$/i, 'Invalid cycle ID').safeParse(req.query.cycleId);
      if (!parsed.success) throw new AppError(400, parsed.error.issues[0].message);
      filter.cycle = parsed.data;
    }
    res.json(await Contribution.find(filter)
      .sort({ month: -1, paymentDate: -1 })
      .populate('member', 'name email')
      .populate('cycle', 'name status')
      .populate('verifiedBy recordedBy', 'name email'));
  });

  router.post('/', async (req, res) => {
    const parsed = z.object({
      cycleId: z.string().min(1),
      month: z.coerce.date(),
      amountPaid: z.number().int().nonnegative(),
      paymentReference: z.string().trim().min(1).optional(),
      evidenceUrl: z.string().url().optional(),
    }).safeParse(req.body);
    if (!parsed.success) throw new AppError(400, parsed.error.issues[0].message);
    const cycle = await getCurrentJangiCycle({ settings: AppSettings, cycles: JangiCycle });
    if (!cycle || String(cycle._id) !== String(parsed.data.cycleId)) {
      throw new AppError(400, 'Payments are only open for the admin-selected Jangi');
    }
    if (cycle.status !== 'active') throw new AppError(400, 'Payments require an active cycle');
    const membership = await Membership.findOne({ user: req.user._id }).populate('plan');
    if (!membership?.plan) throw new AppError(400, 'A Jangi plan is required');
    const contribution = await Contribution.findOneAndUpdate(
      { member: req.user._id, cycle: cycle._id, month: parsed.data.month },
      {
        expectedAmount: membership.plan.monthlyAmount,
        amountPaid: parsed.data.amountPaid,
        paymentReference: parsed.data.paymentReference,
        evidenceUrl: parsed.data.evidenceUrl,
        paymentDate: new Date(),
        status: 'submitted',
        recordedBy: req.user._id,
      },
      { new: true, upsert: true, setDefaultsOnInsert: true },
    );
    await AuditLog.create({ actor: req.user._id, action: 'contribution.submit', entityType: 'Contribution', entityId: contribution._id, after: contribution.toObject(), ip: req.ip });
    res.status(201).json(contribution);
  });

  router.post('/:id/verify', requirePermission('payments:verify'), async (req, res) => {
    if (String(req.user._id) === String(req.body.memberId)) throw new AppError(403, 'Financial approvals require separation of duties');
    const parsed = z.object({ decision: z.enum(['confirmed', 'rejected']), note: z.string().optional(), reason: z.string().optional() }).safeParse(req.body);
    if (!parsed.success) throw new AppError(400, parsed.error.issues[0].message);
    const before = await Contribution.findById(req.params.id);
    if (!before) throw new AppError(404, 'Contribution not found');
    if (String(before.member) === String(req.user._id)) throw new AppError(403, 'A member cannot verify their own payment');
    before.status = parsed.data.decision;
    before.verifiedBy = req.user._id;
    before.verifiedAt = new Date();
    before.adminNote = parsed.data.note;
    before.rejectionReason = parsed.data.reason;
    await before.save();
    await AuditLog.create({ actor: req.user._id, action: `contribution.${parsed.data.decision}`, entityType: 'Contribution', entityId: before._id, before: before.toObject(), after: before.toObject(), reason: parsed.data.reason, ip: req.ip });
    res.json(before);
  });

  return router;
}
