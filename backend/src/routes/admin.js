import { Router } from 'express';
import { z } from 'zod';
import User from '../models/User.js';
import Membership from '../models/Membership.js';
import JangiPlan from '../models/JangiPlan.js';
import AppSettings from '../models/AppSettings.js';
import AuditLog from '../models/AuditLog.js';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import { AppError } from '../middleware/errors.js';
import {
  DEFAULT_JANGI_PAYMENT_POLICY,
  getJangiPaymentPolicy,
  reconcileJangiPaymentSchedule,
} from '../services/jangiPaymentSchedule.js';

const rolePermissions = {
  ordinary_member: [],
  minutes_secretary: ['meetings:manage', 'minutes:manage', 'announcements:manage'],
  financial_keeper: ['payments:verify', 'reports:view', 'reports:export'],
  custodian_admin: ['cycles:manage', 'ballots:manage', 'payouts:manage', 'savings:manage', 'assistance:review', 'payments:verify'],
  president_admin: ['*'],
};

export function createAdminRouter(env) {
  const router = Router();
  const auth = requireAuth(env.JWT_ACCESS_SECRET, (id) => User.findById(id));
  router.use(auth);

  router.get('/members', requirePermission('members:manage'), async (req, res) => {
    const parsed = z.object({ status: z.enum(['pending', 'approved', 'suspended']).optional() }).safeParse(req.query);
    if (!parsed.success) throw new AppError(400, parsed.error.issues[0].message);
    const filter = parsed.data.status ? { status: parsed.data.status } : {};
    res.json(await User.find(filter).sort({ createdAt: -1 }));
  });

  router.post('/members/:id/approve', requirePermission('members:manage'), async (req, res) => {
    const parsed = z.object({ roles: z.array(z.enum(Object.keys(rolePermissions))).min(1).optional(), permissions: z.array(z.string()).optional() }).safeParse(req.body);
    if (!parsed.success) throw new AppError(400, parsed.error.issues[0].message);
    const member = await User.findById(req.params.id);
    if (!member) throw new AppError(404, 'Member not found');
    const roles = parsed.data.roles || member.roles;
    const configuredPermissions = new Set(parsed.data.permissions || []);
    roles.forEach((role) => rolePermissions[role].forEach((permission) => configuredPermissions.add(permission)));
    member.status = 'approved';
    member.roles = roles;
    member.permissions = [...configuredPermissions];
    await member.save();
    await Membership.findOneAndUpdate({ user: member._id }, { status: 'approved', approvedBy: req.user._id, approvedAt: new Date() });
    await AuditLog.create({ actor: req.user._id, action: 'member.approve', entityType: 'User', entityId: member._id, after: { status: 'approved', roles, permissions: member.permissions }, ip: req.ip });
    res.json(member);
  });

  router.get('/plans', requirePermission('*'), async (_req, res) => res.json(await JangiPlan.find().sort({ code: 1 })));
  router.put('/plans/:code', requirePermission('*'), async (req, res) => {
    const parsed = z.object({ name: z.string().optional(), monthlyAmount: z.number().int().positive().optional(), durationMonths: z.number().int().positive().optional(), payoutEveryMonths: z.number().int().positive().optional() }).safeParse(req.body);
    if (!parsed.success) throw new AppError(400, parsed.error.issues[0].message);
    const plan = await JangiPlan.findOneAndUpdate({ code: req.params.code }, parsed.data, { new: true, runValidators: true });
    if (!plan) throw new AppError(404, 'Plan not found');
    await AuditLog.create({ actor: req.user._id, action: 'plan.update', entityType: 'JangiPlan', entityId: plan._id, after: plan.toObject(), ip: req.ip });
    res.json(plan);
  });

  router.get('/settings/jangiPaymentPolicy', requirePermission('*'), async (_req, res) => {
    res.json(await getJangiPaymentPolicy());
  });

  router.put('/settings/jangiPaymentPolicy', requirePermission('*'), async (req, res) => {
    const parsed = z.object({
      dueDay: z.number().int().min(1).max(31),
      dailyLateFee: z.number().int().nonnegative().max(1000000),
      graceDays: z.number().int().nonnegative().max(31).default(0),
    }).strict().safeParse(req.body.value);
    if (!parsed.success) throw new AppError(400, parsed.error.issues[0].message);
    const setting = await AppSettings.findOneAndUpdate(
      { key: 'jangiPaymentPolicy' },
      { value: parsed.data, updatedBy: req.user._id },
      { new: true, upsert: true },
    );
    await AuditLog.create({
      actor: req.user._id,
      action: 'jangi.payment-policy.update',
      entityType: 'AppSettings',
      entityId: setting._id,
      after: parsed.data,
      ip: req.ip,
    });
    await reconcileJangiPaymentSchedule();
    res.json({ ...DEFAULT_JANGI_PAYMENT_POLICY, ...setting.value });
  });

  router.put('/settings/:key', requirePermission('*'), async (req, res) => {
    if (req.params.key === 'jangiPaymentPolicy') {
      throw new AppError(400, 'Use the validated Jangi payment policy endpoint');
    }
    const setting = await AppSettings.findOneAndUpdate({ key: req.params.key }, { value: req.body.value, updatedBy: req.user._id }, { new: true, upsert: true });
    res.json(setting);
  });

  router.get('/audit', requirePermission('*'), async (_req, res) => res.json(await AuditLog.find().sort({ createdAt: -1 }).limit(500).populate('actor')));

  return router;
}
