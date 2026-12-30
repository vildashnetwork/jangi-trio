import { Router } from 'express';
import { z } from 'zod';
import ChatMessage from '../models/ChatMessage.js';
import Contribution from '../models/Contribution.js';
import JangiCycle from '../models/JangiCycle.js';
import Payout from '../models/Payout.js';
import SavingsAccount from '../models/SavingsAccount.js';
import AppSettings from '../models/AppSettings.js';
import { requireAuth } from '../middleware/auth.js';
import { AppError } from '../middleware/errors.js';
import { chatMessageIdSchema } from '../schemas/chat.js';
import { serializeChatMessage } from '../chat/serialize.js';
import { getLinkPreview, LinkPreviewError } from '../chat/linkPreview.js';
import { createLiveKitParticipantToken } from '../chat/livekitToken.js';
import { getCurrentJangiCycle } from '../services/currentJangiCycle.js';
import { isChatAdmin } from '../services/chatAccess.js';

const PAGE_SIZE = 50;
const DEFAULT_CHAT_APPEARANCE = { preset: 'classic', backgroundImage: null };
const chatAppearanceSchema = z.object({
  preset: z.enum(['classic', 'lagoon', 'violet', 'sunset']),
  backgroundImage: z.string().url().max(2048).nullable().refine((value) => {
    if (value === null) return true;
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && url.hostname === 'res.cloudinary.com';
    } catch {
      return false;
    }
  }, 'Chat backgrounds must be hosted on Cloudinary'),
}).strict();
const linkPreviewInputSchema = z.object({
  url: z.string().url().max(2048),
}).strict();
const callTokenInputSchema = z.object({
  roomName: z.string().min(1).max(80),
}).strict();

