import { Router } from 'express';
import { z } from 'zod';
import Meeting from '../models/Meeting.js';
import Announcement from '../models/Announcement.js';
import Notification from '../models/Notification.js';
import PushDevice from '../models/PushDevice.js';
import WebPushSubscription from '../models/WebPushSubscription.js';
import AuditLog from '../models/AuditLog.js';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import { AppError } from '../middleware/errors.js';
import {
  sendAppPushNotifications as dispatchAppPushNotifications,
  sendExpoPushBatch as dispatchExpoPushBatch,
} from '../services/expoPush.js';
import { isWebPushConfigured, sendWebPushNotification as dispatchWebPushNotification } from '../services/webPush.js';

const pushTokenSchema = z.object({
  token: z.string().regex(/^(Expo|Exponent)PushToken\[[A-Za-z0-9_.-]+\]$/, 'Invalid Expo push token'),
  platform: z.enum(['android', 'ios']),
}).strict();
const webPushSubscriptionSchema = z.object({
  endpoint: z.string().url().refine((value) => new URL(value).protocol === 'https:', 'Push endpoint must use HTTPS'),
  expirationTime: z.number().nullable().optional(),
  keys: z.object({
    p256dh: z.string().min(20).max(200),
    auth: z.string().min(16).max(200),
  }).strict(),
}).strict();
const webPushEndpointSchema = z.object({
  endpoint: z.string().url().refine((value) => new URL(value).protocol === 'https:', 'Push endpoint must use HTTPS'),
}).strict();

