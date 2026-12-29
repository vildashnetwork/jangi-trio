import 'dotenv/config';
import dns from 'node:dns';
import mongoose from 'mongoose';
import { loadEnv } from './config/env.js';
import { createApp } from './app.js';
import User from './models/User.js';
import { ensureAdminJangiMemberships, ensureInitialAdmin } from './services/bootstrapAdmin.js';
import { ensureJangiPlans } from './services/jangiPlans.js';
import { startRenderKeepAlive } from './services/renderKeepAlive.js';
import { reconcileJangiPaymentSchedule, startJangiPaymentSchedule } from './services/jangiPaymentSchedule.js';

const env = loadEnv();
dns.setServers(['1.1.1.1', '8.8.8.8']);
await mongoose.connect(env.MONGODB_URI);
try {
  await User.createCollection();
} catch (error) {
  if (error?.code !== 48) throw error;
}
const userIndexes = await User.collection.indexes();
const googleSubjectIndex = userIndexes.find((index) => index.key.googleSubject === 1);
if (googleSubjectIndex && (googleSubjectIndex.unique !== true || googleSubjectIndex.sparse !== true)) {
  await User.collection.dropIndex(googleSubjectIndex.name);
}
await Promise.all([
  User.collection.createIndex({ email: 1 }, { unique: true }),
  User.collection.createIndex({ googleSubject: 1 }, { unique: true, sparse: true }),
  User.collection.createIndex({ status: 1 }),
]);
await ensureInitialAdmin();
await ensureJangiPlans();
await ensureAdminJangiMemberships();
try {
  await reconcileJangiPaymentSchedule();
} catch (error) {
  console.error('Initial Jangi payment schedule reconciliation failed:', error);
}
startJangiPaymentSchedule();
createApp(env).listen(env.PORT, env.HOST, () => {
  console.log(`API listening on http://${env.HOST}:${env.PORT}`);
  if (env.NODE_ENV === 'production') startRenderKeepAlive(env.RENDER_EXTERNAL_URL);
});
