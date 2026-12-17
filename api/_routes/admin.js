import { Router } from 'express';
import { body, param, query } from 'express-validator';
import mongoose from 'mongoose';
import { User, Creation, Template, PaymentLog, Setting } from '../_models/index.js';
import { isAdmin, isAdminUser, isProUser } from '../_lib/auth.js';
import { adminLimiter } from '../_lib/rateLimit.js';
import { validate, cleanText, escapeRegex, csvCell, bustSettings, getSettings } from '../_lib/util.js';
import { single, sniff, uploadBuffer, destroyImage } from '../_lib/files.js';
import { PRODUCT_KEYS } from '../_lib/bachs.js';

const router = Router();
// Every /api/v1/admin/* request: rate limit -> verified JWT -> role/ADMIN_EMAILS check (server-side, always).
router.use(adminLimiter, isAdmin);

const oid = (name = 'id') => param(name).custom((v) => mongoose.isValidObjectId(v)).withMessage('bad id');
const DAY = 86400000;
const startOfDay = (d = new Date()) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const dayKeys = (n) => Array.from({ length: n }, (_, i) => new Date(startOfDay().getTime() - (n - 1 - i) * DAY).toISOString().slice(0, 10));
const fillDays = (rows, keys, field = 'n') => {
  const m = new Map(rows.map((r) => [r._id, r[field]]));
  return keys.map((k) => ({ date: k, value: m.get(k) || 0 }));
};
const byDay = (field) => ({ $dateToString: { format: '%Y-%m-%d', date: field } });
const STOP = new Set('the a an and or of to in on for with is it my me you your i we this that at be are was so'.split(' '));

// ------------------------------ OVERVIEW ------------------------------
router.get('/stats', async (_req, res, next) => {
  try {
    const now = new Date();
    const today = startOfDay();
    const week = new Date(today.getTime() - 6 * DAY);
    const month = new Date(today.getFullYear(), today.getMonth(), 1);
    const since30 = new Date(today.getTime() - 29 * DAY);
    const keys = dayKeys(30);
    const proProducts = PRODUCT_KEYS.filter((k) => k.startsWith('slapdash_pro'));

    const [totalUsers, newToday, newWeek, newMonth, totalCreations, byType, revenueAgg, activePro, growth, revDaily, upgrades, creationsDaily, recentUsers, recentCreations, recentPay] =
      await Promise.all([
        User.countDocuments(),
        User.countDocuments({ createdAt: { $gte: today } }),
        User.countDocuments({ createdAt: { $gte: week } }),
        User.countDocuments({ createdAt: { $gte: month } }),
        Creation.countDocuments(),
        Creation.aggregate([{ $group: { _id: '$type', n: { $sum: 1 } } }]),
        PaymentLog.aggregate([{ $match: { status: 'succeeded' } }, { $group: { _id: null, total: { $sum: { $toDouble: '$amount' } } } }]),
        User.countDocuments({ isPro: true, $or: [{ proExpiresAt: null }, { proExpiresAt: { $gt: now } }] }),
        User.aggregate([{ $match: { createdAt: { $gte: since30 } } }, { $group: { _id: byDay('$createdAt'), n: { $sum: 1 } } }]),
        PaymentLog.aggregate([{ $match: { status: 'succeeded', createdAt: { $gte: since30 } } }, { $group: { _id: byDay('$createdAt'), n: { $sum: { $toDouble: '$amount' } } } }]),
        PaymentLog.aggregate([{ $match: { status: 'succeeded', productId: { $in: proProducts }, createdAt: { $gte: since30 } } }, { $group: { _id: byDay('$createdAt'), n: { $sum: 1 } } }]),
        Creation.aggregate([{ $match: { createdAt: { $gte: since30 } } }, { $group: { _id: byDay('$createdAt'), n: { $sum: 1 } } }]),
        User.find().sort({ createdAt: -1 }).limit(20).select('name email createdAt').lean(),
        Creation.find().sort({ createdAt: -1 }).limit(20).populate('userId', 'email').select('type userId createdAt').lean(),
        PaymentLog.find({ status: 'succeeded' }).sort({ createdAt: -1 }).limit(20).select('email productId createdAt').lean(),
      ]);

    const split = { sticker: 0, gif: 0, meme: 0 };
    byType.forEach((t) => (split[t._id] = t.n));
    const growthSeries = fillDays(growth, keys);
    const upgradeSeries = fillDays(upgrades, keys);

    const activity = [
      ...recentUsers.map((u) => ({ at: u.createdAt, text: `New user registered: ${u.email}` })),
      ...recentCreations.map((c) => ({ at: c.createdAt, text: `${c.userId?.email || 'Guest'} created ${c.type === 'gif' ? 'a GIF' : `a ${c.type}`}` })),
      ...recentPay.map((p) => ({ at: p.createdAt, text: `${p.email || 'Someone'} bought ${p.productId}` })),
    ].sort((a, b) => new Date(b.at) - new Date(a.at)).slice(0, 20);

    res.json({
      kpis: {
        totalUsers, newToday, newWeek, newMonth, totalCreations,
        totalGifs: split.gif, totalStickers: split.sticker, totalMemes: split.meme,
        totalRevenue: revenueAgg[0]?.total || 0,
        activePro,
        conversionRate: totalUsers ? Number(((activePro / totalUsers) * 100).toFixed(2)) : 0,
      },
      charts: {
        usersGrowth: growthSeries,
        creationsByType: [{ name: 'Sticker', value: split.sticker }, { name: 'GIF', value: split.gif }, { name: 'Meme', value: split.meme }],
        revenueDaily: fillDays(revDaily, keys),
        creationsDaily: fillDays(creationsDaily, keys),
        signupsVsUpgrades: keys.map((k, i) => ({ date: k, signups: growthSeries[i].value, upgrades: upgradeSeries[i].value })),
      },
      activity,
    });
  } catch (e) {
    next(e);
  }
});

