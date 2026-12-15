# Slapdash

Make it. Stick it. Send it. A sticker, GIF and meme maker (MERN) built for Vercel.

- **Frontend:** React (Vite), Tailwind, React Router, Recharts. All image, GIF and video work happens in the browser (Canvas API, `gif.js`, `@imgly/background-removal`, `MediaRecorder`).
- **Backend:** Express as ONE Vercel serverless function (`api/index.js`, `export default app`, no `listen()`), MongoDB Atlas + Mongoose, Cloudinary (signed uploads), JWT in an httpOnly cookie, Bachs.io payments.

## Folder structure

```
vercel.json                 rewrites, build config, security headers for the static frontend
package.json                backend deps + build script (installs and builds client/)
.env.example                every variable you must set (never commit a real .env)
scripts/check.mjs           offline tests for the security-critical helpers (npm run check)
api/
  index.js                  Express app: helmet, CORS, rate limits, raw webhook route, routers
  _lib/    db.js (cached connection)  bachs.js  auth.js  rateLimit.js (Mongo-backed)  files.js  util.js
  _models/ index.js         User, Creation, Template, PaymentLog, ProcessedEvent, Setting, RateHit
  _routes/ auth  public(templates, settings)  upload  creations  billing  admin
client/
  src/editor/   render.js (one renderer for preview, PNG, JPG, GIF, video)  exporters.js
  src/pages/    Home Editor Templates Library Login Billing  admin/{Overview,Users,Creations,Templates,Payments,Settings}
  src/components, src/lib
```

Note on the structure: routes and models live in `api/_routes` and `api/_models` (underscore) instead of `api/routes`. Vercel turns every non-underscore file in `/api` into its own serverless function. That would create a function per route file, break them (they export routers, not handlers) and hit the Hobby plan's 12-function limit. Underscore folders are ignored by Vercel but import normally.

## Environment variables (Vercel > Project > Settings > Environment Variables)

| Variable | Notes |
|---|---|
| `MONGODB_URI` | Atlas connection string. Allow `0.0.0.0/0` in Atlas Network Access (Vercel IPs change). |
| `JWT_SECRET` | 48+ random characters (`openssl rand -base64 48`). |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | Signed server-side uploads only. |
| `FRONTEND_URL` | Exactly your site origin, e.g. `https://slapdash.vercel.app` (no trailing slash). Used for CORS, the origin check, and checkout return URLs. |
| `BACHS_API_KEY` | `sk_sandbox_...` for testing, `sk_live_...` for production. Server only. Never prefix with `VITE_`. |
| `BACHS_WEBHOOK_SECRET` | Signing secret of your webhook endpoint. |
| `ADMIN_EMAILS` | Comma-separated admin emails. |
| `BACHS_PRODUCT_SLAPDASH_PRO_MONTHLY`, `..._PRO_YEARLY`, `..._NAIJA_PACK`, `..._BIRTHDAY_PACK` | The product ID Bachs gives each product. If unset, the key name itself (e.g. `naija_pack`) is sent. |
| `GLOBAL_RATE_MAX` | Optional. Default 100 requests per 15 minutes per IP. |

## Bachs.io dashboard setup

1. Create 4 products: `slapdash_pro_monthly` (recurring monthly, NGN 800.00), `slapdash_pro_yearly` (recurring yearly, NGN 8000.00), `naija_pack` (one-time, NGN 500.00), `birthday_pack` (one-time, NGN 500.00). Copy each product ID into the matching `BACHS_PRODUCT_*` variable.
2. Add a webhook endpoint: `https://YOUR-DOMAIN.vercel.app/api/billing/webhook`. Subscribe to `checkout.completed`, `collection.succeeded`, `subscription.updated`, `subscription.canceled`. Copy its signing secret to `BACHS_WEBHOOK_SECRET`.
3. Start with a `sk_sandbox_` key. Switch to `sk_live_` (and redeploy) when ready.

How payments are made safe:
- The browser only starts checkout. **Pro is granted only by the verified webhook**, never by the frontend `checkout.completed` event.
- The webhook verifies the signature over the raw bytes and a 5 minute timestamp window (`webhooks.constructEvent`). It then re-fetches the checkout (or subscription) from Bachs and trusts that, not the event body. Price and currency must match what we sell.
- Each checkout can grant once (atomic claim on a unique `checkoutId`); event IDs are also de-duplicated. Every payment is stored in `PaymentLog` for the admin Payments page.
- Money is always a decimal string (`"800.00"`), never minor units.

## Create the first admin

1. Set `ADMIN_EMAILS` to your email and redeploy.
2. Open `/register` and sign up with that email. You are an admin immediately (checked on the server every request).
3. Open `/admin`. From Users you can promote others. Anyone listed in `ADMIN_EMAILS` stays admin even if their role is changed in the dashboard.

## Run locally

```bash
npm install
cp .env.example .env        # fill in real values (use sk_sandbox_ and a test Atlas DB)
npm i -g vercel
vercel dev                  # serves /api and the Vite client together on http://localhost:3000
npm run check               # offline security helper tests (no database needed)
```
Set `FRONTEND_URL=http://localhost:3000` for local runs. The Bachs webhook cannot reach localhost; use a tunnel (e.g. `ngrok http 3000`) and register that URL in the Bachs sandbox.

## Deploy

