import { Router } from 'express';
import { z } from 'zod';
import Payout from '../models/Payout.js';
import Ballot from '../models/Ballot.js';
import AuditLog from '../models/AuditLog.js';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import { AppError } from '../middleware/errors.js';

export function createPayoutRouter(env) {
  const router = Router();
  const auth = requireAuth(env.JWT_ACCESS_SECRET, (id) => import('../models/User.js').then(({ default: User }) => User.findById(id)));
  router.use(auth);

  router.get('/', async (req, res) => {
    const filter = req.user.permissions.includes('payouts:manage') || req.user.permissions.includes('*')
      ? {}
      : { member: req.user._id };
    res.json(await Payout.find(filter).sort({ scheduledDate: 1 }).populate('member cycle'));
  });

  router.post('/', requirePermission('payouts:manage'), async (req, res) => {
    const parsed = z.object({
      ballotId: z.string(),
      memberId: z.string(),
      cycleId: z.string(),
      position: z.number().int().positive(),
      amount: z.number().int().positive(),
      scheduledDate: z.coerce.date().optional(),
    }).safeParse(req.body);
    if (!parsed.success) throw new AppError(400, parsed.error.issues[0].message);
    const ballot = await Ballot.findById(parsed.data.ballotId);
    if (!ballot || ballot.status !== 'locked') throw new AppError(409, 'Payout requires a locked ballot');
    const result = ballot.results.find((item) => String(item.member) === parsed.data.memberId);
    if (!result || result.position !== parsed.data.position) throw new AppError(400, 'Payout position does not match the locked ballot');
    const payout = await Payout.create({
      member: parsed.data.memberId,
      cycle: parsed.data.cycleId,
      ballot: ballot._id,
      position: parsed.data.position,
      amount: parsed.data.amount,
      scheduledDate: parsed.data.scheduledDate,
    });
    await AuditLog.create({ actor: req.user._id, action: 'payout.schedule', entityType: 'Payout', entityId: payout._id, after: payout.toObject(), ip: req.ip });
    res.status(201).json(payout);
  });

  router.post('/:id/disburse', requirePermission('payouts:manage'), async (req, res) => {
    const parsed = z.object({ disbursementReference: z.string().trim().min(1) }).safeParse(req.body);
    if (!parsed.success) throw new AppError(400, parsed.error.issues[0].message);
    const payout = await Payout.findById(req.params.id);
    if (!payout) throw new AppError(404, 'Payout not found');
    if (payout.status !== 'scheduled' && payout.status !== 'approved') throw new AppError(409, 'Payout cannot be disbursed');
    payout.status = 'disbursed';
    payout.disbursedBy = req.user._id;
    payout.disbursedAt = new Date();
    payout.disbursementReference = parsed.data.disbursementReference;
    await payout.save();
    await AuditLog.create({ actor: req.user._id, action: 'payout.disburse', entityType: 'Payout', entityId: payout._id, after: payout.toObject(), ip: req.ip });
    res.json(payout);
  });

  return router;
}