// ------------------------------ USERS ------------------------------
const SORTS = { joined: { createdAt: -1 }, creations: { creationsCount: -1 }, revenue: { totalSpent: -1 } };
function userFilter(q) {
  const f = {};
  const now = new Date();
  if (q.search) {
    const rx = new RegExp(escapeRegex(String(q.search).slice(0, 60)), 'i');
    f.$or = [{ email: rx }, { name: rx }];
  }
  if (q.filter === 'pro') Object.assign(f, { isPro: true, $and: [{ $or: [{ proExpiresAt: null }, { proExpiresAt: { $gt: now } }] }] });
  if (q.filter === 'free') f.$nor = [{ isPro: true, $or: [{ proExpiresAt: null }, { proExpiresAt: { $gt: now } }] }];
  if (q.filter === 'admin') f.role = 'admin';
  if (q.filter === 'banned') f.isBanned = true;
  return f;
}
const userRow = (u) => ({
  id: String(u._id), name: u.name, email: u.email, createdAt: u.createdAt,
  role: isAdminUser(u) ? 'admin' : isProUser(u) ? 'pro' : 'user',
  isAdmin: isAdminUser(u), isPro: isProUser(u), creationsCount: u.creationsCount, purchasedPacks: u.purchasedPacks,
  proExpiresAt: u.proExpiresAt, status: u.isBanned ? 'banned' : 'active', totalSpent: u.totalSpent,
});
const userQuery = [
  query('search').optional().isString().isLength({ max: 60 }),
  query('filter').optional().isIn(['all', 'free', 'pro', 'admin', 'banned']),
  query('sort').optional().isIn(Object.keys(SORTS)),
  query('page').optional().isInt({ min: 1, max: 100000 }),
];

router.get('/users/export', ...userQuery, validate, async (req, res, next) => {
  try {
    const users = await User.find(userFilter(req.query)).sort(SORTS[req.query.sort] || SORTS.joined).limit(10000).lean();
    const head = ['Name', 'Email', 'Joined', 'Role', 'Creations', 'Packs', 'ProExpires', 'Status', 'SpentNGN'];
    const lines = [head.map(csvCell).join(',')];
    users.map(userRow).forEach((u) =>
      lines.push([u.name, u.email, new Date(u.createdAt).toISOString(), u.role, u.creationsCount, (u.purchasedPacks || []).join(' '), u.proExpiresAt ? new Date(u.proExpiresAt).toISOString() : '', u.status, u.totalSpent].map(csvCell).join(','))
    );
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="slapdash-users.csv"' }).send(lines.join('\n'));
  } catch (e) {
    next(e);
  }
});