export function createOperationsRouter(env, dependencies = {}) {
  const router = Router();
  const pushDevices = dependencies.pushDevices || PushDevice;
  const webPushSubscriptions = dependencies.webPushSubscriptions || WebPushSubscription;
  const sendPushBatch = dependencies.sendExpoPushBatch
    || ((messages) => dispatchExpoPushBatch(messages, { env, fetchImpl: dependencies.pushFetch || fetch }));
  const sendWebPushNotification = dependencies.sendWebPushNotification
    || ((subscription, payload) => dispatchWebPushNotification(subscription, payload, {
      env,
      webPushClient: dependencies.webPushClient,
    }));
  const loadApprovedUsers = dependencies.loadApprovedUsers
    || (() => import('../models/User.js').then(({ default: User }) => User.find({ status: 'approved' }).select('_id').lean()));
  const loadUser = dependencies.loadOperationsUser
    || ((id) => import('../models/User.js').then(({ default: User }) => User.findById(id)));
  const notifyApprovedMembers = async (actorId, notification) => {
    const members = await loadApprovedUsers();
    const recipients = members.filter((member) => String(member._id) !== String(actorId));
    if (!recipients.length) return;
    const records = await Notification.insertMany(recipients.map((member) => ({
      recipient: member._id,
      ...notification,
    })));
    void dispatchAppPushNotifications(records, { env, dependencies }).catch((error) => {
      console.error('Unable to send a Jangi broadcast push notification:', error);
    });
  };
  const auth = requireAuth(env.JWT_ACCESS_SECRET, loadUser);
  router.use(auth);

  router.get('/meetings', async (_req, res) => res.json(await Meeting.find().sort({ scheduledAt: 1 }).populate('createdBy publishedBy')));
  router.post('/meetings', requirePermission('meetings:manage'), async (req, res) => {
    const parsed = z.object({ title: z.string().min(2), agenda: z.string().min(3), scheduledAt: z.coerce.date(), location: z.string().optional() }).safeParse(req.body);
    if (!parsed.success) throw new AppError(400, parsed.error.issues[0].message);
    const meeting = await Meeting.create({ ...parsed.data, createdBy: req.user._id });
    await AuditLog.create({ actor: req.user._id, action: 'meeting.create', entityType: 'Meeting', entityId: meeting._id, after: meeting.toObject(), ip: req.ip });
    await notifyApprovedMembers(req.user._id, {
      type: 'meeting_scheduled',
      title: 'A Jangi meeting is scheduled',
      body: `${meeting.title} is scheduled for ${new Date(meeting.scheduledAt).toLocaleString()}.`,
      data: { url: '/minutes' },
    });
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
    await notifyApprovedMembers(req.user._id, {
      type: 'meeting_minutes_published',
      title: 'Meeting minutes are available',
      body: `Minutes for ${meeting.title} have been published.`,
      data: { url: '/minutes' },
    });
    res.json(meeting);
  });

  router.get('/announcements', async (_req, res) => res.json(await Announcement.find().sort({ publishedAt: -1 })));
  router.post('/announcements', requirePermission('announcements:manage'), async (req, res) => {
    const parsed = z.object({ title: z.string().min(2), body: z.string().min(3), expiresAt: z.coerce.date().optional() }).safeParse(req.body);
    if (!parsed.success) throw new AppError(400, parsed.error.issues[0].message);
    const announcement = await Announcement.create({ ...parsed.data, createdBy: req.user._id });
    await notifyApprovedMembers(req.user._id, {
      type: 'announcement',
      title: announcement.title,
      body: announcement.body,
      data: { url: '/activities' },
    });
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
    if (!devices.length) throw new AppError(409, 'Enable Jangi notifications on this device before sending a test.');
    const tickets = [];
    for (let offset = 0; offset < devices.length; offset += 100) {
      const batch = devices.slice(offset, offset + 100);
      tickets.push(...await sendPushBatch(batch.map((device) => ({
        to: device.token,
        sound: 'default',
        title: 'Jangi notifications are working',
        body: 'This device can receive Jangi app alerts.',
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
  router.get('/notifications/web-push-key', async (_req, res) => {
    if (!isWebPushConfigured(env)) {
      throw new AppError(503, 'Persistent browser notifications are not configured on this server. Configure the Web Push VAPID keys and try again.');
    }
    res.json({ publicKey: env.WEB_PUSH_VAPID_PUBLIC_KEY });
  });
  router.put('/notifications/web-push-subscription', async (req, res) => {
    if (!isWebPushConfigured(env)) {
      throw new AppError(503, 'Persistent browser notifications are not configured on this server.');
    }
    const parsed = webPushSubscriptionSchema.safeParse(req.body);
    if (!parsed.success) throw new AppError(400, parsed.error.issues[0].message);
    await webPushSubscriptions.findOneAndUpdate(
      { endpoint: parsed.data.endpoint },
      { $set: { user: req.user._id, expirationTime: parsed.data.expirationTime ?? null, keys: parsed.data.keys } },
      { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true },
    );
    res.json({ registered: true });
  });
  router.delete('/notifications/web-push-subscription', async (req, res) => {
    const parsed = webPushEndpointSchema.safeParse(req.body);
    if (!parsed.success) throw new AppError(400, parsed.error.issues[0].message);
    await webPushSubscriptions.deleteOne({ endpoint: parsed.data.endpoint, user: req.user._id });
    res.status(204).end();
  });
  router.post('/notifications/web-push-test', async (req, res) => {
    if (!isWebPushConfigured(env)) {
      throw new AppError(503, 'Persistent browser notifications are not configured on this server.');
    }
    const subscriptions = await webPushSubscriptions.find({ user: req.user._id }).lean();
    if (!subscriptions.length) {
      throw new AppError(409, 'Enable call notifications on this browser before sending a test.');
    }
    const failures = [];
    let accepted = 0;
    for (const subscription of subscriptions) {
      try {
        await sendWebPushNotification(subscription, {
          kind: 'push_test',
          title: 'Jangi notifications are working',
          body: 'This phone can receive persistent call alerts.',
        });
        accepted += 1;
      } catch (error) {
        if (error.statusCode === 404 || error.statusCode === 410) {
          await webPushSubscriptions.deleteOne({ endpoint: subscription.endpoint, user: req.user._id });
        }
        failures.push(error.message || 'The browser push service rejected the notification.');
      }
    }
    res.json({ accepted, failures });
  });
  router.post('/notifications/:id/read', async (req, res) => {
    const notification = await Notification.findOneAndUpdate({ _id: req.params.id, recipient: req.user._id }, { readAt: new Date() }, { new: true });
    if (!notification) throw new AppError(404, 'Notification not found');
    res.json(notification);
  });

  return router;
}
