import crypto from 'crypto';
import { Router } from 'express';
import { z } from 'zod';
import Ballot from '../models/Ballot.js';
import Payout from '../models/Payout.js';
import AuditLog from '../models/AuditLog.js';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import { AppError } from '../middleware/errors.js';

export function createBallotRouter(env) {
  const router = Router();
  const auth = requireAuth(env.JWT_ACCESS_SECRET, (id) => import('../models/User.js').then(({ default: User }) => User.findById(id)));
  router.use(auth);

  router.get('/', async (req, res) => res.json(await Ballot.find().sort({ createdAt: -1 }).populate('eligibleMembers results.member')));

  router.post('/', requirePermission('ballots:manage'), async (req, res) => {
    const parsed = z.object({ cycleId: z.string(), name: z.string().min(2), eligibleMembers: z.array(z.string()).min(1) }).safeParse(req.body);
    if (!parsed.success) throw new AppError(400, parsed.error.issues[0].message);
    if (new Set(parsed.data.eligibleMembers).size !== parsed.data.eligibleMembers.length) throw new AppError(400, 'Eligible members must be unique');
    const ballot = await Ballot.create({ cycle: parsed.data.cycleId, name: parsed.data.name, eligibleMembers: parsed.data.eligibleMembers, createdBy: req.user._id });
    await AuditLog.create({ actor: req.user._id, action: 'ballot.create', entityType: 'Ballot', entityId: ballot._id, after: ballot.toObject(), ip: req.ip });
    res.status(201).json(ballot);
  });

  router.post('/:id/conduct', requirePermission('ballots:manage'), async (req, res) => {
    const ballot = await Ballot.findById(req.params.id);
    if (!ballot) throw new AppError(404, 'Ballot not found');
    if (!['draft', 'conducted'].includes(ballot.status)) throw new AppError(409, 'Published or locked ballot cannot be redrawn');
    const seed = crypto.randomBytes(32);
    const shuffled = [...ballot.eligibleMembers];
    for (let index = shuffled.length - 1; index > 0; index -= 1) {
      const randomIndex = crypto.randomInt(0, index + 1);
      [shuffled[index], shuffled[randomIndex]] = [shuffled[randomIndex], shuffled[index]];
    }
    ballot.results = shuffled.map((member, index) => ({ member, position: index + 1 }));
    ballot.randomSeedHash = crypto.createHash('sha256').update(seed).digest('hex');
    ballot.status = 'conducted';
    await ballot.save();
    await AuditLog.create({ actor: req.user._id, action: 'ballot.conduct', entityType: 'Ballot', entityId: ballot._id, after: ballot.toObject(), ip: req.ip });
    res.json(ballot);
  });

  router.post('/:id/publish', requirePermission('ballots:manage'), async (req, res) => {
    const ballot = await Ballot.findById(req.params.id);
    if (!ballot) throw new AppError(404, 'Ballot not found');
    if (ballot.status !== 'conducted') throw new AppError(409, 'Conduct the ballot before publishing');
    ballot.status = 'published';
    await ballot.save();
    await AuditLog.create({ actor: req.user._id, action: 'ballot.publish', entityType: 'Ballot', entityId: ballot._id, after: ballot.toObject(), ip: req.ip });
    res.json(ballot);
  });

  router.post('/:id/lock', requirePermission('ballots:manage'), async (req, res) => {
    const ballot = await Ballot.findById(req.params.id);
    if (!ballot) throw new AppError(404, 'Ballot not found');
    if (ballot.status !== 'published') throw new AppError(409, 'Publish the ballot before locking');
    ballot.status = 'locked';
    ballot.lockedBy = req.user._id;
    ballot.lockedAt = new Date();
    await ballot.save();
    await AuditLog.create({ actor: req.user._id, action: 'ballot.lock', entityType: 'Ballot', entityId: ballot._id, after: ballot.toObject(), ip: req.ip });
    res.json(ballot);
  });

  return router;
}