1. Push to GitHub (`.env` is git-ignored).
2. Import the repo in Vercel. `vercel.json` already sets the framework (Vite), build command (`npm run build`), output (`client/dist`) and rewrites. Node 22.
3. Add the environment variables above, then deploy.
4. Register the webhook URL in Bachs, then run one sandbox purchase end to end.

## What is enforced, and where

| Area | Implementation |
|---|---|
| Headers | `helmet` on the API; the same CSP, HSTS (1 year, preload), nosniff, `X-Frame-Options: DENY`, Referrer-Policy, Permissions-Policy for the static frontend in `vercel.json`. |
| CORS / CSRF | Only `FRONTEND_URL`, credentials on, never `*`. State-changing requests with a foreign `Origin` are rejected. Cookie is `httpOnly; Secure; SameSite=Lax`. |
| Passwords | bcryptjs, 12 rounds, hash never selected or returned. Min 8 chars with a letter and a number. Login always says "Invalid credentials" (same timing for unknown emails). |
| Rate limits | Global 100 / 15 min / IP; login 5 failures / 15 min / IP; uploads 20 / hour; checkout 10 / hour / user; register 10 / hour; saves 60 / hour. Counters live in MongoDB with a TTL index, because in-memory counters do nothing on serverless. |
| Injection | `express-mongo-sanitize`, `express-validator` on every input, product IDs allow-listed, regexes escaped, captions stripped of markup, CSV export neutralises formulas. |
| Uploads | multer `memoryStorage`, 10MB cap, MIME + extension + magic-byte check, only JPG/PNG/WEBP/GIF (SVG and HTML rejected), signed Cloudinary upload, Pro library URLs must live in your own Cloudinary. |
| Admin | `isAdmin` middleware on every `/api/admin/*` route (JWT + role or `ADMIN_EMAILS`), plus a cosmetic frontend guard. Banned users get 403 on every authenticated request. |
| Privacy | No passwords, tokens, API keys or webhook secrets are logged or returned. Admin can delete a user and all their creations. |

## OWASP ZAP check (expect 0 High, 0 Medium)

```bash
docker run --rm -t ghcr.io/zaproxy/zaproxy:stable zap-baseline.py -t https://YOUR-DOMAIN.vercel.app
docker run --rm -t ghcr.io/zaproxy/zaproxy:stable zap-api-scan.py -t https://YOUR-DOMAIN.vercel.app/api/health -f openapi   # optional, needs an OpenAPI file
```
Checklist before scanning: all env vars set, `FRONTEND_URL` exact, deployed over HTTPS, `npm audit` shows 0 (server and client). Known scanner notes: `style-src 'unsafe-inline'` is required by Tailwind/React inline styles and is accepted in the spec; `'wasm-unsafe-eval'` is needed by the in-browser background-removal model and is not a general `unsafe-eval`.

## Product behaviour notes

- **Guests** create and download free with no account. Accounts are for Pro, packs and the cloud library.
- **Free:** watermark ("Made with Slapdash", can be switched off globally in Admin > Settings), max 1080px, GIFs up to 3s / 20 frames, placeholder ads, library in the browser. **Pro:** no watermark, HD 2048px, GIFs up to 10s, no ads, library in MongoDB/Cloudinary (thumbnails).
- **GIF export size:** GIFs are encoded at 480px (free) or 720px (Pro). A 1080px GIF would be far beyond the 15MB limit X and Facebook accept, and would exhaust memory on phones.
- **Video input:** in the GIF tab you can upload an MP4, WebM or MOV (up to 50MB). Videos are decoded on the device only and are never uploaded. You trim the start and length (free 3s, Pro 10s) and can add a motion, caption and outline.
- **Sound:** GIF files cannot hold audio. The editor exports a **video with sound** (the clip's original audio, an uploaded audio file, or a recorded voice note) as H.264 MP4 where the browser supports it, otherwise WebM. WhatsApp's own sound stickers are created inside WhatsApp (sticker keyboard, Create sticker, pick the video, choose Original audio). No third-party sticker-pack format with audio is documented, so Slapdash produces the video that feeds that flow rather than a ready-made sound sticker file. The video is recorded in real time, so a 3s clip takes about 3s to export.
- **WhatsApp sticker PNG:** the sticker tab also exports a 512x512 transparent PNG.

## Things I could not verify here (test these on your sandbox)

- A full purchase round trip: there is no database, Cloudinary or Bachs network access in the build environment. The signature verification, price checks and dedupe were tested offline or by reading the SDK; the live webhook payload fields (`checkout_id`, `subscription_id`) are read defensively and the real state is re-fetched from Bachs. Run one sandbox purchase and one subscription renewal and watch Admin > Payments.
- `Bachs.Checkout.open({ checkoutUrl })` from `checkout.bachs.io/bachs.js`: used as in your brief; if the script is blocked or unavailable the app redirects to the hosted checkout URL instead. The success page polls `/api/billing/status` until the webhook has granted access.
- Background removal inference (needs the model download from `staticimgly.com`, allowed in the CSP).
- Webhook response policy: invalid signature returns 400, handled/duplicate/ignored events return 200, and only an unexpected processing failure returns 500 so Bachs retries (safe because of the de-duplication). This differs slightly from "always 200".
- `zod` is pinned to `^4.6.6` via `overrides` in `client/package.json` to clear an advisory in a dependency of the background-removal library. Keep it unless that library updates.
#   s l a p d a s h - s t i c k e r - m a k e r - a p i  
 