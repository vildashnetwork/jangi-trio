import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { rateLimit } from 'express-rate-limit';
import pinoHttp from 'pino-http';
import { errorHandler, notFound } from './middleware/errors.js';
import { createAuthRouter, createGoogleCallbackRouter } from './routes/auth.js';
import { createJangiRouter } from './routes/jangi.js';
import { createContributionRouter } from './routes/contributions.js';
import { createSavingsRouter } from './routes/savings.js';
import { createBallotRouter } from './routes/ballots.js';
import { createPayoutRouter } from './routes/payouts.js';
import { createOperationsRouter } from './routes/operations.js';
import { createGalleryRouter } from './routes/gallery.js';
import { createChatRouter } from './routes/chat.js';
import { createAdminRouter } from './routes/admin.js';
import { createMinutesRouter } from './routes/minutes.js';
import Contribution from './models/Contribution.js';
import Payout from './models/Payout.js';
import SavingsAccount from './models/SavingsAccount.js';
import AssistanceRequest from './models/AssistanceRequest.js';
import { requireAuth, requirePermission } from './middleware/auth.js';

export function createApp(env, dependencies = {}) {
  const app = express();
  app.set('trust proxy', env.NODE_ENV === 'production' || Boolean(env.RENDER_EXTERNAL_URL) ? 1 : false);
  app.use(helmet());
  app.use(cors({
    origin(origin, callback) {
      const allowed = env.CORS_ORIGIN.split(',').map((value) => value.trim()).filter(Boolean);
      if (!origin || allowed.includes('*') || allowed.includes(origin)) return callback(null, true);
      callback(new Error('Origin not allowed by CORS'));
    },
  }));
  app.use(rateLimit({ windowMs: 15 * 60 * 1000, limit: 300 }));
  app.use(express.json({ limit: '100kb' }));
  if (env.NODE_ENV !== 'test') app.use(pinoHttp({ redact: ['req.headers.authorization'] }));
  app.get('/api/health', (_req, res) => res.json({ ok: true }));
  app.use('/api/auth', createAuthRouter(env, dependencies));
  app.use('/api', createGoogleCallbackRouter(env, dependencies));
  app.use('/api/jangi', createJangiRouter(env));
  app.use('/api/contributions', createContributionRouter(env, dependencies));
  app.use('/api/savings', createSavingsRouter(env, dependencies));
  app.use('/api/ballots', createBallotRouter(env));
  app.use('/api/payouts', createPayoutRouter(env, dependencies));
  app.use('/api/gallery', createGalleryRouter(env, dependencies));
  app.use('/api/minutes', createMinutesRouter(env, dependencies));
  app.use('/api/chat', createChatRouter(env, dependencies));
  app.use('/api', createOperationsRouter(env, dependencies));

  const auth = requireAuth(env.JWT_ACCESS_SECRET, (id) => import('./models/User.js').then(({ default: User }) => User.findById(id)));
  app.use('/api/admin', createAdminRouter(env));
  app.get('/api/reports/overview', auth, requirePermission('reports:view'), async (_req, res) => {
    const [contributions, payouts, savings, assistance] = await Promise.all([
      Contribution.aggregate([
        { $match: { status: 'confirmed' } },
        { $group: { _id: null, total: { $sum: '$amountPaid' }, count: { $sum: 1 } } },
      ]),
      Payout.aggregate([
        { $match: { status: 'disbursed' } },
        { $group: { _id: null, total: { $sum: '$amount' }, count: { $sum: 1 } } },
      ]),
      SavingsAccount.aggregate([{ $group: { _id: '$type', balance: { $sum: '$balance' } } }]),
      AssistanceRequest.aggregate([{ $match: { status: 'disbursed' } }, { $group: { _id: null, total: { $sum: '$requestedAmount' } } }]),
    ]);
    res.json({
      confirmedJangi: contributions[0] || { total: 0, count: 0 },
      disbursedPayouts: payouts[0] || { total: 0, count: 0 },
      savingsByType: savings,
      disbursedAssistance: assistance[0]?.total || 0,
    });
  });
  app.use(notFound);
  app.use(errorHandler);
  return app;
}
