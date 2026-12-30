import { Router } from 'express';
import { z } from 'zod';
import Meeting from '../models/Meeting.js';
import Announcement from '../models/Announcement.js';
import Notification from '../models/Notification.js';
import PushDevice from '../models/PushDevice.js';
import AuditLog from '../models/AuditLog.js';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import { AppError } from '../middleware/errors.js';
import { sendExpoPushBatch as dispatchExpoPushBatch } from '../services/expoPush.js';

const pushTokenSchema = z.object({
  token: z.string().regex(/^(Expo|Exponent)PushToken\[[A-Za-z0-9_.-]+\]$/, 'Invalid Expo push token'),
  platform: z.enum(['android', 'ios']),
}).strict();

export function createOperationsRouter(env, dependencies = {}) {
  const router = Router();
  const pushDevices = dependencies.pushDevices || PushDevice;
  const sendPushBatch = dependencies.sendExpoPushBatch
    || ((messages) => dispatchExpoPushBatch(messages, { env, fetchImpl: dependencies.pushFetch || fetch }));
  const loadUser = dependencies.loadOperationsUser
    || ((id) => import('../models/User.js').then(({ default: User }) => User.findById(id)));
  const auth = requireAuth(env.JWT_ACCESS_SECRET, loadUser);
  router.use(auth);

  router.get('/meetings', async (_req, res) => res.json(await Meeting.find().sort({ scheduledAt: 1 }).populate('createdBy publishedBy')));
  router.post('/meetings', requirePermission('meetings:manage'), async (req, res) => {
    const parsed = z.object({ title: z.string().min(2), agenda: z.string().min(3), scheduledAt: z.coerce.date(), location: z.string().optional() }).safeParse(req.body);
    if (!parsed.success) throw new AppError(400, parsed.error.issues[0].message);
    const meeting = await Meeting.create({ ...parsed.data, createdBy: req.user._id });
    await AuditLog.create({ actor: req.user._id, action: 'meeting.create', entityType: 'Meeting', entityId: meeting._id, after: meeting.toObject(), ip: req.ip });
    res.status(201).json(meeting);
  });
  router.patch('/meetings/:id/minutes', requirePermission('minutes:manage'), async (req, res) => {
    const parsed = z.object({ minutes: z.string().min(1), decisions: z.array(z.string()).optional(), status: z.enum(['scheduled', 'completed', 'cancelled']).optional() }).safeParse(req.body);
    if (!parsed.success) throw new AppError(400, parsed.error.issues[0].message);
    const meeting = await Meeting.findById(req.params.id);
    if (!meeting) throw new AppError(404, 'Meeting not found');
    Object.assign(meeting, parsed.data, { publishedBy: req.user._id });
    await meeting.save();
    await AuditLog.create({ actor: req.user._id, action: 'meeting.minutes.publish', entityType: 'Meeting', entityId: meeting._id, after: meeting.toObject(), ip: req.ip });
    res.json(meeting);
  });

  router.get('/announcements', async (_req, res) => res.json(await Announcement.find().sort({ publishedAt: -1 })));
  router.post('/announcements', requirePermission('announcements:manage'), async (req, res) => {
    const parsed = z.object({ title: z.string().min(2), body: z.string().min(3), expiresAt: z.coerce.date().optional() }).safeParse(req.body);
    if (!parsed.success) throw new AppError(400, parsed.error.issues[0].message);
    const announcement = await Announcement.create({ ...parsed.data, createdBy: req.user._id });
    res.status(201).json(announcement);
  });

  router.get('/notifications', async (req, res) => res.json(await Notification.find({ recipient: req.user._id }).sort({ createdAt: -1 }).limit(100)));
  router.put('/notifications/push-token', async (req, res) => {
    const parsed = pushTokenSchema.safeParse(req.body);
    if (!parsed.success) throw new AppError(400, parsed.error.issues[0].message);
    await pushDevices.findOneAndUpdate(
      { token: parsed.data.token },
      { $set: { user: req.user._id, platform: parsed.data.platform } },
      { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true },
    );
    res.json({ registered: true });
  });
  router.delete('/notifications/push-token', async (req, res) => {
    const parsed = z.object({ token: pushTokenSchema.shape.token }).strict().safeParse(req.body);
    if (!parsed.success) throw new AppError(400, parsed.error.issues[0].message);
    await pushDevices.deleteOne({ token: parsed.data.token, user: req.user._id });
    res.status(204).end();
  });
  router.post('/notifications/push-test', async (req, res) => {
    const devices = await pushDevices.find({ user: req.user._id }).select('token').lean();
    if (!devices.length) throw new AppError(409, 'Enable chat notifications on this device before sending a test.');
    const tickets = [];
    for (let offset = 0; offset < devices.length; offset += 100) {
      const batch = devices.slice(offset, offset + 100);
      tickets.push(...await sendPushBatch(batch.map((device) => ({
        to: device.token,
        sound: 'default',
        title: 'Jangi notifications are working',
        body: 'This device can receive chat alerts.',
        data: { kind: 'push_test' },
        channelId: 'chat-messages',
        priority: 'high',
      }))));
    }
    const failures = [];
    for (let index = 0; index < tickets.length; index += 1) {
      const ticket = tickets[index];
      if (ticket.status === 'ok') continue;
      failures.push(ticket.message || ticket.details?.error || 'Expo rejected a notification.');
      if (ticket.details?.error === 'DeviceNotRegistered') {
        await pushDevices.deleteOne({ token: devices[index].token, user: req.user._id });
      }
    }
    res.json({ accepted: tickets.length - failures.length, failures });
  });
  router.post('/notifications/:id/read', async (req, res) => {
    const notification = await Notification.findOneAndUpdate({ _id: req.params.id, recipient: req.user._id }, { readAt: new Date() }, { new: true });
    if (!notification) throw new AppError(404, 'Notification not found');
    res.json(notification);
  });

  return router;
}
