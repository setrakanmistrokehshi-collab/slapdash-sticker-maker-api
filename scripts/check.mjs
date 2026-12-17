// Offline sanity checks for the security-critical helpers (no database needed).
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { cleanText, csvCell, escapeRegex } from '../api/_lib/util.js';
import { isOwnedCreationPublicId, sniff } from '../api/_lib/files.js';
import { PRODUCTS, PRODUCT_KEYS, webhooks } from '../api/_lib/bachs.js';
import { isAdminUser, isProUser } from '../api/_lib/auth.js';

process.env.ADMIN_EMAILS = 'boss@example.com';

assert.equal(cleanText('<script>alert(1)</script>hi'), 'alert(1)hi');
assert.equal(cleanText('a'.repeat(300)).length, 100);
assert.equal(csvCell('=HYPERLINK("x")'), `"'=HYPERLINK(""x"")"`);
assert.equal(escapeRegex('a.*b'), 'a\\.\\*b');

assert.equal(sniff(Buffer.from('89504e470d0a1a0a0000000000', 'hex')), 'image/png');
assert.equal(sniff(Buffer.from('ffd8ffe000104a4649460001010000010001', 'hex')), 'image/jpeg');
assert.equal(sniff(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')), null);
assert.equal(sniff(Buffer.from('MZ\x90\x00\x03\x00\x00\x00\x04\x00\x00\x00')), null);

assert.equal(isOwnedCreationPublicId('507f1f77bcf86cd799439011', 'slapdash/creations/507f1f77bcf86cd799439011/asset'), true);
assert.equal(isOwnedCreationPublicId('507f1f77bcf86cd799439011', 'slapdash/creations/507f1f77bcf86cd799439012/asset'), false);
assert.equal(isOwnedCreationPublicId('507f1f77bcf86cd799439011', 'slapdash/templates/asset'), false);

assert.deepEqual(PRODUCT_KEYS, ['slapdash_pro_monthly', 'slapdash_pro_yearly', 'naija_pack', 'birthday_pack']);
assert.equal(PRODUCTS.naija_pack.amount, '500.00');

assert.equal(isAdminUser({ email: 'BOSS@example.com', role: 'user' }), true);
assert.equal(isAdminUser({ email: 'x@example.com', role: 'user' }), false);
assert.equal(isProUser({ isPro: true, proExpiresAt: new Date(Date.now() - 1000) }), false);
assert.equal(isProUser({ isPro: true, proExpiresAt: new Date(Date.now() + 100000) }), true);

// Webhook signature (scheme from @bachs/sdk: HMAC-SHA256 over "<timestamp>.<raw body>", header X-Bachs-Signature-V2: t=...,v1=...).
const secret = 'whsec_test';
const body = JSON.stringify({ id: 'evt_1', type: 'checkout.completed', created_at: new Date().toISOString(), organization_id: 'org_1', data: { checkout_id: 'chk_1' } });
const sign = (ts, b) => crypto.createHmac('sha256', secret).update(`${ts}.`).update(b).digest('hex');
const now = String(Math.floor(Date.now() / 1000));
const hdr = (ts, sig) => ({ 'x-bachs-signature-v2': `t=${ts},v1=${sig}` });

const ev = webhooks.constructEvent(Buffer.from(body), hdr(now, sign(now, body)), secret, { toleranceSeconds: 300 });
assert.equal(ev.id, 'evt_1');
assert.throws(() => webhooks.constructEvent(Buffer.from(body + ' '), hdr(now, sign(now, body)), secret), /does not match/); // tampered body
assert.throws(() => webhooks.constructEvent(Buffer.from(body), hdr(now, 'a'.repeat(64)), secret), /does not match/); // forged signature
const old = String(Math.floor(Date.now() / 1000) - 3600);
assert.throws(() => webhooks.constructEvent(Buffer.from(body), hdr(old, sign(old, body)), secret, { toleranceSeconds: 300 }), /tolerance/); // replay >5 min old
assert.throws(() => webhooks.constructEvent(Buffer.from(body), {}, secret)); // missing headers
console.log('webhook: valid accepted; tampered, forged, stale and unsigned rejected');
console.log('all checks passed');
