# BIHAN PREMIUM LICENSE MANAGER

A production-ready, full-stack Software License Key Generator, Device Activation, Verification, and Administration Platform built with **HTML5, CSS3, Vanilla JavaScript, Cloudflare Workers, and Cloudflare D1 (SQLite)**.

---

## Core Features

- **Premium Admin Dashboard**: Real-time KPIs for Total, Active, Unused, Expired, Revoked, Deleted (historical audit count), and Total Device Activations, plus status distribution bars, quick search, and live activity feeds.
- **Cryptographic License Key Generator**: CSPRNG-backed unique key generation (`BIHAN-XXXX-XXXX-XXXX-XXXX` default), single or bulk generation (up to 500 keys per batch), custom prefix, segment count/length, expiration presets or custom date/lifetime, device limits, duplicate prevention against both operational and deleted history, one-click Copy / Copy All, and CSV export.
- **Complete License Management**: Full search and status filtering (`ACTIVE`, `UNUSED`, `EXPIRED`, `REVOKED`), View Details (including active devices & history), Edit, Extend Expiration, Revoke, Reset Device Activations, Individual Delete, and Select-All Bulk Delete.
- **Transactional Deletion & Audit History**: Individual and bulk deletions run inside atomic Cloudflare D1 batch transactions — permanently removing keys from `licenses` while preserving full deletion audit records (`deleted_by_username`, timestamp, previous status, reason) in `deleted_licenses` and `audit_logs`.
- **Device Activation & Verification REST API**: Public endpoints for activating, verifying, and deactivating devices with per-license device limits, duplicate-device idempotency, automatic expiration sync, and rate limiting.
- **Hardened Administrator Security**: PBKDF2-SHA256 password hashing (100,000 iterations), server-side session tokens, HttpOnly/Secure cookies + Bearer token support, CSRF token validation, brute-force account lockout (5 attempts -> 15 min lock), and `SETUP_SECRET`-gated first-admin initialization.

---

## Technology Stack

| Layer | Technology |
|---|---|
| Frontend | HTML5, CSS3, ES Module JavaScript (zero frameworks) |
| Backend API | Cloudflare Workers (ES Modules) |
| Database | Cloudflare D1 (SQLite) |
| Hosting | Cloudflare Pages or GitHub Pages |
| CI/CD | GitHub Actions (`cloudflare/wrangler-action`) |

---

## Project Structure

```text
bihan-premium-license-manager/
├── index.html
├── login.html
├── dashboard.html
├── licenses.html
├── generator.html
├── settings.html
├── css/
│   └── style.css
├── js/
│   ├── api.js
│   ├── app.js
│   ├── auth.js
│   ├── dashboard.js
│   ├── generator.js
│   ├── licenses.js
│   └── settings.js
├── worker/
│   ├── index.js
│   ├── auth.js
│   ├── license.js
│   ├── admin.js
│   └── schema.sql
├── tests/
│   └── run-tests.mjs
├── .github/
│   └── workflows/
│       └── deploy.yml
├── wrangler.toml
├── package.json
├── .gitignore
└── README.md
```

---

## Step-by-Step Deployment Guide (GitHub + Cloudflare)

### 1. Create a GitHub Repository & Upload the Project
```bash
cd bihan-premium-license-manager
git init
git add .
git commit -m "Initial commit: Bihan Premium License Manager"
git branch -M main
git remote add origin https://github.com/<YOUR_USERNAME>/bihan-premium-license-manager.git
git push -u origin main
```

