import { AppError } from '../middleware/errors.js';

export function getMemberDataFilter(user, scope, permission) {
  if (scope !== 'all') return { member: user._id };
  if (user.permissions.includes('*') || user.permissions.includes(permission)) return {};
  throw new AppError(403, 'You are not allowed to view other members’ records');
}
