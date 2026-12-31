import cron from 'node-cron';
import AppSettings from '../models/AppSettings.js';
import Contribution from '../models/Contribution.js';
import JangiCycle from '../models/JangiCycle.js';
import Membership from '../models/Membership.js';
import Notification from '../models/Notification.js';
import { createEmailNotifier } from './emailNotifications.js';
import { sendAppPushNotifications } from './expoPush.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const POLICY_KEY = 'jangiPaymentPolicy';
const doualaDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Africa/Douala',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export const DEFAULT_JANGI_PAYMENT_POLICY = Object.freeze({
  dueDay: 30,
  dailyLateFee: 500,
  graceDays: 0,
});

function localDayNumber(date) {
  const parts = Object.fromEntries(doualaDateFormatter.formatToParts(date)
    .filter((part) => part.type !== 'literal')
    .map((part) => [part.type, Number(part.value)]));
  return Math.floor(Date.UTC(parts.year, parts.month - 1, parts.day) / DAY_MS);
}

export function getMonthlyPaymentDueDate(month, dueDay = DEFAULT_JANGI_PAYMENT_POLICY.dueDay) {
  const value = new Date(month);
  if (!Number.isFinite(value.getTime()) || !Number.isInteger(dueDay) || dueDay < 1 || dueDay > 31) {
    throw new TypeError('A valid month and due day are required');
  }
  const year = value.getUTCFullYear();
  const monthIndex = value.getUTCMonth();
  const lastDay = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, monthIndex, Math.min(dueDay, lastDay)));
}

export function calculateLateFee(dueDate, now, dailyLateFee, graceDays = 0) {
  if (!Number.isFinite(new Date(dueDate).getTime()) || !Number.isFinite(new Date(now).getTime())) {
    throw new TypeError('Valid due and current dates are required');
  }
  if (!Number.isSafeInteger(dailyLateFee) || dailyLateFee < 0 || !Number.isInteger(graceDays) || graceDays < 0) {
    throw new TypeError('A valid daily fee and grace period are required');
  }
  const lateDays = Math.max(0, localDayNumber(now) - localDayNumber(dueDate) - graceDays);
  return lateDays * dailyLateFee;
}

export async function getJangiPaymentPolicy(settings = AppSettings) {
  const setting = await settings.findOne({ key: POLICY_KEY });
  const policy = { ...DEFAULT_JANGI_PAYMENT_POLICY, ...(setting?.value || {}) };
  if (!Number.isInteger(policy.dueDay) || policy.dueDay < 1 || policy.dueDay > 31
    || !Number.isSafeInteger(policy.dailyLateFee) || policy.dailyLateFee < 0
    || !Number.isInteger(policy.graceDays) || policy.graceDays < 0) {
    throw new TypeError('The saved Jangi payment policy is invalid');
  }
  return policy;
}

function monthStart(date, offset) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + offset, 1));
}

