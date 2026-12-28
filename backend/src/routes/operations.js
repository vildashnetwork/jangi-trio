import { Router } from 'express';
import { z } from 'zod';
import Meeting from '../models/Meeting.js';
import Announcement from '../models/Announcement.js';
import Notification from '../models/Notification.js';
import AuditLog from '../models/AuditLog.js';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import { AppError } from '../middleware/errors.js';

export function createOperationsRouter(env) {
  const router = Router();
  const auth = requireAuth(env.JWT_ACCESS_SECRET, (id) => import('../models/User.js').then(({ default: User }) => User.findById(id)));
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
  router.post('/notifications/:id/read', async (req, res) => {
    const notification = await Notification.findOneAndUpdate({ _id: req.params.id, recipient: req.user._id }, { readAt: new Date() }, { new: true });
    if (!notification) throw new AppError(404, 'Notification not found');
    res.json(notification);
  });

  return router;
}
