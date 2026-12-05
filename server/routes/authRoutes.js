import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { config } from '../utils/config.js';
import { authenticateUser, changeUserPassword } from '../services/authService.js';
import { requireAuth } from '../middleware/authMiddleware.js';

const router = Router();

const loginLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, error: 'Too many login attempts. Please wait a moment and try again.' },
});

function setAuthCookie(res, req, token) {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  res.cookie(config.cookieName, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isHttps,
    maxAge: config.tokenExpiryMinutes * 60 * 1000,
    path: '/',
  });
}

router.post('/login', loginLimiter, async (req, res) => {
  try {
    const { username, password } = req.body || {};
    if (!username || !password) {
      return res.status(400).json({ ok: false, error: 'Username and password are required.' });
    }
    const result = await authenticateUser(String(username), String(password));
    if (!result.ok) {
      return res.status(401).json({ ok: false, error: result.error });
    }
    setAuthCookie(res, req, result.token);
    return res.json({
      ok: true,
      user: result.user,
      token: result.token,
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: 'Login failed due to a server error.' });
  }
});

router.post('/logout', (req, res) => {
  res.clearCookie(config.cookieName, { path: '/' });
  return res.json({ ok: true, message: 'Logged out successfully.' });
});

router.get('/me', requireAuth, (req, res) => {
  return res.json({ ok: true, user: req.userProfile });
});

router.post('/change-password', requireAuth, async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body || {};
    const result = await changeUserPassword(req.auth.user_id, currentPassword, newPassword);
    if (!result.ok) {
      return res.status(400).json(result);
    }
    return res.json({ ok: true, message: 'Password updated successfully.' });
  } catch (err) {
    return res.status(500).json({ ok: false, error: 'Unable to update password.' });
  }
});

export default router;
