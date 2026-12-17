# Slapdash API

The backend service for **Slapdash**, a sticker, GIF, and meme maker.

It is an Express application deployed as one Vercel serverless function. The API uses MongoDB Atlas for persistence, Cloudinary for media storage, JWT cookies for authentication, and Bachs.io for payments.

## Features

- Authentication with secure HTTP-only cookies
- Role-based admin access
- User creations and template management
- Signed Cloudinary uploads
- Bachs.io checkout and webhook processing
- MongoDB-backed rate limiting
- Security headers, CORS, CSRF protection, and input sanitization
- Health and readiness checks

## Technology

| Area | Technology |
|---|---|
| Runtime | Node.js 22 |
| API | Express |
| Database | MongoDB Atlas with Mongoose |
| Hosting | Vercel Serverless Functions |
| Authentication | JWT in an HTTP-only cookie |
| Uploads | Multer and Cloudinary |
| Payments | Bachs.io |

## Project structure

```text
api/
  index.js                 Express application and middleware
  _lib/
    auth.js                Authentication and authorization
    bachs.js               Bachs.io integration
    db.js                  MongoDB connection
    files.js               Upload validation
    rateLimit.js           MongoDB-backed rate limits
    util.js                Validation and shared helpers
  _models/
    index.js               Mongoose models
  _routes/
    admin.js               Admin endpoints
    auth.js                Registration and login
    billing.js             Checkout and webhooks
    creations.js           User creations
    public.js              Public settings, templates, and health
    upload.js              Media uploads
scripts/
  check.mjs                Offline validation tests
package.json               Dependencies and scripts
vercel.json                Vercel configuration
```

The `_lib`, `_models`, and `_routes` directories use underscores so Vercel does not treat their files as separate serverless functions. Only [`api/index.js`](./api/index.js) is exposed as a function.

## API endpoints

| Route group | Purpose |
|---|---|
| `/api/v1/health` | API and database status |
| `/api/v1/auth` | Registration, login, logout, and session |
| `/api/v1/settings/public` | Public application settings |
| `/api/v1/templates` | Public templates |
| `/api/v1/upload` | Authenticated media uploads |
| `/api/v1/creations` | User creation management |
| `/api/v1/billing` | Checkout and billing status |
| `/api/v1/billing/webhook` | Verified Bachs.io webhook receiver |
| `/api/v1/admin` | Admin-only management endpoints |

## Environment variables

Configure these values in **Vercel > Project Settings > Environment Variables**.

| Variable | Required | Description |
|---|---:|---|
| `MONGODB_URI` | Yes | MongoDB Atlas connection string |
| `JWT_SECRET` | Yes | Random secret of at least 48 characters |
| `FRONTEND_URL` | Yes | Exact frontend origin, without a trailing slash |
| `CLOUDINARY_CLOUD_NAME` | Yes | Cloudinary cloud name |
| `CLOUDINARY_API_KEY` | Yes | Cloudinary API key |
| `CLOUDINARY_API_SECRET` | Yes | Cloudinary API secret |
| `BACHS_API_KEY` | Yes | Bachs.io API key |
| `BACHS_WEBHOOK_SECRET` | Yes | Bachs.io webhook signing secret |
| `ADMIN_EMAILS` | Yes | Comma-separated administrator emails |
| `BACHS_PRODUCT_SLAPDASH_PRO_MONTHLY` | Yes | Monthly Pro product ID |
| `BACHS_PRODUCT_SLAPDASH_PRO_YEARLY` | Yes | Yearly Pro product ID |
| `BACHS_PRODUCT_NAIJA_PACK` | Yes | Naija pack product ID |
| `BACHS_PRODUCT_BIRTHDAY_PACK` | Yes | Birthday pack product ID |
| `GLOBAL_RATE_MAX` | No | Global requests per IP per 15 minutes; defaults to `100` |

Generate a JWT secret with:

```powershell
openssl rand -base64 48
```

Never commit real secrets or prefix server-only variables with `VITE_`.

## Local setup

1. Install dependencies:

   ```powershell
   npm install
   ```

2. Create a `.env.local` file with the variables listed above.

3. Start the API:

   ```powershell
   npx vercel dev
   ```

4. Run the offline checks:

   ```powershell
   npm run check
   ```

The API is available at `http://localhost:3000/api/v1`.

## Health check

```text
GET /api/v1/health
```

Successful response:

```json
{
  "ok": true,
  "api": "running",
  "database": "connected"
}
```

If MongoDB is unavailable, the API returns a `503` response and logs the database failure.

## Deployment

1. Push the API repository to GitHub.
2. Import it into Vercel.
3. Configure the environment variables.
4. Leave the **Development Command** blank.
5. Deploy the project.

Vercel automatically discovers files in [`api/`](./api).

## Security

- Authentication uses signed JWTs stored in HTTP-only, `Secure`, `SameSite=Lax` cookies.
- Admin endpoints verify both authentication and administrator role on every request.
- State-changing requests are checked against `FRONTEND_URL`.
- MongoDB operators are sanitized.
- Request bodies are size-limited.
- Uploads are checked by MIME type, extension, file signature, and size.
- Rate limits use MongoDB so counters persist across serverless instances.
- API errors do not expose stack traces or internal details.
- The webhook verifies signatures and re-fetches payment state before granting access.

## Rate limits

| Endpoint or area | Limit |
|---|---|
| Global API | 100 requests per IP per 15 minutes |
| Login | 5 failed attempts per IP per 15 minutes |
| Registration | 10 requests per IP per hour |
| Uploads | 20 requests per IP per hour |
| Creations | 60 requests per IP per hour |
| Checkout | 10 requests per user per hour |
| Admin | 600 requests per IP per 15 minutes |

The global limit can be changed with `GLOBAL_RATE_MAX`.

## Bachs.io setup

1. Create the following products:
   - `slapdash_pro_monthly` - NGN 800 monthly
   - `slapdash_pro_yearly` - NGN 8,000 yearly
   - `naija_pack` - NGN 500 one-time
   - `birthday_pack` - NGN 500 one-time

2. Add the webhook endpoint:

   ```text
   https://YOUR-DOMAIN.vercel.app/api/v1/billing/webhook
   ```

3. Subscribe to:
   - `checkout.completed`
   - `collection.succeeded`
   - `subscription.updated`
   - `subscription.canceled`

4. Add the webhook signing secret to `BACHS_WEBHOOK_SECRET`.

5. Use sandbox keys during testing, then switch to live keys for production.

Payment access is granted only after webhook verification and a server-side payment-state lookup. The frontend checkout event is not trusted.

## Verification

Run the offline tests:

```powershell
npm run check
```

Before production:

- Confirm every environment variable is configured.
- Confirm `FRONTEND_URL` exactly matches the frontend origin.
- Test registration, login, uploads, and admin access.
- Complete one sandbox purchase and one subscription renewal.
- Verify webhook events appear in the payment logs.
- Confirm `/api/v1/health` reports `database: "connected"`.
