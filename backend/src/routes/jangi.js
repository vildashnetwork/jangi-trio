import { Router } from 'express';
import { z } from 'zod';
import JangiPlan from '../models/JangiPlan.js';
import JangiCycle from '../models/JangiCycle.js';
import Contribution from '../models/Contribution.js';
import Membership from '../models/Membership.js';
import Ballot from '../models/Ballot.js';
import Payout from '../models/Payout.js';
import AuditLog from '../models/AuditLog.js';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import { AppError } from '../middleware/errors.js';

export function createJangiRouter(env) {
  const router = Router();
  const auth = requireAuth(env.JWT_ACCESS_SECRET, (id) => import('../models/User.js').then(({ default: User }) => User.findById(id)));

  router.use(auth);
  router.get('/plans', async (_req, res) => res.json(await JangiPlan.find().sort({ code: 1 })));

  router.get('/cycles/current', async (_req, res) => {
    const cycle = await JangiCycle.findOne({ status: 'active' }).sort({ startDate: -1 });
    res.json(cycle);
  });

  router.get('/dashboard', async (req, res) => {
    const membership = await Membership.findOne({ user: req.user._id }).populate('plan');
    const cycle = await JangiCycle.findOne({ status: 'active' }).sort({ startDate: -1 });
    if (!cycle) return res.json({ cycle: null, membership, contribution: null, payout: null });
    const contribution = await Contribution.find({ member: req.user._id, cycle: cycle._id }).sort({ month: 1 });
    const paid = contribution.filter((item) => item.status === 'confirmed').reduce((sum, item) => sum + item.amountPaid, 0);
    const payout = await Payout.findOne({ member: req.user._id, cycle: cycle._id });
    res.json({ cycle, membership, paid, outstanding: Math.max(0, membership?.plan?.totalContribution - paid), contribution, payout });
  });

  router.post('/cycles', requirePermission('cycles:manage'), async (req, res) => {
    const parsed = z.object({
      name: z.string().min(2),
      startDate: z.coerce.date(),
      endDate: z.coerce.date(),
      durationMonths: z.coerce.number().int().positive(),
    }).safeParse(req.body);
    if (!parsed.success) throw new AppError(400, parsed.error.issues[0].message);
    const cycle = await JangiCycle.create({ ...parsed.data, status: 'planned', createdBy: req.user._id });
    await AuditLog.create({ actor: req.user._id, action: 'cycle.create', entityType: 'JangiCycle', entityId: cycle._id, after: cycle.toObject(), ip: req.ip });
    res.status(201).json(cycle);
  });

  router.post('/cycles/:id/activate', requirePermission('cycles:manage'), async (req, res) => {
    await JangiCycle.updateMany({ status: 'active' }, { status: 'completed' });
    const cycle = await JangiCycle.findByIdAndUpdate(req.params.id, { status: 'active' }, { new: true });
    if (!cycle) throw new AppError(404, 'Cycle not found');
    await AuditLog.create({ actor: req.user._id, action: 'cycle.activate', entityType: 'JangiCycle', entityId: cycle._id, after: { status: 'active' } });
    res.json(cycle);
  });

  return router;
}
