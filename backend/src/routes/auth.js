import { Router } from 'express';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { OAuth2Client } from 'google-auth-library';
import { z } from 'zod';
import User from '../models/User.js';
import Membership from '../models/Membership.js';
import JangiPlan from '../models/JangiPlan.js';
import GoogleLoginCode from '../models/GoogleLoginCode.js';
import { AppError } from '../middleware/errors.js';

const registerSchema = z.object({
  phone: z.string().min(6).max(30),
  planCode: z.enum(['FULL', 'HALF']),
  picture: z.string().url().optional(),
});

function isAllowedAppRedirect(uri, configuredUri) {
  if (uri === configuredUri) return true;
  let redirect;
  try {
    redirect = new URL(uri);
  } catch {
    return false;
  }
  if (!['exp:', 'exps:'].includes(redirect.protocol)) return false;
  if (!redirect.pathname.endsWith('/--/auth/callback') || redirect.search || redirect.hash || redirect.username || redirect.password) return false;

  const host = redirect.hostname.toLowerCase();
  const expoDomains = ['expo.dev', 'expo.io', 'exp.host', 'exp.direct'];
  if (expoDomains.some((domain) => host === domain || host.endsWith(`.${domain}`))) return true;
  if (host === 'localhost') return true;
  const octets = host.split('.').map(Number);
  if (octets.length !== 4 || octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) return false;
  return octets[0] === 10
    || (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31)
    || (octets[0] === 192 && octets[1] === 168)
    || octets[0] === 127;
}

