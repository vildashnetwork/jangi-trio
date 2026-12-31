import mongoose from 'mongoose';
import { Router } from 'express';
import { z } from 'zod';
import User from '../models/User.js';
import SavingsAccount from '../models/SavingsAccount.js';
import SavingsTransaction from '../models/SavingsTransaction.js';
import AssistanceRequest from '../models/AssistanceRequest.js';
import AuditLog from '../models/AuditLog.js';
import Notification from '../models/Notification.js';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import { AppError } from '../middleware/errors.js';
import { getMemberDataFilter } from '../services/memberDataScope.js';
import { createEmailNotifier } from '../services/emailNotifications.js';
import { sendAppPushNotifications as dispatchAppPushNotifications } from '../services/expoPush.js';

export function isSavingsDepositReviewable(transaction) {
  return transaction?.type === 'deposit' && transaction.status === 'pending';
}

export function canIssueSavingsPayout(balance, amount) {
  return Number.isSafeInteger(amount) && amount > 0 && Number(balance) >= amount;
}

export function createSavingsRouter(env, dependencies = {}) {
  const router = Router();
  const notifyEmail = dependencies.notifyMemberEmail || createEmailNotifier(env, {
    users: dependencies.emailUsers,
    fetchImpl: dependencies.emailFetch,
  });
  const emailMember = (payload) => notifyEmail(payload).catch((error) => {
    console.error('Unable to send savings email notification:', error);
  });
  const notifyPush = dependencies.notifyAppPush || ((notifications) => (
    dispatchAppPushNotifications(notifications, { env, dependencies })
  ));
  const pushNotification = (notification) => Promise.resolve(notifyPush([notification])).catch((error) => {
    console.error('Unable to send a savings push notification:', error);
  });
  const auth = requireAuth(env.JWT_ACCESS_SECRET, (id) => import('../models/User.js').then(({ default: User }) => User.findById(id)));
  router.use(auth);

  router.get('/dashboard', async (req, res) => {
    const account = await SavingsAccount.findOneAndUpdate(
      { member: req.user._id, type: 'individual' },
      { $setOnInsert: { member: req.user._id, type: 'individual', balance: 0 } },
      { new: true, upsert: true, setDefaultsOnInsert: true },
    );
    const transactions = await SavingsTransaction.find({ account: account._id }).sort({ createdAt: -1 }).limit(50);
    const deposits = await SavingsTransaction.aggregate([
      { $match: { account: account._id, type: 'deposit', status: 'confirmed' } },
      { $group: { _id: null, total: { $sum: '$amount' } } },
    ]);
    res.json({ balance: account.balance, totalDeposits: deposits[0]?.total || 0, transactions });
  });

  router.post('/transactions', async (req, res) => {
    const parsed = z.object({
      amount: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
      reference: z.string().trim().max(120).optional(),
      evidenceUrl: z.string().url().optional(),
      note: z.string().trim().max(500).optional(),
    }).safeParse(req.body);
    if (!parsed.success) throw new AppError(400, parsed.error.issues[0].message);

    const account = await SavingsAccount.findOneAndUpdate(
      { member: req.user._id, type: 'individual' },
      { $setOnInsert: { member: req.user._id, type: 'individual', balance: 0 } },
      { new: true, upsert: true, setDefaultsOnInsert: true },
    );
    const session = await mongoose.startSession();
    let transaction;
    try {
      await session.withTransaction(async () => {
        transaction = await SavingsTransaction.create([{
          account: account._id,
          member: req.user._id,
          type: 'deposit',
          amount: parsed.data.amount,
          reference: parsed.data.reference,
          evidenceUrl: parsed.data.evidenceUrl,
          status: 'pending',
          recordedBy: req.user._id,
          note: parsed.data.note,
        }], { session }).then((rows) => rows[0]);
        await AuditLog.create([{
          actor: req.user._id,
          action: 'savings.deposit.submit',
          entityType: 'SavingsTransaction',
          entityId: transaction._id,
          after: transaction.toObject(),
          ip: req.ip,
        }], { session });
      });
    } finally {
      await session.endSession();
    }
    res.status(201).json(transaction);
  });

  router.get('/admin', requirePermission('savings:manage'), async (_req, res) => {
    const [members, accounts, totals, pendingDeposits, recentTransactions] = await Promise.all([
      User.find({ status: 'approved' }).select('name email phone').sort({ name: 1 }).lean(),
      SavingsAccount.find({ type: 'individual' }).lean(),
      SavingsTransaction.aggregate([
        { $match: { status: 'confirmed', type: { $in: ['deposit', 'withdrawal'] } } },
        { $group: {
          _id: { member: '$member', type: '$type' },
          total: { $sum: '$amount' },
        } },
      ]),
      SavingsTransaction.find({ type: 'deposit', status: 'pending' })
        .sort({ createdAt: 1 })
        .populate('member', 'name email phone')
        .populate('recordedBy', 'name email')
        .lean(),
      SavingsTransaction.find({ type: { $in: ['deposit', 'withdrawal'] } })
        .sort({ createdAt: -1 })
        .limit(100)
        .populate('member', 'name email')
        .populate('recordedBy', 'name email')
        .lean(),
    ]);

    const totalsByMember = new Map();
    for (const row of totals) {
      const id = String(row._id.member);
      const current = totalsByMember.get(id) || { totalDeposits: 0, totalWithdrawals: 0 };
      if (row._id.type === 'deposit') current.totalDeposits = row.total;
      if (row._id.type === 'withdrawal') current.totalWithdrawals = row.total;
      totalsByMember.set(id, current);
    }

    const accountByMember = new Map(accounts.map((account) => [String(account.member), account]));
    res.json({
      accounts: members.map((member) => ({
        member,
        balance: accountByMember.get(String(member._id))?.balance || 0,
        ...(totalsByMember.get(String(member._id)) || { totalDeposits: 0, totalWithdrawals: 0 }),
      })),
      pendingDeposits,
      recentTransactions,
    });
  });

  router.post('/transactions/:id/review', requirePermission('savings:manage'), async (req, res) => {
    const parsed = z.object({
      decision: z.enum(['confirmed', 'rejected']),
      note: z.string().trim().max(500).optional(),
    }).strict().safeParse(req.body);
    if (!parsed.success) throw new AppError(400, parsed.error.issues[0].message);
    if (!/^[\da-f]{24}$/i.test(req.params.id)) throw new AppError(400, 'Invalid savings transaction ID');

    const session = await mongoose.startSession();
    let reviewed;
    let financialNotification;
    try {
      await session.withTransaction(async () => {
        const transaction = await SavingsTransaction.findById(req.params.id).session(session);
        if (!transaction) throw new AppError(404, 'Savings transaction not found');
        if (!isSavingsDepositReviewable(transaction)) throw new AppError(409, 'Savings deposit has already been reviewed');
        transaction.status = parsed.data.decision;
        transaction.reviewedBy = req.user._id;
        transaction.reviewedAt = new Date();
        transaction.authorizedBy = req.user._id;
        transaction.reviewNote = parsed.data.note;
        await transaction.save({ session });
        if (parsed.data.decision === 'confirmed') {
          await SavingsAccount.updateOne(
            { _id: transaction.account, member: transaction.member, type: 'individual' },
            { $inc: { balance: transaction.amount } },
            { session },
          );
        }
        if (String(transaction.member) !== String(req.user._id)) {
          const confirmed = parsed.data.decision === 'confirmed';
          const rows = await Notification.create([{
            recipient: transaction.member,
            type: 'financial_confirmation',
            title: confirmed ? 'Savings payment confirmed' : 'Savings payment rejected',
            body: `Your savings payment of ${transaction.amount.toLocaleString()} FCFA was ${parsed.data.decision}.`,
            data: {
              url: '/savings',
              ...(confirmed ? {
                celebration: {
                  title: 'Payment confirmed!',
                  message: 'Your savings payment has been received.',
                  amount: transaction.amount,
                },
              } : {}),
            },
          }], { session });
          financialNotification = rows[0];
        }
        await AuditLog.create([{
          actor: req.user._id,
          action: `savings.deposit.${parsed.data.decision}`,
          entityType: 'SavingsTransaction',
          entityId: transaction._id,
          after: transaction.toObject(),
          ip: req.ip,
        }], { session });
        reviewed = transaction;
      });
    } finally {
      await session.endSession();
    }
    if (financialNotification) void pushNotification(financialNotification);
    if (String(reviewed.member) !== String(req.user._id)) {
      emailMember({
        recipientIds: [String(reviewed.member)],
        subject: `Savings payment ${parsed.data.decision}`,
        title: `Savings payment ${parsed.data.decision}`,
        message: `Your savings payment of ${reviewed.amount.toLocaleString()} FCFA was ${parsed.data.decision}.`,
      });
    }
    res.json(reviewed);
  });

  router.post('/payouts', requirePermission('savings:manage'), async (req, res) => {
    const parsed = z.object({
      memberId: z.string().regex(/^[\da-f]{24}$/i),
      amount: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
      reference: z.string().trim().max(120).optional(),
      note: z.string().trim().max(500).optional(),
    }).strict().safeParse(req.body);
    if (!parsed.success) throw new AppError(400, parsed.error.issues[0].message);

    const session = await mongoose.startSession();
    let transaction;
    let financialNotification;
    try {
      await session.withTransaction(async () => {
        const account = await SavingsAccount.findOne({
          member: parsed.data.memberId,
          type: 'individual',
        }).session(session);
        if (!account || !canIssueSavingsPayout(account.balance, parsed.data.amount)) {
          throw new AppError(400, 'Payout amount exceeds the member’s available savings balance');
        }
        const updatedAccount = await SavingsAccount.findOneAndUpdate(
          { _id: account._id, balance: { $gte: parsed.data.amount } },
          { $inc: { balance: -parsed.data.amount } },
          { new: true, session },
        );
        if (!updatedAccount) throw new AppError(409, 'Savings balance changed; refresh and try again');

        transaction = await SavingsTransaction.create([{
          account: account._id,
          member: account.member,
          type: 'withdrawal',
          amount: parsed.data.amount,
          reference: parsed.data.reference,
          status: 'confirmed',
          recordedBy: req.user._id,
          authorizedBy: req.user._id,
          note: parsed.data.note,
        }], { session }).then((rows) => rows[0]);
        await AuditLog.create([{
          actor: req.user._id,
          action: 'savings.payout',
          entityType: 'SavingsTransaction',
          entityId: transaction._id,
          after: transaction.toObject(),
          ip: req.ip,
        }], { session });
        if (String(account.member) !== String(req.user._id)) {
          const rows = await Notification.create([{
            recipient: account.member,
            type: 'financial_confirmation',
            title: 'Savings payout confirmed',
            body: `Your savings withdrawal of ${parsed.data.amount.toLocaleString()} FCFA has been confirmed.`,
            data: {
              url: '/savings',
              celebration: {
                title: 'Savings payout confirmed!',
                message: 'Your savings withdrawal has been recorded.',
                amount: parsed.data.amount,
              },
            },
          }], { session });
          financialNotification = rows[0];
        }
      });
    } finally {
      await session.endSession();
    }
    if (financialNotification) void pushNotification(financialNotification);
    if (String(transaction.member) !== String(req.user._id)) {
      emailMember({
        recipientIds: [String(transaction.member)],
        subject: 'Savings withdrawal confirmed',
        title: 'Savings withdrawal confirmed',
        message: `Your savings withdrawal of ${transaction.amount.toLocaleString()} FCFA has been confirmed.`,
      });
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
    const notification = await Notification.create({
      recipient: request.member,
      type: 'savings_assistance_review',
      title: `Borrow request ${parsed.data.decision}`,
      body: `Your borrow request for ${request.requestedAmount.toLocaleString()} FCFA was ${parsed.data.decision}.${parsed.data.note ? ` Note: ${parsed.data.note}` : ''}`,
      data: { url: '/savings' },
    });
    void pushNotification(notification);
    emailMember({
      recipientIds: [String(request.member)],
      subject: `Borrow request ${parsed.data.decision}`,
      title: `Borrow request ${parsed.data.decision}`,
      message: `Your borrow request for ${request.requestedAmount.toLocaleString()} FCFA was ${parsed.data.decision}.${parsed.data.note ? ` Note: ${parsed.data.note}` : ''}`,
    });
    res.json(request);
  });

  return router;
}
