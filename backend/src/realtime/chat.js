import jwt from 'jsonwebtoken';
import ChatMessage from '../models/ChatMessage.js';
import { chatMessageInputSchema } from '../schemas/chat.js';

const ROOM = 'approved-members';
const MESSAGE_WINDOW_MS = 10_000;
const MESSAGE_WINDOW_LIMIT = 8;

function publicMessage(record) {
  const value = typeof record.toObject === 'function' ? record.toObject() : record;
  const member = value.member && typeof value.member === 'object' ? value.member : {};
  return {
    _id: String(value._id),
    text: value.text,
    media: value.media || [],
    createdAt: value.createdAt,
    member: {
      id: String(member._id || member.id || value.member),
      name: member.name || 'Jangi member',
      picture: member.picture || null,
    },
  };
}

export function attachChatRealtime(io, env, dependencies = {}) {
  const namespace = io.of('/chat');
  const chatMessages = dependencies.chatMessages || ChatMessage;
  const loadUser = dependencies.loadChatUser
    || ((id) => import('../models/User.js').then(({ default: User }) => User.findById(id)));
  const onlineMembers = new Map();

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
    };
    next();
  });

  namespace.on('connection', (socket) => {
    const user = socket.data.chatUser;
    let presence = onlineMembers.get(user.id);
    if (!presence) {
      presence = { member: user, socketIds: new Set() };
      onlineMembers.set(user.id, presence);
    }
    presence.socketIds.add(socket.id);
    socket.join(ROOM);
    namespace.to(ROOM).emit('chat:presence', [...onlineMembers.values()].map(({ member }) => member));

    socket.on('chat:typing', (value) => {
      if (typeof value?.typing !== 'boolean') return;
      socket.data.isChatTyping = value.typing;
      socket.to(ROOM).emit('chat:typing:update', {
        userId: user.id,
        name: user.name,
        typing: value.typing,
      });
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
        const record = await chatMessages.create({ ...parsed.data, member: user.id });
        await record.populate('member', 'name picture');
        const message = publicMessage(record);
        namespace.to(ROOM).emit('chat:message:new', message);
        ack({ ok: true, message });
      } catch (error) {
        console.error('Unable to save group chat message:', error);
        ack({ ok: false, error: 'Your message could not be sent. Please try again.' });
      }
    });

    socket.on('disconnect', () => {
      if (socket.data.isChatTyping) {
        socket.to(ROOM).emit('chat:typing:update', { userId: user.id, name: user.name, typing: false });
      }
      const current = onlineMembers.get(user.id);
      current?.socketIds.delete(socket.id);
      if (current && current.socketIds.size === 0) onlineMembers.delete(user.id);
      namespace.to(ROOM).emit('chat:presence', [...onlineMembers.values()].map(({ member }) => member));
    });
  });

  return namespace;
}
