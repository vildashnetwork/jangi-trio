import { Router } from 'express';
import jwt from 'jsonwebtoken';
import { OAuth2Client } from 'google-auth-library';
import { z } from 'zod';
import User from '../models/User.js';
import Membership from '../models/Membership.js';
import JangiPlan from '../models/JangiPlan.js';
import { AppError } from '../middleware/errors.js';

const registerSchema = z.object({
  phone: z.string().min(6).max(30),
  planCode: z.enum(['FULL', 'HALF']),
  picture: z.string().url().optional(),
});

export function createAuthRouter(env) {
  const router = Router();
  const google = new OAuth2Client();
  const refreshSecret = env.JWT_REFRESH_SECRET || env.JWT_ACCESS_SECRET;

  const issueTokens = (user) => ({
    accessToken: jwt.sign({ sub: String(user._id), type: 'access' }, env.JWT_ACCESS_SECRET, { expiresIn: '15m', algorithm: 'HS256' }),
    refreshToken: jwt.sign({ sub: String(user._id), type: 'refresh' }, refreshSecret, { expiresIn: '30d', algorithm: 'HS256' }),
  });

  router.post('/google', async (req, res) => {
    if (!req.body?.idToken) throw new AppError(400, 'Google identity token is required');
    const audience = env.GOOGLE_CLIENT_IDS.split(',').map((value) => value.trim()).filter(Boolean);
    if (!audience.length) throw new AppError(503, 'Google authentication is not configured');
    const ticket = await google.verifyIdToken({ idToken: req.body.idToken, audience });
    const payload = ticket.getPayload();
    if (!payload?.sub || !payload.email) throw new AppError(401, 'Invalid Google identity');

    let user = await User.findOne({ googleSubject: payload.sub });
    if (!user) {
      user = await User.create({
        googleSubject: payload.sub,
        email: payload.email,
        name: payload.name || payload.email,
        picture: payload.picture,
      });
      await Membership.create({ user: user._id });
    } else {
      user.name = payload.name || user.name;
      user.picture = payload.picture || user.picture;
      await user.save();
    }

    const membership = await Membership.findOne({ user: user._id });
    if (user.status !== 'approved') {
      return res.status(202).json({
        needsRegistration: user.status === 'pending',
        membershipStatus: user.status,
        user: { id: user._id, name: user.name, email: user.email, picture: user.picture },
      });
    }
    res.json({ user, membership, ...issueTokens(user) });
  });

  router.post('/register', async (req, res) => {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) throw new AppError(400, parsed.error.issues[0].message);
    if (!req.body?.idToken) throw new AppError(400, 'Google identity token is required');
    const audience = env.GOOGLE_CLIENT_IDS.split(',').map((value) => value.trim()).filter(Boolean);
    if (!audience.length) throw new AppError(503, 'Google authentication is not configured');
    let payload;
    try {
      payload = (await google.verifyIdToken({ idToken: req.body.idToken, audience })).getPayload();
    } catch {
      throw new AppError(401, 'Invalid Google identity');
    }
    if (!payload?.email) throw new AppError(401, 'Invalid Google identity');
    const { phone, planCode, picture } = parsed.data;
    const user = await User.findOneAndUpdate(
      { googleSubject: payload.sub, email: String(payload.email).toLowerCase() },
      { phone, picture, status: 'pending' },
      { new: true },
    );
    if (!user) throw new AppError(404, 'Complete Google sign-in before registration');
    const plan = await JangiPlan.findOne({ code: planCode });
    if (!plan) throw new AppError(400, 'Selected Jangi plan is unavailable');
    const membership = await Membership.findOneAndUpdate(
      { user: user._id },
      { phone, plan: plan._id, status: 'pending' },
      { new: true, upsert: true },
    );
    res.status(202).json({ membership, message: 'Registration submitted for administrator approval' });
  });

  router.post('/refresh', async (req, res) => {
    if (!req.body?.refreshToken) throw new AppError(400, 'Refresh token is required');
    let payload;
    try {
      payload = jwt.verify(req.body.refreshToken, refreshSecret, { algorithms: ['HS256'] });
    } catch {
      throw new AppError(401, 'Invalid refresh token');
    }
    if (payload.type !== 'refresh') throw new AppError(401, 'Invalid refresh token');
    const user = await User.findById(payload.sub);
    if (!user || user.status !== 'approved') throw new AppError(403, 'Membership not approved');
    res.json(issueTokens(user));
  });

  return router;
}
