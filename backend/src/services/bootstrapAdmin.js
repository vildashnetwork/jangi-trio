import BootstrapAdmin from '../models/BootstrapAdmin.js';
import User from '../models/User.js';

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
