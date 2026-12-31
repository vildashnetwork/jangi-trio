import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import ChatMessage from '../models/ChatMessage.js';
import User from '../models/User.js';
import { serializeChatMessage } from '../chat/serialize.js';
import {
  chatMessageIdSchema,
  chatMessageInputSchema,
  chatReactionSchema,
  chatVoteSchema,
} from '../schemas/chat.js';
import { notifyChatCallMembers as sendCallPush, notifyChatMembers as sendChatPush } from '../services/expoPush.js';
import { createEmailNotifier } from '../services/emailNotifications.js';
import { isChatAdmin } from '../services/chatAccess.js';

const ROOM = 'approved-members';
const MESSAGE_WINDOW_MS = 10_000;
const MESSAGE_WINDOW_LIMIT = 8;

function mapValue(value, key) {
  return value instanceof Map ? value.get(key) : value?.[key];
}

export function attachChatRealtime(io, env, dependencies = {}) {
  const namespace = io.of('/chat');
  const chatMessages = dependencies.chatMessages || ChatMessage;
  const notifyChat = dependencies.notifyChat || ((message, sender, suppressedUserIds) => (
    sendChatPush({ message, sender, suppressedUserIds, env })
  ));
  const notifyCall = dependencies.notifyCall || ((notification) => sendCallPush({ ...notification, env }));
  const notifyEmail = dependencies.notifyMemberEmail || createEmailNotifier(env, {
    users: dependencies.emailUsers || User,
    fetchImpl: dependencies.emailFetch,
  });
  const chatCallSessions = dependencies.chatCallSessions;
  const loadUser = dependencies.loadChatUser
    || ((id) => import('../models/User.js').then(({ default: User }) => User.findById(id)));
  const updateLastSeen = dependencies.updateChatLastSeen || (async (id, lastSeenAt) => {
    const { default: User } = await import('../models/User.js');
    await User.updateOne({ _id: id }, { $set: { lastSeenAt } });
  });
  const onlineMembers = new Map();
  const activeChatSockets = new Map();
  const activeCallSockets = new Map();

  namespace.use(async (socket, next) => {
    let payload;
    try {
      const token = socket.handshake.auth?.token;
      if (typeof token !== 'string') throw new Error('Missing token');
      payload = jwt.verify(token, env.JWT_ACCESS_SECRET, { algorithms: ['HS256'] });
      if (payload.type !== 'access' || typeof payload.sub !== 'string') throw new Error('Invalid token');
    } catch {
      next(new Error('Authentication required'));
      return;
    }

    const user = await loadUser(payload.sub);
    if (!user || user.status !== 'approved') {
      next(new Error('Membership not approved'));
      return;
    }
    socket.data.chatUser = {
      id: String(user._id),
      name: user.name || 'Jangi member',
      picture: user.picture || null,
      permissions: user.permissions || [],
      roles: user.roles || [],
    };
    next();
  });

  namespace.on('connection', (socket) => {
    const user = socket.data.chatUser;
    let presence = onlineMembers.get(user.id);
    const becameOnline = !presence;
    if (!presence) {
      presence = { member: user, socketIds: new Set() };
      onlineMembers.set(user.id, presence);
    }
    presence.socketIds.add(socket.id);
    socket.join(ROOM);
    socket.join(`member:${user.id}`);
    namespace.to(ROOM).emit('chat:presence', [...onlineMembers.values()].map(({ member }) => member));
    socket.emit('chat:call:state', chatCallSessions?.getActive() || null);
    if (becameOnline) {
      notifyEmail({
        excludeIds: [user.id],
        subject: `${user.name} is online in Jangi`,
        title: 'A Jangi member is online',
        message: `${user.name} is now online in the Jangi app.`,
      }).catch((error) => console.error('Unable to email members about online presence:', error));
    }

    socket.on('chat:activity', (value) => {
      if (typeof value?.active !== 'boolean') return;
      socket.data.chatActive = value.active;
      let activeSockets = activeChatSockets.get(user.id);
      if (!activeSockets && value.active) {
        activeSockets = new Set();
        activeChatSockets.set(user.id, activeSockets);
      }
      if (value.active) activeSockets?.add(socket.id);
      else {
        activeSockets?.delete(socket.id);
        if (activeSockets?.size === 0) activeChatSockets.delete(user.id);
      }
    });

    socket.on('chat:call:activity', (value, acknowledge) => {
      if (typeof value?.active !== 'boolean') {
        if (typeof acknowledge === 'function') acknowledge({ ok: false, error: 'Invalid call activity state.' });
        return;
      }
      let activeSockets = activeCallSockets.get(user.id);
      if (!activeSockets && value.active) {
        activeSockets = new Set();
        activeCallSockets.set(user.id, activeSockets);
      }
      if (value.active) activeSockets?.add(socket.id);
      else {
        activeSockets?.delete(socket.id);
        if (activeSockets?.size === 0) activeCallSockets.delete(user.id);
      }
      if (typeof acknowledge === 'function') acknowledge({ ok: true });
    });

    socket.on('chat:typing', (value) => {
      if (typeof value?.typing !== 'boolean') return;
      socket.data.isChatTyping = value.typing;
      socket.to(ROOM).emit('chat:typing:update', {
        userId: user.id,
        name: user.name,
        typing: value.typing,
      });
    });

    const acknowledgeCall = (acknowledge, result) => {
      if (typeof acknowledge === 'function') acknowledge(result);
    };
    const publishCallState = () => {
      namespace.to(ROOM).emit('chat:call:state', chatCallSessions?.getActive() || null);
    };
    const callsConfigured = Boolean(env.LIVEKIT_URL && env.LIVEKIT_API_KEY && env.LIVEKIT_API_SECRET && chatCallSessions);

    socket.on('chat:call:start', (payload, acknowledge) => {
      const ack = typeof payload === 'function' ? payload : acknowledge;
      if (!callsConfigured) {
        acknowledgeCall(ack, { ok: false, error: 'Group video calls are not configured on this server.' });
        return;
      }
      try {
        const call = chatCallSessions.start(user, socket.id);
        publishCallState();
        acknowledgeCall(ack, { ok: true, call });
        notifyEmail({
          excludeIds: [user.id],
          subject: `${user.name} started a Jangi video call`,
          title: 'A Jangi group video call has started',
          message: `${user.name} started a group video call. Open Jangi Management to join.`,
        }).catch((error) => console.error('Unable to email members about a group call:', error));
        notifyCall({
          caller: user,
          call,
          suppressedUserIds: [...activeCallSockets.keys()],
        }).catch((error) => console.error('Unable to queue incoming group call push notifications:', error));
      } catch (error) {
        acknowledgeCall(ack, { ok: false, error: error.message || 'Unable to start a group call.' });
      }
    });

    socket.on('chat:call:join', (payload, acknowledge) => {
      if (!callsConfigured) {
        acknowledgeCall(acknowledge, { ok: false, error: 'Group video calls are not configured on this server.' });
        return;
      }
      try {
        const call = chatCallSessions.join(payload?.roomName, user, socket.id);
        publishCallState();
        acknowledgeCall(acknowledge, { ok: true, call });
      } catch (error) {
        acknowledgeCall(acknowledge, { ok: false, error: error.message || 'Unable to join the group call.' });
      }
    });

    socket.on('chat:call:leave', (payload, acknowledge) => {
      const call = chatCallSessions?.leave(payload?.roomName, user.id, socket.id) || null;
      publishCallState();
      acknowledgeCall(acknowledge, { ok: true, call });
    });

    socket.on('chat:call:end', (payload, acknowledge) => {
      try {
        if (!chatCallSessions) throw new Error('Group video calls are not configured on this server.');
        chatCallSessions.end(payload?.roomName, user.id);
        publishCallState();
        acknowledgeCall(acknowledge, { ok: true, call: null });
      } catch (error) {
        acknowledgeCall(acknowledge, { ok: false, error: error.message || 'Unable to end the group call.' });
      }
    });

    socket.on('chat:message', async (input, acknowledge) => {
      const ack = typeof acknowledge === 'function' ? acknowledge : () => {};
      const now = Date.now();
      let window = socket.data.chatMessageWindow;
      if (!window || now - window.startedAt >= MESSAGE_WINDOW_MS) {
        window = { startedAt: now, count: 0 };
        socket.data.chatMessageWindow = window;
      }
      if (window.count >= MESSAGE_WINDOW_LIMIT) {
        ack({ ok: false, error: 'You are sending messages too quickly. Try again shortly.' });
        return;
      }
      window.count += 1;

      const parsed = chatMessageInputSchema.safeParse(input);
      if (!parsed.success) {
        ack({ ok: false, error: parsed.error.issues[0].message });
        return;
      }

      try {
        const { replyToId, poll: pollInput, ...messageInput } = parsed.data;
        let replyTo;
        if (replyToId) {
          const quoted = await chatMessages.findOne({
            _id: replyToId,
            deletedAt: null,
            hiddenFor: { $ne: user.id },
          }).populate('member', 'name');
          if (!quoted) {
            ack({ ok: false, error: 'That message is no longer available to reply to.' });
            return;
          }
          const quotedMember = quoted.member && typeof quoted.member === 'object' ? quoted.member : {};
          replyTo = {
            messageId: quoted._id,
            memberName: quotedMember.name || 'Jangi member',
            text: quoted.text || '',
            hasMedia: Boolean(quoted.media?.length),
          };
        }
        const poll = pollInput ? {
          ...pollInput,
          options: pollInput.options.map((text) => ({ id: randomUUID(), text })),
          votes: new Map(),
        } : undefined;
        const record = await chatMessages.create({
          ...messageInput,
          poll,
          replyTo,
          member: user.id,
          readBy: [user.id],
        });
        await record.populate('member', 'name picture');
        const message = serializeChatMessage(record);
        namespace.to(ROOM).emit('chat:message:new', message);
        ack({ ok: true, message });
        notifyChat(message, user, [...activeChatSockets.keys()])
          .catch((error) => console.error('Unable to queue group chat push notifications:', error));
      } catch (error) {
        console.error('Unable to save group chat message:', error);
        ack({ ok: false, error: 'Your message could not be sent. Please try again.' });
      }
    });

    const runAction = (event, operation, fallbackMessage) => {
      socket.on(event, async (payload, acknowledge) => {
        const ack = typeof acknowledge === 'function' ? acknowledge : () => {};
        try {
          ack(await operation(payload));
        } catch (error) {
          console.error(`Group chat ${event} failed:`, error);
          ack({ ok: false, error: fallbackMessage });
        }
      });
    };

    runAction('chat:delete-for-me', async (payload) => {
      const parsed = chatMessageIdSchema.safeParse(payload?.messageId);
      if (!parsed.success) return { ok: false, error: 'Invalid message ID.' };
      const result = await chatMessages.updateOne(
        { _id: parsed.data, hiddenFor: { $ne: user.id } },
        { $addToSet: { hiddenFor: user.id } },
      );
      if (!result.matchedCount) return { ok: false, error: 'Message not found.' };
      socket.to(`member:${user.id}`).emit('chat:message:hidden', { messageId: parsed.data });
      return { ok: true, messageId: parsed.data };
    }, 'The message could not be hidden.');

    runAction('chat:delete-for-everyone', async (payload) => {
      const parsed = chatMessageIdSchema.safeParse(payload?.messageId);
      if (!parsed.success) return { ok: false, error: 'Invalid message ID.' };
      const record = await chatMessages.findById(parsed.data);
      if (!record || record.deletedAt) return { ok: false, error: 'Message not found.' };
      const authorId = String(record.member?._id || record.member);
      if (authorId !== user.id && !isChatAdmin(user)) return { ok: false, error: 'Only the sender or a Jangi administrator can delete this for everyone.' };
      record.text = '';
      record.media = [];
      record.poll = undefined;
      record.replyTo = undefined;
      record.reactions = new Map();
      record.deletedAt = new Date();
      record.deletedBy = user.id;
      await record.save();
      await record.populate('member', 'name picture');
      const message = serializeChatMessage(record);
      namespace.to(ROOM).emit('chat:message:update', message);
      return { ok: true, message };
    }, 'The message could not be deleted for everyone.');

    runAction('chat:reaction', async (payload) => {
      const parsed = chatReactionSchema.safeParse(payload);
      if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
      const record = await chatMessages.findOne({
        _id: parsed.data.messageId,
        deletedAt: null,
        hiddenFor: { $ne: user.id },
      });
      if (!record) return { ok: false, error: 'Message not found.' };
      const currentEmoji = mapValue(record.reactions, user.id);
      const path = `reactions.${user.id}`;
      const update = currentEmoji === parsed.data.emoji
        ? { $unset: { [path]: '' } }
        : { $set: { [path]: parsed.data.emoji } };
      const updated = await chatMessages.findOneAndUpdate(
        { _id: parsed.data.messageId, deletedAt: null, hiddenFor: { $ne: user.id } },
        update,
        { new: true },
      ).populate('member', 'name picture');
      if (!updated) return { ok: false, error: 'Message not found.' };
      const message = serializeChatMessage(updated);
      namespace.to(ROOM).emit('chat:message:update', message);
      return { ok: true, message };
    }, 'Your reaction could not be saved.');

    runAction('chat:poll:vote', async (payload) => {
      const parsed = chatVoteSchema.safeParse(payload);
      if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
      const record = await chatMessages.findOne({
        _id: parsed.data.messageId,
        type: 'poll',
        deletedAt: null,
        hiddenFor: { $ne: user.id },
      });
      if (!record?.poll) return { ok: false, error: 'Poll not found.' };
      if (record.poll.closedAt) return { ok: false, error: 'This poll is closed.' };
      const optionIds = record.poll.options.map((option) => option.id);
      if (parsed.data.optionIds.some((id) => !optionIds.includes(id))) return { ok: false, error: 'Choose a valid poll option.' };
      if (!record.poll.allowMultiple && parsed.data.optionIds.length !== 1) return { ok: false, error: 'Choose one option for this poll.' };
      const updated = await chatMessages.findOneAndUpdate({
        _id: parsed.data.messageId,
        type: 'poll',
        deletedAt: null,
        'poll.closedAt': null,
        hiddenFor: { $ne: user.id },
      }, {
        $set: { [`poll.votes.${user.id}`]: parsed.data.optionIds },
      }, { new: true }).populate('member', 'name picture');
      if (!updated) return { ok: false, error: 'This poll is closed.' };
      const message = serializeChatMessage(updated);
      namespace.to(ROOM).emit('chat:message:update', message);
      return { ok: true, message };
    }, 'Your poll vote could not be saved.');

    runAction('chat:poll:close', async (payload) => {
      const parsed = chatMessageIdSchema.safeParse(payload?.messageId);
      if (!parsed.success) return { ok: false, error: 'Invalid poll ID.' };
      const updated = await chatMessages.findOneAndUpdate({
        _id: parsed.data,
        type: 'poll',
        member: user.id,
        'poll.closedAt': null,
        deletedAt: null,
      }, { $set: { 'poll.closedAt': new Date() } }, { new: true }).populate('member', 'name picture');
      if (!updated) return { ok: false, error: 'Only the poll creator can close an open poll.' };
      const message = serializeChatMessage(updated);
      namespace.to(ROOM).emit('chat:message:update', message);
      return { ok: true, message };
    }, 'The poll could not be closed.');

    runAction('chat:read', async (payload) => {
      const parsed = z.array(chatMessageIdSchema).max(50).safeParse(payload?.messageIds);
      if (!parsed.success) return { ok: false, error: 'Invalid read receipt.' };
      const messageIds = [...new Set(parsed.data)];
      if (!messageIds.length) return { ok: true };
      const readAt = new Date();
      await chatMessages.updateMany({
        _id: { $in: messageIds },
        member: { $ne: user.id },
        deletedAt: null,
        hiddenFor: { $ne: user.id },
        readBy: { $ne: user.id },
      }, {
        $addToSet: { readBy: user.id },
        $push: { readReceipts: { memberId: user.id, readAt } },
      });
      namespace.to(ROOM).emit('chat:read:update', {
        memberId: user.id,
        memberName: user.name,
        memberPicture: user.picture,
        messageIds,
        readAt,
      });
      return { ok: true };
    }, 'Read receipts could not be updated.');

    socket.on('disconnect', () => {
      if (chatCallSessions?.getActive()) {
        chatCallSessions.disconnect(user.id, socket.id);
        publishCallState();
      }
      if (socket.data.isChatTyping) {
        socket.to(ROOM).emit('chat:typing:update', { userId: user.id, name: user.name, typing: false });
      }
      const current = onlineMembers.get(user.id);
      current?.socketIds.delete(socket.id);
      if (current && current.socketIds.size === 0) {
        onlineMembers.delete(user.id);
        const lastSeenAt = new Date();
        updateLastSeen(user.id, lastSeenAt)
          .then(() => namespace.to(ROOM).emit('chat:last-seen:update', {
            memberId: user.id,
            lastSeenAt: lastSeenAt.toISOString(),
          }))
          .catch((error) => console.error('Unable to persist group chat last-seen status:', error));
      }
      const activeSockets = activeChatSockets.get(user.id);
      activeSockets?.delete(socket.id);
      if (activeSockets?.size === 0) activeChatSockets.delete(user.id);
      const callSockets = activeCallSockets.get(user.id);
      callSockets?.delete(socket.id);
      if (callSockets?.size === 0) activeCallSockets.delete(user.id);
      namespace.to(ROOM).emit('chat:presence', [...onlineMembers.values()].map(({ member }) => member));
    });
  });

  return namespace;
}