export async function reconcileJangiPaymentSchedule({
  cycles = JangiCycle,
  memberships = Membership,
  contributions = Contribution,
  settings = AppSettings,
  notifyMemberEmail,
  notifyMemberPush,
  notifications = Notification,
  emailUsers,
  emailFetch,
  env,
  now = new Date(),
} = {}) {
  const policy = await getJangiPaymentPolicy(settings);
  const notifyEmail = notifyMemberEmail || createEmailNotifier(env || {}, {
    users: emailUsers,
    fetchImpl: emailFetch,
  });
  const notifyPush = notifyMemberPush || ((notification) => sendAppPushNotifications([notification], { env }));
  const cyclesToSchedule = await cycles.find({ status: { $in: ['active', 'completed'] } });
  for (const cycle of cyclesToSchedule) {
    if (!cycle.participants.length || !cycle.durationMonths) continue;
    const memberPlans = await memberships.find({ user: { $in: cycle.participants } }).populate('plan');
    const planByMember = new Map(memberPlans
      .filter((membership) => membership.plan)
      .map((membership) => [String(membership.user), membership.plan]));
    const operations = [];

    for (const member of cycle.participants) {
      const memberId = String(member?._id || member);
      const plan = planByMember.get(memberId);
      if (!plan?.monthlyAmount) {
        console.error(`Skipped monthly Jangi schedule: member ${memberId} has no plan in cycle ${cycle._id}.`);
        continue;
      }
      for (let offset = 0; offset < cycle.durationMonths; offset += 1) {
        const month = monthStart(cycle.startDate, offset);
        const dueDate = getMonthlyPaymentDueDate(month, policy.dueDay);
        operations.push({
          updateOne: {
            filter: { member: memberId, cycle: cycle._id, month },
            update: {
              $setOnInsert: {
                member: memberId,
                cycle: cycle._id,
                month,
                dueDate,
                expectedAmount: plan.monthlyAmount,
                amountPaid: 0,
                lateFeeAmount: 0,
                lateFeePaid: 0,
                status: 'pending',
              },
            },
            upsert: true,
          },
        });
      }
    }

    if (operations.length) await contributions.bulkWrite(operations, { ordered: false });

    const unpaid = await contributions.find({
      cycle: cycle._id,
      status: { $in: ['pending', 'overdue', 'rejected'] },
    });
    const feeUpdates = unpaid.map((contribution) => {
      const dueDate = getMonthlyPaymentDueDate(contribution.month, policy.dueDay);
      const lateFeeAmount = calculateLateFee(dueDate, now, policy.dailyLateFee, policy.graceDays);
      const status = contribution.status === 'rejected'
        ? 'rejected'
        : lateFeeAmount > 0 ? 'overdue' : 'pending';
      return {
        updateOne: {
          filter: { _id: contribution._id, status: contribution.status },
          update: { $set: { dueDate, lateFeeAmount, status } },
        },
      };
    });
    if (feeUpdates.length) await contributions.bulkWrite(feeUpdates, { ordered: false });

    for (const contribution of unpaid) {
      const dueDate = getMonthlyPaymentDueDate(contribution.month, policy.dueDay);
      if (localDayNumber(dueDate) !== localDayNumber(now) || !contribution._id) continue;
      const claim = await contributions.updateOne(
        {
          _id: contribution._id,
          status: { $in: ['pending', 'overdue', 'rejected'] },
          $or: [{ dueReminderSentAt: { $exists: false } }, { dueReminderSentAt: null }],
        },
        { $set: { dueReminderSentAt: now } },
      );
      if (!claim.matchedCount) continue;
      let emailSent = false;
      try {
        const sent = await notifyEmail({
          recipientIds: [String(contribution.member)],
          subject: `Jangi contribution due${cycle.name ? `: ${cycle.name}` : ''}`,
          title: 'Your Jangi contribution is due today',
          message: `Your monthly Jangi contribution of ${Number(contribution.expectedAmount || 0).toLocaleString()} FCFA is due today${cycle.name ? ` for ${cycle.name}` : ''}.`,
        });
        emailSent = sent !== false;
      } catch (error) {
        console.error(`Unable to email Jangi due-date reminder for contribution ${contribution._id}:`, error);
      }
      try {
        const notification = await notifications.create({
          recipient: contribution.member,
          type: 'jangi_contribution_due',
          title: 'Your Jangi contribution is due today',
          body: `Your monthly Jangi contribution of ${Number(contribution.expectedAmount || 0).toLocaleString()} FCFA is due today${cycle.name ? ` for ${cycle.name}` : ''}.`,
          data: { url: '/jangi' },
        });
        const pushResult = await notifyPush(notification);
        const pushSent = pushResult?.acceptedRecipientIds?.has(String(contribution.member))
          || pushResult?.accepted > 0;
        if (!emailSent && !pushSent) {
          await contributions.updateOne(
            { _id: contribution._id, dueReminderSentAt: now },
            { $unset: { dueReminderSentAt: '' } },
          );
        }
      } catch (error) {
        if (!emailSent) {
          await contributions.updateOne(
            { _id: contribution._id, dueReminderSentAt: now },
            { $unset: { dueReminderSentAt: '' } },
          );
        }
        console.error(`Unable to push Jangi due-date reminder for contribution ${contribution._id}:`, error);
      }
    }
  }
  return policy;
}

export function startJangiPaymentSchedule(env) {
  return cron.schedule('0 0 * * *', async () => {
    try {
      await reconcileJangiPaymentSchedule({ env });
    } catch (error) {
      console.error('Jangi monthly payment schedule failed:', error);
    }
  }, { timezone: 'Africa/Douala' });
}
