import 'dotenv/config';
import dns from 'node:dns';
import mongoose from 'mongoose';
import { loadEnv } from './config/env.js';
import { createApp } from './app.js';
import JangiPlan from './models/JangiPlan.js';
import User from './models/User.js';
import { ensureInitialAdmin } from './services/bootstrapAdmin.js';
import { startRenderKeepAlive } from './services/renderKeepAlive.js';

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
await JangiPlan.bulkWrite([
  {
    updateOne: {
      filter: { code: 'FULL' },
      update: { $set: { code: 'FULL', name: 'Full name', monthlyAmount: 14000, durationMonths: 6, payoutEveryMonths: 3 } },
      upsert: true,
    },
  },
  {
    updateOne: {
      filter: { code: 'HALF' },
      update: { $set: { code: 'HALF', name: 'Half name', monthlyAmount: 7000, durationMonths: 6, payoutEveryMonths: 6 } },
      upsert: true,
    },
  },
]);
createApp(env).listen(env.PORT, env.HOST, () => {
  console.log(`API listening on http://${env.HOST}:${env.PORT}`);
  if (env.NODE_ENV === 'production') startRenderKeepAlive(env.RENDER_EXTERNAL_URL);
});
