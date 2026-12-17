import multer from 'multer';
import path from 'node:path';
import { v2 as cloudinary } from 'cloudinary';

const ALLOWED = { 'image/jpeg': ['.jpg', '.jpeg'], 'image/png': ['.png'], 'image/webp': ['.webp'], 'image/gif': ['.gif'] };
const MAX = 10 * 1024 * 1024;

// multer memoryStorage ONLY (no disk on serverless). MIME + extension checked here, magic bytes in sniff().
export const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX, files: 1, fields: 10 },
  fileFilter(req, file, cb) {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const ok = ALLOWED[file.mimetype]?.includes(ext);
    if (!ok) return cb(new Error('UNSUPPORTED_FILE'));
    cb(null, true);
  },
});

// Wrap multer so its errors become clean 400s instead of leaking stack traces.
export const single = (field) => (req, res, next) =>
  upload.single(field)(req, res, (err) => {
    if (!err) return next();
    if (err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'Image too big, please pick smaller one' });
    return res.status(400).json({ error: 'Only JPG, PNG, WEBP or GIF images are allowed' });
  });

export function sniff(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.slice(0, 4).toString('ascii') === 'GIF8') return 'image/gif';
  if (buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  return null;
}

let configured = false;
function config() {
  if (configured) return;
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
    secure: true,
  });
  configured = true;
}

// Signed server-side upload (api_secret never leaves the backend; no unsigned frontend preset).
export function uploadBuffer(buffer, folder) {
  config();
  return new Promise((resolve, reject) => {
    cloudinary.uploader
      .upload_stream({ folder: `slapdash/${folder}`, resource_type: 'image', allowed_formats: ['jpg', 'png', 'webp', 'gif'] }, (err, result) =>
        err ? reject(err) : resolve(result)
      )
      .end(buffer);
  });
}

export function isOwnedCreationPublicId(userId, publicId) {
  const prefix = `slapdash/creations/${String(userId)}/`;
  return typeof publicId === 'string' && publicId.startsWith(prefix);
}

export async function destroyImage(publicId) {
  if (!publicId) return;
  config();
  try {
    await cloudinary.uploader.destroy(publicId);
  } catch {
    /* best effort */
  }
}
export const cloudBase = () => `https://res.cloudinary.com/${process.env.CLOUDINARY_CLOUD_NAME}/`;
