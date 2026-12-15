import { SignJWT, jwtVerify } from 'jose';
import { User } from '../_models/index.js';

// Strategy: JWT in an httpOnly, SameSite=Lax, Secure cookie (not readable by page scripts).
export const COOKIE = 'sd_token';
const SEVEN_DAYS = 7 * 24 * 60 * 60 * 1000;
const encoder = new TextEncoder();

const jwtSecret = () => {
  if (!process.env.JWT_SECRET) throw new Error('JWT_SECRET is not set');
  return encoder.encode(process.env.JWT_SECRET);
};

const adminEmails = () =>
  (process.env.ADMIN_EMAILS || '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);

export const isAdminUser = (u) => !!u && (u.role === 'admin' || adminEmails().includes(String(u.email).toLowerCase()));
export const isProUser = (u) => !!u && !!u.isPro && (!u.proExpiresAt || new Date(u.proExpiresAt) > new Date());

export async function signToken(user) {
  return new SignJWT({ sub: String(user._id) })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('7d')
    .sign(jwtSecret());
}
export function setAuthCookie(res, token) {
  const production = process.env.NODE_ENV === 'production' || process.env.VERCEL === '1';
  res.cookie(COOKIE, token, {
    httpOnly: true,
    secure: production,
    sameSite: production ? 'none' : 'lax',
    maxAge: SEVEN_DAYS,
    path: '/',
  });
}
export const clearAuthCookie = (res) => {
  const production = process.env.NODE_ENV === 'production' || process.env.VERCEL === '1';
  res.clearCookie(COOKIE, {
    httpOnly: true,
    secure: production,
    sameSite: production ? 'none' : 'lax',
    path: '/',
  });
};

export function publicUser(u) {
  return {
    id: String(u._id),
    name: u.name,
    email: u.email,
    role: isAdminUser(u) ? 'admin' : 'user',
    isAdmin: isAdminUser(u),
    isPro: isProUser(u),
    proExpiresAt: u.proExpiresAt || null,
    purchasedPacks: u.purchasedPacks || [],
  };
}

async function load(req) {
  const token = req.cookies?.[COOKIE];
  if (!token) return { user: null };
  try {
    const { payload } = await jwtVerify(token, jwtSecret(), { algorithms: ['HS256'] });
    const { sub } = payload;
    const user = await User.findById(sub).select('-password').lean();
    return { user: user || null };
  } catch {
    return { user: null };
  }
}

export async function optionalAuth(req, res, next) {
  try {
    const { user } = await load(req);
    if (user?.isBanned) return res.status(403).json({ error: 'Account suspended' });
    req.user = user ? { ...user, id: String(user._id) } : null;
    next();
  } catch (e) {
    next(e);
  }
}

export async function requireAuth(req, res, next) {
  try {
    const { user } = await load(req);
    if (!user) return res.status(401).json({ error: 'Please log in' });
    if (user.isBanned) return res.status(403).json({ error: 'Account suspended' });
    req.user = { ...user, id: String(user._id) };
    next();
  } catch (e) {
    next(e);
  }
}

// Verified on EVERY admin request on the server; the frontend guard is cosmetic only.
export async function isAdmin(req, res, next) {
  return requireAuth(req, res, (err) => {
    if (err) return next(err);
    if (!isAdminUser(req.user)) return res.status(403).json({ error: 'Forbidden' });
    next();
  });
}

export function requirePro(req, res, next) {
  if (!isProUser(req.user)) return res.status(403).json({ error: 'Slapdash Pro required' });
  next();
}

// Cross-site request forgery defence on top of SameSite: state-changing browser requests must come from our origin.
export function originCheck(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.get('origin');
  if (!origin) return next();
  let allowed;
  try {
    allowed = new URL(process.env.FRONTEND_URL || 'http://localhost:3000').origin;
  } catch {
    allowed = 'http://localhost:3000';
  }
  if (origin !== allowed) return res.status(403).json({ error: 'Bad origin' });
  next();
}
