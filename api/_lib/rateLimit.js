import { rateLimit } from 'express-rate-limit';
import { RateHit } from '../_models/index.js';

// In-memory limiters do nothing on serverless (each instance has its own counter),
// so counters live in MongoDB with a TTL index.
class MongoStore {
  constructor(prefix) {
    this.prefix = prefix;
  }
  init(options) {
    this.windowMs = options.windowMs;
  }
  async increment(key) {
    const _id = `${this.prefix}:${key}`;
    for (let attempt = 0; attempt < 3; attempt++) {
      const live = await RateHit.findOneAndUpdate(
        { _id, expiresAt: { $gt: new Date() } },
        { $inc: { hits: 1 } },
        { returnDocument: 'after' }
      );
      if (live) return { totalHits: live.hits, resetTime: live.expiresAt };
      try {
        const fresh = await RateHit.findOneAndUpdate(
          { _id },
          { $set: { hits: 1, expiresAt: new Date(Date.now() + this.windowMs) } },
          { upsert: true, returnDocument: 'after' }
        );
        return { totalHits: fresh.hits, resetTime: fresh.expiresAt };
      } catch (err) {
        if (err?.code !== 11000) throw err; // concurrent first insert: retry
      }
    }
    return { totalHits: 1, resetTime: new Date(Date.now() + this.windowMs) };
  }
  async decrement(key) {
    await RateHit.updateOne({ _id: `${this.prefix}:${key}` }, { $inc: { hits: -1 } });
  }
  async resetKey(key) {
    await RateHit.deleteOne({ _id: `${this.prefix}:${key}` });
  }
}

const make = (name, windowMs, limit, message, extra = {}) =>
  rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    passOnStoreError: true,
    store: new MongoStore(name),
    message: { error: message },
    ...extra,
  });

const MIN = 60 * 1000;
const HOUR = 60 * MIN;

export const globalLimiter = make('global', 15 * MIN, Number(process.env.GLOBAL_RATE_MAX) || 100, 'Too many requests, slow down.', {
  skip: (req) => req.path.startsWith('/api/v1/billing/webhook') || req.path.startsWith('/api/v1/admin'),
});
export const adminLimiter = make('admin', 15 * MIN, 600, 'Too many admin requests.');
// 5 failed attempts / 15 min per IP; successful logins do not count. Also protects admin login (same endpoint).
export const loginLimiter = make('login', 15 * MIN, 5, 'Too many attempts. Try again in 15 minutes.', {
  skipSuccessfulRequests: true,
});
export const registerLimiter = make('register', HOUR, 10, 'Too many sign-ups from this network. Try later.');
export const uploadLimiter = make('upload', HOUR, 20, 'Upload limit reached (20/hour).');
export const creationLimiter = make('creation', HOUR, 60, 'Too many saves. Try again later.');
export const checkoutLimiter = make('checkout', HOUR, 10, 'Too many checkout attempts. Try again later.', {
  keyGenerator: (req) => String(req.user?.id || 'anon'),
  validate: { keyGeneratorIpFallback: false },
});
