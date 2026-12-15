import { validationResult } from 'express-validator';
import { Setting } from '../_models/index.js';

export function validate(req, res, next) {
  const errors = validationResult(req);
  if (errors.isEmpty()) return next();
  return res.status(400).json({ error: 'Invalid input', fields: errors.array().map((e) => e.path) });
}

// Strip any markup from user text. React escapes on render; this is the server-side belt-and-braces.
export function cleanText(value, max = 100) {
  return String(value ?? '')
    .replace(/<[^>]*>?/g, '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .trim()
    .slice(0, max);
}

export const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Spreadsheet formula injection guard for CSV export.
export const csvCell = (v) => {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
};

let cache = { at: 0, value: null };
export async function getSettings() {
  if (cache.value && Date.now() - cache.at < 15000) return cache.value;
  let doc = await Setting.findOne({ key: 'global' }).lean();
  if (!doc) doc = (await Setting.create({ key: 'global' })).toObject();
  cache = { at: Date.now(), value: doc };
  return doc;
}
export const bustSettings = () => (cache = { at: 0, value: null });

export const publicSettings = (s) => ({
  maintenanceMode: !!s.maintenanceMode,
  adsEnabled: !!s.adsEnabled,
  watermarkEnabled: !!s.watermarkEnabled,
  proPriceDisplay: s.proPriceDisplay,
});
