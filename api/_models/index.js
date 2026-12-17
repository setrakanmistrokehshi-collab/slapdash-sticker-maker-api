import mongoose from 'mongoose';

const { Schema, model, models } = mongoose;
const make = (name, schema) => models[name] || model(name, schema);

export const User = make(
  'User',
  new Schema(
    {
      name: { type: String, required: true, trim: true, maxlength: 60 },
      email: { type: String, required: true, unique: true, lowercase: true, trim: true, maxlength: 254 },
      password: { type: String, required: true, select: false },
      role: { type: String, enum: ['user', 'admin'], default: 'user' },
      isPro: { type: Boolean, default: false },
      proExpiresAt: { type: Date, default: null },
      bachsCustomerId: { type: String, default: null },
      bachsSubscriptionId: { type: String, default: null, index: true },
      purchasedPacks: { type: [String], default: [] },
      isBanned: { type: Boolean, default: false },
      creationsCount: { type: Number, default: 0 },
      totalSpent: { type: Number, default: 0 },
      createdAt: { type: Date, default: Date.now, index: true },
    },
    { timestamps: true, versionKey: false }
  )
    .index({ isPro: 1, proExpiresAt: 1 })
    .index({ role: 1, createdAt: -1 })
    .index({ isBanned: 1, createdAt: -1 })
    .index({ creationsCount: -1 })
    .index({ totalSpent: -1 })
);

export const Creation = make(
  'Creation',
  new Schema(
    {
      userId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
      type: { type: String, enum: ['sticker', 'gif', 'meme'], required: true },
      caption: { type: String, default: '', maxlength: 100 },
      templateName: { type: String, default: '', maxlength: 60 },
      imageUrl: { type: String, default: '' },
      publicId: { type: String, default: '' },
      size: { type: Number, default: 0 },
      flagged: { type: Boolean, default: false },
      createdAt: { type: Date, default: Date.now, index: true },
    },
    { timestamps: true, versionKey: false }
  )
    .index({ userId: 1, createdAt: -1 })
    .index({ type: 1, createdAt: -1 })
    .index({ flagged: 1, createdAt: -1 })
    .index({ templateName: 1 })
);

export const Template = make(
  'Template',
  new Schema(
    {
      name: { type: String, required: true, trim: true, maxlength: 60 },
      type: { type: String, enum: ['sticker', 'gif', 'meme'], required: true },
      imageUrl: { type: String, required: true },
      publicId: { type: String, default: '' },
      category: { type: String, default: 'General', trim: true, maxlength: 40 },
      isTrending: { type: Boolean, default: false },
      createdAt: { type: Date, default: Date.now, index: true },
    },
    { timestamps: true, versionKey: false }
  )
    .index({ type: 1, createdAt: -1 })
    .index({ isTrending: 1, createdAt: -1 })
);

export const PaymentLog = make(
  'PaymentLog',
  new Schema(
    {
      checkoutId: { type: String, required: true, unique: true },
      userId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
      email: { type: String, default: '' },
      productId: { type: String, default: '' },
      amount: { type: String, default: '0.00' },
      currency: { type: String, default: 'NGN' },
      status: { type: String, enum: ['pending', 'succeeded', 'failed', 'refunded'], default: 'pending' },
      applied: { type: Boolean, default: false },
      rawEvent: { type: Schema.Types.Mixed, default: null },
      createdAt: { type: Date, default: Date.now, index: true },
    },
    { timestamps: true, versionKey: false }
  )
    .index({ userId: 1, createdAt: -1 })
    .index({ status: 1, createdAt: -1 })
    .index({ productId: 1, createdAt: -1 })
);

// Webhook event ids already handled (TTL 30 days).
export const ProcessedEvent = make(
  'ProcessedEvent',
  new Schema(
    { _id: String, at: { type: Date, default: Date.now, expires: 60 * 60 * 24 * 30 } },
    { versionKey: false }
  )
);

export const Setting = make(
  'Setting',
  new Schema(
    {
      key: { type: String, default: 'global', unique: true },
      maintenanceMode: { type: Boolean, default: false },
      adsEnabled: { type: Boolean, default: true },
      watermarkEnabled: { type: Boolean, default: true },
      proPriceDisplay: { type: String, default: 'N800/mo', maxlength: 30 },
    },
    { timestamps: true, versionKey: false }
  )
);

// Backing store for rate limits so they hold across serverless instances (TTL cleans up).
export const RateHit = make(
  'RateHit',
  new Schema(
    { _id: String, hits: { type: Number, default: 0 }, expiresAt: { type: Date, index: { expires: 0 } } },
    { versionKey: false }
  )
);