router.get('/users', ...userQuery, validate, async (req, res, next) => {
  try {
    const page = Number(req.query.page) || 1;
    const limit = 20;
    const f = userFilter(req.query);
    const [items, total] = await Promise.all([
      User.find(f).sort(SORTS[req.query.sort] || SORTS.joined).skip((page - 1) * limit).limit(limit).lean(),
      User.countDocuments(f),
    ]);
    res.json({ items: items.map(userRow), total, page, pages: Math.max(1, Math.ceil(total / limit)) });
  } catch (e) {
    next(e);
  }
});

router.get('/users/:id', oid(), validate, async (req, res, next) => {
  try {
    const u = await User.findById(req.params.id).lean();
    if (!u) return res.status(404).json({ error: 'Not found' });
    const recent = await Creation.find({ userId: u._id }).sort({ createdAt: -1 }).limit(10).lean();
    const payments = await PaymentLog.find({ userId: u._id }).sort({ createdAt: -1 }).limit(10).select('-rawEvent').lean();
    res.json({ user: userRow(u), recent, payments });
  } catch (e) {
    next(e);
  }
});

router.patch('/users/:id/role', oid(), body('role').isIn(['user', 'admin']), validate, async (req, res, next) => {
  try {
    if (req.params.id === req.user.id) return res.status(400).json({ error: 'You cannot change your own role' });
    const u = await User.findByIdAndUpdate(req.params.id, { role: req.body.role }, { returnDocument: 'after' });
    if (!u) return res.status(404).json({ error: 'Not found' });
    res.json({ user: userRow(u) });
  } catch (e) {
    next(e);
  }
});

router.patch('/users/:id/pro', oid(), body('isPro').isBoolean(), body('proExpiresAt').optional({ values: 'null' }).isISO8601(), validate, async (req, res, next) => {
  try {
    const isPro = req.body.isPro === true || req.body.isPro === 'true';
    const set = isPro ? { isPro: true, proExpiresAt: req.body.proExpiresAt ? new Date(req.body.proExpiresAt) : null } : { isPro: false, proExpiresAt: new Date() };
    const u = await User.findByIdAndUpdate(req.params.id, { $set: set }, { returnDocument: 'after' });
    if (!u) return res.status(404).json({ error: 'Not found' });
    res.json({ user: userRow(u) });
  } catch (e) {
    next(e);
  }
});

router.patch('/users/:id/ban', oid(), body('isBanned').isBoolean(), validate, async (req, res, next) => {
  try {
    if (req.params.id === req.user.id) return res.status(400).json({ error: 'You cannot ban yourself' });
    const u = await User.findByIdAndUpdate(req.params.id, { isBanned: req.body.isBanned === true || req.body.isBanned === 'true' }, { returnDocument: 'after' });
    if (!u) return res.status(404).json({ error: 'Not found' });
    res.json({ user: userRow(u) });
  } catch (e) {
    next(e);
  }
});

