import { Router } from 'express';
import { z } from 'zod';
import Payout from '../models/Payout.js';
import Ballot from '../models/Ballot.js';
import JangiCycle from '../models/JangiCycle.js';
import AuditLog from '../models/AuditLog.js';
import Notification from '../models/Notification.js';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import { AppError } from '../middleware/errors.js';
import { getMemberDataFilter } from '../services/memberDataScope.js';
import { createEmailNotifier } from '../services/emailNotifications.js';
import { sendAppPushNotifications as dispatchAppPushNotifications } from '../services/expoPush.js';

export function matchesFinalizedJangiDraw(cycle, memberId, position) {
  const draw = cycle?.drawResults?.find((item) => String(item.member?._id || item.member) === String(memberId));
  if (!draw || draw.position !== position) return false;
  return (cycle.drawRulesVersion || 1) < 2 || Boolean(draw.finalized) || (draw.attempts || 1) >= 2;
}

export function isPayoutDateReached(payout, now = new Date()) {
  return !payout.scheduledDate || new Date(payout.scheduledDate) <= now;
}

export function isPayoutRecipientConfirmationOpen(payout, now = new Date()) {
  return ['scheduled', 'approved'].includes(payout.status)
    && Boolean(payout.scheduledDate)
    && isPayoutDateReached(payout, now)
    && !payout.recipientConfirmedAt;
}

export function isPayoutReadyForAdminConfirmation(payout, now = new Date()) {
  return ['scheduled', 'approved'].includes(payout.status)
    && isPayoutDateReached(payout, now)
    && Boolean(payout.recipientConfirmedAt);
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

export function createPayoutRouter(env, dependencies = {}) {
  const router = Router();
  const notifyEmail = dependencies.notifyMemberEmail || createEmailNotifier(env, {
    users: dependencies.emailUsers,
    fetchImpl: dependencies.emailFetch,
  });
  const emailMember = (payload) => notifyEmail(payload).catch((error) => {
    console.error('Unable to send Jangi payout email notification:', error);
  });
  const notifyPush = dependencies.notifyAppPush || ((notifications) => (
    dispatchAppPushNotifications(notifications, { env, dependencies })
  ));
  const pushNotification = (notification) => Promise.resolve(notifyPush([notification])).catch((error) => {
    console.error('Unable to send a Jangi payout push notification:', error);
  });
  const auth = requireAuth(env.JWT_ACCESS_SECRET, (id) => import('../models/User.js').then(({ default: User }) => User.findById(id)));
  router.use(auth);

  router.get('/', async (req, res) => {
    const filter = getMemberDataFilter(req.user, req.query.scope, 'payouts:manage');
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
      .populate('approvedBy disbursedBy recipientConfirmedBy', 'name email'));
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
    const notification = await Notification.create({
      recipient: payout.member,
      type: 'jangi_payout_scheduled',
      title: 'Your Jangi payout is scheduled',
      body: payout.scheduledDate
        ? `Your payout of ${payout.amount.toLocaleString()} FCFA is scheduled for ${new Date(payout.scheduledDate).toLocaleDateString()}.`
        : `Your Jangi payout of ${payout.amount.toLocaleString()} FCFA is ready for processing.`,
      data: { url: '/jangi' },
    });
    void pushNotification(notification);
    emailMember({
      recipientIds: [String(payout.member)],
      subject: 'Jangi payout scheduled',
      title: 'Your Jangi payout is scheduled',
      message: `Your payout of ${payout.amount.toLocaleString()} FCFA is scheduled for ${new Date(payout.scheduledDate).toLocaleDateString()}.`,
    });
    res.status(201).json(payout);
  });

  router.post('/:id/confirm-receipt', async (req, res) => {
    const before = await Payout.findById(req.params.id);
    if (!before) throw new AppError(404, 'Payout not found');
    if (String(before.member) !== String(req.user._id)) {
      throw new AppError(403, 'Only the payout recipient can confirm receipt');
    }
    if (!before.scheduledDate) {
      throw new AppError(409, 'The admin must schedule this payout before you can confirm receipt');
    }
    if (!isPayoutRecipientConfirmationOpen(before)) {
      if (before.status !== 'scheduled' && before.status !== 'approved') {
        throw new AppError(409, 'This payout is not awaiting receipt confirmation');
      }
      if (before.recipientConfirmedAt) {
        throw new AppError(409, 'Receipt has already been confirmed');
      }
      throw new AppError(409, 'You can only confirm receipt on or after the scheduled date');
    }

    const recipientConfirmedAt = new Date();
    const payout = await Payout.findOneAndUpdate(
      {
        _id: before._id,
        member: req.user._id,
        status: { $in: ['scheduled', 'approved'] },
        scheduledDate: { $lte: recipientConfirmedAt },
        $or: [{ recipientConfirmedAt: { $exists: false } }, { recipientConfirmedAt: null }],
      },
      { $set: { recipientConfirmedAt, recipientConfirmedBy: req.user._id } },
      { new: true },
    );
    if (!payout) throw new AppError(409, 'Payout changed before receipt could be confirmed');
    await AuditLog.create({
      actor: req.user._id,
      action: 'payout.recipient_confirm',
      entityType: 'Payout',
      entityId: payout._id,
      before: before.toObject(),
      after: payout.toObject(),
      ip: req.ip,
    });
    res.json(payout);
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
    if (!isPayoutReadyForAdminConfirmation(before, disbursedAt)) {
      throw new AppError(409, 'The member must confirm receipt before the admin can confirm this payout');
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
    if (String(payout.member) !== String(req.user._id)) {
      emailMember({
        recipientIds: [String(payout.member)],
        subject: 'Jangi payout confirmed',
        title: 'Your Jangi payout is confirmed',
        message: `Your Jangi payout of ${payout.amount.toLocaleString()} FCFA has been disbursed.`,
      });
      const notification = await Notification.create({
        recipient: payout.member,
        type: 'financial_confirmation',
        title: 'Jangi payout confirmed',
        body: `Your Jangi payout of ${payout.amount.toLocaleString()} FCFA has been confirmed.`,
        data: {
          url: '/jangi',
          celebration: {
            title: 'Payout confirmed!',
            message: 'Your Jangi payout has been confirmed.',
            amount: payout.amount,
          },
        },
      });
      void pushNotification(notification);
    }
    res.json(payout);
  });

  return router;
}
