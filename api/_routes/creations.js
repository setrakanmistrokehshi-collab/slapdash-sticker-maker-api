import { Router } from 'express';
import { body, param } from 'express-validator';
import mongoose from 'mongoose';
import { Creation, User } from '../_models/index.js';
import { optionalAuth, requireAuth, isProUser } from '../_lib/auth.js';
import { creationLimiter } from '../_lib/rateLimit.js';
import { validate, cleanText, getSettings } from '../_lib/util.js';
import { cloudBase, destroyImage, isOwnedCreationPublicId } from '../_lib/files.js';

const router = Router();

// Guests and free users post a stats record (no image). Only Pro accounts keep a cloud copy.
router.post(
  '/',
  creationLimiter,
  optionalAuth,
  body('type').isIn(['sticker', 'gif', 'meme']),
  body('caption').optional().isString().isLength({ max: 500 }),
  body('templateName').optional().isString().isLength({ max: 200 }),
  body('size').optional().isInt({ min: 0, max: 100 * 1024 * 1024 }),
  body('imageUrl').optional({ values: 'falsy' }).isString().isLength({ max: 500 }),
  body('publicId').optional({ values: 'falsy' }).isString().isLength({ max: 300 }),
  validate,
  async (req, res, next) => {
    try {
      if ((await getSettings()).maintenanceMode) return res.status(503).json({ error: 'Slapdash is updating' });
      const pro = isProUser(req.user);
      let imageUrl = '';
      let publicId = '';
      if (pro && req.body.imageUrl) {
        // Only accept images that live in OUR Cloudinary account (blocks arbitrary external URLs).
        if (!String(req.body.imageUrl).startsWith(cloudBase())) return res.status(400).json({ error: 'Invalid image' });
        if (!isOwnedCreationPublicId(req.user.id, req.body.publicId)) return res.status(400).json({ error: 'Invalid image' });
        imageUrl = req.body.imageUrl;
        publicId = String(req.body.publicId || '');
      }
      const doc = await Creation.create({
        userId: req.user ? req.user._id : null,
        type: req.body.type,
        caption: cleanText(req.body.caption, 100),
        templateName: cleanText(req.body.templateName, 60),
        size: Number(req.body.size) || 0,
        imageUrl,
        publicId,
      });
      if (req.user) await User.updateOne({ _id: req.user._id }, { $inc: { creationsCount: 1 } });
      res.status(201).json({ id: String(doc._id) });
    } catch (e) {
      next(e);
    }
  }
);

router.get('/mine', requireAuth, async (req, res, next) => {
  try {
    const items = await Creation.find({ userId: req.user._id, imageUrl: { $ne: '' } }).sort({ createdAt: -1 }).limit(200).lean();
    res.json({ items: items.map((c) => ({ id: String(c._id), type: c.type, caption: c.caption, imageUrl: c.imageUrl, size: c.size, createdAt: c.createdAt })) });
  } catch (e) {
    next(e);
  }
});

router.delete('/:id', requireAuth, param('id').custom((v) => mongoose.isValidObjectId(v)), validate, async (req, res, next) => {
  try {
    const doc = await Creation.findOneAndDelete({ _id: req.params.id, userId: req.user._id });
    if (!doc) return res.status(404).json({ error: 'Not found' });
    await User.updateOne({ _id: req.user._id }, { $inc: { creationsCount: -1 } });
    await destroyImage(doc.publicId);
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

export default router;
