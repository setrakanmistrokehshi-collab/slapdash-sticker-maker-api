import { Router } from 'express';
import { body } from 'express-validator';
import { User, PaymentLog, ProcessedEvent } from '../_models/index.js';
import { requireAuth, isProUser } from '../_lib/auth.js';
import { checkoutLimiter } from '../_lib/rateLimit.js';
import { validate } from '../_lib/util.js';
import { getBachs, webhooks, PRODUCTS, PRODUCT_KEYS, bachsProductId, keyFromBachsProductId } from '../_lib/bachs.js';

const router = Router();
const frontend = () => (process.env.FRONTEND_URL || 'http://localhost:3000').replace(/\/$/, '');

// ---- Create checkout (JWT required, productId allowlisted, 10/hour/user, idempotency key) ----
router.post(
  '/create-checkout',
  requireAuth,
  checkoutLimiter,
  body('productId').isString().isIn(PRODUCT_KEYS),
  validate,
  async (req, res, next) => {
    try {
      const { productId } = req.body;
      const user = req.user;
      const session = await getBachs().checkoutSessions.create(
        {
          product_cart: [{ product_id: bachsProductId(productId) }],
          customer: { email: user.email, name: user.name },
          success_url: `${frontend()}/billing/success`,
          cancel_url: `${frontend()}/editor?billing=cancelled`,
          metadata: { userId: user.id, productId },
        },
        { idempotencyKey: `checkout-${user.id}-${productId}-${Date.now()}` }
      );
      await PaymentLog.create({
        checkoutId: session.checkout_id,
        userId: user._id,
        email: user.email,
        productId,
        amount: PRODUCTS[productId].amount,
        currency: 'NGN',
        status: 'pending',
      });
      res.json({ checkout_url: session.checkout_url, checkout_id: session.checkout_id });
    } catch (e) {
      console.error('create-checkout failed:', e?.name, e?.statusCode || '');
      res.status(502).json({ error: 'Could not start checkout. Please try again.' });
    }
  }
);

router.get('/status', requireAuth, async (req, res) => {
  const u = req.user;
  res.json({ isPro: isProUser(u), proExpiresAt: u.proExpiresAt || null, purchasedPacks: u.purchasedPacks || [] });
});

// ---------------- Webhook ----------------
const ok = (v) => (typeof v === 'string' && v ? v : null);
const pick = (obj, ...keys) => {
  for (const k of keys) if (ok(obj?.[k])) return obj[k];
  return null;
};
const isPaid = (s) =>
  ['completed', 'complete', 'succeeded', 'paid', 'success'].includes(String(s?.status).toLowerCase()) ||
  String(s?.payment_status).toLowerCase() === 'succeeded';

async function grant({ user, key, session, subscriptionId, amount }) {
  const p = PRODUCTS[key];
  const update = { $inc: { totalSpent: Number(amount) || 0 } };
  const customerId = pick(session?.customer, 'id') || pick(session?.customer_details, 'id');
  if (customerId) update.$set = { ...(update.$set || {}), bachsCustomerId: customerId };
  if (p.kind === 'pack') {
    update.$addToSet = { purchasedPacks: key };
  } else {
    const base = isProUser(user) && user.proExpiresAt && user.proExpiresAt > new Date() ? user.proExpiresAt : new Date();
    update.$set = {
      ...(update.$set || {}),
      isPro: true,
      proExpiresAt: new Date(base.getTime() + p.days * 86400000),
      ...(subscriptionId ? { bachsSubscriptionId: subscriptionId } : {}),
    };
  }
  await User.updateOne({ _id: user._id }, update);
}

// Authoritative path: we never trust amounts/products in the event body. We re-fetch the checkout from Bachs.
async function handleCheckout(checkoutId, event) {
  const session = await getBachs().checkoutSessions.get(checkoutId);
  const log = await PaymentLog.findOne({ checkoutId });
  const md = session.metadata || {};
  const key = PRODUCT_KEYS.includes(md.productId) ? md.productId : log?.productId;
  const userId = md.userId || log?.userId;
  if (!key || !userId) return 'ignored:no-metadata';
  const user = await User.findById(userId);
  if (!user) return 'ignored:no-user';

  if (!isPaid(session)) {
    const failed = ['failed', 'expired', 'cancelled'].includes(String(session.status).toLowerCase());
    await PaymentLog.updateOne(
      { checkoutId, applied: { $ne: true } },
      { $set: { status: failed ? 'failed' : 'pending', rawEvent: event }, $setOnInsert: { userId: user._id, email: user.email, productId: key } },
      { upsert: true }
    );
    return 'pending';
  }
  // Price + currency must match what we sell (stops underpaid / tampered sessions).
  const expected = PRODUCTS[key].amount;
  const paid = session.amount ?? expected;
  const currencyOk = !session.currency || String(session.currency).toUpperCase() === 'NGN';
  if (Number(paid) !== Number(expected) || !currencyOk) {
    await PaymentLog.updateOne({ checkoutId }, { $set: { status: 'failed', rawEvent: event, amount: String(paid) } }, { upsert: true });
    return 'rejected:amount-mismatch';
  }
  // Atomic claim: only the first delivery for a checkout_id may grant (never twice).
  const claim = await PaymentLog.findOneAndUpdate(
    { checkoutId, applied: { $ne: true } },
    { $set: { status: 'succeeded', applied: true, userId: user._id, email: user.email, productId: key, amount: expected, currency: 'NGN', rawEvent: event } },
    { upsert: true, returnDocument: 'after' }
  ).catch((e) => (e?.code === 11000 ? null : Promise.reject(e)));
  if (!claim) return 'duplicate';
  await grant({
    user,
    key,
    session,
    subscriptionId: pick(session, 'subscription_id') || pick(event.data, 'subscription_id'),
    amount: expected,
  });
  return 'granted';
}

