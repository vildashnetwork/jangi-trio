import 'dotenv/config';
import dns from 'node:dns';
import mongoose from 'mongoose';
import { loadEnv } from './config/env.js';
import { createApp } from './app.js';
import JangiPlan from './models/JangiPlan.js';

const env = loadEnv();
dns.setServers(['1.1.1.1', '8.8.8.8']);
await mongoose.connect(env.MONGODB_URI);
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
});
