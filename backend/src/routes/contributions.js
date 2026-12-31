import { Router } from 'express';
import { z } from 'zod';
import Contribution from '../models/Contribution.js';
import JangiCycle from '../models/JangiCycle.js';
import Membership from '../models/Membership.js';
import AppSettings from '../models/AppSettings.js';
import AuditLog from '../models/AuditLog.js';
import Notification from '../models/Notification.js';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import { AppError } from '../middleware/errors.js';
import { getCurrentJangiCycle } from '../services/currentJangiCycle.js';
import { getMemberDataFilter } from '../services/memberDataScope.js';
import {
  calculateLateFee,
  getJangiPaymentPolicy,
  getMonthlyPaymentDueDate,
} from '../services/jangiPaymentSchedule.js';
import { createEmailNotifier } from '../services/emailNotifications.js';
import { sendAppPushNotifications as dispatchAppPushNotifications } from '../services/expoPush.js';

export function createContributionRouter(env, dependencies = {}) {
  const router = Router();
  const notifyEmail = dependencies.notifyMemberEmail || createEmailNotifier(env, {
    users: dependencies.emailUsers,
    fetchImpl: dependencies.emailFetch,
  });
  const emailMember = (payload) => notifyEmail(payload).catch((error) => {
    console.error('Unable to send Jangi contribution email notification:', error);
  });
  const notifyPush = dependencies.notifyAppPush || ((notifications) => (
    dispatchAppPushNotifications(notifications, { env, dependencies })
  ));
  const pushNotification = (notification) => Promise.resolve(notifyPush([notification])).catch((error) => {
    console.error('Unable to send a Jangi contribution push notification:', error);
  });
  const auth = requireAuth(env.JWT_ACCESS_SECRET, (id) => import('../models/User.js').then(({ default: User }) => User.findById(id)));
  router.use(auth);

  router.get('/', async (req, res) => {
    const filter = getMemberDataFilter(req.user, req.query.scope, 'payments:verify');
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
      lateFeePaid: z.number().int().nonnegative().default(0),
      paymentReference: z.string().trim().min(1).optional(),
      evidenceUrl: z.string().url().optional(),
    }).safeParse(req.body);
    if (!parsed.success) throw new AppError(400, parsed.error.issues[0].message);
    const cycle = await getCurrentJangiCycle({ settings: AppSettings, cycles: JangiCycle });
    if (!cycle || String(cycle._id) !== String(parsed.data.cycleId)) {
      throw new AppError(400, 'Payments are only open for the admin-selected Jangi');
    }
    if (cycle.status !== 'active') throw new AppError(400, 'Payments require an active cycle');
    const cycleStartMonth = cycle.startDate.getUTCFullYear() * 12 + cycle.startDate.getUTCMonth();
    const submittedMonth = parsed.data.month.getUTCFullYear() * 12 + parsed.data.month.getUTCMonth();
    if (submittedMonth < cycleStartMonth || submittedMonth >= cycleStartMonth + cycle.durationMonths) {
      throw new AppError(400, 'The selected month is outside this Jangi cycle');
    }
    const membership = await Membership.findOne({ user: req.user._id }).populate('plan');
    if (!membership?.plan) throw new AppError(400, 'A Jangi plan is required');
    const month = new Date(Date.UTC(parsed.data.month.getUTCFullYear(), parsed.data.month.getUTCMonth(), 1));
    const paymentDate = new Date();
    const policy = await getJangiPaymentPolicy();
    const dueDate = getMonthlyPaymentDueDate(month, policy.dueDay);
    const lateFeeAmount = calculateLateFee(dueDate, paymentDate, policy.dailyLateFee, policy.graceDays);
    if (parsed.data.lateFeePaid !== lateFeeAmount) {
      throw new AppError(400, `The full late fee currently due must be included: ${lateFeeAmount} FCFA`);
    }
    const existing = await Contribution.findOne({ member: req.user._id, cycle: cycle._id, month });
    if (existing && ['submitted', 'confirmed'].includes(existing.status)) {
      throw new AppError(409, 'This monthly contribution has already been submitted');
    }
    const contribution = await Contribution.findOneAndUpdate(
      { member: req.user._id, cycle: cycle._id, month },
      {
        expectedAmount: membership.plan.monthlyAmount,
        amountPaid: parsed.data.amountPaid,
        dueDate,
        lateFeeAmount,
        lateFeePaid: parsed.data.lateFeePaid,
        paymentReference: parsed.data.paymentReference,
        evidenceUrl: parsed.data.evidenceUrl,
        paymentDate,
        status: 'submitted',
        recordedBy: req.user._id,
      },
      { new: true, upsert: true, setDefaultsOnInsert: true },
    );
    await AuditLog.create({ actor: req.user._id, action: 'contribution.submit', entityType: 'Contribution', entityId: contribution._id, after: contribution.toObject(), ip: req.ip });
    res.status(201).json(contribution);
  });

  router.post('/:id/verify', requirePermission('payments:verify'), async (req, res) => {
    const parsed = z.object({ decision: z.enum(['confirmed', 'rejected']), note: z.string().optional(), reason: z.string().optional() }).safeParse(req.body);
    if (!parsed.success) throw new AppError(400, parsed.error.issues[0].message);
    const before = await Contribution.findById(req.params.id);
    if (!before) throw new AppError(404, 'Contribution not found');
    if (before.status !== 'submitted') throw new AppError(409, 'Contribution has already been reviewed');
    before.status = parsed.data.decision;
    before.verifiedBy = req.user._id;
    before.verifiedAt = new Date();
    before.adminNote = parsed.data.note;
    before.rejectionReason = parsed.data.reason;
    await before.save();
    if (String(before.member) !== String(req.user._id)) {
      emailMember({
        recipientIds: [String(before.member)],
        subject: `Jangi contribution ${parsed.data.decision}`,
        title: `Jangi contribution ${parsed.data.decision}`,
        message: `Your Jangi contribution of ${before.amountPaid.toLocaleString()} FCFA was ${parsed.data.decision}.${parsed.data.reason ? ` Reason: ${parsed.data.reason}` : ''}`,
      });
    }
    if (String(before.member) !== String(req.user._id)) {
      const notification = await Notification.create({
        recipient: before.member,
        type: 'financial_confirmation',
        title: parsed.data.decision === 'confirmed' ? 'Jangi payment confirmed' : 'Jangi contribution rejected',
        body: `Your Jangi contribution of ${before.amountPaid.toLocaleString()} FCFA was ${parsed.data.decision}.${parsed.data.reason ? ` Reason: ${parsed.data.reason}` : ''}`,
        data: {
          url: '/jangi',
          ...(parsed.data.decision === 'confirmed' ? {
            celebration: {
              title: 'Payment confirmed!',
              message: 'Your Jangi contribution has been confirmed.',
              amount: before.amountPaid,
            },
          } : {}),
        },
      });
      void pushNotification(notification);
    }
    await AuditLog.create({ actor: req.user._id, action: `contribution.${parsed.data.decision}`, entityType: 'Contribution', entityId: before._id, before: before.toObject(), after: before.toObject(), reason: parsed.data.reason, ip: req.ip });
    res.json(before);
  });

  return router;
}
