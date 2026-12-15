import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { body, validationResult } from 'express-validator';
import { User } from '../_models/index.js';
import { signToken, setAuthCookie, clearAuthCookie, publicUser, requireAuth, isAdminUser } from '../_lib/auth.js';
import { loginLimiter, registerLimiter } from '../_lib/rateLimit.js';
import { validate, cleanText } from '../_lib/util.js';

const router = Router();
// Used so a missing account costs the same time as a wrong password (no user-enumeration timing leak).
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password-1', 12);
const adminEmails = () => (process.env.ADMIN_EMAILS || '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);

router.post(
  '/register',
  registerLimiter,
  body('name').isString().trim().isLength({ min: 1, max: 60 }),
  body('email').isEmail().isLength({ max: 254 }).normalizeEmail(),
  body('password').isString().isLength({ min: 8, max: 128 }).matches(/[A-Za-z]/).matches(/\d/),
  validate,
  async (req, res, next) => {
    try {
      const email = req.body.email;
      if (await User.exists({ email })) return res.status(409).json({ error: 'Could not create account with these details' });
      const password = await bcrypt.hash(req.body.password, 12);
      const user = await User.create({
        name: cleanText(req.body.name, 60) || 'Friend',
        email,
        password,
        role: adminEmails().includes(email) ? 'admin' : 'user',
      });
      setAuthCookie(res, signToken(user));
      res.status(201).json({ user: publicUser(user) });
    } catch (e) {
      if (e?.code === 11000) return res.status(409).json({ error: 'Could not create account with these details' });
      next(e);
    }
  }
);

router.post(
  '/login',
  loginLimiter,
  body('email').isEmail().isLength({ max: 254 }).normalizeEmail(),
  body('password').isString().isLength({ min: 1, max: 128 }),
  async (req, res, next) => {
    try {
      // Any malformed login gets the same generic message.
      if (!validationResult(req).isEmpty()) return res.status(401).json({ error: 'Invalid credentials' });
      const user = await User.findOne({ email: req.body.email }).select('+password');
      const ok = await bcrypt.compare(req.body.password, user?.password || DUMMY_HASH);
      if (!user || !ok) return res.status(401).json({ error: 'Invalid credentials' });
      if (user.isBanned) return res.status(403).json({ error: 'Account suspended' });
      if (isAdminUser(user) && user.role !== 'admin') {
        user.role = 'admin';
        await user.save();
      }
      setAuthCookie(res, signToken(user));
      res.json({ user: publicUser(user) });
    } catch (e) {
      next(e);
    }
  }
);

router.post('/logout', (req, res) => {
  clearAuthCookie(res);
  res.json({ ok: true });
});

router.get('/me', requireAuth, (req, res) => res.json({ user: publicUser(req.user) }));

export default router;
