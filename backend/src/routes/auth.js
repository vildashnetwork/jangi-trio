import { Router } from 'express';
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import jwt from 'jsonwebtoken';
import { OAuth2Client } from 'google-auth-library';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import User from '../models/User.js';
import Membership from '../models/Membership.js';
import JangiPlan from '../models/JangiPlan.js';
import GoogleLoginCode from '../models/GoogleLoginCode.js';
import BootstrapAdmin from '../models/BootstrapAdmin.js';
import { claimInitialAdmin } from '../services/bootstrapAdmin.js';
import { ensureJangiPlans } from '../services/jangiPlans.js';
import { AppError } from '../middleware/errors.js';

const registerSchema = z.object({
  phone: z.string().min(6).max(30),
  planCode: z.enum(['FULL', 'HALF']),
  picture: z.string().url().optional(),
});
const emailLoginSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(1).max(128),
});
const emailRegisterSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  name: z.string().trim().min(2).max(100),
  password: z.string().min(8).max(128),
});
const emailPasswordSchema = z.object({
  currentPassword: z.string().max(128).optional(),
  newPassword: z.string().min(8).max(128),
});
const forgotPasswordSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
});
const resetPasswordSchema = z.object({
  token: z.string().regex(/^[a-f0-9]{64}$/),
  newPassword: z.string().min(8).max(128),
});
const scrypt = promisify(crypto.scrypt);
const passwordKeyLength = 64;
const dummyPasswordHash = `scrypt$16384$8$1$${Buffer.alloc(16).toString('base64url')}$${Buffer.alloc(passwordKeyLength).toString('base64url')}`;
const passwordResetResponse = {
  message: 'If an account exists for that email, password reset instructions will be sent.',
};

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt, passwordKeyLength, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return `scrypt$16384$8$1$${salt.toString('base64url')}$${key.toString('base64url')}`;
}

async function verifyPassword(password, encodedHash) {
  const [algorithm, n, r, p, saltValue, keyValue, extra] = encodedHash?.split('$') || [];
  if (algorithm !== 'scrypt' || n !== '16384' || r !== '8' || p !== '1' || !saltValue || !keyValue || extra) return false;
  const salt = Buffer.from(saltValue, 'base64url');
  const expected = Buffer.from(keyValue, 'base64url');
  if (salt.length !== 16 || expected.length !== passwordKeyLength) return false;
  const actual = await scrypt(password, salt, passwordKeyLength, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return crypto.timingSafeEqual(actual, expected);
}

function escapeHtml(value) {
  return value.replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character]);
}

async function sendPasswordResetEmail(fetchImpl, env, email, resetUrl) {
  const response = await fetchImpl('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: {
      accept: 'application/json',
      'api-key': env.BREVO_API_KEY,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      sender: { name: env.BREVO_SENDER_NAME, email: env.BREVO_SENDER_EMAIL },
      to: [{ email }],
      subject: 'Reset your Trio Jangi password',
      textContent: `Use this link to reset your password. It expires in one hour: ${resetUrl}`,
      htmlContent: `<p>Use the link below to reset your Trio Jangi password. It expires in one hour.</p><p><a href="${escapeHtml(resetUrl)}">Reset password</a></p>`,
    }),
  });
  if (!response.ok) throw new Error(`Brevo email request failed with status ${response.status}`);
}

