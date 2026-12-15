import { Bachs, webhooks } from '@bachs/sdk';

// Secret key stays on the server. The SDK picks sandbox/live from the key prefix (sk_sandbox_ / sk_live_).
let client;
export function getBachs() {
  if (!client) client = new Bachs({ apiKey: process.env.BACHS_API_KEY });
  return client;
}
export { webhooks };

// Internal product key -> display info, expected price (decimal string, NEVER minor units) and entitlement.
export const PRODUCTS = {
  slapdash_pro_monthly: { kind: 'pro', days: 31, amount: '800.00', label: 'Slapdash Pro (monthly)' },
  slapdash_pro_yearly: { kind: 'pro', days: 366, amount: '8000.00', label: 'Slapdash Pro (yearly)' },
  naija_pack: { kind: 'pack', amount: '500.00', label: 'Naija Pack' },
  birthday_pack: { kind: 'pack', amount: '500.00', label: 'Birthday Pack' },
};
export const PRODUCT_KEYS = Object.keys(PRODUCTS);

// The id Bachs generated for each product (set BACHS_PRODUCT_<KEY> in env; falls back to the key itself).
export function bachsProductId(key) {
  return process.env[`BACHS_PRODUCT_${key.toUpperCase()}`] || key;
}
// Reverse lookup used by the webhook when metadata is missing.
export function keyFromBachsProductId(id) {
  return PRODUCT_KEYS.find((k) => bachsProductId(k) === id) || null;
}
