import { config } from '../utils/config.js';
import { verifyAuthToken, buildUserSessionProfile } from '../services/authService.js';
import { readTable } from '../storage/csvStore.js';
import { logger } from '../utils/logger.js';

export function extractTokenFromRequest(req) {
  if (req.cookies && req.cookies[config.cookieName]) {
    return req.cookies[config.cookieName];
  }
  if (req.signedCookies && req.signedCookies[config.cookieName]) {
    return req.signedCookies[config.cookieName];
  }
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  return null;
}

export async function requireAuth(req, res, next) {
  try {
    const token = extractTokenFromRequest(req);
    const decoded = verifyAuthToken(token);
    if (!decoded || !decoded.user_id) {
      return res.status(401).json({ ok: false, error: 'Authentication required. Please log in.' });
    }

    const users = await readTable('auth_users');
    const currentUser = users.find((u) => u.user_id === decoded.user_id);
    if (!currentUser || (currentUser.is_active !== 'true' && currentUser.is_active !== true)) {
      return res.status(401).json({ ok: false, error: 'Session invalid or account deactivated.' });
    }

    req.auth = {
      user_id: currentUser.user_id,
      username: currentUser.username,
      role: currentUser.role,
      linked_id: currentUser.linked_id,
    };
    req.userProfile = await buildUserSessionProfile(currentUser);
    return next();
  } catch (err) {
    logger.error('Authentication middleware error', { error: err.message });
    return res.status(500).json({ ok: false, error: 'Authentication check failed.' });
  }
}

export function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.auth || !allowedRoles.includes(req.auth.role)) {
      return res.status(403).json({
        ok: false,
        error: 'Access denied. You do not have permission for this action.',
      });
    }
    return next();
  };
}