function isAllowedAppRedirect(uri, configuredUri, corsOrigin = '') {
  const allowedUris = configuredUri.split(',').map((value) => value.trim()).filter(Boolean);
  const webCallbackUris = corsOrigin.split(',').flatMap((origin) => {
    let parsedOrigin;
    try {
      parsedOrigin = new URL(origin.trim());
    } catch {
      return [];
    }
    if (
      !['http:', 'https:'].includes(parsedOrigin.protocol)
      || parsedOrigin.pathname !== '/'
      || parsedOrigin.search
      || parsedOrigin.hash
      || parsedOrigin.username
      || parsedOrigin.password
    ) return [];
    parsedOrigin.pathname = '/auth/callback';
    return [parsedOrigin.toString()];
  });
  if (allowedUris.includes(uri) || webCallbackUris.includes(uri)) return true;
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

export function createAuthRouter(env, {
  users = User,
  memberships = Membership,
  bootstrapAdmins = BootstrapAdmin,
  plans = JangiPlan,
  fetchImpl = globalThis.fetch,
} = {}) {
  const router = Router();
  const emailAuthLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : 'invalid-email',
    handler: (_req, res) => res.status(429).json({ error: 'Too many email sign-in attempts. Try again later.' }),
  });
  const passwordResetLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 5,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_req, res) => res.status(429).json({ error: 'Too many password reset requests. Try again later.' }),
  });
  const google = new OAuth2Client(env.GOOGLE_CLIENT_ID || undefined, env.GOOGLE_CLIENT_SECRET || undefined, env.GOOGLE_REDIRECT_URI);
  const refreshSecret = env.JWT_REFRESH_SECRET || env.JWT_ACCESS_SECRET;
  const googleConfigured = () => Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.GOOGLE_REDIRECT_URI);
  const audience = () => [...new Set([env.GOOGLE_CLIENT_ID, ...env.GOOGLE_CLIENT_IDS.split(',')].map((value) => value.trim()).filter(Boolean))];
  const hash = (value) => crypto.createHash('sha256').update(value).digest('hex');
  const publicUser = (user) => ({
    id: user._id,
    name: user.name,
    email: user.email,
    picture: user.picture,
    status: user.status,
    roles: user.roles || [],
    permissions: user.permissions || [],
    hasPassword: Boolean(user.passwordHash),
  });
  const issueTokens = (user) => ({
    accessToken: jwt.sign({ sub: String(user._id), type: 'access', ver: user.authVersion ?? 0 }, env.JWT_ACCESS_SECRET, { expiresIn: '15m', algorithm: 'HS256' }),
    refreshToken: jwt.sign({ sub: String(user._id), type: 'refresh', ver: user.authVersion ?? 0 }, refreshSecret, { expiresIn: '30d', algorithm: 'HS256' }),
  });
  const auth = requireAuth(env.JWT_ACCESS_SECRET, (id) => users.findById(id).select('+passwordHash'));

  router.get('/me', auth, (req, res) => res.json(publicUser(req.user)));
  router.patch('/me', auth, async (req, res) => {
    const parsed = z.object({
      name: z.string().trim().min(2).max(100).optional(),
      picture: z.string().url().max(2048).refine((value) => {
        const url = new URL(value);
        return url.protocol === 'https:' && url.hostname === 'res.cloudinary.com';
      }, 'Profile pictures must use a secure Cloudinary URL').optional(),
    }).strict().refine((profile) => profile.name !== undefined || profile.picture !== undefined, {
      message: 'Enter a name or profile picture to update',
    }).safeParse(req.body);
    if (!parsed.success) throw new AppError(400, parsed.error.issues[0].message);

    if (parsed.data.name !== undefined) req.user.name = parsed.data.name;
    if (parsed.data.picture !== undefined) req.user.picture = parsed.data.picture;
    await req.user.save();
    res.json({ user: publicUser(req.user) });
  });

  const findOrCreateGoogleUser = async (payload) => {
    if (!payload?.sub || !payload.email || payload.email_verified !== true) throw new AppError(401, 'Google identity must include a verified email');
    let user = await users.findOne({ googleSubject: payload.sub }).select('+passwordHash');
    if (!user) {
      user = await users.findOne({ email: payload.email.toLowerCase() }).select('+passwordHash');
      if (user?.passwordHash) throw new AppError(409, 'This account uses email and password sign-in');
      if (user) user.googleSubject = payload.sub;
    }
    if (!user) {
      user = new users({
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
    await claimInitialAdmin(user, bootstrapAdmins);
    await memberships.findOneAndUpdate({ user: user._id }, { $setOnInsert: { user: user._id } }, { upsert: true, new: true });
    return user;
  };

  router.post('/email/register', emailAuthLimiter, async (req, res) => {
    const parsed = emailRegisterSchema.safeParse(req.body);
    if (!parsed.success) throw new AppError(400, parsed.error.issues[0].message);
    const existingUser = await users.findOne({ email: parsed.data.email });
    if (existingUser) throw new AppError(409, 'An account with this email already exists. Sign in with its current method.');

    const user = new users({
      email: parsed.data.email,
      name: parsed.data.name,
      passwordHash: await hashPassword(parsed.data.password),
    });
    try {
      await user.save();
    } catch (error) {
      if (error?.code === 11000) throw new AppError(409, 'An account with this email already exists. Sign in with its current method.');
      throw error;
    }
    const isInitialAdmin = await claimInitialAdmin(user, bootstrapAdmins);
    await memberships.findOneAndUpdate({ user: user._id }, { $setOnInsert: { user: user._id } }, { upsert: true, new: true });
    if (isInitialAdmin) {
      return res.status(201).json({
        needsRegistration: false,
        membershipStatus: 'approved',
        user: publicUser(user),
        ...issueTokens(user),
      });
    }
    const registrationToken = jwt.sign({ sub: String(user._id), type: 'registration' }, env.JWT_ACCESS_SECRET, { expiresIn: '15m', algorithm: 'HS256' });
    res.status(202).json({
      needsRegistration: true,
      membershipStatus: user.status,
      registrationToken,
      user: publicUser(user),
    });
  });

  router.post('/email/login', emailAuthLimiter, async (req, res) => {
    const parsed = emailLoginSchema.safeParse(req.body);
    if (!parsed.success) throw new AppError(400, 'Enter a valid email and password');
    const user = await users.findOne({ email: parsed.data.email }).select('+passwordHash');
    const passwordMatches = await verifyPassword(parsed.data.password, user?.passwordHash || dummyPasswordHash);
    if (!user || !passwordMatches) {
      throw new AppError(401, 'Invalid email or password');
    }
    if (user.status === 'suspended') throw new AppError(403, 'Membership is unavailable');

    const userSummary = publicUser(user);
    if (user.status !== 'approved') {
      const registrationToken = jwt.sign({ sub: String(user._id), type: 'registration' }, env.JWT_ACCESS_SECRET, { expiresIn: '15m', algorithm: 'HS256' });
      return res.status(202).json({
        needsRegistration: !user.phone,
        membershipStatus: user.status,
        registrationToken,
        user: userSummary,
      });
    }
    res.json({ user: userSummary, ...issueTokens(user) });
  });

  router.post('/email/forgot-password', passwordResetLimiter, async (req, res) => {
    if (!env.BREVO_API_KEY) throw new AppError(503, 'Password reset email is not configured');
    const parsed = forgotPasswordSchema.safeParse(req.body);
    if (!parsed.success) throw new AppError(400, 'Enter a valid email address');
    const user = await users.findOne({ email: parsed.data.email });
    if (user) {
      const token = crypto.randomBytes(32).toString('hex');
      user.passwordResetTokenHash = hash(token);
      user.passwordResetExpiresAt = new Date(Date.now() + 60 * 60 * 1000);
      await user.save();

      const resetUrl = new URL(env.PASSWORD_RESET_URL || 'jangi://password-reset');
      resetUrl.searchParams.set('token', token);
      try {
        await sendPasswordResetEmail(fetchImpl, env, user.email, resetUrl.toString());
      } catch (error) {
        if (req.log?.error) req.log.error({ err: error, userId: String(user._id) }, 'Password reset email delivery failed');
        else console.error('Password reset email delivery failed:', error);
      }
    }
    res.status(202).json(passwordResetResponse);
  });

  router.post('/email/reset-password', passwordResetLimiter, async (req, res) => {
    const parsed = resetPasswordSchema.safeParse(req.body);
    if (!parsed.success) throw new AppError(400, 'Reset link is invalid or has expired');
    const user = await users.findOne({
      passwordResetTokenHash: hash(parsed.data.token),
      passwordResetExpiresAt: { $gt: new Date() },
    }).select('+passwordResetTokenHash +passwordResetExpiresAt');
    if (!user) throw new AppError(400, 'Reset link is invalid or has expired');

    user.passwordHash = await hashPassword(parsed.data.newPassword);
    user.passwordResetTokenHash = undefined;
    user.passwordResetExpiresAt = undefined;
    user.authVersion = (user.authVersion ?? 0) + 1;
    await user.save();
    res.json({ message: 'Password reset. Sign in with your new password.' });
  });

  router.put('/email/password', requireAuth(env.JWT_ACCESS_SECRET, (id) => users.findById(id)), async (req, res) => {
    const parsed = emailPasswordSchema.safeParse(req.body);
    if (!parsed.success) throw new AppError(400, 'New password must be at least 8 characters');
    const user = await users.findById(req.user._id).select('+passwordHash');
    if (!user) throw new AppError(401, 'Authentication required');
    if (user.passwordHash && (!parsed.data.currentPassword || !(await verifyPassword(parsed.data.currentPassword, user.passwordHash)))) {
      throw new AppError(401, 'Current password is incorrect');
    }
    user.passwordHash = await hashPassword(parsed.data.newPassword);
    await user.save();
    res.json({ hasPassword: true });
  });

  router.get('/google/start', async (req, res) => {
    if (!googleConfigured()) throw new AppError(503, 'Google OAuth is not configured on the backend');
    const parsed = z.object({
      state: z.string().regex(/^[A-Za-z0-9]{40}$/),
      redirectUri: z.string().min(1).max(500),
    }).safeParse(req.query);
    if (!parsed.success) throw new AppError(400, 'OAuth state and app callback URI are required');
    if (!isAllowedAppRedirect(parsed.data.redirectUri, env.GOOGLE_APP_REDIRECT_URI, env.CORS_ORIGIN)) {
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
    const user = await users.findById(login.user).select('+passwordHash');
    if (!user || user.status === 'suspended') throw new AppError(403, 'Membership is unavailable');
    const userSummary = publicUser(user);
    if (user.status !== 'approved') {
      const registrationToken = jwt.sign({ sub: String(user._id), type: 'registration' }, env.JWT_ACCESS_SECRET, { expiresIn: '15m', algorithm: 'HS256' });
      return res.status(202).json({
        needsRegistration: !user.phone,
        membershipStatus: user.status,
        registrationToken,
        user: userSummary,
      });
    }
    res.json({ user: userSummary, ...issueTokens(user) });
  });

  router.post('/google', async (req, res) => {
    if (!req.body?.idToken) throw new AppError(400, 'Google identity token is required');
    if (!audience().length) throw new AppError(503, 'Google authentication is not configured');
    const ticket = await google.verifyIdToken({ idToken: req.body.idToken, audience: audience() });
    const payload = ticket.getPayload();
    const user = await findOrCreateGoogleUser(payload);
    const membership = await memberships.findOne({ user: user._id });
    if (user.status !== 'approved') {
      return res.status(202).json({
        needsRegistration: user.status === 'pending',
        membershipStatus: user.status,
        user: publicUser(user),
      });
    }
    res.json({ user: publicUser(user), membership, ...issueTokens(user) });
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
      user = await users.findOne({ _id: payload.sub, status: 'pending' });
    } else if (req.body?.idToken && audience().length) {
      let payload;
      try {
        payload = (await google.verifyIdToken({ idToken: req.body.idToken, audience: audience() })).getPayload();
      } catch {
        throw new AppError(401, 'Invalid Google identity');
      }
      if (!payload?.email || payload.email_verified !== true) throw new AppError(401, 'Google identity must include a verified email');
      user = await users.findOne({ googleSubject: payload.sub, email: payload.email.toLowerCase() });
    }
    if (!user) throw new AppError(401, 'Complete Google sign-in before registration');
    const { phone, planCode, picture } = parsed.data;
    user.phone = phone;
    if (picture) user.picture = picture;
    await user.save();
    let plan = await plans.findOne({ code: planCode });
    if (!plan) {
      await ensureJangiPlans(plans);
      plan = await plans.findOne({ code: planCode });
    }
    if (!plan) throw new AppError(503, 'Jangi plan catalog is unavailable. Try again later.');
    const membership = await memberships.findOneAndUpdate(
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
    const user = await users.findById(payload.sub);
    if (!user || user.status !== 'approved') throw new AppError(403, 'Membership not approved');
    if ((payload.ver ?? 0) !== (user.authVersion ?? 0)) throw new AppError(401, 'Invalid refresh token');
    res.json(issueTokens(user));
  });

  return router;
}

export function createGoogleCallbackRouter(env, {
  googleClient,
  users = User,
  memberships = Membership,
  loginCodes = GoogleLoginCode,
  bootstrapAdmins = BootstrapAdmin,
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
      || !isAllowedAppRedirect(state.redirectUri, env.GOOGLE_APP_REDIRECT_URI, env.CORS_ORIGIN)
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
      user = await users.findOne({ email: payload.email.toLowerCase() }).select('+passwordHash');
      if (user?.passwordHash) {
        redirect.searchParams.set('error', 'email_signin_required');
        redirect.searchParams.set('state', state.nonce);
        return res.redirect(302, redirect.toString());
      }
      if (user) user.googleSubject = payload.sub;
    }
    if (!user) user = new users({ googleSubject: payload.sub, email: payload.email, name: payload.name || payload.email, picture: payload.picture });
    else {
      user.name = payload.name || user.name;
      user.picture = payload.picture || user.picture;
    }
    await user.save();
    await claimInitialAdmin(user, bootstrapAdmins);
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