export function createChatRouter(env, dependencies = {}) {
  const router = Router();
  const chatMessages = dependencies.chatMessages || ChatMessage;
  const loadUser = dependencies.loadChatUser
    || ((id) => import('../models/User.js').then(({ default: User }) => User.findById(id)));
  const loadMembers = dependencies.loadChatMembers || (async () => {
    const { default: User } = await import('../models/User.js');
    return User.find({ status: 'approved' }).select('name picture lastSeenAt').sort({ name: 1 }).lean();
  });
  const loadSummaryMember = dependencies.loadChatSummaryMember || (async (id) => {
    const { default: User } = await import('../models/User.js');
    return User.findOne({ _id: id, status: 'approved' }).select('name picture').lean();
  });
  const loadSelectedCycle = dependencies.loadSelectedJangiCycle || (() => getCurrentJangiCycle({
    settings: AppSettings,
    cycles: JangiCycle,
  }));
  const loadCycleContributions = dependencies.loadChatCycleContributions || ((memberId, cycleId) => (
    Contribution.find({ member: memberId, cycle: cycleId })
      .select('month expectedAmount amountPaid lateFeeAmount lateFeePaid status dueDate paymentDate')
      .sort({ month: 1 })
      .lean()
  ));
  const loadCyclePayouts = dependencies.loadChatCyclePayouts || ((memberId, cycleId) => (
    Payout.find({ member: memberId, cycle: cycleId })
      .select('position amount status scheduledDate recipientConfirmedAt disbursedAt')
      .sort({ position: 1 })
      .lean()
  ));
  const loadSavingsBalance = dependencies.loadChatSavingsBalance || (async (memberId) => {
    const account = await SavingsAccount.findOne({ member: memberId, type: 'individual' }).select('balance').lean();
    return account?.balance || 0;
  });
  const loadAppearance = dependencies.loadChatAppearance || (async () => {
    const setting = await AppSettings.findOne({ key: 'chatAppearance' }).lean();
    return setting?.value || DEFAULT_CHAT_APPEARANCE;
  });
  const saveAppearance = dependencies.saveChatAppearance || (async (value, memberId) => {
    const setting = await AppSettings.findOneAndUpdate(
      { key: 'chatAppearance' },
      { value, updatedBy: memberId },
      { new: true, upsert: true },
    ).lean();
    return setting.value;
  });
  router.use(requireAuth(env.JWT_ACCESS_SECRET, loadUser));

  router.get('/appearance', async (_req, res) => {
    res.json(await loadAppearance());
  });

  router.put('/appearance', async (req, res) => {
    if (!isChatAdmin(req.user)) throw new AppError(403, 'Only a Jangi administrator can change the group chat appearance');
    const parsed = chatAppearanceSchema.safeParse(req.body);
    if (!parsed.success) throw new AppError(400, parsed.error.issues[0].message);
    const appearance = await saveAppearance(parsed.data, req.user._id);
    dependencies.broadcastChatAppearance?.(appearance);
    res.json(appearance);
  });

  router.get('/members', async (_req, res) => {
    const members = await loadMembers();
    res.json({
      members: members.map((member) => ({
        id: String(member._id || member.id),
        name: member.name || 'Jangi member',
        picture: member.picture || null,
        lastSeenAt: member.lastSeenAt ? new Date(member.lastSeenAt).toISOString() : null,
      })),
    });
  });

  router.get('/members/:memberId/jangi-summary', async (req, res) => {
    const parsedId = z.string().regex(/^[\da-f]{24}$/i, 'Invalid member ID').safeParse(req.params.memberId);
    if (!parsedId.success) throw new AppError(400, parsedId.error.issues[0].message);
    const member = await loadSummaryMember(parsedId.data);
    if (!member) throw new AppError(404, 'Jangi member not found');

    const viewerId = String(req.user._id || req.user.id);
    const memberId = String(member._id || member.id);
    const permissions = req.user.permissions || [];
    const hasPermission = (permission) => permissions.includes('*') || permissions.includes(permission);
    const isSelf = viewerId === memberId;
    const visibility = {
      contributions: isSelf || hasPermission('payments:verify'),
      payouts: isSelf || hasPermission('payouts:manage'),
      savings: isSelf || hasPermission('savings:manage'),
    };
    const cycle = await loadSelectedCycle();
    const isParticipant = Boolean(cycle?.participants?.some((participant) => (
      String(participant?._id || participant) === memberId
    )));
    const [contributions, payouts, savingsBalance] = await Promise.all([
      cycle && isParticipant && visibility.contributions
        ? loadCycleContributions(memberId, cycle._id)
        : null,
      cycle && isParticipant && visibility.payouts
        ? loadCyclePayouts(memberId, cycle._id)
        : null,
      visibility.savings ? loadSavingsBalance(memberId) : null,
    ]);
    const draw = cycle?.drawResults?.find((result) => String(result.member?._id || result.member) === memberId);

    res.json({
      member: {
        id: memberId,
        name: member.name || 'Jangi member',
        picture: member.picture || null,
      },
      cycle: cycle ? {
        id: String(cycle._id),
        name: cycle.name,
        status: cycle.status,
        startDate: cycle.startDate,
        endDate: cycle.endDate,
        durationMonths: cycle.durationMonths,
      } : null,
      isParticipant,
      draw: draw ? {
        position: draw.position,
        drawnAt: draw.drawnAt,
        finalized: Boolean(draw.finalized) || (cycle.drawRulesVersion || 1) < 2 || (draw.attempts || 1) >= 2,
      } : null,
      visibility,
      contributions: contributions?.map((item) => ({
        month: item.month,
        expectedAmount: item.expectedAmount,
        amountPaid: item.amountPaid,
        lateFeeAmount: item.lateFeeAmount,
        lateFeePaid: item.lateFeePaid,
        status: item.status,
        dueDate: item.dueDate,
        paymentDate: item.paymentDate,
      })) ?? null,
      payouts: payouts?.map((item) => ({
        position: item.position,
        amount: item.amount,
        status: item.status,
        scheduledDate: item.scheduledDate,
        recipientConfirmedAt: item.recipientConfirmedAt,
        disbursedAt: item.disbursedAt,
      })) ?? null,
      savings: visibility.savings ? { balance: savingsBalance } : null,
    });
  });

  router.post('/link-preview', async (req, res) => {
    const parsed = linkPreviewInputSchema.safeParse(req.body);
    if (!parsed.success) throw new AppError(400, parsed.error.issues[0].message);
    try {
      res.json({ preview: await getLinkPreview(parsed.data.url) });
    } catch (previewError) {
      if (previewError instanceof LinkPreviewError) throw new AppError(previewError.statusCode, previewError.message);
      throw new AppError(502, 'The link preview could not be fetched.');
    }
  });

  router.post('/calls/token', async (req, res) => {
    const parsed = callTokenInputSchema.safeParse(req.body);
    if (!parsed.success) throw new AppError(400, parsed.error.issues[0].message);
    if (!env.LIVEKIT_URL || !env.LIVEKIT_API_KEY || !env.LIVEKIT_API_SECRET || !dependencies.chatCallSessions) {
      throw new AppError(503, 'Group video calls are not configured on this server.');
    }

    const memberId = String(req.user._id || req.user.id);
    const call = dependencies.chatCallSessions.getForMember(parsed.data.roomName, memberId);
    if (!call) throw new AppError(403, 'Join the active group call before requesting a video token.');

    const createToken = dependencies.createLiveKitToken || createLiveKitParticipantToken;
    const token = await createToken({
      apiKey: env.LIVEKIT_API_KEY,
      apiSecret: env.LIVEKIT_API_SECRET,
      roomName: call.roomName,
      memberId,
      memberName: req.user.name || 'Jangi member',
    });
    res.json({ serverUrl: env.LIVEKIT_URL, token, call });
  });

  router.get('/messages', async (req, res) => {
    const filter = { hiddenFor: { $ne: req.user._id } };
    if (req.query.before !== undefined) {
      const parsed = chatMessageIdSchema.safeParse(req.query.before);
      if (!parsed.success) throw new AppError(400, parsed.error.issues[0].message);
      filter._id = { $lt: parsed.data };
    }

    const records = await chatMessages.find(filter)
      .sort({ _id: -1 })
      .limit(PAGE_SIZE + 1)
      .populate('member', 'name picture')
      .lean();
    const hasMore = records.length > PAGE_SIZE;
    const messages = records.slice(0, PAGE_SIZE).reverse();
    res.json({
      messages: messages.map(serializeChatMessage),
      hasMore,
      nextCursor: hasMore ? String(records[PAGE_SIZE - 1]._id) : null,
    });
  });

  router.get('/media', async (req, res) => {
    const filter = {
      hiddenFor: { $ne: req.user._id },
      deletedAt: null,
      'media.0': { $exists: true },
    };
    if (req.query.before !== undefined) {
      const parsed = chatMessageIdSchema.safeParse(req.query.before);
      if (!parsed.success) throw new AppError(400, parsed.error.issues[0].message);
      filter._id = { $lt: parsed.data };
    }

    const records = await chatMessages.find(filter)
      .sort({ _id: -1 })
      .limit(PAGE_SIZE + 1)
      .populate('member', 'name picture')
      .lean();
    const hasMore = records.length > PAGE_SIZE;
    const messages = records.slice(0, PAGE_SIZE);
    const media = messages.flatMap((record) => {
      const messageId = String(record._id);
      const member = record.member && typeof record.member === 'object' ? record.member : {};
      return (record.media || []).map((item, index) => ({
        ...item,
        id: `${messageId}:${index}`,
        messageId,
        member: {
          id: String(member._id || member.id || record.member),
          name: member.name || 'Jangi member',
          picture: member.picture || null,
        },
        createdAt: record.createdAt,
      }));
    });

    res.json({
      media,
      hasMore,
      nextCursor: hasMore ? String(records[PAGE_SIZE - 1]._id) : null,
    });
  });

  return router;
}