// Delete user + their creations (GDPR-style erasure). PaymentLog is retained for accounting.
router.delete('/users/:id', oid(), validate, async (req, res, next) => {
  try {
    if (req.params.id === req.user.id) return res.status(400).json({ error: 'You cannot delete yourself' });
    const u = await User.findById(req.params.id);
    if (!u) return res.status(404).json({ error: 'Not found' });
    const items = await Creation.find({ userId: u._id }).select('publicId').lean();
    await Promise.all(items.map((c) => destroyImage(c.publicId)));
    await Creation.deleteMany({ userId: u._id });
    await PaymentLog.updateMany({ userId: u._id }, { $set: { email: '[deleted]', userId: null } });
    await u.deleteOne();
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

// ------------------------------ CREATIONS ------------------------------
router.get(
  '/creations',
  query('type').optional().isIn(['all', 'sticker', 'gif', 'meme']),
  query('flagged').optional().isIn(['true', 'false']),
  query('search').optional().isString().isLength({ max: 60 }),
  query('page').optional().isInt({ min: 1, max: 100000 }),
  validate,
  async (req, res, next) => {
    try {
      const page = Number(req.query.page) || 1;
      const limit = 20;
      const f = {};
      if (req.query.type && req.query.type !== 'all') f.type = req.query.type;
      if (req.query.flagged === 'true') f.flagged = true;
      if (req.query.search) f.caption = new RegExp(escapeRegex(String(req.query.search)), 'i');
      const [items, total, topTemplate, caps] = await Promise.all([
        Creation.find(f).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).populate('userId', 'email').lean(),
        Creation.countDocuments(f),
        Creation.aggregate([{ $match: { templateName: { $ne: '' } } }, { $group: { _id: '$templateName', n: { $sum: 1 } } }, { $sort: { n: -1 } }, { $limit: 1 }]),
        Creation.find({ caption: { $ne: '' } }).sort({ createdAt: -1 }).limit(2000).select('caption').lean(),
      ]);
      const freq = new Map();
      caps.forEach((c) => c.caption.toLowerCase().split(/[^a-z0-9']+/).forEach((w) => w.length > 2 && !STOP.has(w) && freq.set(w, (freq.get(w) || 0) + 1)));
      const top = [...freq.entries()].sort((a, b) => b[1] - a[1])[0];
      res.json({
        items: items.map((c) => ({ id: String(c._id), type: c.type, caption: c.caption, imageUrl: c.imageUrl, creator: c.userId?.email || 'Guest', createdAt: c.createdAt, size: c.size, flagged: c.flagged })),
        total, page, pages: Math.max(1, Math.ceil(total / limit)),
        stats: { mostUsedTemplate: topTemplate[0]?._id || null, popularWord: top ? top[0] : null },
      });
    } catch (e) {
      next(e);
    }
  }
);
router.patch('/creations/:id/flag', oid(), validate, async (req, res, next) => {
  try {
    const c = await Creation.findById(req.params.id);
    if (!c) return res.status(404).json({ error: 'Not found' });
    c.flagged = !c.flagged;
    await c.save();
    res.json({ flagged: c.flagged });
  } catch (e) {
    next(e);
  }
});
router.delete('/creations/:id', oid(), validate, async (req, res, next) => {
  try {
    const c = await Creation.findByIdAndDelete(req.params.id);
    if (!c) return res.status(404).json({ error: 'Not found' });
    if (c.userId) await User.updateOne({ _id: c.userId }, { $inc: { creationsCount: -1 } });
    await destroyImage(c.publicId);
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

// ------------------------------ PAYMENTS ------------------------------
router.get(
  '/payments',
  query('product').optional().isIn(['all', ...PRODUCT_KEYS]),
  query('from').optional().isISO8601(),
  query('to').optional().isISO8601(),
  query('page').optional().isInt({ min: 1, max: 100000 }),
  validate,
  async (req, res, next) => {
    try {
      const page = Number(req.query.page) || 1;
      const limit = 20;
      const f = {};
      if (req.query.product && req.query.product !== 'all') f.productId = req.query.product;
      if (req.query.from || req.query.to) {
        f.createdAt = {};
        if (req.query.from) f.createdAt.$gte = new Date(req.query.from);
        if (req.query.to) f.createdAt.$lte = new Date(req.query.to);
      }
      const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
      const [items, total, totalRev, monthRev, refunds, top] = await Promise.all([
        PaymentLog.find(f).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).select('-rawEvent').lean(),
        PaymentLog.countDocuments(f),
        PaymentLog.aggregate([{ $match: { status: 'succeeded' } }, { $group: { _id: null, t: { $sum: { $toDouble: '$amount' } } } }]),
        PaymentLog.aggregate([{ $match: { status: 'succeeded', createdAt: { $gte: monthStart } } }, { $group: { _id: null, t: { $sum: { $toDouble: '$amount' } } } }]),
        PaymentLog.countDocuments({ status: 'refunded' }),
        PaymentLog.aggregate([{ $match: { status: 'succeeded' } }, { $group: { _id: '$productId', n: { $sum: 1 }, t: { $sum: { $toDouble: '$amount' } } } }, { $sort: { t: -1 } }, { $limit: 1 }]),
      ]);
      res.json({
        items: items.map((p) => ({ id: String(p._id), checkoutId: p.checkoutId, email: p.email, productId: p.productId, amount: p.amount, currency: p.currency, status: p.status, createdAt: p.createdAt })),
        total, page, pages: Math.max(1, Math.ceil(total / limit)),
        kpis: { totalRevenue: totalRev[0]?.t || 0, monthRevenue: monthRev[0]?.t || 0, refunds, topProduct: top[0]?._id || null },
      });
    } catch (e) {
      next(e);
    }
  }
);

// ------------------------------ TEMPLATES ------------------------------
const tplFields = [
  body('name').isString().trim().isLength({ min: 1, max: 60 }),
  body('type').isIn(['sticker', 'gif', 'meme']),
  body('category').optional().isString().isLength({ max: 40 }),
  body('isTrending').optional().isIn(['true', 'false', true, false]),
];
const isTrue = (v) => v === true || v === 'true';

async function storeImage(file) {
  const real = sniff(file.buffer);
  if (!real || real !== file.mimetype) throw Object.assign(new Error('bad image'), { status: 400 });
  return uploadBuffer(file.buffer, 'templates');
}

router.get('/templates', async (req, res, next) => {
  try {
    const items = await Template.find().sort({ createdAt: -1 }).limit(500).lean();
    res.json({ items: items.map((t) => ({ id: String(t._id), name: t.name, type: t.type, imageUrl: t.imageUrl, category: t.category, isTrending: t.isTrending })) });
  } catch (e) {
    next(e);
  }
});
router.post('/templates', single('image'), ...tplFields, validate, async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Image required' });
    const img = await storeImage(req.file);
    const t = await Template.create({
      name: cleanText(req.body.name, 60), type: req.body.type, category: cleanText(req.body.category || 'General', 40) || 'General',
      isTrending: isTrue(req.body.isTrending), imageUrl: img.secure_url, publicId: img.public_id,
    });
    res.status(201).json({ id: String(t._id) });
  } catch (e) {
    if (e.status === 400) return res.status(400).json({ error: 'Only JPG, PNG, WEBP or GIF images are allowed' });
    next(e);
  }
});
router.put('/templates/:id', oid(), single('image'), ...tplFields, validate, async (req, res, next) => {
  try {
    const t = await Template.findById(req.params.id);
    if (!t) return res.status(404).json({ error: 'Not found' });
    if (req.file) {
      const img = await storeImage(req.file);
      await destroyImage(t.publicId);
      t.imageUrl = img.secure_url;
      t.publicId = img.public_id;
    }
    t.name = cleanText(req.body.name, 60);
    t.type = req.body.type;
    t.category = cleanText(req.body.category || t.category, 40) || 'General';
    if (req.body.isTrending !== undefined) t.isTrending = isTrue(req.body.isTrending);
    await t.save();
    res.json({ ok: true });
  } catch (e) {
    if (e.status === 400) return res.status(400).json({ error: 'Only JPG, PNG, WEBP or GIF images are allowed' });
    next(e);
  }
});
router.delete('/templates/:id', oid(), validate, async (req, res, next) => {
  try {
    const t = await Template.findByIdAndDelete(req.params.id);
    if (!t) return res.status(404).json({ error: 'Not found' });
    await destroyImage(t.publicId);
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

// ------------------------------ SETTINGS ------------------------------
router.get('/settings', async (req, res, next) => {
  try {
    res.json(await getSettings());
  } catch (e) {
    next(e);
  }
});
router.put(
  '/settings',
  body('maintenanceMode').optional().isBoolean(),
  body('adsEnabled').optional().isBoolean(),
  body('watermarkEnabled').optional().isBoolean(),
  body('proPriceDisplay').optional().isString().isLength({ min: 1, max: 30 }),
  validate,
  async (req, res, next) => {
    try {
      const set = {};
      for (const k of ['maintenanceMode', 'adsEnabled', 'watermarkEnabled']) if (req.body[k] !== undefined) set[k] = req.body[k] === true || req.body[k] === 'true';
      if (req.body.proPriceDisplay !== undefined) set.proPriceDisplay = cleanText(req.body.proPriceDisplay, 30);
      const doc = await Setting.findOneAndUpdate({ key: 'global' }, { $set: set }, { upsert: true, returnDocument: 'after' }).lean();
      bustSettings();
      res.json(doc);
    } catch (e) {
      next(e);
    }
  }
);

export default router;
