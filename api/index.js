import express from 'express';
import dotenv from 'dotenv';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import mongoSanitize from 'express-mongo-sanitize';
import { connectDB } from './_lib/db.js';
import { globalLimiter } from './_lib/rateLimit.js';
import { originCheck } from './_lib/auth.js';
import authRoutes from './_routes/auth.js';
import publicRoutes from './_routes/public.js';
import uploadRoutes from './_routes/upload.js';
import creationRoutes from './_routes/creations.js';
import billingRoutes, { webhookHandler } from './_routes/billing.js';
import adminRoutes from './_routes/admin.js';

dotenv.config({ path: ['.env.local', '.env'] });

const app = express();
const API_PREFIX = '/api/v1';
app.set('trust proxy', 1); // Vercel sits in front: needed for the real client IP (rate limits)
app.disable('x-powered-by');
console.info('API: initialized');

const FRONTEND_URL = process.env.FRONTEND_URL || 'http://localhost:3000';

app.use(
  helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", 'https://checkout.bachs.io'],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'https://res.cloudinary.com'],
        connectSrc: ["'self'", 'https://api.bachs.io', 'https://checkout.bachs.io'],
        frameAncestors: ["'none'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
      },
    },
    strictTransportSecurity: { maxAge: 31536000, includeSubDomains: true, preload: true },
    xContentTypeOptions: true, // nosniff
    xFrameOptions: { action: 'deny' },
    referrerPolicy: { policy: 'no-referrer-when-downgrade' },
  })
);
app.use((_req, res, next) => {
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(self), geolocation=()');
  next();
});

app.get('/', (_req, res) => {
  res.json({
    ok: true,
    service: 'Slapdash API',
    health: `${API_PREFIX}/health`,
  });
});

// CORS: ONLY our frontend origin, with credentials. Never "*.
app.use(cors({ origin: FRONTEND_URL, credentials: true, methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'], allowedHeaders: ['Content-Type'], maxAge: 600 }));

app.use(async (_req, res, next) => {
  try {
    await connectDB();
    next();
  } catch (e) {
    next(e);
  }
});
app.use(globalLimiter);

// Webhook MUST receive the raw bytes (signature is over the exact body) => before express.json().
app.post(`${API_PREFIX}/billing/webhook`, express.raw({ type: 'application/json', limit: '1mb' }), webhookHandler);

app.use(express.json({ limit: '100kb' }));
app.use(cookieParser());
app.use(mongoSanitize({ replaceWith: '_' })); // strips $ and . operators (NoSQL injection)
app.use(originCheck);

app.use(`${API_PREFIX}/auth`, authRoutes);
app.use(`${API_PREFIX}/upload`, uploadRoutes);
app.use(`${API_PREFIX}/creations`, creationRoutes);
app.use(`${API_PREFIX}/billing`, billingRoutes);
app.use(`${API_PREFIX}/admin`, adminRoutes);
app.use(API_PREFIX, publicRoutes);

app.use(API_PREFIX, (_req, res) => res.status(404).json({ error: 'Not found' }));

// Never leak stack traces or internals.
// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  console.error('Unhandled:', err?.name, err?.message);
  if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'Bad JSON' });
  if (
    err?.name === 'MongooseServerSelectionError'
    || err?.name === 'MongoNetworkError'
    || ['ENOTFOUND', 'ECONNREFUSED', 'ETIMEDOUT'].includes(err?.code)
  ) {
    return res.status(503).json({
      error: 'The database is temporarily unavailable. Please try again in a moment.',
      code: 'DATABASE_UNAVAILABLE',
    });
  }
  res.status(500).json({
    error: 'Something went wrong on our side. Please try again.',
    code: 'INTERNAL_ERROR',
  });
});

export default app; // Vercel serverless: NO app.listen()