export function createAuthRouter(env) {
  const router = Router();
  const google = new OAuth2Client(env.GOOGLE_CLIENT_ID || undefined, env.GOOGLE_CLIENT_SECRET || undefined, env.GOOGLE_REDIRECT_URI);
  const refreshSecret = env.JWT_REFRESH_SECRET || env.JWT_ACCESS_SECRET;
  const googleConfigured = () => Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.GOOGLE_REDIRECT_URI);
  const audience = () => [...new Set([env.GOOGLE_CLIENT_ID, ...env.GOOGLE_CLIENT_IDS.split(',')].map((value) => value.trim()).filter(Boolean))];
  const hash = (value) => crypto.createHash('sha256').update(value).digest('hex');
  const issueTokens = (user) => ({
    accessToken: jwt.sign({ sub: String(user._id), type: 'access' }, env.JWT_ACCESS_SECRET, { expiresIn: '15m', algorithm: 'HS256' }),
    refreshToken: jwt.sign({ sub: String(user._id), type: 'refresh' }, refreshSecret, { expiresIn: '30d', algorithm: 'HS256' }),
  });

  const findOrCreateGoogleUser = async (payload) => {
    if (!payload?.sub || !payload.email || payload.email_verified !== true) throw new AppError(401, 'Google identity must include a verified email');
    let user = await User.findOne({ googleSubject: payload.sub });
    if (!user) {
      user = await User.findOne({ email: payload.email.toLowerCase() });
      if (user) user.googleSubject = payload.sub;
    }
    if (!user) {
      user = new User({
        googleSubject: payload.sub,
        email: payload.email,
        name: payload.name || payload.email,
        picture: payload.picture,
      });
    } else {
      user.name = payload.name || user.name;
      user.picture = payload.picture || user.picture;
    }
    await user.save();
    await Membership.findOneAndUpdate({ user: user._id }, { $setOnInsert: { user: user._id } }, { upsert: true, new: true });
    return user;
  };

  router.get('/google/start', async (req, res) => {
    if (!googleConfigured()) throw new AppError(503, 'Google OAuth is not configured on the backend');
    const parsed = z.object({
      state: z.string().regex(/^[A-Za-z0-9]{40}$/),
      redirectUri: z.string().min(1).max(500),
    }).safeParse(req.query);
    if (!parsed.success) throw new AppError(400, 'OAuth state and app callback URI are required');
    if (!isAllowedAppRedirect(parsed.data.redirectUri, env.GOOGLE_APP_REDIRECT_URI)) {
      throw new AppError(400, 'App callback URI is not allowed');
    }
    const providerState = jwt.sign({
      type: 'google-oauth-state',
      nonce: parsed.data.state,
      redirectUri: parsed.data.redirectUri,
    }, env.JWT_ACCESS_SECRET, { expiresIn: '15m', algorithm: 'HS256' });
    const authorizationUrl = google.generateAuthUrl({
      access_type: 'online',
      prompt: 'select_account',
      response_type: 'code',
      scope: ['openid', 'email', 'profile'],
      state: providerState,
    });
    res.json({ authorizationUrl });
  });

  router.post('/google/exchange', async (req, res) => {
    const parsed = z.object({ code: z.string().min(20), state: z.string().regex(/^[A-Za-z0-9]{40}$/) }).safeParse(req.body);
    if (!parsed.success) throw new AppError(400, 'Invalid Google login exchange');
    const login = await GoogleLoginCode.findOneAndDelete({
      codeHash: hash(parsed.data.code),
      stateHash: hash(parsed.data.state),
      expiresAt: { $gt: new Date() },
    });
    if (!login) throw new AppError(401, 'Google login code is invalid, expired, or already used');
    const user = await User.findById(login.user);
    if (!user || user.status === 'suspended') throw new AppError(403, 'Membership is unavailable');
    const publicUser = { id: user._id, name: user.name, email: user.email, picture: user.picture, status: user.status };
    if (user.status !== 'approved') {
      const registrationToken = jwt.sign({ sub: String(user._id), type: 'registration' }, env.JWT_ACCESS_SECRET, { expiresIn: '15m', algorithm: 'HS256' });
      return res.status(202).json({
        needsRegistration: !user.phone,
        membershipStatus: user.status,
        registrationToken,
        user: publicUser,
      });
    }
    res.json({ user: publicUser, ...issueTokens(user) });
  });

  router.post('/google', async (req, res) => {
    if (!req.body?.idToken) throw new AppError(400, 'Google identity token is required');
    if (!audience().length) throw new AppError(503, 'Google authentication is not configured');
    const ticket = await google.verifyIdToken({ idToken: req.body.idToken, audience: audience() });
    const payload = ticket.getPayload();
    const user = await findOrCreateGoogleUser(payload);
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
    let user;
    if (req.body?.registrationToken) {
      let payload;
      try {
        payload = jwt.verify(req.body.registrationToken, env.JWT_ACCESS_SECRET, { algorithms: ['HS256'] });
      } catch {
        throw new AppError(401, 'Registration session is invalid or expired');
      }
      if (payload.type !== 'registration') throw new AppError(401, 'Registration session is invalid');
      user = await User.findOne({ _id: payload.sub, status: 'pending' });
    } else if (req.body?.idToken && audience().length) {
      let payload;
      try {
        payload = (await google.verifyIdToken({ idToken: req.body.idToken, audience: audience() })).getPayload();
      } catch {
        throw new AppError(401, 'Invalid Google identity');
      }
      if (!payload?.email || payload.email_verified !== true) throw new AppError(401, 'Google identity must include a verified email');
      user = await User.findOne({ googleSubject: payload.sub, email: payload.email.toLowerCase() });
    }
    if (!user) throw new AppError(401, 'Complete Google sign-in before registration');
    const { phone, planCode, picture } = parsed.data;
    user.phone = phone;
    if (picture) user.picture = picture;
    await user.save();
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

export function createGoogleCallbackRouter(env, {
  googleClient,
  users = User,
  memberships = Membership,
  loginCodes = GoogleLoginCode,
} = {}) {
  const router = Router();
  const google = googleClient || new OAuth2Client(env.GOOGLE_CLIENT_ID || undefined, env.GOOGLE_CLIENT_SECRET || undefined, env.GOOGLE_REDIRECT_URI);
  const hash = (value) => crypto.createHash('sha256').update(value).digest('hex');

  router.get('/google/callback', async (req, res) => {
    if (typeof req.query.state !== 'string') throw new AppError(400, 'Google callback state is required');
    let state;
    try {
      state = jwt.verify(req.query.state, env.JWT_ACCESS_SECRET, { algorithms: ['HS256'] });
    } catch {
      throw new AppError(400, 'Google callback state is invalid or expired');
    }
    if (
      state.type !== 'google-oauth-state'
      || typeof state.redirectUri !== 'string'
      || !isAllowedAppRedirect(state.redirectUri, env.GOOGLE_APP_REDIRECT_URI)
      || typeof state.nonce !== 'string'
    ) {
      throw new AppError(400, 'Google callback state is invalid');
    }

    const redirect = new URL(state.redirectUri);
    const providerError = typeof req.query.error === 'string' ? req.query.error : null;
    if (providerError) {
      redirect.searchParams.set('error', providerError === 'access_denied' ? 'cancelled' : 'google_auth_failed');
      redirect.searchParams.set('state', state.nonce);
      return res.redirect(302, redirect.toString());
    }
    if (typeof req.query.code !== 'string') throw new AppError(400, 'Google callback authorization code is required');

    let payload;
    try {
      const { tokens } = await google.getToken({ code: req.query.code, redirect_uri: env.GOOGLE_REDIRECT_URI });
      if (!tokens.id_token) throw new Error('Google did not return an identity token');
      payload = (await google.verifyIdToken({ idToken: tokens.id_token, audience: env.GOOGLE_CLIENT_ID })).getPayload();
    } catch (error) {
      req.log?.error({ err: error }, 'Google authorization code exchange failed');
      redirect.searchParams.set('error', 'google_auth_failed');
      return res.redirect(302, redirect.toString());
    }

    if (!payload?.email_verified) {
      redirect.searchParams.set('error', 'verified_email_required');
      return res.redirect(302, redirect.toString());
    }
    let user = await users.findOne({ googleSubject: payload.sub });
    if (!user) {
      user = await users.findOne({ email: payload.email.toLowerCase() });
      if (user) user.googleSubject = payload.sub;
    }
    if (!user) user = new users({ googleSubject: payload.sub, email: payload.email, name: payload.name || payload.email, picture: payload.picture });
    else {
      user.name = payload.name || user.name;
      user.picture = payload.picture || user.picture;
    }
    await user.save();
    await memberships.findOneAndUpdate({ user: user._id }, { $setOnInsert: { user: user._id } }, { upsert: true, new: true });
    if (user.status === 'suspended') {
      redirect.searchParams.set('error', 'membership_unavailable');
      return res.redirect(302, redirect.toString());
    }

    const code = crypto.randomBytes(32).toString('base64url');
    await loginCodes.create({
      codeHash: hash(code),
      stateHash: hash(state.nonce),
      user: user._id,
      expiresAt: new Date(Date.now() + 2 * 60 * 1000),
    });
    redirect.searchParams.set('code', code);
    redirect.searchParams.set('state', state.nonce);
    res.redirect(302, redirect.toString());
  });

  return router;
}
