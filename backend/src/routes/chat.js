import { Router } from 'express';
import { z } from 'zod';
import ChatMessage from '../models/ChatMessage.js';
import { requireAuth } from '../middleware/auth.js';
import { AppError } from '../middleware/errors.js';
import { chatMessageIdSchema } from '../schemas/chat.js';
import { serializeChatMessage } from '../chat/serialize.js';
import { getLinkPreview, LinkPreviewError } from '../chat/linkPreview.js';
import { createLiveKitParticipantToken } from '../chat/livekitToken.js';

const PAGE_SIZE = 50;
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
    return User.find({ status: 'approved' }).select('name picture').sort({ name: 1 }).lean();
  });
  router.use(requireAuth(env.JWT_ACCESS_SECRET, loadUser));

  router.get('/members', async (_req, res) => {
    const members = await loadMembers();
    res.json({
      members: members.map((member) => ({
        id: String(member._id || member.id),
        name: member.name || 'Jangi member',
        picture: member.picture || null,
      })),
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