async function userForSubscription(sub) {
  let u = await User.findOne({ bachsSubscriptionId: sub.id });
  if (!u && sub.metadata?.userId) u = await User.findById(sub.metadata.userId).catch(() => null);
  return u;
}

async function handleSubscription(subscriptionId, event, kind) {
  const sub = await getBachs().subscriptions.get(subscriptionId);
  const user = await userForSubscription(sub);
  if (!user) return 'ignored:no-user';
  const periodEnd = sub.current_period_end ? new Date(sub.current_period_end) : null;
  const status = String(sub.status).toLowerCase();
  const set = { bachsSubscriptionId: sub.id };
  if (kind === 'renewal' || (status === 'active' || status === 'trialing')) {
    if (periodEnd) {
      set.isPro = true;
      set.proExpiresAt = periodEnd;
    }
  }
  if (kind === 'canceled' || ['canceled', 'cancelled', 'ended', 'expired'].includes(status)) {
    // Keep access until the paid period ends; effective-Pro check expires it automatically.
    const end = periodEnd && periodEnd > new Date() && sub.cancel_at_period_end ? periodEnd : new Date();
    set.proExpiresAt = end;
    set.isPro = end > new Date();
  }
  await User.updateOne({ _id: user._id }, { $set: set });
  return `subscription:${kind}`;
}

export async function webhookHandler(req, res) {
  let event;
  try {
    // req.body is the RAW Buffer (express.raw). Signature + 5-minute timestamp tolerance are enforced by the SDK.
    event = webhooks.constructEvent(req.body, req.headers, process.env.BACHS_WEBHOOK_SECRET, { toleranceSeconds: 300 });
  } catch {
    return res.status(400).json({ error: 'Invalid signature' });
  }
  try {
    try {
      await ProcessedEvent.create({ _id: event.id });
    } catch (e) {
      if (e?.code === 11000) return res.status(200).json({ received: true, duplicate: true });
      throw e;
    }
    const d = event.data || {};
    const type = String(event.type || '');
    let result = 'ignored';
    try {
      if (type === 'checkout.completed' || (type === 'collection.succeeded' && pick(d, 'checkout_id'))) {
        const id = pick(d, 'checkout_id', 'id');
        if (id) result = await handleCheckout(id, event);
      } else if (type === 'collection.succeeded' && pick(d, 'subscription_id')) {
        const subId = pick(d, 'subscription_id');
        const sub = await getBachs().subscriptions.get(subId);
        const user = await userForSubscription(sub);
        if (user) {
          await PaymentLog.updateOne(
            { checkoutId: `renewal_${event.id}` },
            { $setOnInsert: { userId: user._id, email: user.email, productId: PRODUCT_KEYS.find((k) => PRODUCTS[k].kind === 'pro' && PRODUCTS[k].amount === String(sub.amount ? Number(sub.amount).toFixed(2) : '')) || 'slapdash_pro_monthly', amount: sub.amount ? Number(sub.amount).toFixed(2) : '0.00', currency: 'NGN', status: 'succeeded', applied: true, rawEvent: event } },
            { upsert: true }
          );
          if (sub.amount) await User.updateOne({ _id: user._id }, { $inc: { totalSpent: Number(sub.amount) || 0 } });
        }
        result = await handleSubscription(subId, event, 'renewal');
      } else if (type === 'subscription.updated') {
        const id = pick(d, 'subscription_id', 'id');
        if (id) result = await handleSubscription(id, event, 'updated');
      } else if (type === 'subscription.canceled' || type === 'subscription.cancelled') {
        const id = pick(d, 'subscription_id', 'id');
        if (id) result = await handleSubscription(id, event, 'canceled');
      }
    } catch (err) {
      await ProcessedEvent.deleteOne({ _id: event.id }); // release so Bachs' retry can reprocess
      throw err;
    }
    return res.status(200).json({ received: true, result });
  } catch (e) {
    console.error('webhook processing failed:', e?.name);
    // 500 (not 200) only for transient failures so the provider retries; dedupe makes retries safe.
    return res.status(500).json({ error: 'Processing failed' });
  }
}

export default router;
