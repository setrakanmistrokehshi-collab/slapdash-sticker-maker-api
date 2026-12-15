import { Router } from 'express';
import { query } from 'express-validator';
import mongoose from 'mongoose';
import { Template } from '../_models/index.js';
import { validate, getSettings, publicSettings } from '../_lib/util.js';

const router = Router();

router.get('/settings/public', async (_req, res, next) => {
  try {
    res.set('Cache-Control', 'public, max-age=15');
    res.json(publicSettings(await getSettings()));
  } catch (e) {
    next(e);
  }
});

router.get(
  '/templates',
  query('type').optional().isIn(['sticker', 'gif', 'meme']),
  query('trending').optional().isIn(['true', 'false']),
  validate,
  async (_req, res, next) => {
    try {
      const filter = {};
      if (_req.query.type) filter.type = String(_req.query.type);
      if (_req.query.trending === 'true') filter.isTrending = true;
      const items = await Template.find(filter).sort({ createdAt: -1 }).limit(100).lean();
      res.set('Cache-Control', 'public, max-age=30');
      res.json({ items: items.map((t) => ({ id: String(t._id), name: t.name, type: t.type, imageUrl: t.imageUrl, category: t.category, isTrending: t.isTrending })) });
    } catch (e) {
      next(e);
    }
  }
);

router.get('/health', (req, res) => {
  const databaseConnected = mongoose.connection.readyState === 1;
  res.json({
    ok: databaseConnected,
    api: 'running',
    database: databaseConnected ? 'connected' : 'disconnected',
  });
});

export default router;
