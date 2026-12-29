import BootstrapAdmin from '../models/BootstrapAdmin.js';
import User from '../models/User.js';
import Membership from '../models/Membership.js';
import JangiPlan from '../models/JangiPlan.js';

const initialAdminId = 'initial-admin';

async function reserveInitialAdmin(userId, bootstrapAdmins) {
  try {
    return await bootstrapAdmins.findOneAndUpdate(
      { _id: initialAdminId },
      { $setOnInsert: { user: userId } },
      { upsert: true, new: true },
    );
  } catch (error) {
    if (error?.code !== 11000) throw error;
    return bootstrapAdmins.findById(initialAdminId);
  }
}

export async function claimInitialAdmin(user, bootstrapAdmins = BootstrapAdmin) {
  const existingClaim = await bootstrapAdmins.findById(initialAdminId);
  if (existingClaim) return false;

  const claim = await reserveInitialAdmin(user._id, bootstrapAdmins);
  if (String(claim?.user) !== String(user._id)) return false;

  user.status = 'approved';
  user.roles = ['president_admin'];
  user.permissions = ['*'];
  await user.save();
  return true;
}

export async function ensureInitialAdmin({ users = User, bootstrapAdmins = BootstrapAdmin } = {}) {
  try {
    await bootstrapAdmins.createCollection();
  } catch (error) {
    if (error?.code !== 48) throw error;
  }

  const existingClaim = await bootstrapAdmins.findById(initialAdminId);
  if (existingClaim) {
    const firstUser = await users.findById(existingClaim.user);
    if (firstUser?.status === 'pending') {
      firstUser.status = 'approved';
      firstUser.roles = ['president_admin'];
      firstUser.permissions = ['*'];
      await firstUser.save();
    }
    return;
  }

  const existingAdmin = await users.findOne({ roles: { $in: ['president_admin', 'custodian_admin'] } })
    .sort({ createdAt: 1, _id: 1 });
  if (existingAdmin) {
    await reserveInitialAdmin(existingAdmin._id, bootstrapAdmins);
    return;
  }

  const firstUser = await users.findOne({}).sort({ createdAt: 1, _id: 1 });
  if (firstUser) await claimInitialAdmin(firstUser, bootstrapAdmins);
}

export async function ensureAdminJangiMemberships({ users = User, memberships = Membership, plans = JangiPlan } = {}) {
  const fullPlan = await plans.findOne({ code: 'FULL' });
  if (!fullPlan) throw new Error('The Full Name Jangi plan must exist before provisioning admin memberships');

  const admins = await users.find({
    status: 'approved',
    $or: [{ roles: 'president_admin' }, { permissions: '*' }],
  });
  for (const admin of admins) {
    let membership = await memberships.findOne({ user: admin._id });
    if (!membership) {
      await memberships.create({
        user: admin._id,
        plan: fullPlan._id,
        status: 'approved',
        approvedBy: admin._id,
        approvedAt: new Date(),
      });
      continue;
    }

    let changed = false;
    if (String(membership.plan || '') !== String(fullPlan._id)) {
      membership.plan = fullPlan._id;
      changed = true;
    }
    if (membership.status === 'pending') {
      membership.status = 'approved';
      membership.approvedBy = admin._id;
      membership.approvedAt = new Date();
      changed = true;
    }
    if (changed) await membership.save();
  }
}
