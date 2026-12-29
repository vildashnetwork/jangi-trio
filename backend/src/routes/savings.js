import mongoose from 'mongoose';
import { Router } from 'express';
import { z } from 'zod';
import SavingsAccount from '../models/SavingsAccount.js';
import SavingsTransaction from '../models/SavingsTransaction.js';
import AssistanceRequest from '../models/AssistanceRequest.js';
import AuditLog from '../models/AuditLog.js';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import { AppError } from '../middleware/errors.js';
import { getMemberDataFilter } from '../services/memberDataScope.js';

export function createSavingsRouter(env) {
  const router = Router();
  const auth = requireAuth(env.JWT_ACCESS_SECRET, (id) => import('../models/User.js').then(({ default: User }) => User.findById(id)));
  router.use(auth);

  router.get('/dashboard', async (req, res) => {
    let account = await SavingsAccount.findOne({ member: req.user._id, type: 'individual' });
    if (!account) account = await SavingsAccount.create({ member: req.user._id, type: 'individual', balance: 0 });
    const transactions = await SavingsTransaction.find({ account: account._id }).sort({ createdAt: -1 }).limit(50);
    const deposits = await SavingsTransaction.aggregate([
      { $match: { account: account._id, type: 'deposit', status: 'confirmed' } },
      { $group: { _id: null, total: { $sum: '$amount' } } },
    ]);
    res.json({ balance: account.balance, totalDeposits: deposits[0]?.total || 0, transactions });
  });

  router.post('/transactions', requirePermission('savings:manage'), async (req, res) => {
    const parsed = z.object({
      memberId: z.string().min(1),
      type: z.enum(['deposit', 'withdrawal']),
      amount: z.number().int().positive(),
      reference: z.string().optional(),
      evidenceUrl: z.string().url().optional(),
      note: z.string().optional(),
    }).safeParse(req.body);
    if (!parsed.success) throw new AppError(400, parsed.error.issues[0].message);

    const session = await mongoose.startSession();
    let transaction;
    try {
      await session.withTransaction(async () => {
        let account = await SavingsAccount.findOne({ member: parsed.data.memberId, type: 'individual' }).session(session);
        if (!account) account = await SavingsAccount.create([{ member: parsed.data.memberId, type: 'individual', balance: 0 }], { session }).then((rows) => rows[0]);
        if (parsed.data.type === 'withdrawal' && account.balance < parsed.data.amount) throw new AppError(400, 'Insufficient savings balance');
        account.balance += parsed.data.type === 'deposit' ? parsed.data.amount : -parsed.data.amount;
        await account.save({ session });
        transaction = await SavingsTransaction.create([{
          account: account._id,
          member: parsed.data.memberId,
          type: parsed.data.type,
          amount: parsed.data.amount,
          reference: parsed.data.reference,
          evidenceUrl: parsed.data.evidenceUrl,
          status: 'confirmed',
          recordedBy: req.user._id,
          authorizedBy: parsed.data.type === 'withdrawal' ? req.user._id : undefined,
          note: parsed.data.note,
        }], { session }).then((rows) => rows[0]);
        await AuditLog.create([{ actor: req.user._id, action: `savings.${parsed.data.type}`, entityType: 'SavingsTransaction', entityId: transaction._id, after: transaction.toObject(), ip: req.ip }], { session });
      });
    } finally {
      await session.endSession();
    }
    res.status(201).json(transaction);
  });

  router.post('/assistance', async (req, res) => {
    const parsed = z.object({
      requestedAmount: z.number().int().positive(),
      reason: z.string().trim().min(3),
      explanation: z.string().trim().min(10),
      evidenceUrls: z.array(z.string().url()).optional(),
    }).safeParse(req.body);
    if (!parsed.success) throw new AppError(400, parsed.error.issues[0].message);
    const request = await AssistanceRequest.create({ ...parsed.data, member: req.user._id });
    res.status(201).json(request);
  });

  router.get('/assistance', async (req, res) => {
    const filter = getMemberDataFilter(req.user, req.query.scope, 'assistance:review');
    res.json(await AssistanceRequest.find(filter).sort({ createdAt: -1 }).populate('member'));
  });

  router.post('/assistance/:id/review', requirePermission('assistance:review'), async (req, res) => {
    const parsed = z.object({ decision: z.enum(['approved', 'rejected']), note: z.string().optional() }).safeParse(req.body);
    if (!parsed.success) throw new AppError(400, parsed.error.issues[0].message);
    const request = await AssistanceRequest.findById(req.params.id);
    if (!request) throw new AppError(404, 'Assistance request not found');
    if (request.status !== 'submitted') throw new AppError(409, 'Assistance request is already reviewed');
    request.status = parsed.data.decision;
    request.reviewedBy = req.user._id;
    request.reviewNote = parsed.data.note;
    await request.save();
    await AuditLog.create({ actor: req.user._id, action: `assistance.${parsed.data.decision}`, entityType: 'AssistanceRequest', entityId: request._id, after: request.toObject(), ip: req.ip });
    res.json(request);
  });

  return router;
}
