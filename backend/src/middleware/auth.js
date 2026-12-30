import jwt from 'jsonwebtoken';
import { AppError } from './errors.js';

// loadUser reads the database on every request, so suspensions and role changes apply at once.
export const requireAuth = (secret, loadUser) => async (req, _res, next) => {
  const [scheme, token] = (req.headers.authorization || '').split(' ');
  let payload;
  try {
    if (scheme !== 'Bearer') throw new Error();
    payload = jwt.verify(token, secret, { algorithms: ['HS256'] });
  } catch {
    throw new AppError(401, 'Authentication required');
  }
  const user = await loadUser(payload.sub);
  if (!user || user.status !== 'approved') throw new AppError(403, 'Membership not approved');
  if ((payload.ver ?? 0) !== (user.authVersion ?? 0)) throw new AppError(401, 'Authentication required');
  req.user = user;
  next();
};

export const requirePermission = (permission) => (req, _res, next) => {
  const permissions = req.user?.permissions || [];
  if (!permissions.includes(permission) && !permissions.includes('*')) throw new AppError(403, 'Not permitted');
  next();
};
