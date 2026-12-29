import JangiPlan from '../models/JangiPlan.js';

export const DEFAULT_JANGI_PLANS = [
  { code: 'FULL', name: 'Full name', monthlyAmount: 14000, durationMonths: 6, payoutEveryMonths: 3 },
  { code: 'HALF', name: 'Half name', monthlyAmount: 7000, durationMonths: 6, payoutEveryMonths: 6 },
];

export async function ensureJangiPlans(plans = JangiPlan) {
  await plans.bulkWrite(DEFAULT_JANGI_PLANS.map((plan) => ({
    updateOne: {
      filter: { code: plan.code },
      update: { $setOnInsert: plan },
      upsert: true,
    },
  })));
}