### 2. Create a Cloudflare Account & Login Locally
1. Sign up at [dash.cloudflare.com](https://dash.cloudflare.com).
2. Install dependencies and authenticate Wrangler:
   ```bash
   npm install
   npx wrangler login
   ```

### 3. Create the Cloudflare D1 Database
```bash
npx wrangler d1 create bihan-license-db
```
Copy the `database_id` UUID printed by Wrangler and paste it into `wrangler.toml`:
```toml
[[d1_databases]]
binding = "DB"
database_name = "bihan-license-db"
database_id = "<YOUR_D1_DATABASE_ID>"
```

### 4. Initialize the Database Schema
```bash
npm run db:init:remote
```

### 5. Configure Environment Variables & Secrets
Never hardcode credentials in source code. Set your one-time first-admin setup secret via Wrangler:
```bash
npx wrangler secret put SETUP_SECRET
```
Enter a strong secret passphrase (at least 16 characters).

In `wrangler.toml`, set `ALLOWED_ORIGINS` to your frontend domain(s), e.g.:
```toml
[vars]
ALLOWED_ORIGINS = "https://bihan-license.pages.dev,https://<YOUR_USERNAME>.github.io"
```

### 6. Deploy the Cloudflare Worker
```bash
npm run deploy
```
Note your deployed Worker URL, e.g. `https://bihan-premium-license-manager.<your-subdomain>.workers.dev`.

### 7. Connect GitHub Actions for Automated CI/CD
In your GitHub repository go to **Settings → Secrets and variables → Actions**:
1. Add **Repository Secrets**:
   - `CLOUDFLARE_API_TOKEN` (Create in Cloudflare Dashboard with *Workers Scripts: Edit*, *D1: Edit*, *Cloudflare Pages: Edit* permissions)
   - `CLOUDFLARE_ACCOUNT_ID` (Found on your Cloudflare Dashboard sidebar)
2. Optionally add **Repository Variable**:
   - `CF_PAGES_PROJECT_NAME` (e.g. `bihan-license-ui`) if you want GitHub Actions to auto-deploy the frontend to Cloudflare Pages.

### 8. Deploy the Frontend
- **Option A — Cloudflare Pages**: Connect your GitHub repo in Cloudflare Pages (Framework preset: `None`, Build command: *(empty)*, Output directory: `.`) or use the GitHub Actions job above.
- **Option B — GitHub Pages**: Go to GitHub **Settings → Pages**, select Branch `main` / `/ (root)`, and save.

### 9. Configure the API URL & Create the First Administrator
1. Open `login.html` on your deployed frontend.
2. Expand **Configure Cloudflare Worker API URL**, enter your Worker URL (`https://...workers.dev`), and click **Save & Test Connection**.
3. Because 0 administrators exist in D1, the page automatically displays **INITIAL ADMIN SETUP**.
4. Enter your `SETUP_SECRET`, desired username, email, and a strong password (10+ characters), then click **Initialize Super Admin**.
5. Sign in with your new administrator credentials.

---

## REST API Documentation

All endpoints accept and return `application/json`. Admin endpoints require a valid session cookie (`bihan_session`) + `X-CSRF-Token` header or `Authorization: Bearer <token>`.

### Public Endpoints

#### `POST /api/license/activate`
Activates a license on a device (enforces expiration, revocation, duplicate-device idempotency, and `max_devices`).

**Request:**
```json
{
  "license_key": "BIHAN-7K9P-M3QX-R8VD-W2NT",
  "device_id": "WIN11-HWID-99482",
  "device_name": "Studio Workstation"
}
```
**Response (`200 OK`):**
```json
{
  "success": true,
  "valid": true,
  "already_activated": false,
  "message": "License activated successfully.",
  "license": {
    "license_key": "BIHAN-7K9P-M3QX-R8VD-W2NT",
    "product_name": "Bihan Studio Pro",
    "status": "ACTIVE",
    "max_devices": 2,
    "current_activations": 1,
    "expires_at": "2027-12-27T00:00:00.000Z",
    "activated_at": "2026-12-27T15:30:00.000Z",
    "last_verified_at": "2026-12-27T15:30:00.000Z"
  }
}
```

#### `POST /api/license/verify`
Verifies license validity and (optionally) whether `device_id` is registered.
```json
{
  "license_key": "BIHAN-7K9P-M3QX-R8VD-W2NT",
  "device_id": "WIN11-HWID-99482"
}
```

#### `POST /api/license/deactivate`
Deactivates a specific device from a license key.
```json
{
  "license_key": "BIHAN-7K9P-M3QX-R8VD-W2NT",
  "device_id": "WIN11-HWID-99482"
}
```

### Protected Admin Endpoints

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/dashboard/stats` | Returns all 7 KPI counters, recent admin activity, and recent activations |
| `POST` | `/api/license/generate` | Generates 1–500 unique keys with custom prefix, segments, expiry, and device limit |
| `GET` | `/api/license/list` | Lists licenses with `search`, `status`, `limit`, and `offset` query params |
| `GET` | `/api/license/details?id=<id>` | Returns full license metadata, active devices, and activation history |
| `POST` | `/api/license/update` | Updates metadata, limits, expiration date, or extends by `extend_days` |
| `POST` | `/api/license/revoke` | Permanently revokes a license with an audit reason |
| `POST` | `/api/license/reset-activations` | Clears all active devices for a license |
| `POST` | `/api/license/delete` | Atomically deletes a license and records it in `deleted_licenses` |
| `POST` | `/api/license/bulk-delete` | Atomically deletes multiple licenses (`ids` or `license_keys`) and archives audit records |
| `GET` | `/api/admin/deleted-licenses` | Returns historical deleted-license audit records |
| `GET` | `/api/admin/audit-logs` | Returns security & administrative audit logs |

---

## Automated Testing

Run the full end-to-end backend & database integration test suite locally:
```bash
npm test
```

## Security Notes

- Never commit `.dev.vars`, `.env`, or `SETUP_SECRET` to GitHub.
- After completing initial admin setup, you may optionally rotate or remove `SETUP_SECRET` (`npx wrangler secret delete SETUP_SECRET`) — the setup endpoint is permanently locked once an administrator exists.
- Always restrict `ALLOWED_ORIGINS` in `wrangler.toml` to your production frontend origin(s) before going live.
