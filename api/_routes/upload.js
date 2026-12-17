import { Router } from 'express';
import { requireAuth, requirePro } from '../_lib/auth.js';
import { uploadLimiter } from '../_lib/rateLimit.js';
import { single, sniff, uploadBuffer } from '../_lib/files.js';

const router = Router();

// Pro library thumbnails. The browser does all image processing; the server only validates and stores.
router.post('/', requireAuth, requirePro, uploadLimiter, single('file'), async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'No file' });
    const real = sniff(req.file.buffer);
    if (!real || real !== req.file.mimetype) return res.status(400).json({ error: 'Only JPG, PNG, WEBP or GIF images are allowed' });
    const r = await uploadBuffer(req.file.buffer, `creations/${req.user.id}`);
    res.status(201).json({ url: r.secure_url, publicId: r.public_id, size: r.bytes });
  } catch (e) {
    next(e);
  }
});

export default router;
